import test from 'node:test';
import assert from 'node:assert/strict';
import { twoDepartments, saveDraft } from './support/twoDepartments.js';

const ruleOf = (rep: any, id: string) => rep.rules.find((r: any) => r.rule_id === id);
// Anything that identifies the CS department's data. None of it may appear in the EC coordinator's report.
const CS_MARKERS = ['CS501', 'CS Teacher Alpha', 'CS Teacher Gamma', 'CS Department', 'BE-CS', 'CS24'];

test('readiness: a coordinator sees only their own department\'s timetable status', async () => {
  const w = await twoDepartments({ sharedRooms: 2, label: 'rdy1' });
  // CS saves three versions; EC saves one. EC's status must describe EC's version 1 only.
  for (let i = 0; i < 3; i++) await saveDraft(w.cs.coord, w.term.id);
  const ecDraft = await saveDraft(w.ec.coord, w.term.id);
  assert.equal(ecDraft.version_no, 1);

  const ec = await w.ec.coord.get(`/api/readiness/terms/${w.term.id}`);
  assert.equal(ec.status, 200);
  const current = ruleOf(ec.body.data, 'TIMETABLE-CURRENT');
  assert.ok(current, 'EC has a saved version, so its timetable rules are reported');
  assert.deepEqual(current.messages, ['Version 1 is current'], JSON.stringify(current));

  // CS sees its own latest version (3), not EC's.
  const cs = (await w.cs.coord.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  assert.deepEqual(ruleOf(cs, 'TIMETABLE-CURRENT').messages, ['Version 3 is current']);
});

test('readiness: a coordinator with no saved version is not shown another department\'s version', async () => {
  const w = await twoDepartments({ sharedRooms: 2, label: 'rdy2' });
  await saveDraft(w.cs.coord, w.term.id);
  const ec = (await w.ec.coord.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  assert.equal(ruleOf(ec, 'TIMETABLE-CURRENT'), undefined, 'no EC version exists, so no timetable status is reported');
  assert.equal(ruleOf(ec, 'H1').status, 'NOT_CHECKED');
});

test('readiness: another department\'s faculty names never appear in a coordinator\'s report', async () => {
  const w = await twoDepartments({ sharedRooms: 2, label: 'rdy3' });
  // A CS teacher with no designation produces a FACULTY-DATA warning for CS.
  await w.store.transaction(tx => tx.update('faculty_profiles', w.cs.teacher.id, { designation_id: null }));
  await saveDraft(w.cs.coord, w.term.id);

  const ec = await w.ec.coord.get(`/api/readiness/terms/${w.term.id}`);
  const text = JSON.stringify(ec.body);
  for (const m of CS_MARKERS) assert.ok(!text.includes(m), `EC report leaks "${m}": ${text}`);

  // CS still gets its own warning, and the administrator sees everything.
  const cs = (await w.cs.coord.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  assert.ok(ruleOf(cs, 'FACULTY-DATA').messages.some((m: string) => m.includes('CS Teacher Alpha')));
  const admin = (await w.admin.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  assert.ok(ruleOf(admin, 'FACULTY-DATA').messages.some((m: string) => m.includes('CS Teacher Alpha')));
});

test('readiness: the generator gate of one department is not affected by another department\'s unplaced sessions', async () => {
  const w = await twoDepartments({ sharedRooms: 1, label: 'rdy4' });
  // CS takes the only room; EC's saved draft cannot place anything.
  const csDraft = await saveDraft(w.cs.coord, w.term.id);
  await w.cs.coord.post(`/api/timetable/versions/${csDraft.version_id}/submit`);
  const ecDraft = await saveDraft(w.ec.coord, w.term.id);
  assert.equal(ecDraft.placed, 0);
  const cs = (await w.cs.coord.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  assert.equal(ruleOf(cs, 'TIMETABLE-HARD').status, 'PASSED', 'CS readiness must describe CS\'s version, not EC\'s');
  const ec = (await w.ec.coord.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  assert.equal(ruleOf(ec, 'TIMETABLE-HARD').status, 'BLOCKER');
});

test('readiness: students and faculty cannot read the readiness report', async () => {
  const w = await twoDepartments({ sharedRooms: 1, label: 'rdy5' });
  const u = (await w.admin.post('/api/admin/users', { username: 'fac.ec', display_name: 'EC Faculty', role: 'FACULTY', department_id: w.ec.dept.id })).body.data;
  const { signIn } = await import('./helpers.js');
  const fac = await signIn(w.base, 'fac.ec', u.temporaryPassword);
  const r = await fac.get(`/api/readiness/terms/${w.term.id}`);
  assert.equal(r.status, 403);
});

test('dashboard readiness APIs: a coordinator cannot read another department\'s allocation readiness or versions', async () => {
  const w = await twoDepartments({ sharedRooms: 2, label: 'rdy6' });
  const csDraft = await saveDraft(w.cs.coord, w.term.id);
  const own = await w.ec.coord.get(`/api/allocation/terms/${w.term.id}/readiness`);
  assert.equal(own.status, 200);
  assert.ok(!JSON.stringify(own.body).includes('CS501'), 'EC allocation readiness lists only EC demand');
  const other = await w.ec.coord.get(`/api/allocation/terms/${w.term.id}/readiness?department_id=${w.cs.dept.id}`);
  assert.equal(other.status, 404, 'asking for another department is refused in the backend');
  const versions = (await w.ec.coord.get(`/api/timetable/terms/${w.term.id}/versions`)).body.data;
  assert.ok(!versions.some((v: any) => v.id === csDraft.version_id), 'CS versions are not listed to EC');
});
