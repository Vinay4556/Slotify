import crypto from 'node:crypto';
import { Store, Row } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, forbidden } from '../http/errors.js';
import { provisionFacultyLogin, toHttp } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { readUpload, Sheet } from './read.js';
import { headerSignature } from './mapping.js';
import { suggestFacultyMapping, validateFacultyMapping, buildFacultyPreview, FacultyPreview, FacultyLookup } from './faculty.js';

const adminOnly = (actor: PublicUser) => { if (actor.role !== 'ADMIN') throw forbidden('Only the coordinator imports faculty lists'); };
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

async function lookupFor(store: Store, deptId: number): Promise<FacultyLookup> {
  return {
    deptId,
    profiles: (await store.list('faculty_profiles')).filter(p => p.is_active).map(p => ({
      id: Number(p.id), version: Number(p.version), dept_id: Number(p.dept_id), name: String(p.name), short_name: p.short_name ?? null,
      staff_code: p.staff_code ?? null, designation_id: p.designation_id == null ? null : Number(p.designation_id),
      email: p.email ?? null, user_id: p.user_id == null ? null : Number(p.user_id) })),
    designations: (await store.list('designations')).filter(d => d.is_active).map(d => ({ id: Number(d.id), code: String(d.code), name: String(d.name), is_active: true })),
    users: (await store.list('users')).map(u => ({
      id: Number(u.id), username: String(u.username), role: String(u.role),
      department_id: u.department_id == null ? null : Number(u.department_id) })),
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

const emptyPreview = (): FacultyPreview => ({ new: [], changed: [], same: [], problems: [], not_in_file: [],
  counts: { new: 0, changed: 0, same: 0, problems: 0 } });

function viewOf(batch: Row) {
  const headers = batch.headers as string[];
  const mapping = batch.mapping as { columns: Record<string, string> };
  const sugg = suggestFacultyMapping(headers);
  return {
    id: Number(batch.id), kind: 'FACULTY', filename: batch.filename, status: batch.status, dept_id: Number(batch.dept_id),
    sheet_name: batch.sheet_name, headers, rows_count: (batch.rows as string[][]).length, mapping,
    unrecognized_columns: headers.filter((h, i) => h.trim() && !mapping.columns[String(i)]),
    missing_required: sugg.missingRequired.filter(f => !Object.values(mapping.columns).includes(f)),
    preview: batch.preview as FacultyPreview, applied_at: batch.applied_at ?? null,
  };
}

async function computePreview(store: Store, deptId: number, headers: string[], rows: string[][], mapping: { columns: Record<string, string> }) {
  if (validateFacultyMapping(mapping, headers).length) return emptyPreview();
  return buildFacultyPreview(rows.slice(1), mapping, await lookupFor(store, deptId));
}

export async function createFacultyUpload(store: Store, actor: PublicUser, input: { filename: string; contentBase64: string; sheetName?: string; deptId: number }) {
  adminOnly(actor);
  const dept = await store.get('departments', input.deptId);
  if (!dept) throw new HttpError(422, 'REFERENCE', 'Department does not exist');
  if (!dept.is_active) throw new HttpError(422, 'INACTIVE', 'That department is inactive');
  const bytes = Buffer.from(input.contentBase64, 'base64');
  const sheets = await readUpload(input.filename, bytes);
  const sheet = pickSheet(sheets, input.sheetName);
  const headers = sheet.rows[0] ?? [];
  if (headers.every(h => !h)) throw new HttpError(422, 'NO_HEADINGS', 'The first row must contain column headings');
  const sig = headerSignature(headers);
  const saved = (await store.list('import_mappings')).find(m => m.kind === 'FACULTY' && m.signature === sig && Number(m.dept_id) === input.deptId);
  const mapping = saved ? (saved.mapping as { columns: Record<string, string> }) : suggestFacultyMapping(headers).mapping;
  const preview = await computePreview(store, input.deptId, headers, sheet.rows, mapping);
  const batch = await store.transaction(async StoreTx => {
    const row = await StoreTx.insert('import_batches', { kind: 'FACULTY', dept_id: input.deptId, filename: input.filename.slice(0, 200), uploaded_by: actor.id,
      content_sha256: sha(bytes), status: 'PREVIEW', sheet_name: sheet.name, headers, rows: sheet.rows, mapping, preview, applied_at: null });
    await audit(StoreTx, actor.id, 'FACULTY_LIST_UPLOADED', 'import_batches', row.id, { filename: input.filename, rows: sheet.rows.length - 1 });
    return row;
  });
  return { ...viewOf(batch), sheets: sheets.map(s => s.name), used_saved_mapping: !!saved };
}

export async function getFacultyUpload(store: Store, actor: PublicUser, id: number) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'FACULTY') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  return viewOf(batch);
}

export async function setFacultyMapping(store: Store, actor: PublicUser, id: number, input: { columns: Record<string, string>; save_template?: boolean }) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'FACULTY') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  if (batch.status !== 'PREVIEW') throw new HttpError(409, 'NOT_EDITABLE', 'This upload is already applied or cancelled');
  const mapping = { columns: input.columns };
  const headers = batch.headers as string[];
  const problems = validateFacultyMapping(mapping, headers);
  if (problems.length) throw new HttpError(422, 'BAD_MAPPING', problems.join('; '));
  const preview = await computePreview(store, Number(batch.dept_id), headers, batch.rows as string[][], mapping);
  return store.transaction(async StoreTx => {
    const row = await StoreTx.update('import_batches', id, { mapping, preview });
    if (input.save_template) {
      const sig = headerSignature(headers);
      const existing = (await StoreTx.list('import_mappings')).find(m => m.kind === 'FACULTY' && m.signature === sig && Number(m.dept_id) === Number(batch.dept_id));
      if (existing) await StoreTx.update('import_mappings', existing.id, { mapping });
      else await StoreTx.insert('import_mappings', { kind: 'FACULTY', dept_id: Number(batch.dept_id), signature: sig, mapping });
    }
    await audit(StoreTx, actor.id, 'FACULTY_MAPPING_SET', 'import_batches', id, { counts: preview.counts });
    return viewOf(row);
  }).catch(e => { throw toHttp(e); });
}

/** Applies each good row in its own transaction so conflicts do not discard unrelated faculty rows. */
export async function applyFacultyUpload(store: Store, actor: PublicUser, id: number, input: { create_new: boolean; change_ids: number[] }) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'FACULTY') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  if (batch.status !== 'PREVIEW') throw new HttpError(409, 'ALREADY_APPLIED', 'This upload was already applied');
  const deptId = Number(batch.dept_id);
  const fresh = buildFacultyPreview((batch.rows as string[][]).slice(1), batch.mapping as { columns: Record<string, string> }, await lookupFor(store, deptId));
  const previewed = (batch.preview as FacultyPreview).changed;
  const selectedIds = new Set(input.change_ids);
  const unknown = input.change_ids.filter(x => !fresh.changed.some(c => c.existing_id === x));
  if (unknown.length) throw new HttpError(409, 'CHANGE_NOT_CURRENT', 'Some selected changes are no longer current; preview again');
  const chosen = fresh.changed.filter(c => selectedIds.has(c.existing_id));
  for (const c of chosen) {
    const was = previewed.find(p => p.existing_id === c.existing_id);
    if (!was || was.existing_version !== c.existing_version) throw new HttpError(409, 'CONFLICT', `${c.name} changed after the preview; preview again before approving`);
  }

  const candidates = [
    ...(input.create_new ? fresh.new.map(row => ({ ...row, existing_id: null as number | null, existing_version: null as number | null })) : []),
    ...chosen.map(row => ({ ...row, existing_id: row.existing_id as number | null, existing_version: row.existing_version as number | null })),
  ];
  const createdRows: number[] = [];
  const updatedRows: number[] = [];
  const rowErrors: Array<{ row: number; name: string; message: string }> = [];
  let loginsCreated = 0;
  for (const candidate of candidates) {
    try {
      const result = await store.transaction(async StoreTx => {
        const current = candidate.existing_id == null ? null : await StoreTx.get('faculty_profiles', candidate.existing_id);
        if (candidate.existing_id != null && (!current || Number(current.version) !== candidate.existing_version)) {
          throw new HttpError(409, 'CONFLICT', 'Faculty profile changed after the preview; preview again');
        }
        const profiles = (await StoreTx.list('faculty_profiles')).filter(p => Number(p.id) !== candidate.existing_id);
        if (profiles.some(p => String(p.staff_code ?? '').toUpperCase() === candidate.values.staff_code.toUpperCase())) {
          throw new HttpError(409, 'DUPLICATE_STAFF_CODE', 'Staff code is already assigned to another faculty profile');
        }
        if (profiles.some(p => String(p.email ?? '').toLowerCase() === candidate.values.email)) {
          throw new HttpError(409, 'DUPLICATE_EMAIL', 'Email is already assigned to another faculty profile');
        }

        let user = current?.user_id == null ? null : await StoreTx.get('users', Number(current.user_id));
        if (user && (user.role !== 'FACULTY' || Number(user.department_id) !== deptId)) {
          throw new HttpError(409, 'INVALID_LINK', 'Existing login is not a faculty account in this department');
        }
        const users = await StoreTx.list('users');
        const emailUser = users.find(u => String(u.username).toLowerCase() === candidate.values.email);
        if (emailUser && (emailUser.role !== 'FACULTY' || Number(emailUser.department_id) !== deptId)) {
          throw new HttpError(409, 'DUPLICATE_EMAIL', 'Email is already used by another login account');
        }
        if (user && emailUser && Number(user.id) !== Number(emailUser.id)) {
          throw new HttpError(409, 'DUPLICATE_EMAIL', 'Email is already used by another login account');
        }
        user = user ?? emailUser ?? null;
        if (user && (await StoreTx.list('faculty_profiles')).some(p => Number(p.user_id) === Number(user!.id) && Number(p.id) !== candidate.existing_id)) {
          throw new HttpError(409, 'INVALID_LINK', 'Login is already linked to another faculty profile');
        }

        let createdLogin = false;
        if (!user) {
          user = await provisionFacultyLogin(StoreTx, actor, {
            email: candidate.values.email, display_name: candidate.values.name, department_id: deptId,
          });
          createdLogin = true;
        } else if (String(user.username).toLowerCase() !== candidate.values.email || user.display_name !== candidate.values.name) {
          const userId = Number(user.id);
          await StoreTx.update('users', userId, { username: candidate.values.email, display_name: candidate.values.name });
          user = await StoreTx.get('users', userId) as Row;
        }

        const values = {
          dept_id: deptId, name: candidate.values.name, short_name: candidate.values.short_name,
          staff_code: candidate.values.staff_code, designation_id: candidate.values.designation_id,
          email: candidate.values.email, user_id: Number(user.id), is_active: true,
        };
        if (current) {
          await StoreTx.update('faculty_profiles', current.id, values, candidate.existing_version ?? undefined);
          await audit(StoreTx, actor.id, 'FACULTY_IMPORTED_UPDATED', 'faculty_profiles', current.id, { staff_code: candidate.values.staff_code });
          return { createdLogin, action: 'updated' as const };
        } else {
          const profile = await StoreTx.insert('faculty_profiles', values);
          await audit(StoreTx, actor.id, 'FACULTY_IMPORTED_CREATED', 'faculty_profiles', profile.id, { staff_code: candidate.values.staff_code });
          return { createdLogin, action: 'created' as const };
        }
      });
      if (result.createdLogin) loginsCreated++;
      if (result.action === 'created') createdRows.push(candidate.row);
      else updatedRows.push(candidate.row);
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Row could not be saved due to a storage error';
      rowErrors.push({ row: candidate.row, name: candidate.name, message });
    }
  }

  await store.transaction(async StoreTx => {
    const currentBatch = await StoreTx.get('import_batches', id);
    if (!currentBatch || currentBatch.status !== 'PREVIEW') throw new HttpError(409, 'ALREADY_APPLIED', 'This upload was already applied');
    await StoreTx.update('import_batches', id, { status: 'APPLIED', applied_at: new Date().toISOString() });
    await audit(StoreTx, actor.id, 'FACULTY_LIST_APPLIED', 'import_batches', id, {
      created: createdRows.length, updated: updatedRows.length, logins_created: loginsCreated,
      problems_skipped: fresh.problems.length, row_errors: rowErrors.length,
    });
  }).catch(e => { throw toHttp(e); });

  return {
    created: createdRows.length, updated: updatedRows.length, logins_created: loginsCreated,
    problems_skipped: fresh.problems.length, not_in_file_untouched: fresh.not_in_file.length,
    row_errors: rowErrors,
    note: 'Imported faculty accounts have a secure unrevealed credential. A coordinator must reset each account before its first sign-in.',
  };
}
