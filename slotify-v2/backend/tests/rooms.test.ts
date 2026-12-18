import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';
import { JsonStore } from '../src/index.js';
import { ensureDefaultGrants, getGrants } from '../src/identity/service.js';
import { tempDir } from './helpers.js';
import { homeRoomsForSections } from '../src/timetable/service.js';

async function world() {
  const app = await freshApp('rooms');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const ec = (await admin.post('/api/academic/departments', { code: 'EC', name: 'EC' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'S24', effective_from: '2024-07-01' })).body.data;
  const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 3 })).body.data;
  await admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
  const section = (await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'A', strength: 50 })).body.data;
  const classroom = (await admin.post('/api/rooms/room-types', { type_code: 'CLASSROOM', type_name: 'Classroom' })).body.data;
  const lab = (await admin.post('/api/rooms/room-types', { type_code: 'LAB', type_name: 'Laboratory', supports_practical: true })).body.data;
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS Coordinator', role: 'COORDINATOR', department_id: cs.id })).body.data;
  return { ...app, admin, cs, ec, term, section, classroom, lab, coordC: await signIn(app.base, 'coord.cs', coord.temporaryPassword) };
}

const fit = (w: any, over: Record<string, unknown> = {}) => w.admin.post('/api/rooms/suitable', {
  term_id: w.term.id, day: 'MON', start: '09:00', end: '10:00', date: '2026-08-03', strength: 50, practical: false, ...over,
});

test('room types and rooms: admin creates them; coordinator can read but not create', async () => {
  const w = await world();
  assert.equal((await w.coordC.get('/api/rooms/rooms')).status, 200);
  assert.equal((await w.coordC.post('/api/rooms/rooms', { room_code: 'R1', room_type_id: w.classroom.id })).status, 403);
  const made = await w.admin.post('/api/rooms/rooms', { room_code: 'r101', room_type_id: w.classroom.id, capacity: 60, equipment: ['Projector'] });
  assert.equal(made.body.data.room_code, 'R101');
  assert.equal((await w.admin.post('/api/rooms/rooms', { room_code: 'R101', room_type_id: w.classroom.id })).status, 409);
  await w.close();
});

test('room edits are audited; inactive rooms and room types leave matching and deletion reports their uses', async () => {
  const w = await world();
  const room = (await w.admin.post('/api/rooms/rooms', { room_code: 'R101', room_type_id: w.classroom.id, capacity: 60 })).body.data;
  const updated = await w.admin.patch(`/api/rooms/rooms/${room.id}`, {
    room_code: 'R102', room_name: 'North lecture room', capacity: 70, batch_capacity: 2,
    equipment: ['Projector'], location: 'North block', practical_approved: false,
  });
  assert.equal(updated.body.data.room_code, 'R102');
  assert.equal(updated.body.data.capacity, 70);
  assert.equal(updated.body.data.location, 'North block');
  assert.equal((await w.admin.patch(`/api/rooms/room-types/${w.classroom.id}`, { type_name: 'Lecture classroom' })).body.data.type_name, 'Lecture classroom');

  await w.admin.post('/api/rooms/division-rooms', { section_id: w.section.id, room_id: room.id, purpose: 'HOME_ROOM' });
  await w.admin.patch(`/api/rooms/rooms/${room.id}`, { is_active: false });
  const suitable = (await fit(w)).body.data;
  assert.ok(!suitable.some((r: any) => r.room_id === room.id), 'inactive rooms are not listed for matching');
  const refusedRoomDelete = await w.admin.delete(`/api/rooms/rooms/${room.id}`);
  assert.equal(refusedRoomDelete.status, 409);
  assert.match(refusedRoomDelete.body.error.message, /R102.*Division room assignment/);

  const deactivatedType = await w.admin.patch(`/api/rooms/room-types/${w.classroom.id}`, { is_active: false });
  assert.equal(deactivatedType.body.data.is_active, false);
  assert.equal((await fit(w)).body.data.some((r: any) => r.room_id === room.id), false);
  const refusedTypeDelete = await w.admin.delete(`/api/rooms/room-types/${w.classroom.id}`);
  assert.equal(refusedTypeDelete.status, 409);
  assert.match(refusedTypeDelete.body.error.message, /Lecture classroom.*Room/);
  const audit = (await w.store.list('audit_log')).filter((e: any) => e.table_name === 'rooms' || e.table_name === 'room_types');
  assert.ok(audit.some((e: any) => e.action === 'ROOM_UPDATED' && Number(e.record_id) === room.id));
  assert.ok(audit.some((e: any) => e.action === 'ROOM_TYPE_UPDATED' && Number(e.record_id) === w.classroom.id));
  await w.close();
});

test('home-room assignments require active classrooms and edits use PATCH', async () => {
  const w = await world();
  const room = (await w.admin.post('/api/rooms/rooms', { room_code: 'HOME', room_type_id: w.classroom.id, capacity: 60 })).body.data;
  const lab = (await w.admin.post('/api/rooms/rooms', { room_code: 'LAB1', room_type_id: w.lab.id, capacity: 30 })).body.data;
  const invalid = await w.admin.post('/api/rooms/division-rooms', { section_id: w.section.id, room_id: lab.id, purpose: 'HOME_ROOM' });
  assert.equal(invalid.body.error.code, 'HOME_ROOM_TYPE');
  const made = await w.admin.post('/api/rooms/division-rooms', { section_id: w.section.id, room_id: room.id, purpose: 'HOME_ROOM' });
  const changed = await w.admin.patch(`/api/rooms/division-rooms/${made.body.data.id}`, { effective_from: '2026-07-01' });
  assert.equal(changed.body.data.effective_from, '2026-07-01');
  await w.close();
});

test('the timetable home-room preference uses the dated configured classroom, not a room-order fallback', () => {
  const assignments: any[] = [
    { section_id: 1, room_id: 11, purpose: 'HOME_ROOM', effective_from: '2026-07-01', effective_to: '2026-07-31' },
    { section_id: 1, room_id: 12, purpose: 'HOME_ROOM', effective_from: '2026-08-01', effective_to: null },
    { section_id: 2, room_id: 13, purpose: 'HOME_ROOM', effective_from: null, effective_to: null },
  ];
  assert.deepEqual(homeRoomsForSections(assignments, [1, 2, 3], '2026-08-10', new Set([11, 12])), { 1: 12 });
});

test('a practical approval is refused for a room type that cannot host practicals', async () => {
  const w = await world();
  const room = (await w.admin.post('/api/rooms/rooms', { room_code: 'R102', room_type_id: w.classroom.id, capacity: 60 })).body.data;
  const bad = await w.admin.patch(`/api/rooms/rooms/${room.id}`, { practical_approved: true });
  assert.equal(bad.body.error.code, 'PRACTICAL_TYPE');
  const lab = (await w.admin.post('/api/rooms/rooms', { room_code: 'LAB4', room_type_id: w.lab.id, capacity: 30 })).body.data;
  assert.equal((await w.admin.patch(`/api/rooms/rooms/${lab.id}`, { practical_approved: true })).body.data.practical_approved, true);
  await w.close();
});

test('shared rooms are visible to every department; a room owned by another department is hidden', async () => {
  const w = await world();
  const shared = (await w.admin.post('/api/rooms/rooms', { room_code: 'SHARED', room_type_id: w.classroom.id, capacity: 100 })).body.data;
  const ecOwned = (await w.admin.post('/api/rooms/rooms', { room_code: 'ECROOM', room_type_id: w.classroom.id, capacity: 80, owner_dept_id: w.ec.id })).body.data;
  const mine = (await w.coordC.get('/api/rooms/rooms')).body.data.map((r: any) => r.room_code);
  assert.ok(mine.includes('SHARED'));
  assert.ok(!mine.includes('ECROOM'));
  assert.equal((await w.coordC.get(`/api/rooms/rooms/${ecOwned.id}/availability?term_id=${w.term.id}`)).status, 404);
  assert.ok(shared);
  await w.close();
});

test('availability: a room with nothing recorded is not usable (unknown), and recorded windows make it usable', async () => {
  const w = await world();
  const room = (await w.admin.post('/api/rooms/rooms', { room_code: 'R200', room_type_id: w.classroom.id, capacity: 60 })).body.data;
  const before = (await fit(w)).body.data.find((r: any) => r.room_id === room.id);
  assert.equal(before.usable, false);
  assert.ok(before.checks.some((c: any) => c.code === 'AVAILABILITY_UNKNOWN' && c.verdict === 'UNKNOWN'));
  await w.admin.put(`/api/rooms/rooms/${room.id}/availability`, { term_id: w.term.id, windows: [
    { day_name: 'MON', start_time: '08:00', end_time: '16:00', status: 'AVAILABLE' }] });
  const after = (await fit(w)).body.data.find((r: any) => r.room_id === room.id);
  assert.equal(after.usable, true);
  await w.close();
});

test('availability windows that contradict each other are refused', async () => {
  const w = await world();
  const room = (await w.admin.post('/api/rooms/rooms', { room_code: 'R201', room_type_id: w.classroom.id, capacity: 60 })).body.data;
  const r = await w.admin.put(`/api/rooms/rooms/${room.id}/availability`, { term_id: w.term.id, windows: [
    { day_name: 'TUE', start_time: '09:00', end_time: '11:00', status: 'AVAILABLE' },
    { day_name: 'TUE', start_time: '10:00', end_time: '12:00', status: 'UNAVAILABLE' }] });
  assert.equal(r.body.error.code, 'WINDOW_CONFLICT');
  const reversed = await w.admin.put(`/api/rooms/rooms/${room.id}/availability`, { term_id: w.term.id, windows: [
    { day_name: 'TUE', start_time: '11:00', end_time: '09:00', status: 'AVAILABLE' }] });
  assert.equal(reversed.status, 422);
  await w.close();
});

test('an unavailable window blocks the slot; a maintenance period blocks the room on its dates only', async () => {
  const w = await world();
  const room = (await w.admin.post('/api/rooms/rooms', { room_code: 'R300', room_type_id: w.classroom.id, capacity: 60 })).body.data;
  await w.admin.put(`/api/rooms/rooms/${room.id}/availability`, { term_id: w.term.id, windows: [
    { day_name: 'MON', start_time: '08:00', end_time: '16:00', status: 'AVAILABLE' },
    { day_name: 'MON', start_time: '09:00', end_time: '09:30', status: 'UNAVAILABLE' }] });
  const blocked = (await fit(w, { start: '09:00', end: '09:30' })).body.data.find((r: any) => r.room_id === room.id);
  assert.equal(blocked.usable, false);
  assert.ok(blocked.checks.some((c: any) => c.code === 'UNAVAILABLE_SLOT'));
  await w.admin.post('/api/rooms/outages', { room_id: room.id, status: 'UNDER_MAINTENANCE', effective_from: '2026-08-01', effective_to: '2026-08-10', reason: 'Repainting' });
  const onDate = (await fit(w, { date: '2026-08-05', start: '10:00', end: '11:00' })).body.data.find((r: any) => r.room_id === room.id);
  assert.ok(onDate.checks.some((c: any) => c.code === 'OUT_OF_SERVICE' && c.verdict === 'BLOCKED'));
  const later = (await fit(w, { date: '2026-08-20', start: '10:00', end: '11:00' })).body.data.find((r: any) => r.room_id === room.id);
  assert.equal(later.usable, true);
  await w.close();
});

test('outages of the same room may not overlap; an end date can be corrected', async () => {
  const w = await world();
  const room = (await w.admin.post('/api/rooms/rooms', { room_code: 'R400', room_type_id: w.classroom.id, capacity: 60 })).body.data;
  const first = await w.admin.post('/api/rooms/outages', { room_id: room.id, status: 'RESERVED', effective_from: '2026-09-01', effective_to: '2026-09-10', reason: 'Exam hall' });
  assert.equal(first.status, 200);
  const clash = await w.admin.post('/api/rooms/outages', { room_id: room.id, status: 'OUT_OF_SERVICE', effective_from: '2026-09-05', effective_to: '2026-09-07', reason: 'Power' });
  assert.equal(clash.body.error.code, 'PERIOD_OVERLAP');
  const fixed = await w.admin.patch(`/api/rooms/outages/${first.body.data.id}`, { effective_to: '2026-09-12' });
  assert.equal(fixed.body.data.effective_to, '2026-09-12');
  assert.equal((await w.admin.post('/api/rooms/outages', { room_id: room.id, status: 'RESERVED', effective_from: '2026-09-02', reason: 'Short' })).status, 409);
  await w.close();
});

test('suitability ranks usable rooms first and the smallest fitting room first', async () => {
  const w = await world();
  const make = async (code: string, cap: number) => {
    const r = (await w.admin.post('/api/rooms/rooms', { room_code: code, room_type_id: w.classroom.id, capacity: cap })).body.data;
    await w.admin.put(`/api/rooms/rooms/${r.id}/availability`, { term_id: w.term.id, windows: [{ day_name: 'MON', start_time: '08:00', end_time: '16:00', status: 'AVAILABLE' }] });
    return r;
  };
  await make('BIGGER', 200);
  await make('TIGHT', 55);
  await make('TOOSMALL', 20);
  const list = (await fit(w)).body.data.map((r: any) => r.room_code);
  assert.deepEqual(list.slice(0, 2), ['TIGHT', 'BIGGER']);
  assert.equal(list.at(-1), 'TOOSMALL');
  await w.close();
});

test('a home room is dated; overlapping home rooms are refused; other departments cannot be touched', async () => {
  const w = await world();
  const r1 = (await w.admin.post('/api/rooms/rooms', { room_code: 'H1', room_type_id: w.classroom.id, capacity: 60 })).body.data;
  const r2 = (await w.admin.post('/api/rooms/rooms', { room_code: 'H2', room_type_id: w.classroom.id, capacity: 60 })).body.data;
  assert.equal((await w.admin.post('/api/rooms/division-rooms', { section_id: w.section.id, room_id: r1.id, purpose: 'HOME_ROOM', effective_from: '2026-07-01' })).status, 200);
  const clash = await w.admin.post('/api/rooms/division-rooms', { section_id: w.section.id, room_id: r2.id, purpose: 'HOME_ROOM', effective_from: '2026-08-01' });
  assert.equal(clash.body.error.code, 'PERIOD_OVERLAP');
  const moved = await w.admin.post('/api/rooms/division-rooms', { section_id: w.section.id, room_id: r2.id, purpose: 'HOME_ROOM', effective_from: '2026-09-01' });
  assert.equal(moved.status, 409, 'an open period still overlaps the first one');
  const ecRoom = (await w.admin.post('/api/rooms/rooms', { room_code: 'ECR', room_type_id: w.classroom.id, capacity: 60, owner_dept_id: w.ec.id })).body.data;
  const wrong = await w.admin.post('/api/rooms/division-rooms', { section_id: w.section.id, room_id: ecRoom.id, purpose: 'DEFAULT_LAB' });
  assert.equal(wrong.body.error.code, 'ROOM_OWNED_ELSEWHERE');
  const list = (await w.admin.get(`/api/rooms/division-rooms?section_id=${w.section.id}`)).body.data;
  assert.equal(list.length, 1);
  await w.close();
});

test('structure checks: missing capacity, availability and home room are warnings', async () => {
  const w = await world();
  await w.admin.post('/api/rooms/rooms', { room_code: 'NOCAP', room_type_id: w.classroom.id });
  const checks = (await w.admin.get(`/api/rooms/checks/${w.term.id}`)).body.data;
  const codes = checks.map((c: any) => c.code);
  assert.ok(codes.includes('ROOM_CAPACITY_MISSING'));
  assert.ok(codes.includes('ROOM_AVAILABILITY_UNKNOWN'));
  assert.ok(codes.includes('DIVISION_HOME_ROOM_MISSING'));
  assert.ok(checks.every((c: any) => c.severity !== 'ERROR'), 'these are warnings, not errors');
  await w.close();
});

test('an existing database gets the new rooms permission for the administrator, and keeps its own choices', async () => {
  const dir = await tempDir('grants');
  const store = new JsonStore(path.join(dir, 'data'));
  await store.ensureTables();
  // Simulate the installation before this version: the old permission set, seeded as before, with
  // the admin's own later choice: faculty may no longer submit preferences.
  const OLD = ['academic.read', 'academic.write', 'users.manage', 'roles.manage', 'timetable.generate', 'timetable.view_drafts',
    'timetable.view_published', 'timetable.approve', 'timetable.publish', 'assignments.manage', 'assignments.finalize',
    'preferences.submit', 'preferences.review', 'reports.generate'];
  await store.transaction(async tx => {
    const ADMIN = ['academic.read', 'academic.write', 'users.manage', 'roles.manage', 'timetable.view_drafts', 'timetable.view_published', 'timetable.approve', 'timetable.publish', 'assignments.manage', 'preferences.review', 'reports.generate'];
    const FAC = ['academic.read', 'timetable.view_published'];
    for (const p of ADMIN) await tx.insert('role_permissions', { role: 'ADMIN', permission: p, granted: true });
    for (const p of FAC) await tx.insert('role_permissions', { role: 'FACULTY', permission: p, granted: true });
    await tx.insert('role_permissions', { role: 'COORDINATOR', permission: 'timetable.generate', granted: true });
    void OLD;
  });
  await ensureDefaultGrants(store);
  const grants = await getGrants(store);
  assert.ok(grants.ADMIN.includes('rooms.manage'), 'admin receives the new permission');
  assert.ok(!grants.FACULTY.includes('preferences.submit'), 'a permission the admin never set is not re-granted to faculty');
  // The permissions the admin removed from every role must not come back on the next start either.
  await store.transaction(tx => tx.remove('role_permissions', 0 as never).catch(() => undefined));
  await ensureDefaultGrants(store);
  assert.ok(!(await getGrants(store)).FACULTY.includes('preferences.submit'));
});

test('a permission removed from every role stays removed after a restart', async () => {
  const dir = await tempDir('grants2');
  const store = new JsonStore(path.join(dir, 'data'));
  await store.ensureTables();
  await ensureDefaultGrants(store);
  const reports = (await store.list('role_permissions')).filter(g => g.permission === 'reports.generate');
  await store.transaction(async tx => { for (const g of reports) await tx.remove('role_permissions', g.id); });
  await ensureDefaultGrants(store);
  assert.equal((await store.list('role_permissions')).filter(g => g.permission === 'reports.generate').length, 0);
});
