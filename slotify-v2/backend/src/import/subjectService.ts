import crypto from 'node:crypto';
import { Store, Row } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, forbidden } from '../http/errors.js';
import { toHttp } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { readUpload, Sheet } from './read.js';
import { headerSignature } from './mapping.js';
import { suggestSubjectMapping, validateSubjectMapping, buildSubjectPreview, SubjectPreview, SubjectValues } from './subjects.js';

const adminOnly = (u: PublicUser) => { if (u.role !== 'ADMIN') throw forbidden('Only the coordinator imports the subject list'); };
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const emptyPreview = (): SubjectPreview => ({ new: [], changed: [], same: [], problems: [], not_in_file: [], counts: { new: 0, changed: 0, same: 0, problems: 0 } });

async function lookupFor(store: Store, deptId: number) {
  return (await store.list('subjects')).filter(s => Number(s.dept_id) === deptId && s.is_active !== false).map(s => ({
    id: Number(s.id), version: Number(s.version), course_code: String(s.course_code), course_name: String(s.course_name),
    short_name: s.short_name ?? null, category: s.category ?? null, credits: s.credits == null ? null : Number(s.credits) }));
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
  const mapping = batch.mapping as { columns: Record<string, string> };
  const sugg = suggestSubjectMapping(headers);
  return {
    id: Number(batch.id), kind: 'SUBJECTS', filename: batch.filename, status: batch.status, dept_id: Number(batch.dept_id),
    sheet_name: batch.sheet_name, headers, rows_count: (batch.rows as string[][]).length, mapping,
    unrecognized_columns: headers.filter((h, i) => h.trim() && !mapping.columns[String(i)]),
    missing_required: sugg.missingRequired.filter(f => !Object.values(mapping.columns).includes(f)),
    preview: batch.preview as SubjectPreview, applied_at: batch.applied_at ?? null,
  };
}

async function computePreview(store: Store, deptId: number, headers: string[], rows: string[][], mapping: { columns: Record<string, string> }) {
  if (validateSubjectMapping(mapping, headers).length) return emptyPreview();
  return buildSubjectPreview(rows.slice(1), mapping, await lookupFor(store, deptId));
}

export async function createSubjectUpload(store: Store, actor: PublicUser, input: { filename: string; contentBase64: string; sheetName?: string; deptId: number }) {
  adminOnly(actor);
  if (!(await store.get('departments', input.deptId))) throw new HttpError(422, 'REFERENCE', 'Department does not exist');
  const bytes = Buffer.from(input.contentBase64, 'base64');
  const sheets = await readUpload(input.filename, bytes);
  const sheet = pickSheet(sheets, input.sheetName);
  const headers = sheet.rows[0] ?? [];
  if (headers.every(h => !h)) throw new HttpError(422, 'NO_HEADINGS', 'The first row must contain column headings');
  const sig = headerSignature(headers);
  const saved = (await store.list('import_mappings')).find(m => m.kind === 'SUBJECTS' && m.signature === sig && Number(m.dept_id) === input.deptId);
  const mapping = saved ? (saved.mapping as { columns: Record<string, string> }) : suggestSubjectMapping(headers).mapping;
  const preview = await computePreview(store, input.deptId, headers, sheet.rows, mapping);
  const batch = await store.transaction(async StoreTx => {
    const row = await StoreTx.insert('import_batches', { kind: 'SUBJECTS', dept_id: input.deptId, filename: input.filename.slice(0, 200), uploaded_by: actor.id,
      content_sha256: sha(bytes), status: 'PREVIEW', sheet_name: sheet.name, headers, rows: sheet.rows, mapping, preview, applied_at: null });
    await audit(StoreTx, actor.id, 'SUBJECT_LIST_UPLOADED', 'import_batches', row.id, { filename: input.filename, rows: sheet.rows.length - 1 });
    return row;
  });
  return { ...viewOf(batch), sheets: sheets.map(s => s.name), used_saved_mapping: !!saved };
}

export async function getSubjectUpload(store: Store, actor: PublicUser, id: number) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'SUBJECTS') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  return viewOf(batch);
}

export async function setSubjectMapping(store: Store, actor: PublicUser, id: number, input: { columns: Record<string, string>; save_template?: boolean }) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'SUBJECTS') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  if (batch.status !== 'PREVIEW') throw new HttpError(409, 'NOT_EDITABLE', 'This upload is already applied or cancelled');
  const mapping = { columns: input.columns };
  const headers = batch.headers as string[];
  const problems = validateSubjectMapping(mapping, headers);
  if (problems.length) throw new HttpError(422, 'BAD_MAPPING', problems.join('; '));
  const preview = await computePreview(store, Number(batch.dept_id), headers, batch.rows as string[][], mapping);
  return store.transaction(async StoreTx => {
    const row = await StoreTx.update('import_batches', id, { mapping, preview });
    if (input.save_template) {
      const sig = headerSignature(headers);
      const existing = (await StoreTx.list('import_mappings')).find(m => m.kind === 'SUBJECTS' && m.signature === sig && Number(m.dept_id) === Number(batch.dept_id));
      if (existing) await StoreTx.update('import_mappings', existing.id, { mapping });
      else await StoreTx.insert('import_mappings', { kind: 'SUBJECTS', dept_id: Number(batch.dept_id), signature: sig, mapping });
    }
    await audit(StoreTx, actor.id, 'SUBJECT_MAPPING_SET', 'import_batches', id, { counts: preview.counts });
    return viewOf(row);
  }).catch(e => { throw toHttp(e); });
}

/**
 * Applies the approved subject catalogue. New subjects are added to the department. Changed subjects are
 * updated only if still at the previewed version. The catalogue is only the default: no curriculum line of
 * any year changes (each year keeps its own copy). Nothing is deleted.
 */
export async function applySubjectUpload(store: Store, actor: PublicUser, id: number, input: { create_new: boolean; change_ids: number[] }) {
  adminOnly(actor);
  return store.transaction(async StoreTx => {
    const batch = await StoreTx.get('import_batches', id);
    if (!batch || batch.kind !== 'SUBJECTS') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
    if (batch.status !== 'PREVIEW') throw new HttpError(409, 'ALREADY_APPLIED', 'This upload was already applied');
    const deptId = Number(batch.dept_id);
    const fresh = buildSubjectPreview((batch.rows as string[][]).slice(1), batch.mapping as { columns: Record<string, string> }, await lookupFor(store, deptId));
    const unknown = input.change_ids.filter(x => !fresh.changed.some(c => c.existing_id === x));
    if (unknown.length) throw new HttpError(409, 'CHANGE_NOT_CURRENT', 'Some selected changes are no longer current; preview again');
    const previewed = (batch.preview as SubjectPreview).changed;
    const chosen = fresh.changed.filter(c => input.change_ids.includes(c.existing_id));
    for (const c of chosen) {
      const was = previewed.find(p => p.existing_id === c.existing_id);
      if (!was || was.existing_version !== c.existing_version) throw new HttpError(409, 'CONFLICT', `${c.code} changed after the preview; preview again before approving`);
    }
    let created = 0;
    if (input.create_new) {
      for (const n of fresh.new) {
        const v: SubjectValues = n.values;
        await StoreTx.insert('subjects', { dept_id: deptId, course_code: v.course_code, course_name: v.course_name, short_name: v.short_name,
          category: v.category, credits: v.credits, is_active: true });
        created++;
      }
    }
    for (const c of chosen) await StoreTx.update('subjects', c.existing_id, { ...c.values }, c.existing_version);
    await StoreTx.update('import_batches', id, { status: 'APPLIED', applied_at: new Date().toISOString() });
    await audit(StoreTx, actor.id, 'SUBJECT_LIST_APPLIED', 'import_batches', id, { created, updated: chosen.length });
    return { created, updated: chosen.length, problems_skipped: fresh.problems.length, not_in_file_untouched: fresh.not_in_file.length,
      curriculum_lines_changed: 0 };
  }).catch(e => { throw toHttp(e); });
}
