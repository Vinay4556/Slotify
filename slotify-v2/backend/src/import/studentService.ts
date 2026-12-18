import crypto from 'node:crypto';
import { Store, Row } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, forbidden } from '../http/errors.js';
import { toHttp } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { readUpload, Sheet } from './read.js';
import { headerSignature } from './mapping.js';
import { suggestStudentMapping, validateStudentMapping, buildStudentPreview, StudentMapping, StudentPreview, StudentValues } from './students.js';
import { assertTermSemester, deptOfSemester } from '../academic/structure.js';

const adminOnly = (u: PublicUser) => { if (u.role !== 'ADMIN') throw forbidden('Only the coordinator imports student lists'); };
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const emptyPreview = (): StudentPreview => ({ new: [], changed: [], same: [], problems: [], not_in_file: [], counts: { new: 0, changed: 0, same: 0, problems: 0 } });

async function ctxFor(store: Store, termId: number, semesterId: number) {
  const term = await store.get('terms', termId);
  const sem = await store.get('semesters', semesterId);
  if (!term || !sem) throw new HttpError(422, 'REFERENCE', 'Term or semester does not exist');
  await assertTermSemester(store, termId, semesterId);
  const deptId = deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') }, Number(sem.scheme_id));
  const sections = (await store.list('sections')).filter(s => Number(s.term_id) === termId && Number(s.semester_id) === semesterId);
  const sectionIds = new Set(sections.map(section => Number(section.id)));
  return {
    deptId,
    divisions: new Map(sections.map(s => [String(s.section_name).toUpperCase(), Number(s.id)] as [string, number])),
    profiles: (await store.list('student_profiles')).filter(p => deptId != null && Number(p.dept_id) === deptId &&
      Number(p.semester_id) === semesterId && (p.section_id == null || sectionIds.has(Number(p.section_id)))).map(p => ({
      id: Number(p.id), version: Number(p.version), roll_no: String(p.roll_no), name: String(p.name), section_id: p.section_id == null ? null : Number(p.section_id) })),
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

function viewOf(batch: Row) {
  const headers = batch.headers as string[];
  const mapping = batch.mapping as StudentMapping;
  const sugg = suggestStudentMapping(headers);
  return {
    id: Number(batch.id), kind: 'STUDENTS', filename: batch.filename, status: batch.status, term_id: Number(batch.term_id),
    semester_id: Number(batch.semester_id), sheet_name: batch.sheet_name, headers, rows_count: (batch.rows as string[][]).length, mapping,
    unrecognized_columns: headers.filter((h, i) => h.trim() && !mapping.columns[String(i)]),
    missing_required: sugg.missingRequired.filter(f => !Object.values(mapping.columns).includes(f)),
    preview: batch.preview as StudentPreview, applied_at: batch.applied_at ?? null,
  };
}

async function computePreview(store: Store, termId: number, semesterId: number, headers: string[], rows: string[][], mapping: StudentMapping) {
  if (validateStudentMapping(mapping, headers).length) return emptyPreview();
  return buildStudentPreview(rows.slice(1), mapping, await ctxFor(store, termId, semesterId));
}

export async function createStudentUpload(store: Store, actor: PublicUser, input: { filename: string; contentBase64: string; sheetName?: string; termId: number; semesterId: number }) {
  adminOnly(actor);
  const ctx = await ctxFor(store, input.termId, input.semesterId);
  const bytes = Buffer.from(input.contentBase64, 'base64');
  const sheets = await readUpload(input.filename, bytes);
  const sheet = pickSheet(sheets, input.sheetName);
  const headers = sheet.rows[0] ?? [];
  if (headers.every(h => !h)) throw new HttpError(422, 'NO_HEADINGS', 'The first row must contain column headings');
  const sig = headerSignature(headers);
  const saved = (await store.list('import_mappings')).find(m => m.kind === 'STUDENTS' && m.signature === sig && Number(m.dept_id) === Number(ctx.deptId));
  const mapping = saved ? (saved.mapping as StudentMapping) : suggestStudentMapping(headers).mapping;
  const preview = await computePreview(store, input.termId, input.semesterId, headers, sheet.rows, mapping);
  const batch = await store.transaction(async StoreTx => {
    const row = await StoreTx.insert('import_batches', { kind: 'STUDENTS', dept_id: ctx.deptId, term_id: input.termId, semester_id: input.semesterId,
      filename: input.filename.slice(0, 200), uploaded_by: actor.id, content_sha256: sha(bytes), status: 'PREVIEW', sheet_name: sheet.name,
      headers, rows: sheet.rows, mapping, preview, applied_at: null });
    await audit(StoreTx, actor.id, 'STUDENT_LIST_UPLOADED', 'import_batches', row.id, { filename: input.filename, rows: sheet.rows.length - 1 });
    return row;
  });
  return { ...viewOf(batch), sheets: sheets.map(s => s.name), used_saved_mapping: !!saved };
}

export async function getStudentUpload(store: Store, actor: PublicUser, id: number) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'STUDENTS') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  return viewOf(batch);
}

export async function setStudentMapping(store: Store, actor: PublicUser, id: number, input: { columns: Record<string, string>; save_template?: boolean }) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'STUDENTS') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  if (batch.status !== 'PREVIEW') throw new HttpError(409, 'NOT_EDITABLE', 'This upload is already applied or cancelled');
  const mapping: StudentMapping = { columns: input.columns };
  const headers = batch.headers as string[];
  const problems = validateStudentMapping(mapping, headers);
  if (problems.length) throw new HttpError(422, 'BAD_MAPPING', problems.join('; '));
  const preview = await computePreview(store, Number(batch.term_id), Number(batch.semester_id), headers, batch.rows as string[][], mapping);
  return store.transaction(async StoreTx => {
    const row = await StoreTx.update('import_batches', id, { mapping, preview });
    await audit(StoreTx, actor.id, 'STUDENT_MAPPING_SET', 'import_batches', id, { counts: preview.counts });
    return viewOf(row);
  }).catch(e => { throw toHttp(e); });
}

/**
 * Applies the approved student list. New students get a profile and an account with NO password: the
 * student sets it on first sign-in with the roll number. Changed students are updated only if still at
 * the previewed version. Nobody is deleted.
 */
export async function applyStudentUpload(store: Store, actor: PublicUser, id: number, input: { create_new: boolean; change_ids: number[] }) {
  adminOnly(actor);
  return store.transaction(async StoreTx => {
    const batch = await StoreTx.get('import_batches', id);
    if (!batch || batch.kind !== 'STUDENTS') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
    if (batch.status !== 'PREVIEW') throw new HttpError(409, 'ALREADY_APPLIED', 'This upload was already applied');
    const deptId = Number(batch.dept_id);
    const ctx = await ctxFor(store, Number(batch.term_id), Number(batch.semester_id));
    const fresh = buildStudentPreview((batch.rows as string[][]).slice(1), batch.mapping as StudentMapping, ctx);
    const unknown = input.change_ids.filter(x => !fresh.changed.some(c => c.existing_id === x));
    if (unknown.length) throw new HttpError(409, 'CHANGE_NOT_CURRENT', 'Some selected changes are no longer current; preview again');
    const previewed = (batch.preview as StudentPreview).changed;
    const chosen = fresh.changed.filter(c => input.change_ids.includes(c.existing_id));
    for (const c of chosen) {
      const was = previewed.find(p => p.existing_id === c.existing_id);
      if (!was || was.existing_version !== c.existing_version) throw new HttpError(409, 'CONFLICT', `${c.roll_no} changed after the preview; preview again before approving`);
    }
    let created = 0;
    let accounts = 0;
    if (input.create_new) {
      for (const n of fresh.new) {
        const v: StudentValues = n.values;
        const username = v.roll_no.toLowerCase();
        if (!(await StoreTx.list('users')).some(u => u.username === username)) {
          await StoreTx.insert('users', { username, display_name: v.name, role: 'STUDENT', password_hash: null, must_change_password: false,
            is_active: true, department_id: deptId });
          accounts++;
        }
        const user = (await StoreTx.list('users')).find(u => u.username === username)!;
        await StoreTx.insert('student_profiles', { dept_id: deptId, roll_no: v.roll_no, name: v.name, semester_id: Number(batch.semester_id),
          section_id: v.section_id, user_id: Number(user.id), is_active: true });
        created++;
      }
    }
    for (const c of chosen) {
      await StoreTx.update('student_profiles', c.existing_id, { name: c.values.name, section_id: c.values.section_id }, c.existing_version);
    }
    await StoreTx.update('import_batches', id, { status: 'APPLIED', applied_at: new Date().toISOString() });
    await audit(StoreTx, actor.id, 'STUDENT_LIST_APPLIED', 'import_batches', id, { created, accounts, updated: chosen.length });
    return { created, accounts_created: accounts, updated: chosen.length, problems_skipped: fresh.problems.length,
      not_in_file_untouched: fresh.not_in_file.length, passwords_set_by_admin: 0 };
  }).catch(e => { throw toHttp(e); });
}
