import test from 'node:test';
import assert from 'node:assert/strict';
import { signIn } from './helpers.js';
import { world } from './support/timetableWorld.js';

async function draft(w: any) {
  const r = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: true });
  assert.equal(r.body.data.saved, true);
  const vs = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/versions`)).body.data;
  return vs[vs.length - 1].id as number;
}

test('the coordinator submits; the administrator approves; the coordinator cannot approve', async () => {
  const w = await world();
  const v = await draft(w);
  assert.equal((await w.admin.post(`/api/timetable/versions/${v}/submit`, {})).status, 403, 'administrator cannot submit');
  assert.equal((await w.coordC.post(`/api/timetable/versions/${v}/submit`, {})).body.data.status, 'SUBMITTED');
  assert.equal((await w.coordC.post(`/api/timetable/versions/${v}/review`, { decision: 'APPROVE' })).status, 403);
  assert.equal((await w.admin.post(`/api/timetable/versions/${v}/publish`, { effective_from: '2026-08-01' })).body.error.code, 'NOT_APPROVED');
  await w.close();
});

test('a returned timetable needs a reason and goes back to draft; the coordinator corrects and resubmits', async () => {
  const w = await world();
  const v = await draft(w);
  await w.coordC.post(`/api/timetable/versions/${v}/submit`, {});
  assert.equal((await w.admin.post(`/api/timetable/versions/${v}/review`, { decision: 'RETURN' })).body.error.code, 'REMARKS_REQUIRED');
  const back = await w.admin.post(`/api/timetable/versions/${v}/review`, { decision: 'RETURN', remarks: 'Move the lab off Friday' });
  assert.equal(back.body.data.status, 'DRAFT');
  assert.equal(back.body.data.review_remarks, 'Move the lab off Friday');
  await w.coordC.post(`/api/timetable/versions/${v}/submit`, {});
  assert.equal((await w.admin.post(`/api/timetable/versions/${v}/review`, { decision: 'APPROVE' })).body.data.status, 'APPROVED');
  await w.close();
});

test('publication needs a date inside the term; a faculty member is notified; the published view is shown to each person', async () => {
  const w = await world();
  // A faculty login linked to the first teacher, to receive the notification.
  const u = (await w.admin.post('/api/admin/users', { username: 'teacher.one', display_name: 'Teacher One', role: 'FACULTY', department_id: (await w.admin.get('/api/academic/departments')).body.data[0].id })).body.data;
  await w.admin.put(`/api/faculty/profiles/${w.fac[0].id}/login`, { user_id: u.user.id });
  const v = await draft(w);
  await w.coordC.post(`/api/timetable/versions/${v}/submit`, {});
  await w.admin.post(`/api/timetable/versions/${v}/review`, { decision: 'APPROVE' });
  assert.equal((await w.admin.post(`/api/timetable/versions/${v}/publish`, { effective_from: '2027-01-15' })).body.error.code, 'OUTSIDE_TERM');
  const pub = await w.admin.post(`/api/timetable/versions/${v}/publish`, { effective_from: '2026-08-01' });
  assert.equal(pub.status, 200, JSON.stringify(pub.body));
  assert.ok(pub.body.data.notified >= 1);

  const teacher = await signIn(w.base, 'teacher.one', u.temporaryPassword);
  const notes = (await teacher.get('/api/notifications')).body.data;
  assert.ok(notes.some((n: any) => n.kind === 'TIMETABLE_PUBLISHED'));

  const mine = (await teacher.get(`/api/timetable/terms/${w.term.id}/published?date=2026-08-10`)).body.data;
  assert.ok(mine.sessions.length > 0);
  assert.ok(mine.sessions.every((s: any) => s.teacher === w.fac[0].name), 'a teacher sees only their own classes');
  assert.ok(mine.sessions.every((s: any) => s.room), 'room numbers are shown');

  const coordView = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/published?date=2026-08-10`)).body.data;
  assert.equal(coordView.sessions.length, 5, 'the coordinator sees all three theory and two practical sessions');
  const before = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/published?date=2026-07-02`)).body.data;
  assert.equal(before.version_id, null, 'nothing applies before the effective date');
  await w.close();
});

test('publishing is blocked when timetable source data changed after the version was generated', async () => {
  const w = await world();
  const v = await draft(w);
  await w.coordC.post(`/api/timetable/versions/${v}/submit`, {});
  await w.admin.post(`/api/timetable/versions/${v}/review`, { decision: 'APPROVE' });
  const usedRoomId = Number((await w.store.list('timetable_sessions')).find(s => Number(s.version_id) === v)?.room_id);
  assert.ok(usedRoomId);
  await w.admin.put(`/api/rooms/rooms/${usedRoomId}/availability`, { term_id: w.term.id, windows: [
    { day_name: 'MON', start_time: '08:00', end_time: '13:00', status: 'AVAILABLE' }] });
  const result = await w.admin.post(`/api/timetable/versions/${v}/publish`, { effective_from: '2026-08-01' });
  assert.equal(result.status, 409, JSON.stringify(result.body));
  assert.equal(result.body.error.code, 'STALE_TIMETABLE', JSON.stringify(result.body));
  const version = (await w.store.get('timetable_versions', v))!;
  assert.equal(version.status, 'APPROVED', 'failed publication leaves the version unchanged');
  await w.close();
});

test('an unrelated unused room change does not stale a timetable candidate', async () => {
  const w = await world();
  const v = await draft(w);
  await w.coordC.post(`/api/timetable/versions/${v}/submit`, {});
  await w.admin.post(`/api/timetable/versions/${v}/review`, { decision: 'APPROVE' });
  // A spare classroom that no session uses; theory now fills the fixture classroom first.
  const spare = (await w.admin.post('/api/rooms/rooms', { room_code: 'R-SPARE', room_type_id: w.room.room_type_id, capacity: 70 })).body.data;
  const sessions = (await w.store.list('timetable_sessions')).filter(s => Number(s.version_id) === v);
  assert.ok(sessions.every(s => Number(s.room_id) !== Number(spare.id)), 'spare classroom is unused by this candidate');
  await w.admin.put(`/api/rooms/rooms/${spare.id}/availability`, { term_id: w.term.id, windows: [
    { day_name: 'MON', start_time: '08:00', end_time: '13:00', status: 'AVAILABLE' }] });
  const result = await w.admin.post(`/api/timetable/versions/${v}/publish`, { effective_from: '2026-08-01' });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  await w.close();
});

test('a demo override does not bypass teacher or division clashes', async () => {
  const w = await world();
  const v = await draft(w);
  await w.coordC.post(`/api/timetable/versions/${v}/submit`, {});
  await w.admin.post(`/api/timetable/versions/${v}/review`, { decision: 'APPROVE' });
  const saved = (await w.store.list('timetable_sessions')).filter(s => Number(s.version_id) === v);
  const lab = saved.find(s => s.component === 'LAB');
  const theory = saved.find(s => s.component === 'THEORY');
  assert.ok(lab);
  assert.ok(theory);
  await w.store.transaction(tx => tx.update('timetable_sessions', Number(lab.id), {
    day_name: theory.day_name, start_time: theory.start_time, end_time: theory.end_time, faculty_id: theory.faculty_id,
  }));
  const result = await w.admin.post(`/api/timetable/versions/${v}/publish`, {
    effective_from: '2026-08-01', demo_override_reason: 'This must not override teacher or division clashes',
  });
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'INVALID_TIMETABLE');
  assert.ok(result.body.error.details.violations.some((x: any) => x.rule === 'H1'));
  assert.ok(result.body.error.details.violations.some((x: any) => x.rule === 'H3'));
  assert.equal((await w.store.get('timetable_versions', v))?.status, 'APPROVED');
  await w.close();
});

test('publishing with an explicit demo override records home-room and room-type exceptions', async () => {
  const w = await world();
  const alternate = (await w.admin.post('/api/rooms/rooms', {
    room_code: 'Z-ALT', room_type_id: w.room.room_type_id, capacity: 70,
  })).body.data;
  const v = await draft(w);
  const submitted = await w.coordC.post(`/api/timetable/versions/${v}/submit`, {});
  assert.equal(submitted.body.data?.status, 'SUBMITTED', JSON.stringify(submitted.body));
  const reviewed = await w.admin.post(`/api/timetable/versions/${v}/review`, { decision: 'APPROVE' });
  assert.equal(reviewed.body.data.status, 'APPROVED', JSON.stringify(reviewed.body));

  const session = (await w.store.list('timetable_sessions')).find(s => Number(s.version_id) === v);
  assert.ok(session);
  const home = (await w.store.list('section_room_assignments')).find(a =>
    Number(a.section_id) === Number(session.section_id) && a.purpose === 'HOME_ROOM');
  assert.ok(home);
  const alternateId = Number(home.room_id) === Number(alternate.id) ? Number(w.room.id) : Number(alternate.id);
  const theory = (await w.store.list('timetable_sessions')).find(s => Number(s.version_id) === v && s.component === 'THEORY');
  assert.ok(theory);
  await w.store.transaction(async tx => {
    await tx.update('section_room_assignments', Number(home.id), { room_id: alternateId });
    await tx.update('timetable_sessions', Number(theory.id), { room_id: Number(w.labRoom.id) });
  });

  const blocked = await w.admin.post(`/api/timetable/versions/${v}/publish`, { effective_from: '2026-08-01' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'INVALID_TIMETABLE', JSON.stringify(blocked.body));
  assert.ok(blocked.body.error.details.violations.some((x: any) => x.rule === 'H_HOME_ROOM'));
  assert.ok(blocked.body.error.details.violations.some((x: any) => x.rule === 'H5' && x.message.includes('ROOM_TYPE')), JSON.stringify(blocked.body));
  const reason = 'One-time demonstration publication approved by the administrator';
  const result = await w.admin.post(`/api/timetable/versions/${v}/publish`, {
    effective_from: '2026-08-01', demo_override_reason: reason,
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.data.demo_override, true);
  assert.deepEqual(result.body.data.override_rules.sort(), ['H5_ROOM_TYPE', 'H_HOME_ROOM']);
  assert.ok(result.body.data.override_violation_count > 0);
  const published = await w.store.get('timetable_versions', v);
  assert.equal(published?.status, 'PUBLISHED');
  assert.equal(published?.publish_override_reason, reason);
  assert.equal(published?.publish_override_count, result.body.data.override_violation_count);
  assert.deepEqual((published?.publish_override_rules as string[]).sort(), ['H5_ROOM_TYPE', 'H_HOME_ROOM']);
  const audit = (await w.store.list('audit_log')).find(a =>
    a.action === 'TIMETABLE_PUBLISHED_WITH_DEMO_OVERRIDE' && String(a.record_id) === String(v));
  assert.equal(audit?.summary.override_reason, reason);
  assert.equal((audit?.summary.violations as unknown[]).length, result.body.data.override_violation_count);
  const view = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/published?date=2026-08-10`)).body.data;
  assert.equal(view.publication_override.kind, 'DEMO');
  assert.deepEqual(view.publication_override.rules.sort(), ['H5_ROOM_TYPE', 'H_HOME_ROOM']);
  assert.equal(view.publication_override.reason, reason);
  await w.close();
});

test('editing a published timetable creates a new draft and leaves the published one unchanged; a second publication applies from its own date', async () => {
  const w = await world();
  const v1 = await draft(w);
  await w.coordC.post(`/api/timetable/versions/${v1}/submit`, {});
  await w.admin.post(`/api/timetable/versions/${v1}/review`, { decision: 'APPROVE' });
  await w.admin.post(`/api/timetable/versions/${v1}/publish`, { effective_from: '2026-08-01' });
  const sessions = (await w.coordC.get(`/api/timetable/versions/${v1}/sessions`)).body.data;
  const edit = await w.coordC.post(`/api/timetable/versions/${v1}/edits`, { op: 'REMOVE', session_key: sessions[0].session_key, reason: 'Class cancelled from September' });
  assert.equal(edit.status, 200);
  const v2 = edit.body.data.version_id;
  const stillPublished = (await w.coordC.get(`/api/timetable/versions/${v1}/sessions`)).body.data;
  assert.equal(stillPublished.length, sessions.length, 'the published version is not changed');
  await w.coordC.post(`/api/timetable/versions/${v2}/submit`, {});
  await w.admin.post(`/api/timetable/versions/${v2}/review`, { decision: 'APPROVE' });
  assert.equal((await w.admin.post(`/api/timetable/versions/${v2}/publish`, { effective_from: '2026-08-01' })).body.error.code, 'SAME_START');
  await w.admin.post(`/api/timetable/versions/${v2}/publish`, { effective_from: '2026-09-01' });
  const aug = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/published?date=2026-08-15`)).body.data;
  const sep = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/published?date=2026-09-10`)).body.data;
  assert.equal(aug.version_id, v1, 'August still follows the first timetable');
  assert.equal(sep.version_id, v2, 'from September the new timetable applies');
  assert.equal(sep.sessions.length, sessions.length - 1);
  await w.close();
});
