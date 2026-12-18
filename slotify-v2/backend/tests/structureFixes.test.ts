import test from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, signIn, ADMIN_PASSWORD, Client } from './helpers.js';
import { registerSlotUsageGuard } from '../src/academic/structure.js';

const POLICY = { day_start: '08:00', latest_end: '16:30', period_minutes: 60, working_days: ['MON', 'TUE'], unavailable_windows: [] };

async function world() {
  const app = await freshApp('fixes');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'Computer Science' })).body.data;
  const ec = (await admin.post('/api/academic/departments', { code: 'EC', name: 'Electronics' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const odd = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const even = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'EVEN', start_date: '2027-01-01', end_date: '2027-06-30' })).body.data;
  const ecProg = (await admin.post('/api/academic/programs', { dept_id: ec.id, program_code: 'BE', program_name: 'BE EC' })).body.data;
  const ecScheme = (await admin.post('/api/academic/schemes', { program_id: ecProg.id, scheme_code: 'EC24', effective_from: '2024-07-01', effective_to: '2028-06-30' })).body.data;
  const ecSem3 = (await admin.post('/api/academic/semesters', { scheme_id: ecScheme.id, semester_no: 3 })).body.data;
  const csProg = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const csScheme = (await admin.post('/api/academic/schemes', { program_id: csProg.id, scheme_code: 'CS24', effective_from: '2024-07-01', effective_to: '2028-06-30' })).body.data;
  const csSem3 = (await admin.post('/api/academic/semesters', { scheme_id: csScheme.id, semester_no: 3 })).body.data;
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS Coordinator', role: 'COORDINATOR', department_id: cs.id })).body.data;
  return { ...app, admin, cs, ec, year, odd, even, ecSem3, csSem3, csProg, csScheme, ecScheme, coordC: await signIn(app.base, 'coord.cs', coord.temporaryPassword) };
}

test('FIX 1: a coordinator context lists only divisions of their own department', async () => {
  const w = await world();
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.ecSem3.id });
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.csSem3.id });
  await w.admin.post('/api/academic/sections', { term_id: w.odd.id, semester_id: w.ecSem3.id, section_name: 'EC1' });
  await w.admin.post('/api/academic/sections', { term_id: w.odd.id, semester_id: w.csSem3.id, section_name: 'CS1' });
  const ctx = await w.coordC.put('/api/context', { year_id: w.year.id, term_id: w.odd.id, department_id: w.cs.id });
  const names = ctx.body.data.options.sections.map((x: any) => x.section_name);
  assert.deepEqual(names, ['CS1']);
  assert.deepEqual(ctx.body.data.options.semesters.map((x: any) => x.id), [w.csSem3.id]);
  await w.close();
});

test('FIX 2: division day-end route is removed — the endpoint returns 404', async () => {
  const w = await world();
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.csSem3.id });
  const sec = (await w.admin.post('/api/academic/sections', { term_id: w.odd.id, semester_id: w.csSem3.id, section_name: 'A' })).body.data;
  const r = await w.admin.post('/api/academic/day-ends', { section_id: sec.id, day_name: 'TUE', end_time: '12:00' });
  assert.equal(r.status, 404, 'day-ends POST must return 404');
  await w.close();
});

test('FIX 3: a semester can join a term only when the curriculum scheme is in force during that term', async () => {
  const w = await world();
  const late = (await w.admin.post('/api/academic/schemes', { program_id: w.csProg.id, scheme_code: 'CS30', effective_from: '2030-07-01' })).body.data;
  const lateSem = (await w.admin.post('/api/academic/semesters', { scheme_id: late.id, semester_no: 3 })).body.data;
  const r = await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: lateSem.id });
  assert.equal(r.body.error.code, 'SCHEME_NOT_VALID_FOR_TERM');
  const ok = await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.csSem3.id });
  assert.equal(ok.status, 200);
  await w.close();
});

test('FIX 4: a switched-off semester link cannot receive new divisions; a switched-off semester cannot join terms', async () => {
  const w = await world();
  const link = (await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.csSem3.id })).body.data;
  await w.admin.patch(`/api/academic/term-semesters/${link.id}`, { is_active: false });
  const r = await w.admin.post('/api/academic/sections', { term_id: w.odd.id, semester_id: w.csSem3.id, section_name: 'Q' });
  assert.equal(r.body.error.code, 'LINK_INACTIVE');
  await w.admin.patch(`/api/academic/semesters/${w.csSem3.id}`, { is_active: false });
  const other = (await w.admin.post('/api/academic/term-semesters', { term_id: w.even.id, semester_id: w.csSem3.id }));
  assert.equal(other.body.error.code, 'INACTIVE');
  await w.close();
});

test('FIX 5: stale slot grids warn after a policy update and clear on regeneration', async () => {
  const w = await world();
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.csSem3.id });
  const slotsPath = `/api/academic/departments/${w.cs.id}/terms/${w.odd.id}/slots/generate`;
  await w.admin.put(`/api/academic/departments/${w.cs.id}/time-policy`, POLICY);
  await w.admin.post(slotsPath);
  let checks = (await w.admin.get(`/api/academic/checks/${w.odd.id}`)).body.data;
  assert.ok(!checks.some((c: any) => c.code === 'SLOTS_OUT_OF_DATE'));
  await w.store.transaction(tx => tx.update('department_term_scheduling_policies', w.cs.id, { ...POLICY, latest_end: '16:00' }));
  checks = (await w.admin.get(`/api/academic/checks/${w.odd.id}`)).body.data;
  assert.ok(checks.some((c: any) => c.code === 'SLOTS_OUT_OF_DATE' && c.severity === 'WARNING'));
  await w.admin.post(slotsPath);
  checks = (await w.admin.get(`/api/academic/checks/${w.odd.id}`)).body.data;
  assert.ok(!checks.some((c: any) => c.code === 'SLOTS_OUT_OF_DATE'));
  await w.close();
});

test('FIX 6: schemes, semesters and categories can be corrected and switched off', async () => {
  const w = await world();
  const sch = await w.admin.patch(`/api/academic/schemes/${w.csScheme.id}`, { effective_to: '2029-06-30' });
  assert.equal(sch.body.data.effective_to, '2029-06-30');
  const off = await w.admin.patch(`/api/academic/schemes/${w.csScheme.id}`, { is_active: false });
  assert.equal(off.body.data.is_active, false);
  const badDates = await w.admin.patch(`/api/academic/schemes/${w.csScheme.id}`, { effective_to: '2020-01-01' });
  assert.equal(badDates.status, 422);
  const sem = await w.admin.patch(`/api/academic/semesters/${w.csSem3.id}`, { parity: 'ODD' });
  assert.equal(sem.body.data.parity, 'ODD');
  const cat = (await w.admin.post('/api/academic/categories', { category_code: 'REG', category_name: 'Regular' })).body.data;
  const renamed = await w.admin.patch(`/api/academic/categories/${cat.id}`, { category_name: 'Regular division', is_active: false });
  assert.equal(renamed.body.data.category_name, 'Regular division');
  assert.equal(renamed.body.data.is_active, false);
  assert.equal((await w.coordC.patch(`/api/academic/schemes/${w.csScheme.id}`, { is_active: true })).status, 403);
  await w.close();
});

test('FIX 6b: a scheme edit that overlaps another scheme of the programme is refused', async () => {
  const w = await world();
  const second = (await w.admin.post('/api/academic/schemes', { program_id: w.csProg.id, scheme_code: 'CS28', effective_from: '2028-07-01' })).body.data;
  const r = await w.admin.patch(`/api/academic/schemes/${second.id}`, { effective_from: '2027-01-01' });
  assert.equal(r.body.error.code, 'PERIOD_OVERLAP');
  await w.close();
});

test('FIX 7: slot regeneration is refused while a registered guard reports use', async () => {
  const w = await world();
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.csSem3.id });
  await w.admin.put(`/api/academic/departments/${w.cs.id}/time-policy`, POLICY);
  const slotsPath = `/api/academic/departments/${w.cs.id}/terms/${w.odd.id}/slots/generate`;
  const unregister = registerSlotUsageGuard(async termId => (termId === w.odd.id ? 'Sessions use these slots' : null));
  try {
    const blocked = await w.admin.post(slotsPath);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body.error.code, 'SLOTS_IN_USE');
    const other = await w.admin.post(`/api/academic/departments/${w.cs.id}/terms/${w.even.id}/slots/generate`);
    assert.notEqual(other.body.error?.code, 'SLOTS_IN_USE', 'other terms are not affected');
  } finally {
    unregister();
  }
  const freed = await w.admin.post(slotsPath);
  assert.equal(freed.status, 200);
  await w.close();
});

test('FIX 5b: department slots cannot be generated before a department policy exists', async () => {
  const w = await world();
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.csSem3.id });
  const r = await w.admin.post(`/api/academic/departments/${w.cs.id}/terms/${w.odd.id}/slots/generate`);
  assert.equal(r.body.error.code, 'POLICY_MISSING');
  await w.close();
});

test('FIX 8: a programme declares its largest semester, and semesters above it are refused', async () => {
  const w = await world();
  const limited = await w.admin.patch(`/api/academic/programs/${w.csProg.id}`, { max_semesters: 7 });
  assert.equal(limited.body.data.max_semesters, 7);
  const over = await w.admin.post('/api/academic/semesters', { scheme_id: w.csScheme.id, semester_no: 8 });
  assert.equal(over.body.error.code, 'SEMESTER_ABOVE_LIMIT');
  const ok = await w.admin.post('/api/academic/semesters', { scheme_id: w.csScheme.id, semester_no: 7 });
  assert.equal(ok.status, 200);
  const tooLow = await w.admin.patch(`/api/academic/programs/${w.csProg.id}`, { max_semesters: 5 });
  assert.equal(tooLow.body.error.code, 'IN_USE', 'cannot set a limit below an existing semester');
  const cap = await w.admin.patch(`/api/academic/programs/${w.csProg.id}`, { max_semesters: 13 });
  assert.equal(cap.status, 422);
  await w.close();
});

test('FIX 8b: without a programme limit, semester numbers stop at the supported ceiling of 8', async () => {
  const w = await world();
  assert.equal((await w.admin.post('/api/academic/semesters', { scheme_id: w.csScheme.id, semester_no: 8 })).status, 200);
  assert.equal((await w.admin.post('/api/academic/semesters', { scheme_id: w.csScheme.id, semester_no: 9 })).status, 422);
  await w.close();
});

test('FIX 9: a session cannot be used to read another department through context PUT with a foreign semester', async () => {
  const w = await world();
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.ecSem3.id });
  await w.admin.put('/api/context', { year_id: w.year.id, term_id: w.odd.id, department_id: w.cs.id });
  const r = await w.coordC.put('/api/context', { semester_id: w.ecSem3.id });
  assert.equal(r.status, 422);
  const c = new Client(w.base);
  assert.equal((await c.get('/api/context')).status, 401);
  await w.close();
});
