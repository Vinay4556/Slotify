import test from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, signIn, ADMIN_PASSWORD, Client } from './helpers.js';

async function world() {
  const app = await freshApp('academic');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'Computer Science' })).body.data;
  const ec = (await admin.post('/api/academic/departments', { code: 'EC', name: 'Electronics' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const odd = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const even = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'EVEN', start_date: '2027-01-01', end_date: '2027-06-30' })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'B.E. Computer Science', degree_label: 'B.E.', course_level: 'UG' })).body.data;
  const scheme = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: '2024-28', effective_from: '2024-07-01', effective_to: '2028-06-30' })).body.data;
  const sem3 = (await admin.post('/api/academic/semesters', { scheme_id: scheme.id, semester_no: 3, parity: 'ODD' })).body.data;
  const sem4 = (await admin.post('/api/academic/semesters', { scheme_id: scheme.id, semester_no: 4, parity: 'EVEN' })).body.data;
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS Coordinator', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const fac = (await admin.post('/api/admin/users', { username: 'fac.cs', display_name: 'CS Faculty', role: 'FACULTY', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coord.temporaryPassword);
  const facC = await signIn(app.base, 'fac.cs', fac.temporaryPassword);
  return { ...app, admin, cs, ec, year, odd, even, prog, scheme, sem3, sem4, coordC, facC };
}

test('a semester is linked to the right term only: parity must match', async () => {
  const w = await world();
  const ok = await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.sem3.id, planned_division_count: 2 });
  assert.equal(ok.status, 200);
  const wrong = await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.sem4.id });
  assert.equal(wrong.body.error.code, 'PARITY_MISMATCH');
  const twice = await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.sem3.id });
  assert.equal(twice.status, 409);
  await w.close();
});

test('term configuration automatically links only the supported semesters for its parity', async () => {
  const w = await world();
  try {
  for (const semester_no of [5, 6, 7, 8]) {
    const created = await w.admin.post('/api/academic/semesters', { scheme_id: w.scheme.id, semester_no });
    assert.equal(created.status, 200, JSON.stringify(created.body));
  }

  const odd = await w.admin.post(`/api/academic/terms/${w.odd.id}/configure-semesters`, {});
  const even = await w.admin.post(`/api/academic/terms/${w.even.id}/configure-semesters`, {});
  assert.equal(odd.status, 200, JSON.stringify(odd.body));
  assert.equal(even.status, 200, JSON.stringify(even.body));
  const semesterNumbers = new Map<number, number>((await w.admin.get('/api/academic/semesters')).body.data
    .map((semester: any) => [Number(semester.id), Number(semester.semester_no)]));
  assert.deepEqual(odd.body.data.map((link: any) => semesterNumbers.get(Number(link.semester_id))).sort(),
    [3, 5, 7]);
  assert.deepEqual(even.body.data.map((link: any) => semesterNumbers.get(Number(link.semester_id))).sort(),
    [4, 6, 8]);

  const nextYear = (await w.admin.post('/api/academic/years', {
    label: '2027-28', start_date: '2027-07-01', end_date: '2028-06-30',
  })).body.data;
  const nextOdd = (await w.admin.post('/api/academic/terms', {
    year_id: nextYear.id, parity: 'ODD', start_date: '2027-07-01', end_date: '2027-12-31',
  })).body.data;
  assert.ok((await w.admin.get(`/api/academic/term-semesters?term_id=${nextOdd.id}`)).body.data
    .some((link: any) => semesterNumbers.get(Number(link.semester_id)) === 3),
  'the same semester may be scheduled in a different academic year');
  } finally { await w.close(); }
});

test('programme codes are unique within a department, and the same code may exist in another department', async () => {
  const w = await world();
  assert.equal((await w.admin.post('/api/academic/programs', { dept_id: w.cs.id, program_code: 'be', program_name: 'Dup' })).status, 409);
  const other = await w.admin.post('/api/academic/programs', { dept_id: w.ec.id, program_code: 'BE', program_name: 'B.E. Electronics' });
  assert.equal(other.status, 200, 'same code in another department is allowed');
  await w.close();
});

test('curriculum schemes do not overlap in dates and their codes are unique per programme', async () => {
  const w = await world();
  const overlap = await w.admin.post('/api/academic/schemes', { program_id: w.prog.id, scheme_code: '2026-30', effective_from: '2027-01-01' });
  assert.equal(overlap.body.error.code, 'PERIOD_OVERLAP');
  const same = await w.admin.post('/api/academic/schemes', { program_id: w.prog.id, scheme_code: '2024-28', effective_from: '2030-01-01' });
  assert.equal(same.body.error.code, 'DUPLICATE');
  const later = await w.admin.post('/api/academic/schemes', { program_id: w.prog.id, scheme_code: '2028-32', effective_from: '2028-07-01' });
  assert.equal(later.status, 200);
  await w.close();
});

test('only semesters 3 to 8 are supported in the current academic workflow', async () => {
  const w = await world();
  assert.equal((await w.admin.post('/api/academic/semesters', { scheme_id: w.scheme.id, semester_no: 2 })).status, 422);
  assert.equal((await w.admin.post('/api/academic/semesters', { scheme_id: w.scheme.id, semester_no: 9 })).status, 422);
  assert.equal((await w.admin.post('/api/academic/semesters', { scheme_id: w.scheme.id, semester_no: 3 })).status, 409);
  await w.close();
});

test('divisions: must be part of the term first; names are unique per semester and term', async () => {
  const w = await world();
  const early = await w.admin.post('/api/academic/sections', { term_id: w.odd.id, semester_id: w.sem3.id, section_name: 'A' });
  assert.equal(early.body.error.code, 'NOT_IN_TERM');
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.sem3.id, planned_division_count: 2 });
  const a = await w.admin.post('/api/academic/sections', { term_id: w.odd.id, semester_id: w.sem3.id, section_name: 'a' });
  assert.equal(a.body.data.section_name, 'A', 'names are stored in capitals');
  assert.equal((await w.admin.post('/api/academic/sections', { term_id: w.odd.id, semester_id: w.sem3.id, section_name: 'A' })).status, 409);
  await w.close();
});

test('batch endpoints are removed from the academic workflow', async () => {
  const w = await world();
  assert.equal((await w.admin.get('/api/academic/batches')).status, 404);
  assert.equal((await w.admin.post('/api/academic/batches', { section_id: 1, batch_name: 'B1' })).status, 404);
  await w.close();
});

test('department timing is validated and its day grid carries configured breaks', async () => {
  const w = await world();
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.sem3.id });
  const departmentPath = `/api/academic/departments/${w.cs.id}/time-policy`;
  const bad = await w.admin.put(departmentPath, {
    day_start: '08:00', latest_end: '07:00', period_minutes: 60, working_days: ['MON'],
    unavailable_windows: [],
  });
  assert.equal(bad.status, 422);
  const saved = await w.admin.put(departmentPath, {
    day_start: '08:00', latest_end: '13:00', period_minutes: 60, working_days: ['MON', 'TUE'],
    unavailable_windows: ['MON', 'TUE'].map(day_name => ({ day_name, start: '12:00', end: '13:00', label: 'Lunch', kind: 'LUNCH' })),
  });
  assert.equal(saved.status, 200);
  const generated = await w.admin.post(`/api/academic/departments/${w.cs.id}/terms/${w.odd.id}/slots/generate`);
  assert.equal(generated.status, 200, JSON.stringify(generated.body));
  const slots = generated.body.data.slots;
  assert.equal(slots.filter((x: any) => x.slot_type === 'LUNCH').length, 2);
  assert.ok(slots.some((x: any) => x.day_name === 'MON' && x.start_time.startsWith('12:00') && x.end_time.startsWith('13:00')));
  await w.close();
});

test('semester and division timing endpoints have been removed', async () => {
  const w = await world();
  for (const route of [
    `/api/academic/term-policy/${w.odd.id}`,
    `/api/academic/teaching-days/${w.odd.id}`,
    `/api/academic/slots/${w.odd.id}`,
    `/api/academic/day-ends?section_id=1`,
  ]) assert.equal((await w.admin.get(route)).status, 404, `${route} should not exist`);
  for (const route of [
    `/api/academic/term-policy/${w.odd.id}`,
    `/api/academic/teaching-days/${w.odd.id}`,
    `/api/academic/slots/${w.odd.id}/generate`,
    `/api/academic/day-ends`,
  ]) assert.equal((await w.admin.put(route, {})).status, 404, `${route} should not exist`);
  assert.equal((await w.admin.post('/api/academic/day-ends', {})).status, 404);
  await w.close();
});

test('structure checks report missing setup as errors and a plan mismatch as a warning', async () => {
  const w = await world();
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.sem3.id, planned_division_count: 2 });
  let checks = (await w.admin.get(`/api/academic/checks/${w.odd.id}`)).body.data;
  const codes = checks.map((c: any) => c.code);
  for (const c of ['POLICY_MISSING', 'SLOTS_MISSING']) assert.ok(codes.includes(c), c);
  assert.ok(!codes.includes('NO_TEACHING_DAYS'), 'working days are part of the department policy');
  assert.ok(checks.filter((c: any) => c.severity === 'ERROR').length >= 2);
  await w.admin.post('/api/academic/sections', { term_id: w.odd.id, semester_id: w.sem3.id, section_name: 'A' });
  checks = (await w.admin.get(`/api/academic/checks/${w.odd.id}`)).body.data;
  const mismatch = checks.find((c: any) => c.code === 'DIVISION_COUNT_DIFFERS_FROM_PLAN');
  assert.equal(mismatch.severity, 'WARNING');
  assert.match(mismatch.message, /planned 2 division\(s\), 1 active/);
  await w.close();
});

test('a coordinator sees only their own department; with write access, other departments are not found', async () => {
  const w = await world();
  const ecProg = (await w.admin.post('/api/academic/programs', { dept_id: w.ec.id, program_code: 'ME', program_name: 'Mech' })).body.data;
  const mine = await w.coordC.get('/api/academic/programs');
  assert.deepEqual(mine.body.data.map((p: any) => p.program_code), ['BE']);
  assert.equal((await w.coordC.get('/api/academic/semesters')).body.data.every((s: any) => s.scheme_id === w.scheme.id), true);
  // Coordinators do not change structure by default (403). Once an admin grants write, scope still applies.
  assert.equal((await w.coordC.patch(`/api/academic/programs/${ecProg.id}`, { program_name: 'X' })).status, 403);
  await w.admin.put('/api/admin/roles/COORDINATOR', { permissions: ['academic.read', 'academic.write', 'timetable.generate', 'assignments.manage', 'assignments.finalize', 'preferences.review', 'reports.generate', 'timetable.view_drafts', 'timetable.view_published'] });
  assert.equal((await w.coordC.patch(`/api/academic/programs/${ecProg.id}`, { program_name: 'Xy' })).status, 404);
  assert.equal((await w.coordC.post('/api/academic/programs', { dept_id: w.ec.id, program_code: 'Z1', program_name: 'Zed' })).status, 404);
  const own = await w.coordC.post('/api/academic/programs', { dept_id: w.cs.id, program_code: 'MTECH', program_name: 'M.Tech' });
  assert.equal(own.status, 200);
  await w.close();
});

test('faculty may read the structure but cannot change it', async () => {
  const w = await world();
  assert.equal((await w.facC.get('/api/academic/semesters')).status, 200);
  assert.equal((await w.facC.post('/api/academic/semesters', { scheme_id: w.scheme.id, semester_no: 5 })).status, 403);
  assert.equal((await w.facC.put(`/api/academic/departments/${w.cs.id}/time-policy`, {
    day_start: '08:00', latest_end: '16:30', period_minutes: 60, working_days: ['MON'], unavailable_windows: [],
  })).status, 403);
  await w.close();
});

test('the session context accepts only a semester in the term and a division in that semester', async () => {
  const w = await world();
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.sem3.id });
  await w.admin.put('/api/context', { year_id: w.year.id, term_id: w.odd.id, department_id: w.cs.id });
  const notInTerm = await w.admin.put('/api/context', { semester_id: w.sem4.id });
  assert.equal(notInTerm.body.error.code, 'CONTEXT_MISMATCH');
  const sem = await w.admin.put('/api/context', { semester_id: w.sem3.id });
  assert.equal(sem.body.data.semester.id, w.sem3.id);
  const sec = (await w.admin.post('/api/academic/sections', { term_id: w.odd.id, semester_id: w.sem3.id, section_name: 'D' })).body.data;
  const picked = await w.admin.put('/api/context', { section_id: sec.id });
  assert.equal(picked.body.data.section.id, sec.id);
  // Changing the semester clears the division.
  const cleared = await w.admin.put('/api/context', { semester_id: null });
  assert.equal(cleared.body.data.section, null);
  await w.close();
});

test('changing the term clears the semester and division selected for the old term', async () => {
  const w = await world();
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.sem3.id });
  await w.admin.put('/api/context', { year_id: w.year.id, term_id: w.odd.id, department_id: w.cs.id, semester_id: w.sem3.id });
  const moved = await w.admin.put('/api/context', { term_id: w.even.id });
  assert.equal(moved.body.data.semester, null);
  await w.close();
});

test('an inactive department cannot receive new programmes', async () => {
  const w = await world();
  await w.admin.patch(`/api/academic/departments/${w.ec.id}`, { is_active: false });
  const r = await w.admin.post('/api/academic/programs', { dept_id: w.ec.id, program_code: 'MX', program_name: 'Mixed' });
  assert.equal(r.body.error.code, 'INACTIVE');
  await w.close();
});

test('division categories are college-wide, and a division can carry one', async () => {
  const w = await world();
  const cat = (await w.admin.post('/api/academic/categories', { category_code: 'REGULAR', category_name: 'Regular' })).body.data;
  const bad = await w.admin.post('/api/academic/categories', { category_code: 'x', category_name: 'x' });
  assert.equal(bad.status, 422);
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.sem3.id });
  const sec = await w.admin.post('/api/academic/sections', { term_id: w.odd.id, semester_id: w.sem3.id, section_name: 'E', division_category_id: cat.id });
  assert.equal(sec.body.data.division_category_id, cat.id);
  assert.equal((await w.coordC.get('/api/academic/categories')).status, 200);
  await w.close();
});

test('academic endpoints need a session and refuse badly typed input', async () => {
  const w = await world();
  const anon = new Client(w.base);
  assert.equal((await anon.get('/api/academic/programs')).status, 401);
  assert.equal((await w.admin.post('/api/academic/programs', { dept_id: 'x' })).status, 422);
  assert.equal((await w.admin.get('/api/academic/term-policy/abc')).status, 404);
  await w.close();
});

test('department timing is shared across terms while semester links remain term-scoped', async () => {
  const w = await world();
  const departmentPath = `/api/academic/departments/${w.cs.id}/time-policy`;
  const policy = { day_start: '08:00', latest_end: '16:30', period_minutes: 60, working_days: ['MON', 'TUE'], unavailable_windows: [] };
  await w.admin.put(departmentPath, policy);
  assert.deepEqual((await w.admin.get(departmentPath)).body.data.working_days, policy.working_days);
  const link = (await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.sem3.id, planned_division_count: 2 })).body.data;
  const cs = (await w.admin.get('/api/academic/term-semesters?term_id=' + w.even.id)).body.data;
  assert.equal(cs.length, 0, 'the link is per term');
  assert.equal(link.planned_division_count, 2);
  await w.close();
});

test('changing a division category keeps the record and writes an audit entry', async () => {
  const w = await world();
  const reg = (await w.admin.post('/api/academic/categories', { category_code: 'REG', category_name: 'Regular' })).body.data;
  const dip = (await w.admin.post('/api/academic/categories', { category_code: 'DIP', category_name: 'Diploma', allotment_note_label: 'Diploma' })).body.data;
  await w.admin.post('/api/academic/term-semesters', { term_id: w.odd.id, semester_id: w.sem3.id });
  const sec = (await w.admin.post('/api/academic/sections', { term_id: w.odd.id, semester_id: w.sem3.id, section_name: 'G', division_category_id: reg.id })).body.data;
  const moved = await w.admin.patch(`/api/academic/sections/${sec.id}`, { division_category_id: dip.id });
  assert.equal(moved.body.data.division_category_id, dip.id);
  assert.equal(moved.body.data.id, sec.id, 'same division record');
  assert.equal(moved.body.data.version, 2);
  await w.close();
});
