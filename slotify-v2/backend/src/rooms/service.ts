import { Store, Row, StoreTx } from '../index.js';
import { referenceLabels } from '../store/references.js';
import { audit } from '../audit/audit.js';
import { HttpError, notFound } from '../http/errors.js';
import { toHttp } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { listSections, deptOfSemester } from '../academic/structure.js';
import { DAYS, toMinutes } from '../academic/timePolicy.js';
import { fitRoom, rankRooms, RoomFacts, Requirement, AvailabilityFact, OutageFact } from './fit.js';

const check = (ok: boolean, msg: string) => { if (!ok) throw new HttpError(422, 'VALIDATION', msg); };
const isoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const scoped = (u: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(u.role);
const timeOk = (t: string) => /^\d{2}:\d{2}$/.test(t) && toMinutes(t) >= 0;

// ---------- Room types ----------
export const listRoomTypes = (store: Store) => store.list('room_types');

export async function createRoomType(store: Store, actor: PublicUser, input: {
  type_code: string; type_name: string; supports_practical?: boolean;
}): Promise<Row> {
  const code = input.type_code.trim().toUpperCase();
  check(/^[A-Z0-9_]{2,30}$/.test(code), 'Type code: capital letters, digits or underscore');
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.insert('room_types', { type_code: code, type_name: input.type_name.trim(),
        supports_practical: input.supports_practical ?? false, is_active: true });
      await audit(StoreTx, actor.id, 'ROOM_TYPE_CREATED', 'room_types', row.id, { type_code: code });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function updateRoomType(store: Store, actor: PublicUser, id: number, patch: {
  type_name?: string; supports_practical?: boolean; is_active?: boolean;
}): Promise<Row> {
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.update('room_types', id, patch);
      await audit(StoreTx, actor.id, 'ROOM_TYPE_UPDATED', 'room_types', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}
export async function deleteRoomType(store: Store, actor: PublicUser, id: number): Promise<void> {
  try {
    await store.transaction(async StoreTx => {
      const type = await StoreTx.get('room_types', id);
      if (!type) throw notFound();
      const references = await referenceLabels(StoreTx, 'room_types', id);
      if (references.length) throw new HttpError(409, 'IN_USE', `Cannot delete ${type.type_name}; used by ${references.join(', ')}. Deactivate it instead.`);
      await audit(StoreTx, actor.id, 'ROOM_TYPE_DELETED', 'room_types', id, { type_code: type.type_code });
      await StoreTx.remove('room_types', id);
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Rooms ----------
/**
 * Access to one room. Admins: all rooms. Department users: only rooms owned by their own department.
 * Shared rooms (no owner) are changed by the coordinator only; department users may read them.
 */
export function roomReadable(actor: PublicUser, room: Row): boolean {
  if (!scoped(actor)) return true;
  return room.owner_dept_id == null || Number(room.owner_dept_id) === actor.department_id;
}
export function roomWritable(actor: PublicUser, room: Row): boolean {
  if (!scoped(actor)) return true;
  return room.owner_dept_id != null && Number(room.owner_dept_id) === actor.department_id;
}
async function requireWritableRoom(store: Store | StoreTx, actor: PublicUser, roomId: number): Promise<Row> {
  const room = await store.get('rooms', roomId);
  if (!room) throw notFound();
  if (!roomReadable(actor, room)) throw notFound();
  if (!roomWritable(actor, room)) throw new HttpError(403, 'FORBIDDEN', 'Only the coordinator can change shared rooms, or rooms of another department');
  return room;
}

/** Rooms are shared unless an owning department is set. Scoped users see shared rooms and their own. */
export async function listRooms(store: Store, actor: PublicUser): Promise<Row[]> {
  return (await store.list('rooms')).filter(r => roomReadable(actor, r))
    .sort((a, b) => String(a.room_code).localeCompare(String(b.room_code)));
}

function cleanEquipment(v: unknown): string[] | null {
  if (v == null) return null;
  check(Array.isArray(v) && v.every(x => typeof x === 'string' && x.trim().length > 0 && x.length <= 80),
    'Equipment must be a list of short descriptions');
  return (v as string[]).map(x => x.trim());
}

export async function createRoom(store: Store, actor: PublicUser, input: {
  room_code: string; room_name?: string | null; room_type_id: number; capacity?: number | null; batch_capacity?: number | null;
  equipment?: string[] | null; location?: string | null; owner_dept_id?: number | null;
}): Promise<Row> {
  check(input.batch_capacity == null || (Number.isInteger(input.batch_capacity) && input.batch_capacity >= 1), 'Batch capacity must be a whole number of at least 1');
  const code = input.room_code.trim().toUpperCase();
  check(/^[A-Z0-9][A-Z0-9 ._-]{0,29}$/.test(code), 'Room code: letters, digits, space, dot, dash or underscore');
  check(input.capacity == null || (Number.isInteger(input.capacity) && input.capacity >= 0), 'Capacity must be a whole number');
  const equipment = cleanEquipment(input.equipment ?? null);
  try {
    return await store.transaction(async StoreTx => {
      const type = await StoreTx.get('room_types', input.room_type_id);
      if (!type) throw new HttpError(422, 'REFERENCE', 'Room type does not exist');
      if (!type.is_active) throw new HttpError(422, 'INACTIVE', 'That room type is inactive');
      if (input.owner_dept_id != null) {
        const dept = await StoreTx.get('departments', input.owner_dept_id);
        if (!dept) throw new HttpError(422, 'REFERENCE', 'Department does not exist');
        if (!dept.is_active) throw new HttpError(422, 'INACTIVE', 'That department is inactive');
      }
      const row = await StoreTx.insert('rooms', {
        room_code: code, room_name: input.room_name?.trim() || null, room_type_id: input.room_type_id,
        capacity: input.capacity ?? null, batch_capacity: input.batch_capacity ?? null, equipment, location: input.location?.trim() || null,
        owner_dept_id: input.owner_dept_id ?? null, practical_approved: false, is_active: true,
      });
      await audit(StoreTx, actor.id, 'ROOM_CREATED', 'rooms', row.id, { room_code: code });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function updateRoom(store: Store, actor: PublicUser, id: number, patch: {
  room_code?: string; room_name?: string | null; room_type_id?: number; capacity?: number | null; batch_capacity?: number | null; equipment?: string[] | null;
  location?: string | null; owner_dept_id?: number | null; practical_approved?: boolean; is_active?: boolean;
}): Promise<Row> {
  check(patch.capacity == null || (Number.isInteger(patch.capacity) && patch.capacity >= 0), 'Capacity must be a whole number');
  check(patch.batch_capacity == null || (Number.isInteger(patch.batch_capacity) && patch.batch_capacity >= 1), 'Batch capacity must be a whole number of at least 1');
  const roomCode = patch.room_code?.trim().toUpperCase();
  check(roomCode === undefined || /^[A-Z0-9][A-Z0-9 ._-]{0,29}$/.test(roomCode), 'Room code: letters, digits, space, dot, dash or underscore');
  const equipment = patch.equipment !== undefined ? cleanEquipment(patch.equipment) : undefined;
  try {
    return await store.transaction(async StoreTx => {
      const current = await requireWritableRoom(StoreTx, actor, id);
      if (patch.room_code !== undefined && roomCode !== String(current.room_code)) {
        const duplicate = (await StoreTx.list('rooms')).some(r => Number(r.id) !== id && String(r.room_code).toUpperCase() === roomCode);
        if (duplicate) throw new HttpError(409, 'DUPLICATE', `Room code ${roomCode} is already in use`);
      }
      if (scoped(actor) && patch.owner_dept_id !== undefined && patch.owner_dept_id !== actor.department_id) {
        throw new HttpError(403, 'FORBIDDEN', 'A department cannot give a room to another department');
      }
      if (patch.owner_dept_id != null && patch.owner_dept_id !== current.owner_dept_id) {
        const owner = await StoreTx.get('departments', patch.owner_dept_id);
        if (!owner) throw new HttpError(422, 'REFERENCE', 'Department does not exist');
        if (!owner.is_active) throw new HttpError(422, 'INACTIVE', 'That department is inactive');
      }
      const typeId = patch.room_type_id ?? Number(current.room_type_id);
      const type = await StoreTx.get('room_types', typeId);
      if (!type) throw new HttpError(422, 'REFERENCE', 'Room type does not exist');
      if (patch.room_type_id !== undefined && typeId !== Number(current.room_type_id) && !type.is_active) {
        throw new HttpError(422, 'INACTIVE', 'That room type is inactive');
      }
      if (patch.is_active === true && !type.is_active) throw new HttpError(422, 'INACTIVE', 'Activate the room type before activating this room');
      const approving = patch.practical_approved === true;
      if (approving && !type.supports_practical) {
        throw new HttpError(422, 'PRACTICAL_TYPE', `A ${type.type_code} room cannot be approved for practicals`);
      }
      const row = await StoreTx.update('rooms', id, {
        ...patch, ...(roomCode !== undefined ? { room_code: roomCode } : {}), ...(equipment !== undefined ? { equipment } : {}),
        ...(patch.room_name !== undefined ? { room_name: patch.room_name?.trim() || null } : {}),
        ...(patch.location !== undefined ? { location: patch.location?.trim() || null } : {}),
      });
      await audit(StoreTx, actor.id, 'ROOM_UPDATED', 'rooms', id, { ...patch, equipment: equipment ?? undefined } as Record<string, unknown>);
      return row;
    });
  } catch (e) { throw toHttp(e); }
}
export async function deleteRoom(store: Store, actor: PublicUser, id: number): Promise<void> {
  try {
    await store.transaction(async StoreTx => {
      const room = await requireWritableRoom(StoreTx, actor, id);
      const references = await referenceLabels(StoreTx, 'rooms', id);
      if (references.length) throw new HttpError(409, 'IN_USE', `Cannot delete ${room.room_code}; used by ${references.join(', ')}. Deactivate it instead.`);
      await audit(StoreTx, actor.id, 'ROOM_DELETED', 'rooms', id, { room_code: room.room_code });
      await StoreTx.remove('rooms', id);
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Availability windows (per room, per term) ----------
export async function listAvailability(store: Store, actor: PublicUser, roomId: number, termId: number): Promise<Row[]> {
  const room = await store.get('rooms', roomId);
  if (!room || !roomReadable(actor, room)) throw notFound();
  return (await store.list('room_availability')).filter(w => Number(w.room_id) === roomId && Number(w.term_id) === termId);
}

/**
 * Replaces all windows of a room for a term. The room's windows are stated explicitly; anything not
 * stated stays UNKNOWN (never assumed available). AVAILABLE and UNAVAILABLE windows must not overlap.
 */
export async function setAvailability(store: Store, actor: PublicUser, roomId: number, termId: number, windows: Array<{
  day_name: string; start_time: string; end_time: string; status: 'AVAILABLE' | 'UNAVAILABLE';
}>): Promise<Row[]> {
  for (const w of windows) {
    check(DAYS.includes(w.day_name as (typeof DAYS)[number]), `Unknown day ${w.day_name}`);
    check(timeOk(w.start_time) && timeOk(w.end_time) && toMinutes(w.start_time) < toMinutes(w.end_time),
      `Window ${w.day_name} ${w.start_time}-${w.end_time}: start must be before end (HH:MM)`);
  }
  // An unavailable window may sit inside an available one (a break). Two windows that partly overlap,
  // with different statuses, are ambiguous and refused.
  for (const a of windows) for (const b of windows) {
    if (a === b || a.day_name !== b.day_name || a.status === b.status) continue;
    const as = toMinutes(a.start_time), ae = toMinutes(a.end_time), bs = toMinutes(b.start_time), be = toMinutes(b.end_time);
    const overlap = as < be && bs < ae;
    const contains = (as <= bs && be <= ae) || (bs <= as && ae <= be);
    if (overlap && !contains) {
      throw new HttpError(422, 'WINDOW_CONFLICT', `${a.day_name}: an available and an unavailable window partly overlap; make one sit fully inside the other`);
    }
  }
  try {
    return await store.transaction(async StoreTx => {
      await requireWritableRoom(StoreTx, actor, roomId);
      if (!(await StoreTx.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
      for (const old of (await StoreTx.list('room_availability')).filter(w => Number(w.room_id) === roomId && Number(w.term_id) === termId)) {
        await StoreTx.remove('room_availability', old.id);
      }
      const rows: Row[] = [];
      for (const w of windows) {
        rows.push(await StoreTx.insert('room_availability', { room_id: roomId, term_id: termId, ...w }));
      }
      await audit(StoreTx, actor.id, 'ROOM_AVAILABILITY_SET', 'room_availability', roomId, { term_id: termId, count: rows.length });
      return rows;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Outages ----------
const asPeriod = (r: Row) => ({ effective_from: String(r.effective_from), effective_to: r.effective_to ? String(r.effective_to) : null });
const overlapsPeriod = (a: { effective_from: string; effective_to: string | null }, from: string, to: string | null) =>
  (!a.effective_to || a.effective_to >= from) && (!to || a.effective_from <= to);

export async function listOutages(store: Store, actor: PublicUser, roomId: number): Promise<Row[]> {
  const room = await store.get('rooms', roomId);
  if (!room || !roomReadable(actor, room)) throw notFound();
  return (await store.list('room_service_periods')).filter(o => Number(o.room_id) === roomId)
    .sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)));
}

export async function addOutage(store: Store, actor: PublicUser, input: {
  room_id: number; status: 'OUT_OF_SERVICE' | 'UNDER_MAINTENANCE' | 'RESERVED'; effective_from: string;
  effective_to?: string | null; reason: string;
}): Promise<Row> {
  check(isoDate(input.effective_from) && (!input.effective_to || isoDate(input.effective_to)), 'Dates must be YYYY-MM-DD');
  check(!input.effective_to || input.effective_to >= input.effective_from, 'End date cannot be before start date');
  check(input.reason.trim().length >= 3, 'Give a short reason');
  try {
    return await store.transaction(async StoreTx => {
      await requireWritableRoom(StoreTx, actor, input.room_id);
      const clash = (await StoreTx.list('room_service_periods')).find(o => Number(o.room_id) === input.room_id &&
        overlapsPeriod(asPeriod(o), input.effective_from, input.effective_to ?? null));
      if (clash) throw new HttpError(409, 'PERIOD_OVERLAP', `This room already has an outage in an overlapping period (${clash.effective_from} to ${clash.effective_to ?? 'open'})`);
      const row = await StoreTx.insert('room_service_periods', { ...input, effective_to: input.effective_to ?? null, reason: input.reason.trim() });
      await audit(StoreTx, actor.id, 'ROOM_OUTAGE_ADDED', 'room_service_periods', row.id, { room_id: input.room_id, status: input.status });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function updateOutage(store: Store, actor: PublicUser, id: number, patch: {
  effective_from?: string; effective_to?: string | null; reason?: string; status?: 'OUT_OF_SERVICE' | 'UNDER_MAINTENANCE' | 'RESERVED';
}): Promise<Row> {
  const current = await store.get('room_service_periods', id);
  if (!current) throw notFound();
  await requireWritableRoom(store, actor, Number(current.room_id));
  const from = patch.effective_from ?? String(current.effective_from);
  const to = patch.effective_to !== undefined ? patch.effective_to : (current.effective_to ? String(current.effective_to) : null);
  check(isoDate(from) && (!to || isoDate(to)), 'Dates must be YYYY-MM-DD');
  check(!to || to >= from, 'End date cannot be before start date');
  try {
    return await store.transaction(async StoreTx => {
      const clash = (await StoreTx.list('room_service_periods')).find(o => Number(o.id) !== id && Number(o.room_id) === Number(current.room_id) &&
        overlapsPeriod(asPeriod(o), from, to));
      if (clash) throw new HttpError(409, 'PERIOD_OVERLAP', 'The new end date overlaps another outage of this room');
      const row = await StoreTx.update('room_service_periods', id, { ...patch, effective_from: from, effective_to: to });
      await audit(StoreTx, actor.id, 'ROOM_OUTAGE_UPDATED', 'room_service_periods', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Division rooms (home room / default lab, dated) ----------
/** A division is visible to a department user only when its semester belongs to that department. */
async function sectionVisible(store: Store | StoreTx, actor: PublicUser, sectionId: number): Promise<boolean> {
  if (!scoped(actor)) return true;
  const section = await store.get('sections', sectionId);
  if (!section) return false;
  const all = { schemes: await store.list('curriculum_schemes'), programs: await store.list('programs'), semesters: await store.list('semesters') };
  const sem = all.semesters.find(x => Number(x.id) === Number(section.semester_id));
  return !!sem && deptOfSemester(all, Number(sem.scheme_id)) === actor.department_id;
}

export async function listDivisionRooms(store: Store, actor: PublicUser, sectionId: number): Promise<Row[]> {
  if (!(await sectionVisible(store, actor, sectionId))) throw notFound();
  return (await store.list('section_room_assignments')).filter(a => Number(a.section_id) === sectionId);
}

export async function assignDivisionRoom(store: Store, actor: PublicUser, input: {
  section_id: number; room_id: number; purpose: 'HOME_ROOM' | 'DEFAULT_LAB';
  effective_from?: string | null; effective_to?: string | null; reason?: string | null;
}): Promise<Row> {
  check(!input.effective_from || isoDate(input.effective_from), 'Start date must be YYYY-MM-DD');
  check(!input.effective_to || isoDate(input.effective_to), 'End date must be YYYY-MM-DD');
  check(!input.effective_from || !input.effective_to || input.effective_to >= input.effective_from, 'End date cannot be before start date');
  try {
    return await store.transaction(async StoreTx => {
      const section = await StoreTx.get('sections', input.section_id);
      if (!section || !(await sectionVisible(StoreTx, actor, input.section_id))) throw notFound();
      const room = await StoreTx.get('rooms', input.room_id);
      if (!room || !roomReadable(actor, room)) throw new HttpError(422, 'REFERENCE', 'Room does not exist');
      if (!room.is_active) throw new HttpError(422, 'INACTIVE', 'That room is inactive');
      const roomType = await StoreTx.get('room_types', Number(room.room_type_id));
      if (!roomType?.is_active) throw new HttpError(422, 'INACTIVE', 'That room type is inactive');
      if (input.purpose === 'HOME_ROOM' && roomType.type_code !== 'CLASSROOM') {
        throw new HttpError(422, 'HOME_ROOM_TYPE', 'A home classroom must use the Classroom room type');
      }
      const semester = await StoreTx.get('semesters', Number(section.semester_id));
      const scheme = await StoreTx.get('curriculum_schemes', Number(semester?.scheme_id));
      const program = await StoreTx.get('programs', Number(scheme?.program_id));
      if (room.owner_dept_id != null && program && Number(room.owner_dept_id) !== Number(program.dept_id)) {
        throw new HttpError(422, 'ROOM_OWNED_ELSEWHERE', 'That room belongs to another department');
      }
      const clash = (await StoreTx.list('section_room_assignments')).find(a => Number(a.section_id) === input.section_id &&
        a.purpose === input.purpose && overlapsPeriod(asPeriod(a),
          input.effective_from ?? '0000-01-01', input.effective_to ?? null));
      if (clash) throw new HttpError(409, 'PERIOD_OVERLAP', 'This division already has a room for that purpose in an overlapping period');
      const row = await StoreTx.insert('section_room_assignments', { ...input, effective_from: input.effective_from ?? null,
        effective_to: input.effective_to ?? null, reason: input.reason ?? null });
      await audit(StoreTx, actor.id, 'DIVISION_ROOM_ASSIGNED', 'section_room_assignments', row.id, { section_id: input.section_id, room_id: input.room_id, purpose: input.purpose });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function updateDivisionRoom(store: Store, actor: PublicUser, id: number, patch: {
  room_id?: number; purpose?: 'HOME_ROOM' | 'DEFAULT_LAB'; effective_from?: string | null; effective_to?: string | null; reason?: string | null;
}): Promise<Row> {
  if (patch.effective_from) check(isoDate(patch.effective_from), 'Start date must be YYYY-MM-DD');
  if (patch.effective_to) check(isoDate(patch.effective_to), 'End date must be YYYY-MM-DD');
  try {
    return await store.transaction(async StoreTx => {
      const current = await StoreTx.get('section_room_assignments', id);
      if (!current || !(await sectionVisible(StoreTx, actor, Number(current.section_id)))) throw notFound();
      const sectionId = Number(current.section_id);
      const roomId = patch.room_id ?? Number(current.room_id);
      const purpose = patch.purpose ?? current.purpose;
      const from = patch.effective_from === undefined ? String(current.effective_from ?? '0000-01-01') : patch.effective_from ?? '0000-01-01';
      const to = patch.effective_to === undefined ? current.effective_to ?? null : patch.effective_to;
      check(!to || to >= from, 'End date cannot be before start date');
      const room = await StoreTx.get('rooms', roomId);
      if (!room || !roomReadable(actor, room)) throw new HttpError(422, 'REFERENCE', 'Room does not exist');
      if (!room.is_active) throw new HttpError(422, 'INACTIVE', 'That room is inactive');
      const roomType = await StoreTx.get('room_types', Number(room.room_type_id));
      if (!roomType?.is_active) throw new HttpError(422, 'INACTIVE', 'That room type is inactive');
      if (purpose === 'HOME_ROOM' && roomType.type_code !== 'CLASSROOM') {
        throw new HttpError(422, 'HOME_ROOM_TYPE', 'A home classroom must use the Classroom room type');
      }
      const semester = await StoreTx.get('semesters', Number((await StoreTx.get('sections', sectionId))?.semester_id));
      const scheme = await StoreTx.get('curriculum_schemes', Number(semester?.scheme_id));
      const program = await StoreTx.get('programs', Number(scheme?.program_id));
      if (room.owner_dept_id != null && program && Number(room.owner_dept_id) !== Number(program.dept_id)) {
        throw new HttpError(422, 'ROOM_OWNED_ELSEWHERE', 'That room belongs to another department');
      }
      const clash = (await StoreTx.list('section_room_assignments')).find(a => Number(a.id) !== id && Number(a.section_id) === sectionId &&
        a.purpose === purpose && overlapsPeriod(asPeriod(a), from, to));
      if (clash) throw new HttpError(409, 'PERIOD_OVERLAP', 'This division already has a room for that purpose in an overlapping period');
      const row = await StoreTx.update('section_room_assignments', id, { ...patch, room_id: roomId, purpose, effective_from: patch.effective_from === undefined ? current.effective_from ?? null : patch.effective_from,
        effective_to: to, reason: patch.reason === undefined ? current.reason ?? null : patch.reason?.trim() || null });
      await audit(StoreTx, actor.id, 'DIVISION_ROOM_UPDATED', 'section_room_assignments', id, { section_id: sectionId, room_id: roomId, purpose });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function deleteDivisionRoom(store: Store, actor: PublicUser, id: number): Promise<void> {
  try {
    await store.transaction(async StoreTx => {
      const assignment = await StoreTx.get('section_room_assignments', id);
      if (!assignment || !(await sectionVisible(StoreTx, actor, Number(assignment.section_id)))) throw notFound();
      await audit(StoreTx, actor.id, 'DIVISION_ROOM_DELETED', 'section_room_assignments', id, {
        section_id: Number(assignment.section_id), room_id: Number(assignment.room_id), purpose: assignment.purpose,
      });
      await StoreTx.remove('section_room_assignments', id);
    });
  } catch (e) { throw toHttp(e); }
}

/** The room a division uses on a date: its home room, from the dated records. */
export function roomOnDate(assignments: Row[], purpose: string, date: string | null): Row | null {
  const hits = assignments.filter(a => a.purpose === purpose &&
    (!date || ((!a.effective_from || String(a.effective_from) <= date) && (!a.effective_to || String(a.effective_to) >= date))));
  return hits[0] ?? null;
}

// ---------- Suitable rooms ----------
export async function findSuitable(store: Store, actor: PublicUser, input: {
  term_id: number; day: string; start: string; end: string; date?: string | null;
  strength?: number | null; practical?: boolean; room_type_code?: string | null; batches?: number | null;
}) {
  check(DAYS.includes(input.day as (typeof DAYS)[number]), 'Choose a valid day');
  check(timeOk(input.start) && timeOk(input.end) && toMinutes(input.start) < toMinutes(input.end), 'Start must be before end');
  const req: Requirement = {
    day: input.day, start: input.start, end: input.end, date: input.date ?? null,
    strength: input.strength ?? null, practical: input.practical ?? false, room_type_code: input.room_type_code ?? null,
    batches: input.batches ?? null,
  };
  const types = new Map((await store.list('room_types')).map(t => [Number(t.id), t]));
  const windows = await store.list('room_availability');
  const outages = await store.list('room_service_periods');
  const results = (await listRooms(store, actor)).filter(room => room.is_active).filter(room => types.get(Number(room.room_type_id))?.is_active).map(r => {
    const t = types.get(Number(r.room_type_id));
    const facts: RoomFacts = {
      id: Number(r.id), room_code: String(r.room_code), capacity: r.capacity == null ? null : Number(r.capacity),
      type_code: String(t?.type_code ?? ''), supports_practical: !!t?.supports_practical,
      practical_approved: !!r.practical_approved, is_active: !!r.is_active,
      owner_dept_id: r.owner_dept_id == null ? null : Number(r.owner_dept_id),
      batch_capacity: r.batch_capacity == null ? null : Number(r.batch_capacity),
    };
    const win = windows.filter(w => Number(w.room_id) === facts.id && Number(w.term_id) === input.term_id)
      .map(w => ({ day_name: String(w.day_name), start_time: String(w.start_time), end_time: String(w.end_time), status: w.status })) as AvailabilityFact[];
    const out = outages.filter(o => Number(o.room_id) === facts.id)
      .map(o => ({ status: String(o.status), effective_from: String(o.effective_from), effective_to: o.effective_to ? String(o.effective_to) : null, reason: String(o.reason) })) as OutageFact[];
    return { ...fitRoom(facts, req, win, out), capacity: facts.capacity };
  });
  return rankRooms(results);
}

// ---------- Readiness checks for rooms ----------
export async function roomChecks(store: Store, actor: PublicUser, termId: number) {
  const issues: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; code: string; message: string }> = [];
  const rooms = await listRooms(store, actor);
  const windows = await store.list('room_availability');
  for (const r of rooms.filter(x => x.is_active)) {
    if (r.capacity == null) issues.push({ severity: 'WARNING', code: 'ROOM_CAPACITY_MISSING', message: `Room ${r.room_code} has no capacity recorded` });
    if (!windows.some(w => Number(w.room_id) === Number(r.id) && Number(w.term_id) === termId)) {
      issues.push({ severity: 'WARNING', code: 'ROOM_AVAILABILITY_UNKNOWN', message: `Room ${r.room_code} has no availability recorded for this term` });
    }
  }
  const sections = (await listSections(store, actor, { term_id: termId })).filter(s => s.is_active);
  const assignments = await store.list('section_room_assignments');
  for (const s of sections) {
    if (!roomOnDate(assignments.filter(a => Number(a.section_id) === Number(s.id)), 'HOME_ROOM', null)) {
      issues.push({ severity: 'WARNING', code: 'DIVISION_HOME_ROOM_MISSING', message: `Division ${s.section_name} has no home room recorded` });
    }
  }
  return issues;
}

export type { StoreTx };
