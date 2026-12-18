import crypto from 'node:crypto';
import { Store, Row } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, forbidden } from '../http/errors.js';
import { toHttp } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { readUpload, Sheet } from './read.js';
import { headerSignature } from './mapping.js';
import { suggestCurriculumMapping, validateCurriculumMapping, buildCurriculumPreview, CurriculumMapping, CurriculumLookup, CurriculumPreview, CurriculumLineValues } from './curriculum.js';
import { deptOfSemester } from '../academic/structure.js';

const adminOnly = (actor: PublicUser) => {
  if (actor.role !== 'ADMIN') throw forbidden('Only the coordinator imports curriculum');
};
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

/** The department and scheme of a semester, and the scheme's printed notation. */
async function semesterContext(store: Store, semesterId: number) {
  const sem = await store.get('semesters', semesterId);
  if (!sem) throw new HttpError(404, 'NOT_FOUND', 'Semester not found');
  const scheme = await store.get('curriculum_schemes', Number(sem.scheme_id));
  const deptId = deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') }, Number(sem.scheme_id));
  if (scheme?.notation == null) {
    throw new HttpError(422, 'SCHEME_NOTATION_UNSET', 'Record whether this scheme prints credit units or hours before uploading its curriculum');
  }
  return { sem, scheme, deptId };
}

async function lookupFor(store: Store, semesterId: number, deptId: number | null): Promise<CurriculumLookup> {
  const subjects = (await store.list('subjects')).filter(s => deptId != null && Number(s.dept_id) === deptId && s.is_active !== false);
  const activeSubjectIds = new Set(subjects.map(subject => Number(subject.id)));
  const lines = (await store.list('curriculum_lines')).filter(l => Number(l.semester_id) === semesterId &&
    l.is_active !== false && activeSubjectIds.has(Number(l.subject_id)));
  return {
    lines: lines.map(l => ({ id: Number(l.id), version: Number(l.version), course_code: String(l.course_code), course_name: String(l.course_name),
      category: l.category ?? null, credits: l.credits == null ? null : Number(l.credits), serial_no: l.serial_no == null ? null : Number(l.serial_no),
      printed_structure: l.printed_structure ?? null, elective_group: l.elective_group ?? null })),
    subjectCodes: new Set(subjects.map(s => String(s.course_code))),
  };
}

function pickSheet(sheets: Sheet[], name?: string): Sheet {
  if (name) {
    const s = sheets.find(x => x.name === name);
    if (!s) throw new HttpError(422, 'NO_SHEET', `The file has no sheet called "${name}"`);
    return s;
  }
  return sheets[0];
}

function emptyPreview(): CurriculumPreview {
  return { new: [], changed: [], same: [], problems: [], not_in_file: [], counts: { new: 0, changed: 0, same: 0, problems: 0 } };
}

function viewOf(batch: Row) {
  const headers = batch.headers as string[];
  const mapping = batch.mapping as CurriculumMapping;
  const sugg = suggestCurriculumMapping(headers);
  return {
    id: Number(batch.id),
    kind: 'CURRICULUM',
    filename: batch.filename,
    status: batch.status,
    semester_id: Number(batch.semester_id),
    sheet_name: batch.sheet_name,
    headers,
    rows_count: (batch.rows as string[][]).length,
    mapping,
    unrecognized_columns: headers.filter((h, i) => h.trim() && !mapping.columns[String(i)]),
    missing_required: sugg.missingRequired.filter(f => !Object.values(mapping.columns).includes(f)),
    preview: batch.preview as CurriculumPreview,
    applied_at: batch.applied_at ?? null,
  };
}

async function computePreview(store: Store, semesterId: number, headers: string[], rows: string[][], mapping: CurriculumMapping) {
  const problems = validateCurriculumMapping(mapping, headers);
  if (problems.length) return emptyPreview();
  const ctx = await semesterContext(store, semesterId);
  return buildCurriculumPreview(headers, rows.slice(1), mapping, await lookupFor(store, semesterId, ctx.deptId));
}

export async function createCurriculumUpload(store: Store, actor: PublicUser, input: {
  filename: string; contentBase64: string; sheetName?: string; semesterId: number; printedNotation: 'CREDIT_UNITS' | 'HOURS';
}) {
  adminOnly(actor);
  const ctx = await semesterContext(store, input.semesterId);
  // A curriculum sheet must print the same kind of figures as the scheme. A timetable or allotment
  // sheet (hours per week) must not be loaded as the curriculum of a credit-unit scheme.
  if (ctx.scheme!.notation !== input.printedNotation) {
    throw new HttpError(422, 'NOTATION_MISMATCH',
      `This scheme prints ${ctx.scheme!.notation === 'HOURS' ? 'hours' : 'credit units'}; this sheet prints ${input.printedNotation === 'HOURS' ? 'hours' : 'credit units'}. ` +
      'Hours-per-week sheets are used for checking hours, not as the curriculum.');
  }
  const bytes = Buffer.from(input.contentBase64, 'base64');
  const sheets = await readUpload(input.filename, bytes);
  const sheet = pickSheet(sheets, input.sheetName);
  const headers = sheet.rows[0] ?? [];
  if (headers.every(h => !h)) throw new HttpError(422, 'NO_HEADINGS', 'The first row must contain column headings');
  const sig = headerSignature(headers);
  const saved = (await store.list('import_mappings')).find(m => m.kind === 'CURRICULUM' && m.signature === sig && (m.dept_id ?? null) === ctx.deptId);
  const mapping: CurriculumMapping = saved ? (saved.mapping as CurriculumMapping) : suggestCurriculumMapping(headers).mapping;
  const preview = await computePreview(store, input.semesterId, headers, sheet.rows, mapping);
  const batch = await store.transaction(async StoreTx => {
    const row = await StoreTx.insert('import_batches', {
      kind: 'CURRICULUM', dept_id: ctx.deptId, semester_id: input.semesterId, printed_notation: input.printedNotation, filename: input.filename.slice(0, 200),
      uploaded_by: actor.id, content_sha256: sha(bytes), status: 'PREVIEW', sheet_name: sheet.name,
      headers, rows: sheet.rows, mapping, preview, applied_at: null,
    });
    await audit(StoreTx, actor.id, 'CURRICULUM_UPLOADED', 'import_batches', row.id, { filename: input.filename, rows: sheet.rows.length - 1 });
    return row;
  });
  return { ...viewOf(batch), sheets: sheets.map(s => s.name), used_saved_mapping: !!saved };
}

export async function getCurriculumUpload(store: Store, actor: PublicUser, id: number) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'CURRICULUM') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  return viewOf(batch);
}

export async function setCurriculumMapping(store: Store, actor: PublicUser, id: number, input: { columns: Record<string, string>; save_template?: boolean }) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'CURRICULUM') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  if (batch.status !== 'PREVIEW') throw new HttpError(409, 'NOT_EDITABLE', 'This upload is already applied or cancelled');
  const mapping: CurriculumMapping = { columns: input.columns };
  const headers = batch.headers as string[];
  const problems = validateCurriculumMapping(mapping, headers);
  if (problems.length) throw new HttpError(422, 'BAD_MAPPING', problems.join('; '));
  const preview = await computePreview(store, Number(batch.semester_id), headers, batch.rows as string[][], mapping);
  return store.transaction(async StoreTx => {
    const row = await StoreTx.update('import_batches', id, { mapping, preview });
    if (input.save_template) {
      const sig = headerSignature(headers);
      const deptId = (batch.dept_id ?? null) as number | null;
      const existing = (await StoreTx.list('import_mappings')).find(m => m.kind === 'CURRICULUM' && m.signature === sig && (m.dept_id ?? null) === deptId);
      if (existing) await StoreTx.update('import_mappings', existing.id, { mapping });
      else await StoreTx.insert('import_mappings', { kind: 'CURRICULUM', dept_id: deptId, signature: sig, mapping });
      await audit(StoreTx, actor.id, 'CURRICULUM_MAPPING_SAVED', 'import_mappings', sig.slice(0, 60), null);
    }
    await audit(StoreTx, actor.id, 'CURRICULUM_MAPPING_SET', 'import_batches', id, { counts: preview.counts });
    return viewOf(row);
  }).catch(e => { throw toHttp(e); });
}

/**
 * Applies what the admin approved. New subjects are added to the shared catalogue only when the code
 * is not already there; new lines are added to this year's semester as UNVERIFIED. A changed line is
 * updated only if it is still at the version the preview showed. Lines missing from the file are kept.
 * No components are created here: hours are entered separately (fix 3).
 */
export async function applyCurriculumUpload(store: Store, actor: PublicUser, id: number, input: { create_new: boolean; change_ids: number[] }) {
  adminOnly(actor);
  return store.transaction(async StoreTx => {
    const batch = await StoreTx.get('import_batches', id);
    if (!batch || batch.kind !== 'CURRICULUM') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
    if (batch.status !== 'PREVIEW') throw new HttpError(409, 'ALREADY_APPLIED', 'This upload was already applied');
    const semesterId = Number(batch.semester_id);
    const ctx = await semesterContext(store, semesterId);
    const lookup = await lookupFor(store, semesterId, ctx.deptId);
    const fresh = buildCurriculumPreview(batch.headers as string[], (batch.rows as string[][]).slice(1), batch.mapping as CurriculumMapping, lookup);

    const unknown = input.change_ids.filter(x => !fresh.changed.some(c => c.existing_id === x));
    if (unknown.length) throw new HttpError(409, 'CHANGE_NOT_CURRENT', 'Some selected changes are no longer current; preview again');
    const previewed = (batch.preview as CurriculumPreview).changed;
    const chosen = fresh.changed.filter(c => input.change_ids.includes(c.existing_id));
    for (const c of chosen) {
      const was = previewed.find(p => p.existing_id === c.existing_id);
      if (!was || was.existing_version !== c.existing_version) {
        throw new HttpError(409, 'CONFLICT', `Line ${c.code} changed after the preview; preview again before approving`);
      }
    }

    let subjectsCreated = 0;
    let linesCreated = 0;
    if (input.create_new) {
      for (const n of fresh.new) {
        const v: CurriculumLineValues = n.values;
        let subject = (await StoreTx.list('subjects')).find(s => Number(s.dept_id) === ctx.deptId && s.is_active !== false && s.course_code === v.course_code);
        if (!subject) {
          subject = await StoreTx.insert('subjects', { dept_id: ctx.deptId, course_code: v.course_code, course_name: v.course_name,
            category: v.category, credits: v.credits, is_active: true });
          subjectsCreated++;
        }
        await StoreTx.insert('curriculum_lines', { semester_id: semesterId, subject_id: Number(subject.id), course_code: v.course_code,
          course_name: v.course_name, category: v.category, credits: v.credits, serial_no: v.serial_no, elective_group: v.elective_group,
          printed_structure: v.printed_structure, verification: 'UNVERIFIED', is_active: true });
        linesCreated++;
      }
    }
    let linesUpdated = 0;
    for (const c of chosen) {
      await StoreTx.update('curriculum_lines', c.existing_id, { ...c.values, verification: 'UNVERIFIED' }, c.existing_version);
      linesUpdated++;
    }
    await StoreTx.update('import_batches', id, { status: 'APPLIED', applied_at: new Date().toISOString() });
    await audit(StoreTx, actor.id, 'CURRICULUM_APPLIED', 'import_batches', id, { linesCreated, linesUpdated, subjectsCreated, problems_skipped: fresh.problems.length });
    return { lines_created: linesCreated, lines_updated: linesUpdated, subjects_created: subjectsCreated,
      problems_skipped: fresh.problems.length, not_in_file_untouched: fresh.not_in_file.length, all_unverified: true };
  }).catch(e => { throw toHttp(e); });
}
