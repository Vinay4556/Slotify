import crypto from 'node:crypto';
import { Store, Row } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, forbidden } from '../http/errors.js';
import { toHttp } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { readUpload, Sheet } from './read.js';
import { suggestRoomMapping, validateMapping, headerSignature, Mapping } from './mapping.js';
import { buildRoomPreview, RoomLookup, RoomPreview, RoomValues } from './rooms.js';
import { readTimetable, suggestHomeRoom } from './timetable.js';
import { assignDivisionRoom } from '../rooms/service.js';

const adminOnly = (actor: PublicUser) => {
  if (actor.role !== 'ADMIN') throw forbidden('Only the coordinator can import files');
};

async function lookupFor(store: Store): Promise<RoomLookup> {
  return {
    roomTypes: (await store.list('room_types')).map(t => ({ id: Number(t.id), type_code: t.type_code, type_name: t.type_name,
      supports_practical: !!t.supports_practical, is_active: !!t.is_active })),
    departments: (await store.list('departments')).map(d => ({ id: Number(d.id), code: d.code, name: d.name, is_active: !!d.is_active })),
    rooms: (await store.list('rooms')).map(r => ({ id: Number(r.id), version: Number(r.version), room_code: r.room_code,
      room_name: r.room_name ?? null, room_type_id: Number(r.room_type_id), capacity: r.capacity == null ? null : Number(r.capacity),
      batch_capacity: r.batch_capacity == null ? null : Number(r.batch_capacity), location: r.location ?? null,
      owner_dept_id: r.owner_dept_id == null ? null : Number(r.owner_dept_id), equipment: r.equipment ?? null,
      practical_approved: !!r.practical_approved, is_active: !!r.is_active })),
  };
}

const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

function viewOf(batch: Row) {
  const headers = batch.headers as string[];
  const mapping = batch.mapping as Mapping;
  const sugg = suggestRoomMapping(headers);
  return {
    id: Number(batch.id),
    filename: batch.filename,
    status: batch.status,
    sheet_name: batch.sheet_name,
    headers,
    rows_count: (batch.rows as string[][]).length,
    mapping,
    unrecognized_columns: headers.filter((h, i) => h.trim() && !mapping.columns[String(i)]),
    missing_required: sugg.missingRequired.filter(f => !Object.values(mapping.columns).includes(f)),
    preview: batch.preview as RoomPreview,
    applied_at: batch.applied_at ?? null,
  };
}

function pickSheet(sheets: Sheet[], sheetName?: string): Sheet {
  if (sheetName) {
    const s = sheets.find(x => x.name === sheetName);
    if (!s) throw new HttpError(422, 'NO_SHEET', `The file has no sheet called "${sheetName}"`);
    return s;
  }
  return sheets[0];
}

async function computePreview(store: Store, headers: string[], rows: string[][], mapping: Mapping): Promise<RoomPreview> {
  const problems = validateMapping(mapping, headers);
  if (problems.length) throw new HttpError(422, 'BAD_MAPPING', problems.join('; '));
  return buildRoomPreview(headers, rows.slice(1), mapping, await lookupFor(store));
}

export async function createRoomUpload(store: Store, actor: PublicUser, input: { filename: string; contentBase64: string; sheetName?: string; deptId?: number | null }) {
  adminOnly(actor);
  const bytes = Buffer.from(input.contentBase64, 'base64');
  const sheets = await readUpload(input.filename, bytes);
  const sheet = pickSheet(sheets, input.sheetName);
  const headers = sheet.rows[0] ?? [];
  if (headers.every(h => !h)) throw new HttpError(422, 'NO_HEADINGS', 'The first row must contain column headings');
  const sig = headerSignature(headers);
  const saved = (await store.list('import_mappings')).find(m => m.kind === 'ROOMS' && m.signature === sig && (m.dept_id ?? null) === (input.deptId ?? null));
  const suggested = suggestRoomMapping(headers);
  const mapping: Mapping = saved ? (saved.mapping as Mapping) : suggested.mapping;
  const preview = validateMapping(mapping, headers).length ? emptyPreview() : await computePreview(store, headers, sheet.rows, mapping);
  const batch = await store.transaction(async StoreTx => {
    const row = await StoreTx.insert('import_batches', {
      kind: 'ROOMS', dept_id: input.deptId ?? null, filename: input.filename.slice(0, 200), uploaded_by: actor.id, content_sha256: sha(bytes),
      status: 'PREVIEW', sheet_name: sheet.name, headers, rows: sheet.rows, mapping, preview, applied_at: null,
    });
    await audit(StoreTx, actor.id, 'IMPORT_UPLOADED', 'import_batches', row.id, { filename: input.filename, rows: sheet.rows.length - 1 });
    return row;
  });
  return { ...viewOf(batch), sheets: sheets.map(s => s.name), used_saved_mapping: !!saved };
}

function emptyPreview(): RoomPreview {
  return { new: [], changed: [], unchanged: [], problems: [], not_in_file: [], counts: { new: 0, changed: 0, unchanged: 0, problems: 0 } };
}

export async function getUpload(store: Store, actor: PublicUser, id: number) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'ROOMS') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  return viewOf(batch);
}

export async function setMapping(store: Store, actor: PublicUser, id: number, input: { columns: Record<string, string>; save_template?: boolean }) {
  adminOnly(actor);
  const batch = await store.get('import_batches', id);
  if (!batch || batch.kind !== 'ROOMS') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
  if (batch.status !== 'PREVIEW') throw new HttpError(409, 'NOT_EDITABLE', 'This upload is already applied or cancelled');
  const mapping: Mapping = { columns: input.columns as Mapping['columns'] };
  const headers = batch.headers as string[];
  const rows = batch.rows as string[][];
  const preview = await computePreview(store, headers, rows, mapping);
  return store.transaction(async StoreTx => {
    const row = await StoreTx.update('import_batches', id, { mapping, preview });
    if (input.save_template) {
      const sig = headerSignature(headers);
      const deptId = (batch.dept_id ?? null) as number | null;
      const existing = (await StoreTx.list('import_mappings')).find(m => m.kind === 'ROOMS' && m.signature === sig && (m.dept_id ?? null) === deptId);
      if (existing) await StoreTx.update('import_mappings', existing.id, { mapping });
      else await StoreTx.insert('import_mappings', { kind: 'ROOMS', dept_id: deptId, signature: sig, mapping });
      await audit(StoreTx, actor.id, 'IMPORT_MAPPING_SAVED', 'import_mappings', sig.slice(0, 60), null);
    }
    await audit(StoreTx, actor.id, 'IMPORT_MAPPING_SET', 'import_batches', id, { counts: preview.counts });
    return viewOf(row);
  }).catch(e => { throw toHttp(e); });
}

/**
 * Applies what the admin approved. Re-checks everything against the database at this moment:
 * any change whose room was edited since the preview is refused (nothing is saved).
 * New rooms are created; problem rows are never applied; rooms not in the file are never removed.
 */
export async function applyRoomUpload(store: Store, actor: PublicUser, id: number, input: { create_new: boolean; change_ids: number[] }) {
  adminOnly(actor);
  return store.transaction(async StoreTx => {
    const batch = await StoreTx.get('import_batches', id);
    if (!batch || batch.kind !== 'ROOMS') throw new HttpError(404, 'NOT_FOUND', 'Upload not found');
    if (batch.status !== 'PREVIEW') throw new HttpError(409, 'ALREADY_APPLIED', 'This upload was already applied');
    const lookup = await lookupFor(store);
    const fresh = await buildRoomPreview(batch.headers as string[], (batch.rows as string[][]).slice(1), batch.mapping as Mapping, lookup);

    // Changed rooms selected by the admin must still be at the version the preview showed.
    const chosen = fresh.changed.filter(c => input.change_ids.includes(c.existing_id!));
    const unknownIds = input.change_ids.filter(x => !fresh.changed.some(c => c.existing_id === x));
    if (unknownIds.length) throw new HttpError(409, 'CHANGE_NOT_CURRENT', 'Some selected changes are no longer current; preview again');
    const previewed = (batch.preview as RoomPreview).changed;
    for (const c of chosen) {
      const was = previewed.find(p => p.existing_id === c.existing_id);
      if (!was || was.existing_version !== c.existing_version) {
        throw new HttpError(409, 'CONFLICT', `Room ${c.code} changed after the preview; preview again before approving`);
      }
    }

    let created = 0;
    if (input.create_new) {
      for (const n of fresh.new) {
        const v = n.values as RoomValues;
        await StoreTx.insert('rooms', { room_code: v.room_code, room_name: v.room_name, room_type_id: v.room_type_id, capacity: v.capacity,
          batch_capacity: v.batch_capacity, location: v.location, owner_dept_id: v.owner_dept_id, equipment: v.equipment,
          practical_approved: v.practical_approved, is_active: true });
        created++;
      }
    }
    let updated = 0;
    for (const c of chosen) {
      const v = c.values as RoomValues;
      await StoreTx.update('rooms', c.existing_id!, { ...v }, c.existing_version);
      updated++;
    }
    await StoreTx.update('import_batches', id, { status: 'APPLIED', applied_at: new Date().toISOString() });
    await audit(StoreTx, actor.id, 'IMPORT_APPLIED', 'import_batches', id, { created, updated, problems_skipped: fresh.problems.length });
    return { created, updated, problems_skipped: fresh.problems.length, not_in_file_untouched: fresh.not_in_file.length };
  }).catch(e => { throw toHttp(e); });
}

export async function listTemplates(store: Store, actor: PublicUser) {
  adminOnly(actor);
  return (await store.list('import_mappings')).map(m => ({ id: Number(m.id), kind: m.kind, dept_id: m.dept_id ?? null, signature: m.signature, mapping: m.mapping }));
}

// ---------- Timetable sheets: home-room suggestions only ----------
export async function suggestTimetableHomeRooms(store: Store, actor: PublicUser, input: {
  term_id: number; semester_id: number; filename: string; contentBase64: string;
}) {
  adminOnly(actor);
  const sheets = await readUpload(input.filename, Buffer.from(input.contentBase64, 'base64'));
  const reading = readTimetable(sheets[0].rows);
  const rooms = await store.list('rooms');
  const sections = (await store.list('sections')).filter(s => Number(s.term_id) === input.term_id && Number(s.semester_id) === input.semester_id);
  const { suggestion, unmatched_mentions } = suggestHomeRoom(reading, { rooms: rooms.map(r => ({ id: Number(r.id), room_code: r.room_code, room_name: r.room_name ?? null })) });
  const section = sections.find(s => reading.division && String(s.section_name).toUpperCase() === reading.division);
  return {
    guide_only: true,
    reading: { semester_no: reading.semester_no, division: reading.division, lecture_hall: reading.lecture_hall },
    suggestion: {
      ...suggestion,
      section_id: section ? Number(section.id) : null,
      problem: !section ? `Division ${reading.division ?? '?'} does not exist in this semester and term yet` : suggestion.room_id == null ? 'Lecture hall not matched to a room' : null,
    },
    unmatched_room_mentions: unmatched_mentions,
  };
}

/** Confirms home rooms chosen by the admin. Goes through the normal dated-room rules. */
export async function confirmTimetableHomeRooms(store: Store, actor: PublicUser, input: {
  term_id: number; accepted: Array<{ section_id: number; room_id: number }>;
}) {
  adminOnly(actor);
  const term = await store.get('terms', input.term_id);
  if (!term) throw new HttpError(404, 'NOT_FOUND', 'Term not found');
  const results: Array<{ section_id: number; ok: boolean; message?: string }> = [];
  for (const a of input.accepted) {
    try {
      await assignDivisionRoom(store, actor, { section_id: a.section_id, room_id: a.room_id, purpose: 'HOME_ROOM',
        effective_from: String(term.start_date).slice(0, 10), effective_to: null, reason: 'Confirmed from timetable sheet' });
      results.push({ section_id: a.section_id, ok: true });
    } catch (e: any) {
      results.push({ section_id: a.section_id, ok: false, message: e.message ?? 'Could not save' });
    }
  }
  return { results };
}
