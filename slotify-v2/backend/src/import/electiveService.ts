import crypto from 'node:crypto';
import { Store, Row } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, forbidden } from '../http/errors.js';
import { toHttp } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { readUpload, Sheet } from './read.js';
import { norm, headerSignature } from './mapping.js';
import { allocateChoices, ChoiceResponse, ChoicePreview, OptionFact, Existing, StudentFact } from './electives.js';
import { assertTermSemester, deptOfSemester } from '../academic/structure.js';

const adminOnly = (u: PublicUser) => { if (u.role !== 'ADMIN') throw forbidden('Only the coordinator imports elective choices'); };
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

export const CHOICE_FIELDS = ['timestamp', 'roll_no', 'option_code', 'elective_group'] as const;
export type ChoiceField = (typeof CHOICE_FIELDS)[number];
const SYNONYMS: Record<ChoiceField, string[]> = {
  timestamp: ['timestamp', 'time', 'submittedat', 'responsetime'],
  roll_no: ['rollno', 'roll', 'rollnumber', 'usn', 'regno', 'emailaddress'],
  option_code: ['optioncode', 'option', 'choice', 'choicecode', 'subject', 'subjectcode', 'code', 'elective', 'electiveopted'],
  elective_group: ['group', 'slot', 'electivegroup'],
};

export function suggestChoiceMapping(headers: string[]) {
  const columns: Record<string, string> = {};
  const taken = new Set<ChoiceField>();
  headers.forEach((h, i) => {
    const key = norm(h);
    if (!key) return;
    for (const f of CHOICE_FIELDS) {
      if (taken.has(f)) continue;
      if (SYNONYMS[f].includes(key)) { columns[String(i)] = f; taken.add(f); return; }
    }
  });
  return {
    mapping: { columns },
    unrecognized: headers.filter((h, i) => h.trim() && !columns[String(i)]),
    missingRequired: (['timestamp', 'roll_no', 'option_code'] as ChoiceField[]).filter(f => !taken.has(f)),
  };
}

function validateChoiceMapping(m: { columns: Record<string, string> }, headers: string[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [idx, f] of Object.entries(m.columns)) {
    if (Number(idx) < 0 || Number(idx) >= headers.length) problems.push(`Column ${idx} does not exist`);
    if (!(CHOICE_FIELDS as readonly string[]).includes(f)) problems.push(`Unknown field ${f}`);
    if (seen.has(f)) problems.push(`Two columns are matched to ${f}`);
    seen.add(f);
  }
  for (const f of ['timestamp', 'roll_no', 'option_code']) if (!seen.has(f)) problems.push(`Required field ${f} is not matched to a column`);
  return problems;
}

async function contextFacts(store: Store, termId: number, semesterId: number) {
  await assertTermSemester(store, termId, semesterId);
  const sem = await store.get('semesters', semesterId);
  if (!sem) throw new HttpError(422, 'REFERENCE', 'Semester does not exist');
  const deptId = deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') }, Number(sem.scheme_id));
  const subjects = new Map((await store.list('subjects')).map(s => [Number(s.id), s]));
  const termSectionIds = new Set((await store.list('sections'))
    .filter(section => Number(section.term_id) === termId && Number(section.semester_id) === semesterId)
    .map(section => Number(section.id)));
  const options: OptionFact[] = (await store.list('elective_options'))
    .filter(o => Number(o.term_id) === termId && Number(o.semester_id) === semesterId && o.is_active &&
      subjects.get(Number(o.subject_id))?.is_active !== false)
    .map(o => ({ id: Number(o.id), code: String(subjects.get(Number(o.subject_id))?.course_code ?? ''), group: String(o.elective_group),
      seats: o.seats == null ? null : Number(o.seats), subject_code: String(subjects.get(Number(o.subject_id))?.course_code ?? '') }));
  const students: StudentFact[] = (await store.list('student_profiles'))
    .filter(p => Number(p.semester_id) === semesterId && Number(p.dept_id) === deptId &&
      p.section_id != null && termSectionIds.has(Number(p.section_id)))
    .map(p => ({ id: Number(p.id), roll_no: String(p.roll_no) }));
  const existing: Existing[] = (await store.list('elective_assignments'))
    .filter(a => Number(a.term_id) === termId && Number(a.semester_id) === semesterId)
    .map(a => ({ student_id: Number(a.student_id), elective_group: String(a.elective_group), option_id: Number(a.option_id) }));
  return { deptId, options, students, existing };
}

function responsesOf(rows: string[][], mapping: { columns: Record<string, string> }): ChoiceResponse[] {
  const colOf = (f: ChoiceField) => Object.entries(mapping.columns).find(([, x]) => x === f)?.[0];
  const get = (r: string[], f: ChoiceField) => { const c = colOf(f); return c == null ? '' : (r[Number(c)] ?? '').trim(); };
  return rows.slice(1).map((r, i) => ({ row: i + 2, submitted_at: get(r, 'timestamp'), roll_no: get(r, 'roll_no'),
    option_code: get(r, 'option_code'), elective_group: get(r, 'elective_group') || null }));
}

function emptyPreview(): ChoicePreview {
  return { assigned: [], full: [], duplicate: [], problems: [], seats_left: [], counts: { assigned: 0, full: 0, duplicate: 0, problems: 0 } };
}

async function computePreview(store: Store, termId: number, semesterId: number, headers: string[], rows: string[][], mapping: { columns: Record<string, string> }) {
  if (validateChoiceMapping(mapping, headers).length) return emptyPreview();
  const f = await contextFacts(store, termId, semesterId);
  return allocateChoices(responsesOf(rows, mapping), f.options, f.students, f.existing);
}

function viewOf(batch: Row) {
  const headers = batch.headers as string[];
  const mapping = batch.mapping as { columns: Record<string, string> };
  const sugg = suggestChoiceMapping(headers);
  return {
    id: Number(batch.id), kind: 'ELECTIVE_CHOICES', filename: batch.filename, status: batch.status, term_id: Number(batch.term_id),
    semester_id: Number(batch.semester_id), sheet_name: batch.sheet_name, headers, rows_count: (batch.rows as string[][]).length, mapping,
    unrecognized_columns: headers.filter((h, i) => h.trim() && !mapping.columns[String(i)]),
    missing_required: sugg.missingRequired.filter(x => !Object.values(mapping.columns).includes(x)),
    preview: batch.preview as ChoicePreview, applied_at: batch.applied_at ?? null,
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

export async function createChoiceUpload(store: Store, actor: PublicUser, input: { filename: string; contentBase64: string; sheetName?: string; termId: number; semesterId: number }) {
  adminOnly(actor);
  const f = await contextFacts(store, input.termId, input.semesterId);
  if (!(await store.get('terms', input.termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const bytes = Buffer.from(input.contentBase64, 'base64');
  const sheets = await readUpload(input.filename, bytes);
  const sheet = pickSheet(sheets, input.sheetName);
  const headers = sheet.rows[0] ?? [];
  if (headers.every(h => !h)) throw new HttpError(422, 'NO_HEADINGS', 'The first row must contain column headings');
  const sig = headerSignature(headers);
  const saved = (await store.list('import_mappings')).find(m => m.kind === 'ELECTIVE_CHOICES' && m.signature === sig && Number(m.dept_id) === Number(f.deptId));
  const mapping = saved ? (saved.mapping as { columns: Record<string, string> }) : suggestChoiceMapping(headers).mapping;
  const preview = await computePreview(store, input.termId, input.semesterId, headers, sheet.rows, mapping);
  const batch = await store.transaction(async StoreTx => {
    const row = await StoreTx.insert('import_batches', { kind: 'ELECTIVE_CHOICES', dept_id: f.deptId, term_id: input.termId, semester_id: input.semesterId,
      filename: input.filename.slice(0, 200), uploaded_by: actor.id, content_sha256: sha(bytes), status: 'PREVIEW', sheet_name: sheet.name,
      headers, rows: sheet.rows, mapping, preview, applied_at: null });
    await audit(StoreTx, actor.id, 'ELECTIVE_CHOICES_UPLOADED', 'import_batches', row.id, { filename: input.filename, rows: sheet.rows.length - 1 });
    return row;
  });
  return { ...viewOf(batch), sheets: sheets.map(s => s.name), used_saved_mapping: !!saved };
}

export async function getChoiceUpload(store: Store, actor: PublicUser, id: number) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'ELECTIVE_CHOICES') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  return viewOf(batch);
}

export async function setChoiceMapping(store: Store, actor: PublicUser, id: number, input: { columns: Record<string, string>; save_template?: boolean }) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'ELECTIVE_CHOICES') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  if (batch.status !== 'PREVIEW') throw new HttpError(409, 'NOT_EDITABLE', 'This upload is already applied or cancelled');
  const mapping = { columns: input.columns };
  const headers = batch.headers as string[];
  const problems = validateChoiceMapping(mapping, headers);
  if (problems.length) throw new HttpError(422, 'BAD_MAPPING', problems.join('; '));
  const preview = await computePreview(store, Number(batch.term_id), Number(batch.semester_id), headers, batch.rows as string[][], mapping);
  return store.transaction(async StoreTx => {
    const row = await StoreTx.update('import_batches', id, { mapping, preview });
    await audit(StoreTx, actor.id, 'ELECTIVE_MAPPING_SET', 'import_batches', id, { counts: preview.counts });
    return viewOf(row);
  }).catch(e => { throw toHttp(e); });
}

/**
 * Records the assignments that the preview found. Re-checks against the seats at this moment, so the
 * outcome is always the same as the preview unless someone changed the data in between (then it is refused).
 * Assignments are recorded once; nothing is changed or removed by this step.
 */
export async function applyChoiceUpload(store: Store, actor: PublicUser, id: number) {
  adminOnly(actor);
  return store.transaction(async StoreTx => {
    const batch = await StoreTx.get('import_batches', id);
    if (!batch || batch.kind !== 'ELECTIVE_CHOICES') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
    if (batch.status !== 'PREVIEW') throw new HttpError(409, 'ALREADY_APPLIED', 'This upload was already applied');
    const termId = Number(batch.term_id);
    const semesterId = Number(batch.semester_id);
    const f = await contextFacts(store, termId, semesterId);
    const fresh = allocateChoices(responsesOf(batch.rows as string[][], batch.mapping as { columns: Record<string, string> }), f.options, f.students, f.existing);
    const previewed = (batch.preview as ChoicePreview).assigned.map(a => `${a.student_id}:${a.option_id}`).sort().join('|');
    const now = fresh.assigned.map(a => `${a.student_id}:${a.option_id}`).sort().join('|');
    if (previewed !== now) throw new HttpError(409, 'CHANGED_SINCE_PREVIEW', 'The seats or students changed since the preview; preview again before applying');
    for (const a of fresh.assigned) {
      await StoreTx.insert('elective_assignments', { term_id: termId, semester_id: semesterId, elective_group: a.group, student_id: a.student_id,
        option_id: a.option_id, submitted_at: a.submitted_at, batch_id: id });
    }
    await StoreTx.update('import_batches', id, { status: 'APPLIED', applied_at: new Date().toISOString() });
    await audit(StoreTx, actor.id, 'ELECTIVE_CHOICES_APPLIED', 'import_batches', id, { recorded: fresh.assigned.length });
    return { recorded: fresh.assigned.length, full_asked_to_choose_again: fresh.full.length, duplicates_not_used: fresh.duplicate.length,
      problems_skipped: fresh.problems.length, seats_left: fresh.seats_left };
  }).catch(e => { throw toHttp(e); });
}
