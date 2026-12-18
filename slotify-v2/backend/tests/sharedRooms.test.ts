import test from 'node:test';
import assert from 'node:assert/strict';
import { twoDepartments, saveDraft, publishVersion, overlaps } from './support/twoDepartments.js';

async function sessionsOf(client: any, versionId: number) {
  const r = await client.get(`/api/timetable/versions/${versionId}/sessions`);
  assert.equal(r.status, 200);
  return r.body.data as any[];
}

test('shared room: a second department cannot be generated into a room another department has published', async () => {
  const w = await twoDepartments({ sharedRooms: 1, label: 'shared1' });
  const csDraft = await saveDraft(w.cs.coord, w.term.id);
  assert.equal(csDraft.placed, 3, 'CS fills the only shared room for the whole day');
  await publishVersion(w, w.cs.coord, csDraft.version_id);

  const ec = (await w.ec.coord.post(`/api/timetable/terms/${w.term.id}/generate`, { save: false })).body.data;
  assert.equal(ec.placed, 0, 'EC must not be placed on top of the CS timetable');
  assert.equal(ec.unplaced.length, 3);
  for (const u of ec.unplaced) assert.ok(u.reasons.includes('ROOM_TAKEN_BY_OTHER_DEPARTMENT'), JSON.stringify(u));
});

test('shared room: with two shared rooms the second department uses the free room, never an overlapping one', async () => {
  const w = await twoDepartments({ sharedRooms: 2, label: 'shared2' });
  const csDraft = await saveDraft(w.cs.coord, w.term.id);
  await publishVersion(w, w.cs.coord, csDraft.version_id);
  const csSessions = await sessionsOf(w.admin, csDraft.version_id);

  const ecDraft = await saveDraft(w.ec.coord, w.term.id);
  assert.equal(ecDraft.placed, 3);
  assert.equal(ecDraft.unplaced.length, 0);
  for (const e of ecDraft.sessions) {
    for (const c of csSessions) {
      if (e.room_id === c.room_id) assert.ok(!overlaps(e, c), `room ${e.room_id} double-booked at ${e.day_name} ${e.start_time}`);
    }
  }
  // The EC version also publishes cleanly: there is no conflict to report.
  await publishVersion(w, w.ec.coord, ecDraft.version_id);
});

test('shared room: a draft made before the other department committed is refused at submit and at publish', async () => {
  const w = await twoDepartments({ sharedRooms: 1, label: 'shared3' });
  // Both departments generate while nothing is committed, so both drafts use the same room and times.
  const csDraft = await saveDraft(w.cs.coord, w.term.id);
  const ecDraft = await saveDraft(w.ec.coord, w.term.id);
  assert.equal(csDraft.placed, 3);
  assert.equal(ecDraft.placed, 3, 'drafts are not reservations, so EC could still draft into the room');

  // CS submits first: that reserves the room.
  const csSubmit = await w.cs.coord.post(`/api/timetable/versions/${csDraft.version_id}/submit`);
  assert.equal(csSubmit.status, 200);

  // EC's stale draft now conflicts; submitting it is refused.
  const ecSubmit = await w.ec.coord.post(`/api/timetable/versions/${ecDraft.version_id}/submit`);
  assert.equal(ecSubmit.status, 409);
  assert.equal(ecSubmit.body.error.code, 'ROOM_CONFLICT_OTHER_DEPARTMENT');
  // The message names the shared room and time only, never the other department's teacher or subject.
  const text = JSON.stringify(ecSubmit.body);
  assert.ok(!text.includes('CS501') && !text.includes('CS Teacher Alpha') && !text.includes('CS Department'), text);

  // Validation of the EC draft reports the room conflict.
  const v = (await w.ec.coord.get(`/api/timetable/versions/${ecDraft.version_id}/validation`)).body.data;
  assert.ok(v.violations.some((x: any) => x.rule === 'H2' && /another department/.test(x.message)), JSON.stringify(v.violations));

  // A coordinator still cannot read the other department's sessions.
  const peek = await sessionsOf(w.ec.coord, csDraft.version_id);
  assert.equal(peek.length, 0);

  // Even if an EC version reached the administrator by another path, publication refuses it.
  await w.admin.post(`/api/timetable/versions/${csDraft.version_id}/review`, { decision: 'APPROVE' });
  await w.admin.post(`/api/timetable/versions/${csDraft.version_id}/publish`, { effective_from: '2026-07-01' });
  await w.store.transaction(tx => tx.update('timetable_versions', ecDraft.version_id, { status: 'APPROVED' }));
  const pub = await w.admin.post(`/api/timetable/versions/${ecDraft.version_id}/publish`, { effective_from: '2026-07-01' });
  assert.equal(pub.status, 409);
  assert.equal(pub.body.error.code, 'INVALID_TIMETABLE');
});

test('shared room: approving a submitted version re-checks other departments', async () => {
  const w = await twoDepartments({ sharedRooms: 1, label: 'shared4' });
  const csDraft = await saveDraft(w.cs.coord, w.term.id);
  const ecDraft = await saveDraft(w.ec.coord, w.term.id);
  // Simulate two submissions that both passed before the other existed (e.g. data from an older build).
  await w.store.transaction(async tx => {
    await tx.update('timetable_versions', csDraft.version_id, { status: 'SUBMITTED' });
    await tx.update('timetable_versions', ecDraft.version_id, { status: 'SUBMITTED' });
  });
  const first = await w.admin.post(`/api/timetable/versions/${csDraft.version_id}/review`, { decision: 'APPROVE' });
  assert.equal(first.status, 409, 'the conflicting submission of the other department blocks approval');
  assert.equal(first.body.error.code, 'ROOM_CONFLICT_OTHER_DEPARTMENT');
  // Returning one of them clears the conflict for the other.
  const ret = await w.admin.post(`/api/timetable/versions/${ecDraft.version_id}/review`, { decision: 'RETURN', remarks: 'Room clash with another department' });
  assert.equal(ret.status, 200);
  const again = await w.admin.post(`/api/timetable/versions/${csDraft.version_id}/review`, { decision: 'APPROVE' });
  assert.equal(again.status, 200);
});

test('department-owned rooms are unaffected by another department\'s bookings', async () => {
  const w = await twoDepartments({ sharedRooms: 1, label: 'shared5' });
  const csDraft = await saveDraft(w.cs.coord, w.term.id);
  await publishVersion(w, w.cs.coord, csDraft.version_id);
  // EC gets its own room; it then uses only its own rooms (existing rule) and is placed fully.
  const rt = (await w.admin.get('/api/rooms/room-types')).body.data[0];
  const own = (await w.admin.post('/api/rooms/rooms', { room_code: 'EC201', room_type_id: rt.id, capacity: 70, owner_dept_id: w.ec.dept.id })).body.data;
  await w.admin.put(`/api/rooms/rooms/${own.id}/availability`, { term_id: w.term.id, windows: [{ day_name: 'MON', start_time: '08:00', end_time: '11:00', status: 'AVAILABLE' }] });
  const ec = (await w.ec.coord.post(`/api/timetable/terms/${w.term.id}/generate`, { save: false })).body.data;
  assert.equal(ec.placed, 3);
  assert.ok(ec.sessions.every((s: any) => s.room_id === own.id));
});
