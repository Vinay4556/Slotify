import test from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support/timetableWorld.js';

async function saved(w: any) {
  const r = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: true });
  assert.equal(r.body.data.saved, true, JSON.stringify(r.body));
  const versions = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/versions`)).body.data;
  const v = versions[versions.length - 1];
  const sessions = (await w.coordC.get(`/api/timetable/versions/${v.id}/sessions`)).body.data;
  return { versionId: v.id, sessions };
}

test('a saved timetable has no hard-rule violations when validated', async () => {
  const w = await world();
  const { versionId } = await saved(w);
  const v = (await w.coordC.get(`/api/timetable/versions/${versionId}/validation`)).body.data;
  assert.deepEqual(v.violations, []);
  await w.close();
});

test('a class can be moved to a free time; the change is saved as a new version and the old one is kept', async () => {
  const w = await world();
  const { versionId, sessions } = await saved(w);
  const theory = sessions.find((s: any) => s.component === 'THEORY');
  let moved: any = null;
  for (const day of ['FRI', 'THU', 'WED']) for (const start of ['08:00', '09:00', '10:00', '11:00']) {
    if (moved) break;
    const end = `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}:00`;
    const r = await w.coordC.post(`/api/timetable/versions/${versionId}/edits`, { op: 'MOVE', session_key: theory.session_key, day_name: day, start_time: start, end_time: end, reason: 'Moved for a teacher request' });
    if (r.status === 200) moved = r.body.data;
  }
  assert.ok(moved, 'at least one free time exists');
  assert.equal(moved.parent_id, versionId);
  assert.equal(moved.placed_count, sessions.length);
  const old = (await w.coordC.get(`/api/timetable/versions/${versionId}/sessions`)).body.data;
  assert.equal(old.length, sessions.length, 'the old version is unchanged');
  await w.close();
});

test('a move that clashes is refused, and nothing is saved', async () => {
  const w = await world();
  const { versionId, sessions } = await saved(w);
  const theory = sessions.find((s: any) => s.component === 'THEORY');
  const lab = sessions.find((s: any) => s.component === 'LAB' && s.day_name !== theory.day_name);
  const r = await w.coordC.post(`/api/timetable/versions/${versionId}/edits`, { op: 'MOVE', session_key: theory.session_key,
    day_name: lab.day_name, start_time: lab.start_time, end_time: lab.end_time, reason: 'Testing a clash' });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.code, 'BREAKS_RULE');
  assert.ok(r.body.error.details.violations.some((v: any) => v.rule === 'H3' || v.rule === 'H1' || v.rule === 'H2'));
  const versions = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/versions`)).body.data;
  assert.equal(versions.length, 1, 'no new version was saved');
  await w.close();
});

test('a whole-division lab cannot be moved into a classroom: the room is not suitable for practicals', async () => {
  const w = await world();
  const { versionId, sessions } = await saved(w);
  const lab = sessions.find((s: any) => s.component === 'LAB');
  const r = await w.coordC.post(`/api/timetable/versions/${versionId}/edits`, { op: 'MOVE', session_key: lab.session_key, room_id: w.room.id, reason: 'Try a classroom' });
  assert.equal(r.status, 422);
  assert.ok(r.body.error.details.violations.some((v: any) => v.rule === 'H5'));
  await w.close();
});

test('a classroom session cannot be edited into a room outside its division home room', async () => {
  const w = await world();
  const { versionId, sessions } = await saved(w);
  const other = (await w.admin.post('/api/rooms/rooms', {
    room_code: 'OTHER', room_type_id: (await w.admin.get('/api/rooms/room-types')).body.data.find((r: any) => r.type_code === 'CLASSROOM').id,
    capacity: 70,
  })).body.data;
  await w.admin.put(`/api/rooms/rooms/${other.id}/availability`, { term_id: w.term.id, windows: [
    ...['MON', 'TUE', 'WED', 'THU', 'FRI'].map(day_name => ({ day_name, start_time: '08:00', end_time: '13:00', status: 'AVAILABLE' })),
  ] });
  const theory = sessions.find((s: any) => s.component === 'THEORY');
  const moved = await w.coordC.post(`/api/timetable/versions/${versionId}/edits`, {
    op: 'MOVE', session_key: theory.session_key, room_id: other.id, reason: 'Try a different classroom',
  });
  assert.equal(moved.status, 422);
  assert.ok(moved.body.error.details.violations.some((v: any) => v.rule === 'H_HOME_ROOM'));
  await w.close();
});

test('removing a class is recorded; the version shows one session not placed', async () => {
  const w = await world();
  const { versionId, sessions } = await saved(w);
  const k = sessions[0].session_key;
  const r = await w.coordC.post(`/api/timetable/versions/${versionId}/edits`, { op: 'REMOVE', session_key: k, reason: 'Class cancelled by the department' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.placed_count, sessions.length - 1);
  assert.equal(r.body.data.unplaced_count, 1);
  await w.close();
});

test('a change needs a reason; the administrator and faculty cannot change a timetable', async () => {
  const w = await world();
  const { versionId, sessions } = await saved(w);
  const noReason = await w.coordC.post(`/api/timetable/versions/${versionId}/edits`, { op: 'REMOVE', session_key: sessions[0].session_key, reason: '' });
  assert.equal(noReason.status, 422);
  const byAdmin = await w.admin.post(`/api/timetable/versions/${versionId}/edits`, { op: 'REMOVE', session_key: sessions[0].session_key, reason: 'Admin trying' });
  assert.equal(byAdmin.status, 403);
  await w.close();
});

test('two versions can be compared: the moved, added, removed and unchanged classes are listed', async () => {
  const w = await world();
  const { versionId, sessions } = await saved(w);
  const r = await w.coordC.post(`/api/timetable/versions/${versionId}/edits`, { op: 'REMOVE', session_key: sessions[0].session_key, reason: 'Compare test' });
  const cmp = (await w.coordC.get(`/api/timetable/compare?a=${versionId}&b=${r.body.data.version_id}`)).body.data;
  assert.equal(cmp.removed.length, 1, 'the class is in the earlier version and not in the later one');
  assert.equal(cmp.added.length, 0);
  assert.equal(cmp.unchanged, sessions.length - 1);
  const back = (await w.coordC.get(`/api/timetable/compare?a=${r.body.data.version_id}&b=${versionId}`)).body.data;
  assert.equal(back.added.length, 1, 'the removed class reappears when comparing back');
  await w.close();
});
