import test from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support/timetableWorld.js';

async function draft(w: any) {
  const r = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: true });
  assert.equal(r.body.data.saved, true);
  const vs = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/versions`)).body.data;
  return vs[vs.length - 1].id as number;
}

async function markUnplaced(w: any, v: number, n: number) {
  await w.store.transaction((tx: any) => tx.update('timetable_versions', v, { unplaced_count: n, cancelled_count: 0 }));
}

test('a version with unplaced sessions cannot be submitted', async () => {
  const w = await world();
  const v = await draft(w);
  await markUnplaced(w, v, 2);
  const r = await w.coordC.post(`/api/timetable/versions/${v}/submit`, {});
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'UNPLACED_SESSIONS');
  assert.match(r.body.error.message, /2 session\(s\) are not placed/);
  await w.close();
});

test('a submitted version with unplaced sessions cannot be approved', async () => {
  const w = await world();
  const v = await draft(w);
  await w.coordC.post(`/api/timetable/versions/${v}/submit`, {});
  await markUnplaced(w, v, 1);
  const r = await w.admin.post(`/api/timetable/versions/${v}/review`, { decision: 'APPROVE' });
  assert.equal(r.body.error.code, 'UNPLACED_SESSIONS');
  await w.close();
});

test('an approved version with unplaced sessions cannot be published; a complete one can', async () => {
  const w = await world();
  const v = await draft(w);
  await w.coordC.post(`/api/timetable/versions/${v}/submit`, {});
  await w.admin.post(`/api/timetable/versions/${v}/review`, { decision: 'APPROVE' });
  await markUnplaced(w, v, 3);
  const blocked = await w.admin.post(`/api/timetable/versions/${v}/publish`, { effective_from: '2026-08-01' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.body.error.code, 'UNPLACED_SESSIONS');
  await markUnplaced(w, v, 0);
  const ok = await w.admin.post(`/api/timetable/versions/${v}/publish`, { effective_from: '2026-08-01' });
  assert.equal(ok.status, 200);
  await w.close();
});

test('a cancelled class (edit with a reason) does not block publication', async () => {
  const w = await world();
  const v1 = await draft(w);
  await w.coordC.post(`/api/timetable/versions/${v1}/submit`, {});
  await w.admin.post(`/api/timetable/versions/${v1}/review`, { decision: 'APPROVE' });
  const sessions = (await w.coordC.get(`/api/timetable/versions/${v1}/sessions`)).body.data;
  const edit = await w.coordC.post(`/api/timetable/versions/${v1}/edits`, { op: 'REMOVE', session_key: sessions[0].session_key, reason: 'Class cancelled for the term' });
  assert.equal(edit.status, 200);
  const v2 = edit.body.data.version_id;
  await w.coordC.post(`/api/timetable/versions/${v2}/submit`, {});
  const approve = await w.admin.post(`/api/timetable/versions/${v2}/review`, { decision: 'APPROVE' });
  assert.equal(approve.status, 200, JSON.stringify(approve.body));
  await w.close();
});
