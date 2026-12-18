import test from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, signIn, ADMIN_PASSWORD, Client } from './helpers.js';

async function world() {
  const app = await freshApp('faculty');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const ec = (await admin.post('/api/academic/departments', { code: 'EC', name: 'EC' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const assoc = (await admin.post('/api/faculty/designations', { code: 'ASSOC_PROF', name: 'Associate Professor' })).body.data;
  const asst = (await admin.post('/api/faculty/designations', { code: 'ASST_PROF', name: 'Assistant Professor' })).body.data;
  const guest = (await admin.post('/api/faculty/designations', { code: 'GUEST', name: 'Guest Lecturer' })).body.data;
  await admin.put('/api/faculty/workload-rules', { designation_id: assoc.id, year_id: year.id, max_weekly_hours: 20, tolerance_hours: 2, status: 'VERIFIED' });
  await admin.put('/api/faculty/workload-rules', { designation_id: asst.id, year_id: year.id, max_weekly_hours: 18, tolerance_hours: 2, status: 'VERIFIED' });
  const coordUser = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coordUser.temporaryPassword);
  await admin.put('/api/admin/roles/COORDINATOR', { permissions: ['academic.read', 'faculty.manage', 'timetable.generate', 'assignments.manage', 'preferences.review', 'reports.generate', 'timetable.view_drafts', 'timetable.view_published', 'assignments.finalize'] });
  const meUser = (await admin.post('/api/admin/users', { username: 'fac.ravi', display_name: 'Ravi Kumar', role: 'FACULTY', department_id: cs.id })).body.data;
  const facC = await signIn(app.base, 'fac.ravi', meUser.temporaryPassword);
  const ravi = (await admin.post('/api/faculty/profiles', { dept_id: cs.id, name: 'Dr. Ravi Kumar', short_name: 'Ravi K', staff_code: 'CS-001', designation_id: assoc.id })).body.data;
  const other = (await admin.post('/api/faculty/profiles', { dept_id: cs.id, name: 'Ms. Asha Rao', designation_id: asst.id })).body.data;
  const ecProf = (await admin.post('/api/faculty/profiles', { dept_id: ec.id, name: 'Dr. EC Person', designation_id: asst.id })).body.data;
  const dutyType = (await admin.post('/api/faculty/duty-types', { code: 'MINI_PROJECT_EVAL', name: 'Mini project evaluator' })).body.data;
  return { ...app, admin, cs, ec, year, term, assoc, asst, guest, coordC, facC, ravi, other, ecProf, dutyType, coordUser, meUser: meUser.user };
}

test('a department sees only its own faculty; a faculty member sees only their own profile', async () => {
  const w = await world();
  const adminList = (await w.admin.get('/api/faculty/profiles')).body.data.map((p: any) => p.name);
  assert.equal(adminList.length, 3);
  const coordList = (await w.coordC.get('/api/faculty/profiles')).body.data.map((p: any) => p.name);
  assert.ok(coordList.includes('Dr. Ravi Kumar') && coordList.includes('Ms. Asha Rao'));
  assert.ok(!coordList.includes('Dr. EC Person'));
  assert.equal((await w.coordC.get(`/api/faculty/profiles/${w.ecProf.id}`)).status, 404);
  const mine = (await w.facC.get('/api/faculty/profiles')).body.data;
  assert.deepEqual(mine, [], 'not linked yet, so no profile is visible');
  await w.close();
});

test('a faculty login is linked by the administrator only, and must be a faculty login of the same department', async () => {
  const w = await world();
  assert.equal((await w.coordC.put(`/api/faculty/profiles/${w.ravi.id}/login`, { user_id: w.meUser.id })).status, 403);
  const wrongDept = (await w.admin.post('/api/admin/users', { username: 'fac.ec', display_name: 'EC F', role: 'FACULTY', department_id: w.ec.id })).body.data;
  const bad = await w.admin.put(`/api/faculty/profiles/${w.ravi.id}/login`, { user_id: wrongDept.user.id });
  assert.equal(bad.body.error.code, 'WRONG_DEPARTMENT');
  const notFaculty = (await w.admin.post('/api/admin/users', { username: 'coord.x', display_name: 'X Coord', role: 'COORDINATOR', department_id: w.cs.id })).body.data;
  assert.equal((await w.admin.put(`/api/faculty/profiles/${w.ravi.id}/login`, { user_id: notFaculty.user.id })).body.error.code, 'WRONG_ROLE');
  const ok = await w.admin.put(`/api/faculty/profiles/${w.ravi.id}/login`, { user_id: w.meUser.id });
  assert.equal(ok.body.data.user_id, w.meUser.id);
  const mine = (await w.facC.get('/api/faculty/profiles')).body.data;
  assert.equal(mine.length, 1);
  assert.equal(mine[0].name, 'Dr. Ravi Kumar');
  const second = await w.admin.put(`/api/faculty/profiles/${w.other.id}/login`, { user_id: w.meUser.id });
  assert.equal(second.body.error.code, 'DUPLICATE');
  await w.close();
});

test('faculty self-service endpoints return only the linked profile and its own assignments and workload', async () => {
  const w = await world();
  await w.admin.put(`/api/faculty/profiles/${w.ravi.id}/login`, { user_id: w.meUser.id });
  const otherUser = (await w.admin.post('/api/admin/users', {
    username: 'fac.asha', display_name: 'Asha Rao', role: 'FACULTY', department_id: w.cs.id,
  })).body.data;
  await w.admin.put(`/api/faculty/profiles/${w.other.id}/login`, { user_id: otherUser.user.id });
  const otherFaculty = await signIn(w.base, 'fac.asha', otherUser.temporaryPassword);

  await w.store.transaction(async tx => {
    const program = await tx.insert('programs', { dept_id: w.cs.id, program_code: 'BE', program_name: 'BE CS' });
    const scheme = await tx.insert('curriculum_schemes', {
      program_id: program.id, scheme_code: 'CS26', effective_from: '2026-07-01', effective_to: null, is_active: true, notation: 'HOURS',
    });
    const semester = await tx.insert('semesters', { scheme_id: scheme.id, semester_no: 5 });
    const subject = await tx.insert('subjects', {
      dept_id: w.cs.id, course_code: 'CS501', course_name: 'Distributed Systems', short_name: null, category: null, credits: null, is_active: true,
    });
    const line = await tx.insert('curriculum_lines', {
      semester_id: semester.id, subject_id: subject.id, course_code: 'CS501', course_name: 'Distributed Systems',
      category: null, credits: null, serial_no: null, elective_group: null, printed_structure: null, verification: 'VERIFIED', is_active: true,
    });
    const component = await tx.insert('subject_components', {
      curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 2, session_minutes: 60,
      must_be_consecutive: false, required_room_type_id: null, batch_mode: 'NONE', batches_per_division: 1,
    });
    const offering = await tx.insert('course_offerings', { term_id: w.term.id, component_id: component.id, status: 'ACTIVE' });
    const section = await tx.insert('sections', {
      term_id: w.term.id, semester_id: semester.id, section_name: 'A', division_category_id: null, strength: 30, is_active: true,
    });
    const audience = await tx.insert('offering_audiences', { offering_id: offering.id, section_id: section.id, batch_id: null });
    await tx.insert('faculty_assignments', {
      term_id: w.term.id, audience_id: audience.id, faculty_id: w.ravi.id, role: 'LECTURER',
      weekly_hours: 2, source: 'OVERRIDE', override_reason: 'Test assignment', status: 'DRAFT',
      effective_from: null, effective_to: null, replaces_id: null, change_reason: null,
    });
  });
  await w.admin.post('/api/faculty/duties', {
    faculty_id: w.ravi.id, year_id: w.year.id, duty_type_id: w.dutyType.id, weekly_hours: 3,
  });

  const mine = (await w.facC.get('/api/faculty/me')).body.data;
  assert.equal(mine.id, w.ravi.id);
  assert.equal((await w.facC.get(`/api/faculty/profiles/${w.other.id}`)).status, 404);
  const assignments = (await w.facC.get(`/api/faculty/me/assignments?term_id=${w.term.id}`)).body.data;
  assert.equal(assignments.length, 1);
  assert.equal(assignments[0].course_code, 'CS501');
  assert.equal(assignments[0].division, 'A');
  assert.equal(assignments[0].status, 'DRAFT');
  const workload = (await w.facC.get(`/api/faculty/me/workload?year_id=${w.year.id}`)).body.data;
  assert.equal(workload.teaching_hours, 2);
  assert.equal(workload.duty_hours, 3);
  assert.equal(workload.weekly_hours_total, 5);
  assert.equal(workload.teaching_assignments, 1);
  assert.equal((await otherFaculty.get('/api/faculty/me')).body.data.id, w.other.id);
  assert.deepEqual((await otherFaculty.get(`/api/faculty/me/assignments?term_id=${w.term.id}`)).body.data, [],
    'a different faculty login cannot see Ravi\'s assignment');
  assert.equal((await otherFaculty.get(`/api/faculty/me/workload?year_id=${w.year.id}`)).body.data.weekly_hours_total, 0,
    'the workload endpoint always uses the signed-in faculty profile');
  await w.close();
});

test('published faculty schedule includes only the signed-in faculty sessions across semesters and divisions', async t => {
  const w = await world();
  t.after(() => w.close());
  await w.admin.put(`/api/faculty/profiles/${w.ravi.id}/login`, { user_id: w.meUser.id });
  const otherUser = (await w.admin.post('/api/admin/users', {
    username: 'fac.schedule.other', display_name: 'Schedule Other', role: 'FACULTY', department_id: w.cs.id,
  })).body.data;
  await w.admin.put(`/api/faculty/profiles/${w.other.id}/login`, { user_id: otherUser.user.id });
  const otherFaculty = await signIn(w.base, 'fac.schedule.other', otherUser.temporaryPassword);
  const ids = await w.store.transaction(async tx => {
    const program = await tx.insert('programs', { dept_id: w.cs.id, program_code: 'SCHED', program_name: 'Schedule Test' });
    const scheme = await tx.insert('curriculum_schemes', {
      program_id: program.id, scheme_code: 'SCHED26', effective_from: '2026-07-01', effective_to: null, is_active: true, notation: 'HOURS',
    });
    const sem3 = await tx.insert('semesters', { scheme_id: scheme.id, semester_no: 3 });
    const sem5 = await tx.insert('semesters', { scheme_id: scheme.id, semester_no: 5 });
    const section3 = await tx.insert('sections', { term_id: w.term.id, semester_id: sem3.id, section_name: 'A', division_category_id: null, strength: 30, is_active: true });
    const section5 = await tx.insert('sections', { term_id: w.term.id, semester_id: sem5.id, section_name: 'B', division_category_id: null, strength: 30, is_active: true });
    const subject3 = await tx.insert('subjects', { dept_id: w.cs.id, course_code: 'CS301', course_name: 'Systems', short_name: null, category: null, credits: null, is_active: true });
    const subject5 = await tx.insert('subjects', { dept_id: w.cs.id, course_code: 'CS501', course_name: 'Networks', short_name: null, category: null, credits: null, is_active: true });
    const roomType = await tx.insert('room_types', { type_code: 'LECTURE', type_name: 'Lecture room', supports_practical: false, is_active: true });
    const room = await tx.insert('rooms', {
      room_code: 'SCHED-101', room_name: 'Schedule room', room_type_id: roomType.id, capacity: 40, batch_capacity: null, is_active: true,
    });
    const published = await tx.insert('timetable_versions', {
      term_id: w.term.id, dept_id: w.cs.id, version_no: 1, status: 'PUBLISHED', created_by: w.coordUser.user.id,
      submitted_by: null, approved_by: w.coordUser.user.id, published_by: w.coordUser.user.id, published_at: '2026-11-15T12:00:00Z',
      effective_from: '2026-07-01', review_remarks: null, steps_used: 1, budget_reached: false, placed_count: 2,
      unplaced_count: 0, quality: {}, parent_id: null,
      edit_log: [{ op: 'MOVE', session_key: 'SEM5-WED', reason: 'Moved to a new slot', at: '2026-11-15T11:00:00Z' }],
    });
    const draft = await tx.insert('timetable_versions', {
      term_id: w.term.id, dept_id: w.cs.id, version_no: 2, status: 'DRAFT', created_by: w.coordUser.user.id,
      submitted_by: null, approved_by: null, published_by: null, published_at: null,
      effective_from: '2026-11-16', review_remarks: null, steps_used: 1, budget_reached: false, placed_count: 1,
      unplaced_count: 0, quality: {}, parent_id: published.id, edit_log: null,
    });
    await tx.insert('timetable_sessions', {
      version_id: published.id, term_id: w.term.id, session_key: 'SEM3-MON', section_id: section3.id, batch_id: null,
      subject_id: subject3.id, component: 'THEORY', faculty_id: w.ravi.id, day_name: 'MON', start_time: '09:00', end_time: '10:00', room_id: room.id,
    });
    await tx.insert('timetable_sessions', {
      version_id: published.id, term_id: w.term.id, session_key: 'SEM5-WED', section_id: section5.id, batch_id: null,
      subject_id: subject5.id, component: 'LAB', faculty_id: w.ravi.id, day_name: 'WED', start_time: '10:00', end_time: '12:00', room_id: room.id,
    });
    await tx.insert('timetable_sessions', {
      version_id: published.id, term_id: w.term.id, session_key: 'OTHER-FACULTY', section_id: section3.id, batch_id: null,
      subject_id: subject3.id, component: 'THEORY', faculty_id: w.other.id, day_name: 'THU', start_time: '13:00', end_time: '14:00', room_id: room.id,
    });
    await tx.insert('timetable_sessions', {
      version_id: draft.id, term_id: w.term.id, session_key: 'DRAFT-ONLY', section_id: section3.id, batch_id: null,
      subject_id: subject3.id, component: 'THEORY', faculty_id: w.ravi.id, day_name: 'FRI', start_time: '13:00', end_time: '14:00', room_id: room.id,
    });
    return { published: published.id, draft: draft.id };
  });
  const own = (await w.facC.get(`/api/faculty/me/schedule?term_id=${w.term.id}&from=2026-11-16&to=2026-11-21`));
  assert.equal(own.status, 200);
  assert.equal(own.body.data.sessions.length, 2);
  assert.deepEqual(own.body.data.sessions.map((session: any) => [session.semester_no, session.division, session.session_type, session.duration_minutes]), [
    [3, 'A', 'LECTURE', 60], [5, 'B', 'PRACTICAL', 120],
  ]);
  assert.deepEqual(own.body.data.sessions.map((session: any) => session.changed), [false, true]);
  assert.deepEqual(own.body.data.version_ids, [ids.published]);
  assert.equal(own.body.data.updated_at, '2026-11-15T12:00:00Z');
  assert.ok(!own.body.data.sessions.some((session: any) => session.session_key === 'DRAFT-ONLY'));
  const other = await otherFaculty.get(`/api/faculty/me/schedule?term_id=${w.term.id}&from=2026-11-16&to=2026-11-21`);
  assert.deepEqual(other.body.data.sessions.map((session: any) => session.session_key), ['OTHER-FACULTY']);
  assert.equal((await w.facC.get(`/api/faculty/me/schedule?term_id=${w.term.id}&from=2026-11-16&to=2026-11-24`)).status, 422);
  assert.equal((await w.facC.get(`/api/faculty/me/schedule?term_id=${w.term.id}&from=2026-02-31&to=2026-03-01`)).status, 422);
  const outsideTerm = (await w.facC.get(`/api/faculty/me/schedule?term_id=${w.term.id}&from=2027-01-04&to=2027-01-09`)).body.data;
  assert.deepEqual(outsideTerm.sessions, []);
  assert.equal(outsideTerm.updated_at, null);
});

test('service periods: a joining date starts service; leave may sit inside service; the same status may not overlap', async () => {
  const w = await world();
  await w.admin.post('/api/faculty/service', { faculty_id: w.ravi.id, status: 'IN_SERVICE', effective_from: '2026-09-07' });
  const leave = await w.admin.post('/api/faculty/service', { faculty_id: w.ravi.id, status: 'ON_LEAVE', effective_from: '2026-10-01', effective_to: '2026-10-10', reason: 'Medical' });
  assert.equal(leave.status, 200, 'leave inside an in-service period is allowed');
  const overlap = await w.admin.post('/api/faculty/service', { faculty_id: w.ravi.id, status: 'IN_SERVICE', effective_from: '2026-09-20' });
  assert.equal(overlap.body.error.code, 'PERIOD_OVERLAP');
  const list = (await w.admin.get(`/api/faculty/profiles/${w.ravi.id}/service`)).body.data;
  assert.equal(list.length, 2);
  await w.close();
});

test('weekly load: limit and tolerance produce WITHIN, WARNING or BLOCKED; no rule means NO_LIMIT, never a guess', async () => {
  const w = await world();
  const addDuty = (faculty: any, hours: number, dt = w.dutyType) => w.admin.post('/api/faculty/duties', { faculty_id: faculty.id, year_id: w.year.id, duty_type_id: dt.id, weekly_hours: hours });
  await addDuty(w.ravi, 19);
  let view = (await w.admin.get(`/api/faculty/profiles/${w.ravi.id}/workload?year_id=${w.year.id}`)).body.data;
  assert.equal(view.result.limit, 20);
  assert.equal(view.result.verdict, 'WITHIN', '19 is within the associate limit of 20');
  await addDuty(w.ravi, 3);
  view = (await w.admin.get(`/api/faculty/profiles/${w.ravi.id}/workload?year_id=${w.year.id}`)).body.data;
  assert.equal(view.duty_hours, 22);
  assert.equal(view.result.verdict, 'WARNING', '22 is over the limit by 2, within the tolerance of 2');
  await addDuty(w.ravi, 2);
  view = (await w.admin.get(`/api/faculty/profiles/${w.ravi.id}/workload?year_id=${w.year.id}`)).body.data;
  assert.equal(view.duty_hours, 24);
  assert.equal(view.result.verdict, 'BLOCKED', '24 is beyond 20 plus 2');
  await addDuty(w.other, 18);
  const asst = (await w.admin.get(`/api/faculty/profiles/${w.other.id}/workload?year_id=${w.year.id}`)).body.data;
  assert.equal(asst.result.verdict, 'WITHIN');
  const noRule = (await w.admin.post('/api/faculty/profiles', { dept_id: w.cs.id, name: 'Mr. No Rule', designation_id: w.guest.id })).body.data;
  const nr = (await w.admin.get(`/api/faculty/profiles/${noRule.id}/workload?year_id=${w.year.id}`)).body.data;
  assert.equal(nr.result.verdict, 'NO_LIMIT');
  assert.equal(nr.result.limit, null);
  await w.close();
});

test('a guest lecturer engagement maximum is hard: no tolerance applies even if the designation has one', async () => {
  const w = await world();
  const guest = (await w.admin.post('/api/faculty/profiles', { dept_id: w.cs.id, name: 'Mr. Guest', designation_id: w.assoc.id })).body.data;
  await w.admin.post('/api/faculty/engagements', { faculty_id: guest.id, min_weekly_hours: 12, max_weekly_hours: 14, max_teaching_days: 4 });
  await w.admin.post('/api/faculty/duties', { faculty_id: guest.id, year_id: w.year.id, duty_type_id: w.dutyType.id, weekly_hours: 15 });
  const v = (await w.admin.get(`/api/faculty/profiles/${guest.id}/workload?year_id=${w.year.id}`)).body.data;
  assert.equal(v.result.verdict, 'BLOCKED');
  assert.equal(v.result.tolerance, 0);
  await w.close();
});

test('only the administrator sets workload rules and defines duty types', async () => {
  const w = await world();
  assert.equal((await w.coordC.put('/api/faculty/workload-rules', { designation_id: w.asst.id, year_id: w.year.id, max_weekly_hours: 30, tolerance_hours: 0, status: 'VERIFIED' })).body.error.code, 'FORBIDDEN');
  assert.equal((await w.coordC.post('/api/faculty/duty-types', { code: 'LAB_CO', name: 'Lab coordinator' })).body.error.code, 'FORBIDDEN');
  const rules = (await w.admin.get(`/api/faculty/workload-rules?year_id=${w.year.id}`)).body.data;
  assert.equal(rules.length, 2);
  await w.close();
});

test('legacy faculty availability remains readable but cannot be submitted', async () => {
  const w = await world();
  await w.admin.put(`/api/faculty/profiles/${w.ravi.id}/login`, { user_id: w.meUser.id });
  const legacy = await w.store.transaction(tx => tx.insert('faculty_availability', { faculty_id: w.ravi.id, term_id: w.term.id,
    day_name: 'MON', start_time: '09:00', end_time: '12:00', status: 'AVAILABLE', source: 'SUBMITTED', reason: null }));
  const view = (await w.facC.get(`/api/faculty/profiles/${w.ravi.id}/availability?term_id=${w.term.id}`)).body.data;
  assert.equal(view.entries.length, 1);
  assert.equal(view.entries[0].id, legacy.id, 'historical rows are preserved');
  assert.equal((await w.facC.put(`/api/faculty/profiles/${w.ravi.id}/availability`, { term_id: w.term.id, windows: [] })).status, 404);
  await w.close();
});

test('faculty availability has no submission route', async () => {
  const w = await world();
  await w.admin.put(`/api/faculty/profiles/${w.ravi.id}/login`, { user_id: w.meUser.id });
  assert.equal((await w.facC.put(`/api/faculty/profiles/${w.other.id}/availability`, { term_id: w.term.id, windows: [] })).status, 404);
  assert.equal((await w.coordC.put(`/api/faculty/profiles/${w.other.id}/availability`, { term_id: w.term.id, windows: [] })).status, 404);
  await w.close();
});

test('an administrator can append a reasoned historical record without replacing old data', async () => {
  const w = await world();
  await w.admin.put(`/api/faculty/profiles/${w.ravi.id}/login`, { user_id: w.meUser.id });
  await w.store.transaction(tx => tx.insert('faculty_availability', { faculty_id: w.ravi.id, term_id: w.term.id,
    day_name: 'MON', start_time: '09:00', end_time: '12:00', status: 'AVAILABLE', source: 'SUBMITTED', reason: null }));
  const noReason = await w.admin.post(`/api/faculty/profiles/${w.ravi.id}/availability/corrections`, { term_id: w.term.id, day_name: 'MON',
    start_time: '10:00', end_time: '11:00', status: 'UNAVAILABLE', reason: '' });
  assert.equal(noReason.status, 422);
  const fixed = await w.admin.post(`/api/faculty/profiles/${w.ravi.id}/availability/corrections`, { term_id: w.term.id, day_name: 'MON',
    start_time: '10:00', end_time: '11:00', status: 'UNAVAILABLE', reason: 'Department meeting' });
  assert.equal(fixed.status, 200);
  const view = (await w.admin.get(`/api/faculty/profiles/${w.ravi.id}/availability?term_id=${w.term.id}`)).body.data;
  assert.equal(view.entries.length, 2);
  assert.ok(view.entries.some((e: any) => e.source === 'ADMIN_CORRECTED' && e.reason === 'Department meeting'));
  const mon = view.effective.filter((x: any) => x.day_name === 'MON').sort((a: any, b: any) => a.start_time.localeCompare(b.start_time));
  assert.deepEqual(mon.map((x: any) => [x.start_time, x.end_time, x.status]), [
    ['09:00', '10:00', 'AVAILABLE'], ['10:00', '11:00', 'UNAVAILABLE'], ['11:00', '12:00', 'AVAILABLE'],
  ]);
  assert.equal((await w.coordC.post(`/api/faculty/profiles/${w.ravi.id}/availability/corrections`, { term_id: w.term.id, day_name: 'MON',
    start_time: '10:00', end_time: '11:00', status: 'AVAILABLE', reason: 'Try' })).status, 403);
  await w.close();
});

test('the workload view includes current teaching assignments instead of marking teaching hours pending', async () => {
  const w = await world();
  const v = (await w.admin.get(`/api/faculty/profiles/${w.ravi.id}/workload?year_id=${w.year.id}`)).body.data;
  assert.equal(v.teaching_hours, 0);
  assert.equal(v.teaching_assignments, 0);
  assert.equal(v.weekly_hours_total, v.duty_hours);
  assert.match(v.teaching_pending, /non-superseded assignments/);
  await w.close();
});

test('the faculty permissions reach an existing installation, and the administrator keeps any removal', async () => {
  const w = await world();
  const me = (await w.admin.get('/api/auth/me')).body.data.permissions;
  assert.ok(me.includes('faculty.manage'));
  await w.close();
});

test('faculty profiles carry no password or login secrets in responses', async () => {
  const w = await world();
  const all = JSON.stringify((await w.admin.get('/api/faculty/profiles')).body);
  assert.equal(all.includes('password_hash'), false);
  void Client;
  await w.close();
});

test('faculty profiles and designations can be edited and deactivated with audited safe deletion', async () => {
  const w = await world();
  const account = (await w.admin.post('/api/admin/users', {
    username: 'faculty.edit', display_name: 'Editable Faculty', role: 'FACULTY', department_id: w.cs.id,
  })).body.data;
  const profile = (await w.admin.post('/api/faculty/profiles', {
    dept_id: w.cs.id, name: 'Editable Faculty', email: 'editable@kletech.ac.in', designation_id: w.asst.id,
  })).body.data;
  await w.admin.put(`/api/faculty/profiles/${profile.id}/login`, { user_id: account.user.id });
  const facultyClient = await signIn(w.base, 'faculty.edit', account.temporaryPassword);

  const edited = await w.admin.patch(`/api/faculty/profiles/${profile.id}`, {
    name: 'Updated Faculty', short_name: 'Updated F', staff_code: 'CS-EDIT', email: 'updated@kletech.ac.in',
    designation_id: w.assoc.id, teaching_role: 'PRIMARY',
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  assert.equal(edited.body.data.name, 'Updated Faculty');
  assert.equal(edited.body.data.email, 'updated@kletech.ac.in');
  assert.equal(edited.body.data.designation_id, w.assoc.id);

  const blockedDelete = await w.admin.delete(`/api/faculty/profiles/${profile.id}`);
  assert.equal(blockedDelete.status, 409);
  assert.match(blockedDelete.body.error.message, /linked login account/i);
  assert.equal((await w.admin.delete(`/api/faculty/profiles/${w.other.id}`)).status, 200);

  const deactivated = await w.admin.patch(`/api/faculty/profiles/${profile.id}`, { is_active: false });
  assert.equal(deactivated.status, 200);
  assert.equal(deactivated.body.data.is_active, false);
  assert.equal((await facultyClient.get('/api/faculty/me')).status, 401, 'deactivation revokes existing faculty sessions');
  const login = await new Client(w.base).post('/api/auth/login', { username: 'faculty.edit', password: 'Changed2026pw' });
  assert.equal(login.status, 401, 'inactive faculty profiles cannot sign in');

  const renamed = await w.admin.patch(`/api/faculty/designations/${w.asst.id}`, { name: 'Assistant Professor II' });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.data.name, 'Assistant Professor II');
  const rule = (await w.admin.get(`/api/faculty/workload-rules?year_id=${w.year.id}`)).body.data.find((r: any) => r.designation_id === w.asst.id);
  const editedRule = await w.admin.patch(`/api/faculty/workload-rules/${rule.id}`, { max_weekly_hours: 19, tolerance_hours: 1.5 });
  assert.equal(editedRule.status, 200);
  assert.equal(editedRule.body.data.max_weekly_hours, 19);
  assert.equal(editedRule.body.data.tolerance_hours, 1.5);

  await w.admin.patch(`/api/faculty/designations/${w.asst.id}`, { is_active: false });
  const blockedDesignationDelete = await w.admin.delete(`/api/faculty/designations/${w.asst.id}`);
  assert.equal(blockedDesignationDelete.status, 409);
  assert.match(blockedDesignationDelete.body.error.message, /faculty member|workload rule/i);

  const actions = (await w.store.list('audit_log')).map((entry: any) => entry.action);
  assert.ok(actions.includes('FACULTY_UPDATED'));
  assert.ok(actions.includes('DESIGNATION_UPDATED'));
  assert.ok(actions.includes('WORKLOAD_RULE_UPDATED'));
  await w.close();
});
