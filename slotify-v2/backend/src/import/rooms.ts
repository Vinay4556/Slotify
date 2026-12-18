/**
 * Room import: turns a mapped sheet into a preview (new, changed, unchanged, problems), and later
 * applies only what the admin approved. Pure preview logic; the database is read through `lookup`.
 *
 * Rules: an existing room is never overwritten silently (it appears as "changed" with old and new
 * values); rooms missing from the file are never deleted; unknown room types and departments are
 * problems, never created here; duplicate codes inside one file are problems.
 */
import { ROOM_FIELDS, RoomField, Mapping, norm } from './mapping.js';

export interface RoomLookup {
  roomTypes: Array<{ id: number; type_code: string; type_name: string; supports_practical: boolean; is_active: boolean }>;
  departments: Array<{ id: number; code: string; name: string; is_active: boolean }>;
  rooms: Array<{ id: number; version: number; room_code: string; room_name: string | null; room_type_id: number;
    capacity: number | null; batch_capacity: number | null; location: string | null; owner_dept_id: number | null;
    equipment: string[] | null; practical_approved: boolean; is_active: boolean }>;
}

export interface RoomValues {
  room_code: string; room_name: string | null; room_type_id: number; capacity: number | null;
  batch_capacity: number | null; location: string | null; owner_dept_id: number | null;
  equipment: string[] | null; practical_approved: boolean;
}

export interface PreviewRow {
  row: number;                 // sheet row number, 1-based, counting the heading as row 1
  code: string;
  action: 'NEW' | 'CHANGED' | 'UNCHANGED';
  values?: RoomValues;
  existing_id?: number;
  existing_version?: number;
  changes?: Array<{ field: string; from: unknown; to: unknown }>;
}
export interface PreviewProblem { row: number; code: string | null; message: string }

export interface RoomPreview {
  new: PreviewRow[];
  changed: PreviewRow[];
  unchanged: PreviewRow[];
  problems: PreviewProblem[];
  not_in_file: Array<{ id: number; room_code: string }>;
  counts: { new: number; changed: number; unchanged: number; problems: number };
}

const truthy = new Set(['yes', 'y', 'true', '1', 'approved']);
const falsy = new Set(['no', 'n', 'false', '0', '']);

export function buildRoomPreview(headers: string[], dataRows: string[][], mapping: Mapping, lookup: RoomLookup): RoomPreview {
  const colOf = (field: RoomField) => Object.entries(mapping.columns).find(([, f]) => f === field)?.[0];
  const get = (r: string[], field: RoomField): string => {
    const c = colOf(field);
    return c == null ? '' : (r[Number(c)] ?? '').trim();
  };
  const typeBy = (text: string) => {
    const key = norm(text);
    return lookup.roomTypes.find(t => norm(t.type_code) === key || norm(t.type_name) === key);
  };
  const deptBy = (text: string) => {
    const key = norm(text);
    return lookup.departments.find(d => norm(d.code) === key || norm(d.name) === key);
  };

  const out: RoomPreview = { new: [], changed: [], unchanged: [], problems: [], not_in_file: [], counts: { new: 0, changed: 0, unchanged: 0, problems: 0 } };
  const seenCodes = new Map<string, number>();
  const fileCodes = new Set<string>();

  dataRows.forEach((r, i) => {
    const row = i + 2;
    const code = get(r, 'room_code').toUpperCase();
    if (!code) { out.problems.push({ row, code: null, message: 'Room code is empty' }); return; }
    if (seenCodes.has(code)) { out.problems.push({ row, code, message: `Room ${code} is listed twice (also on row ${seenCodes.get(code)})` }); return; }
    seenCodes.set(code, row);
    fileCodes.add(code);

    const typeText = get(r, 'room_type');
    const type = typeBy(typeText);
    if (!type) { out.problems.push({ row, code, message: typeText ? `Room type "${typeText}" is not set up; add it first` : 'Room type is empty' }); return; }
    if (!type.is_active) { out.problems.push({ row, code, message: `Room type ${type.type_code} is inactive` }); return; }

    const capText = get(r, 'capacity');
    const batchText = get(r, 'batch_capacity');
    const capacity = capText === '' ? null : Number(capText);
    const batch_capacity = batchText === '' ? null : Number(batchText);
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 0)) { out.problems.push({ row, code, message: `Capacity "${capText}" is not a whole number` }); return; }
    if (batch_capacity !== null && (!Number.isInteger(batch_capacity) || batch_capacity < 1)) { out.problems.push({ row, code, message: `Batch capacity "${batchText}" is not a whole number of at least 1` }); return; }

    const deptText = get(r, 'owner_dept');
    let owner_dept_id: number | null = null;
    if (deptText) {
      const d = deptBy(deptText);
      if (!d || !d.is_active) { out.problems.push({ row, code, message: `Department "${deptText}" is not set up or is inactive` }); return; }
      owner_dept_id = d.id;
    }

    const pracText = get(r, 'practical_approved').toLowerCase();
    if (!truthy.has(pracText) && !falsy.has(pracText)) { out.problems.push({ row, code, message: `Practical approval "${pracText}" should be yes or no` }); return; }
    const practical_approved = truthy.has(pracText);
    if (practical_approved && !type.supports_practical) { out.problems.push({ row, code, message: `Room type ${type.type_code} cannot be approved for practicals` }); return; }

    const eq = get(r, 'equipment');
    const values: RoomValues = {
      room_code: code,
      room_name: get(r, 'room_name') || null,
      room_type_id: type.id,
      capacity,
      batch_capacity,
      location: get(r, 'location') || null,
      owner_dept_id,
      equipment: eq ? eq.split(';').map(x => x.trim()).filter(Boolean) : null,
      practical_approved,
    };

    const existing = lookup.rooms.find(x => x.room_code === code);
    if (!existing) {
      out.new.push({ row, code, action: 'NEW', values });
      return;
    }
    const changes = diff(existing, values);
    if (changes.length === 0) out.unchanged.push({ row, code, action: 'UNCHANGED', values, existing_id: existing.id, existing_version: existing.version });
    else out.changed.push({ row, code, action: 'CHANGED', values, existing_id: existing.id, existing_version: existing.version, changes });
  });

  out.not_in_file = lookup.rooms.filter(r => !fileCodes.has(r.room_code)).map(r => ({ id: r.id, room_code: r.room_code }));
  out.counts = { new: out.new.length, changed: out.changed.length, unchanged: out.unchanged.length, problems: out.problems.length };
  void headers;
  return out;
}

const FIELDS: Array<keyof RoomValues> = ['room_name', 'room_type_id', 'capacity', 'batch_capacity', 'location', 'owner_dept_id', 'equipment', 'practical_approved'];
function diff(existing: RoomLookup['rooms'][number], next: RoomValues): Array<{ field: string; from: unknown; to: unknown }> {
  const out: Array<{ field: string; from: unknown; to: unknown }> = [];
  for (const f of FIELDS) {
    const a = JSON.stringify((existing as unknown as Record<string, unknown>)[f] ?? null);
    const b = JSON.stringify(next[f] ?? null);
    if (a !== b) out.push({ field: f, from: (existing as unknown as Record<string, unknown>)[f] ?? null, to: next[f] ?? null });
  }
  return out;
}

/** Field names a reviewer sees, in the order they appear on the preview. */
export const ROOM_PREVIEW_FIELDS = ROOM_FIELDS;
