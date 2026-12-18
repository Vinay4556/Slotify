import test from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';

async function world() {
  const app = await freshApp('scope');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const ec = (await admin.post('/api/academic/departments', { code: 'EC', name: 'EC' })).body.data;
  const y = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const t = (await admin.post('/api/academic/terms', { year_id: y.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const p = (await admin.post('/api/academic/programs', { dept_id: ec.id, program_code: 'BE', program_name: 'BE EC' })).body.data;
  const sc = (await admin.post('/api/academic/schemes', { program_id: p.id, scheme_code: 'EC24', effective_from: '2024-07-01' })).body.data;
  const sem = (await admin.post('/api/academic/semesters', { scheme_id: sc.id, semester_no: 3 })).body.data;
  await admin.post('/api/academic/term-semesters', { term_id: t.id, semester_id: sem.id });
  const sec = (await admin.post('/api/academic/sections', { term_id: t.id, semester_id: sem.id, section_name: 'A' })).body.data;
  const rt = (await admin.post('/api/rooms/room-types', { type_code: 'CLASSROOM', type_name: 'Classroom' })).body.data;
  const ecRoom = (await admin.post('/api/rooms/rooms', { room_code: 'ECR', room_type_id: rt.id, capacity: 60, owner_dept_id: ec.id })).body.data;
  const shared = (await admin.post('/api/rooms/rooms', { room_code: 'SHARED', room_type_id: rt.id, capacity: 100 })).body.data;
  await admin.post('/api/rooms/division-rooms', { section_id: sec.id, room_id: ecRoom.id, purpose: 'HOME_ROOM' });
  await admin.post('/api/rooms/outages', { room_id: ecRoom.id, status: 'RESERVED', effective_from: '2026-08-01', reason: 'Exam hall' });
  const u = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const c = await signIn(app.base, 'coord.cs', u.temporaryPassword);
  await admin.put('/api/admin/roles/COORDINATOR', { permissions: ['academic.read', 'rooms.manage'] });
  const csRoom = (await admin.post('/api/rooms/rooms', { room_code: 'CSR', room_type_id: rt.id, capacity: 40, owner_dept_id: cs.id })).body.data;
  return { ...app, admin, c, cs, ec, t, sec, ecRoom, shared, csRoom };
}

test('FIX 1: a department cannot list another department\'s division rooms', async () => {
  const w = await world();
  assert.equal((await w.c.get(`/api/rooms/division-rooms?section_id=${w.sec.id}`)).status, 404);
  assert.equal((await w.admin.get(`/api/rooms/division-rooms?section_id=${w.sec.id}`)).status, 200, 'admin still sees it');
  await w.close();
});

test('FIX 2: a department cannot read outages of another department\'s room', async () => {
  const w = await world();
  assert.equal((await w.c.get(`/api/rooms/rooms/${w.ecRoom.id}/outages`)).status, 404);
  assert.equal((await w.c.get(`/api/rooms/rooms/${w.csRoom.id}/outages`)).status, 200, 'own room is readable');
  await w.close();
});

test('FIX 3: a department cannot edit another department\'s room, even with room permission', async () => {
  const w = await world();
  assert.equal((await w.c.patch(`/api/rooms/rooms/${w.ecRoom.id}`, { capacity: 1 })).status, 404);
  assert.equal((await w.c.patch(`/api/rooms/rooms/${w.csRoom.id}`, { capacity: 45 })).body.data.capacity, 45, 'own room can be edited');
  await w.close();
});

test('FIX 4: a department cannot change availability of another department\'s room', async () => {
  const w = await world();
  const r = await w.c.put(`/api/rooms/rooms/${w.ecRoom.id}/availability`, { term_id: w.t.id, windows: [
    { day_name: 'MON', start_time: '08:00', end_time: '16:00', status: 'AVAILABLE' }] });
  assert.equal(r.status, 404);
  await w.close();
});

test('FIX 5: a department cannot add or change outages on another department\'s room', async () => {
  const w = await world();
  const add = await w.c.post('/api/rooms/outages', { room_id: w.ecRoom.id, status: 'RESERVED', effective_from: '2027-01-01', reason: 'Probe' });
  assert.equal(add.status, 404);
  const ecOutage = (await w.admin.get(`/api/rooms/rooms/${w.ecRoom.id}/outages`)).body.data[0];
  assert.equal((await w.c.patch(`/api/rooms/outages/${ecOutage.id}`, { reason: 'Changed' })).status, 404);
  await w.close();
});

test('FIX 6: readiness warnings name only the actor\'s own divisions', async () => {
  const w = await world();
  const ecSemId = (await w.admin.get(`/api/academic/sections?term_id=${w.t.id}`)).body.data[0].semester_id;
  // Another department's division with no home room: must NOT be named to the coordinator.
  await w.admin.post('/api/academic/sections', { term_id: w.t.id, semester_id: ecSemId, section_name: 'ECNOHOME' });
  // This department's division with no home room: must be named.
  const schemeId = (await w.admin.get('/api/academic/schemes')).body.data.find((x: any) => x.scheme_code === 'EC24' || x.program_id).id;
  const csProg = (await w.admin.post('/api/academic/programs', { dept_id: w.cs.id, program_code: 'BCS', program_name: 'BE CS' })).body.data;
  const csScheme = (await w.admin.post('/api/academic/schemes', { program_id: csProg.id, scheme_code: 'CS24', effective_from: '2024-07-01' })).body.data;
  const csSem = (await w.admin.post('/api/academic/semesters', { scheme_id: csScheme.id, semester_no: 5 })).body.data;
  void schemeId;
  await w.admin.post('/api/academic/term-semesters', { term_id: w.t.id, semester_id: csSem.id });
  await w.admin.post('/api/academic/sections', { term_id: w.t.id, semester_id: csSem.id, section_name: 'CSONLY' });
  const mine = (await w.c.get(`/api/rooms/checks/${w.t.id}`)).body.data.map((x: any) => x.message).join(' | ');
  assert.ok(mine.includes('CSONLY'), 'own division without a home room is reported');
  assert.ok(!mine.includes('ECNOHOME'), 'another department\'s division is not reported');
  const admin = (await w.admin.get(`/api/rooms/checks/${w.t.id}`)).body.data.map((x: any) => x.message).join(' | ');
  assert.ok(admin.includes('ECNOHOME') && admin.includes('CSONLY'), 'admin sees both');
  await w.close();
});

test('shared rooms can be changed by the administrator only', async () => {
  const w = await world();
  assert.equal((await w.c.patch(`/api/rooms/rooms/${w.shared.id}`, { capacity: 1 })).status, 403);
  assert.equal((await w.admin.patch(`/api/rooms/rooms/${w.shared.id}`, { capacity: 120 })).body.data.capacity, 120);
  await w.close();
});

test('a department cannot give its room away or claim another department\'s room', async () => {
  const w = await world();
  assert.equal((await w.c.patch(`/api/rooms/rooms/${w.csRoom.id}`, { owner_dept_id: w.ec.id })).status, 403);
  assert.equal((await w.c.patch(`/api/rooms/rooms/${w.csRoom.id}`, { owner_dept_id: null })).status, 403);
  await w.close();
});
