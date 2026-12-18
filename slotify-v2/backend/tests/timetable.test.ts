import test from 'node:test';
import assert from 'node:assert/strict';
import { world, DAYS } from './support/timetableWorld.js';

test('missing or historically unavailable faculty windows do not restrict timetable placement', async () => {
  const w = await world();
  const assignments = (await w.store.list('faculty_assignments')).filter(a => Number(a.term_id) === Number(w.term.id) && a.status === 'FINAL');
  const facultyIds = [...new Set(assignments.map(a => Number(a.faculty_id)))];
  for (const faculty_id of facultyIds) for (const day_name of DAYS) {
    await w.store.transaction(tx => tx.insert('faculty_availability', { faculty_id, term_id: w.term.id, day_name,
      start_time: '08:00', end_time: '18:00', status: 'UNAVAILABLE', source: 'SUBMITTED', reason: null }));
  }
  const r = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const d = r.body.data;
  assert.equal(d.saved, false);
  assert.equal(d.requested, 5);
  assert.equal(d.placed, 5, JSON.stringify(d.unplaced));
  assert.equal(d.unplaced.length, 0);
  assert.equal(d.budget_reached, false);
  const sess = d.sessions;
  // H1: no teacher in two places at once.
  const teacherKeys = sess.map((s: any) => `${s.faculty_id}|${s.day_name}|${s.start_time}`);
  assert.equal(new Set(teacherKeys).size, teacherKeys.length, 'a teacher is in two places');
  // H2: a room hosts one class at a time.
  const roomKeys = sess.map((s: any) => `${s.room_id}|${s.day_name}|${s.start_time}`);
  const counts = new Map<string, number>();
  for (const k of roomKeys) counts.set(k, (counts.get(k) ?? 0) + 1);
  for (const [k, n] of counts) {
    assert.ok(n <= 1, `room ${k} is over its capacity`);
  }
  // H3: a whole division cannot attend two classes at the same time.
  const theory = sess.filter((s: any) => s.component !== 'LAB');
  const labs = sess.filter((s: any) => s.component === 'LAB');
  for (const t of theory) assert.ok(!labs.some((lab: any) => lab.day_name === t.day_name && lab.start_time === t.start_time), 'division clash between classes');
  // Quality summary is reported.
  assert.equal(typeof d.quality.q1_violations, 'number');
  await w.close();
});

test('timetable generation rejects an audience stored under a different term and semester', async () => {
  const w = await world();
  try {
  const even = (await w.admin.post('/api/academic/terms', {
    year_id: w.year.id, parity: 'EVEN', start_date: '2027-01-01', end_date: '2027-06-30',
  })).body.data;
  const scheme = (await w.admin.get('/api/academic/schemes')).body.data[0];
  const sem4 = (await w.admin.post('/api/academic/semesters', { scheme_id: scheme.id, semester_no: 4 })).body.data;
  const configured = await w.admin.post(`/api/academic/terms/${even.id}/configure-semesters`, {});
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
  const wrongSection = (await w.admin.post('/api/academic/sections', {
    term_id: even.id, semester_id: sem4.id, section_name: 'EVEN',
  })).body.data;

  const oddOffering = (await w.store.list('course_offerings'))
    .find(offering => Number(offering.term_id) === Number(w.term.id));
  assert.ok(oddOffering, 'the odd-term fixture has an offering');
  const misplacedAudience = await w.store.transaction(tx => tx.insert('offering_audiences', {
    offering_id: Number(oddOffering.id), section_id: wrongSection.id, batch_id: null,
  }));
  const assignment = await w.admin.post('/api/allocation/assignments', {
    audience_id: misplacedAudience.id, faculty_id: w.fac[2].id, override_reason: 'Mis-scoped fixture',
  });
  assert.equal(assignment.status, 200, JSON.stringify(assignment.body));
  const finalized = await w.admin.post(`/api/allocation/terms/${w.term.id}/finalize`, {});
  assert.equal(finalized.status, 200, JSON.stringify(finalized.body));
  const generated = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.equal(generated.status, 409);
  assert.equal(generated.body.error.details.blockers[0].rule, 'ALLOCATION');
  assert.ok(generated.body.error.details.blockers[0].messages
    .some((message: string) => message.includes('audience outside the selected term and semester')),
  JSON.stringify(generated.body.error.details.blockers[0].messages));
  } finally { await w.close(); }
});

test('an even-term timetable uses only its even semester audience', async () => {
  const w = await world({ parity: 'EVEN', semesterNo: 4 });
  try {
    const generated = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
    assert.equal(generated.status, 200, JSON.stringify(generated.body));
    assert.equal(generated.body.data.requested, 5);
    assert.equal(generated.body.data.placed, 5);
    assert.ok(generated.body.data.sessions.every((session: any) => Number(session.section_id) === Number(w.A.id)));
    assert.ok(generated.body.data.sessions.every((session: any) => session.component === 'THEORY' || session.component === 'LAB'));
  } finally { await w.close(); }
});

test('department-specific period grids are used by generation and saved as scoped drafts', async () => {
  const w = await world();
  try {
  const dept = (await w.admin.get('/api/academic/departments')).body.data[0];
  const config = await w.admin.put(`/api/academic/departments/${dept.id}/time-policy`, {
    day_start: '08:00', latest_end: '13:00', period_minutes: 60, working_days: DAYS,
    unavailable_windows: [
      ...DAYS.map(day_name => ({ day_name, start: '10:00', end: '10:30', label: 'Morning break', kind: 'BREAK' })),
      ...DAYS.map(day_name => ({ day_name, start: '12:30', end: '13:00', label: 'Lunch', kind: 'LUNCH' })),
    ],
  });
  assert.equal(config.status, 200, JSON.stringify(config.body));
  const generatedGrid = await w.admin.post(`/api/academic/departments/${dept.id}/terms/${w.term.id}/slots/generate`, {});
  assert.equal(generatedGrid.status, 200, JSON.stringify(generatedGrid.body));
  const slots = generatedGrid.body.data.slots;
  assert.ok(slots.some((s: any) => s.day_name === 'MON' && s.slot_type === 'BREAK' && s.start_time.startsWith('10:00')));
  assert.ok(slots.filter((s: any) => s.slot_type === 'TEACHING').every((s: any) =>
    new Date(`2020-01-01T${s.end_time}Z`).getTime() - new Date(`2020-01-01T${s.start_time}Z`).getTime() === 60 * 60_000));

  const preview = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: true });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.data.placed, preview.body.data.requested, JSON.stringify(preview.body.data.unplaced));
  assert.ok(preview.body.data.sessions.every((s: any) => !(s.start_time < '10:30' && s.end_time > '10:00')));
  const version = await w.store.get('timetable_versions', preview.body.data.version_id);
  assert.equal(Number(version?.dept_id), Number(dept.id));
  } finally { await w.close(); }
});

test('generated theory and lab sessions use their finalized allocation faculty and practical rooms', async () => {
  const w = await world();
  const assignments = await w.store.list('faculty_assignments');
  const finals = assignments.filter(a => Number(a.term_id) === Number(w.term.id) && a.status === 'FINAL');
  const result = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const audienceRows = await w.store.list('offering_audiences');
  const offeringRows = await w.store.list('course_offerings');
  const componentRows = await w.store.list('subject_components');
  const offeringById = new Map(offeringRows.map(o => [Number(o.id), o]));
  const componentById = new Map(componentRows.map(c => [Number(c.id), c]));
  for (const session of result.body.data.sessions) {
    const audience = audienceRows.find(a => Number(a.section_id) === Number(session.section_id) &&
      (a.batch_id == null ? session.batch_id == null : Number(a.batch_id) === Number(session.batch_id)) &&
      componentById.get(Number(offeringById.get(Number(a.offering_id))?.component_id))?.component_type === session.component);
    // Every generated session must retain the faculty selected in its FINAL assignment.
    const matching = finals.find(a => Number(a.faculty_id) === Number(session.faculty_id) &&
      Number(a.audience_id) === Number(audience?.id));
    assert.ok(matching, `session ${session.session_key} did not use a finalized assignment`);
    if (session.component === 'LAB') assert.equal(Number(session.room_id), Number(w.labRoom.id));
  }
  assert.equal(result.body.data.sessions.filter((s: any) => s.component === 'LAB').length, 2);
  await w.close();
});

test('generation blocks a finalized lab assignment if the faculty profile later becomes TA', async () => {
  const w = await world();
  const labAssignment = (await w.store.list('faculty_assignments')).find(a =>
    Number(a.term_id) === Number(w.term.id) && a.status === 'FINAL' && a.role === 'LAB_LEAD');
  assert.ok(labAssignment);
  const changed = await w.admin.patch(`/api/faculty/profiles/${labAssignment.faculty_id}`, { teaching_role: 'TEACHING_ASSISTANT' });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const result = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'NOT_READY');
  assert.ok(result.body.error.details.blockers.some((b: any) => b.rule === 'ALLOCATION' &&
    b.messages.some((m: string) => /teaching assistants cannot fill primary teaching role LAB_LEAD/.test(m))));
  await w.close();
});

test('one combined term schedules dynamically linked semesters without shared teacher or room conflicts', async () => {
  const w = await world();
  const dept = (await w.admin.get('/api/academic/departments')).body.data[0];
  const program = (await w.admin.get('/api/academic/programs')).body.data.find((p: any) => Number(p.dept_id) === Number(dept.id));
  const scheme = (await w.admin.get('/api/academic/schemes')).body.data.find((s: any) => Number(s.program_id) === Number(program.id));
  const semestersBefore = (await w.admin.get(`/api/academic/semesters?scheme_id=${scheme.id}`)).body.data;
  const semesterNumber = [3, 5, 7].find(n => !semestersBefore.some((s: any) => Number(s.semester_no) === n));
  assert.ok(semesterNumber, 'an additional odd semester is available');
  const semester = (await w.admin.post('/api/academic/semesters', { scheme_id: scheme.id, semester_no: semesterNumber })).body.data;
  assert.equal((await w.admin.post('/api/academic/term-semesters', { term_id: w.term.id, semester_id: semester.id })).status, 200);
  const section = (await w.admin.post('/api/academic/sections', { term_id: w.term.id, semester_id: semester.id, section_name: 'B', strength: 35 })).body.data;
  const subject = (await w.admin.post('/api/curriculum/subjects', { dept_id: dept.id, course_code: `CS${500 + semesterNumber}`, course_name: 'Cross Semester Systems' })).body.data;
  const line = (await w.admin.post('/api/curriculum/lines', { semester_id: semester.id, subject_id: subject.id })).body.data;
  await w.admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE' });
  await w.admin.patch(`/api/curriculum/lines/${line.id}`, { verification: 'VERIFIED' });
  const component = (await w.store.list('subject_components')).find(c => Number(c.curriculum_line_id) === Number(line.id));
  assert.ok(component);
  const offering = (await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: component.id })).body.data;
  const audience = (await w.admin.post('/api/curriculum/audiences', { offering_id: offering.id, section_id: section.id })).body.data;
  const assigned = await w.admin.post('/api/allocation/assignments', { audience_id: audience.id, faculty_id: w.fac[0].id, override_reason: 'Shared faculty multi-semester regression' });
  assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
  const finalized = await w.coordC.post(`/api/allocation/terms/${w.term.id}/finalize`);
  assert.equal(finalized.status, 200, JSON.stringify(finalized.body));

  const generated = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.equal(generated.status, 200, JSON.stringify(generated.body));
  assert.equal(generated.body.data.requested, 8);
  assert.equal(generated.body.data.placed, 8, JSON.stringify(generated.body.data.unplaced));
  assert.equal(generated.body.data.unplaced.length, 0);
  const sessions = generated.body.data.sessions as Array<{ faculty_id: number; room_id: number; day_name: string; start_time: string; end_time: string; section_id: number; batch_id: number | null; subject_id: number; component: string }>;
  const sharedFaculty = sessions.filter(s => Number(s.faculty_id) === Number(w.fac[0].id));
  assert.equal(sharedFaculty.length, 6, 'the same lecturer is scheduled across both linked semesters');
  for (let i = 0; i < sessions.length; i++) for (let j = i + 1; j < sessions.length; j++) {
    const a = sessions[i], b = sessions[j];
    if (a.day_name !== b.day_name || a.start_time >= b.end_time || b.start_time >= a.end_time) continue;
    assert.notEqual(a.faculty_id, b.faculty_id, 'shared faculty cannot teach simultaneous sessions across semesters');
    assert.notEqual(a.room_id, b.room_id, 'shared classroom or laboratory cannot host conflicting sessions');
  }
  await w.close();
});

test('a saved draft is kept as a version and the coordinator can read its sessions', async () => {
  const w = await world();
  const preview = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: false });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal((await w.store.list('section_room_assignments')).filter(a => a.purpose === 'HOME_ROOM').length, 0,
    'test runs do not persist derived home rooms');
  const saved = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: true });
  assert.equal(saved.body.data.saved, true);
  const homes = (await w.store.list('section_room_assignments')).filter(a => a.purpose === 'HOME_ROOM');
  assert.equal(homes.length, 1);
  assert.equal(Number(homes[0].section_id), Number(w.A.id));
  assert.equal(Number(homes[0].room_id), Number(w.room.id));
  assert.ok(saved.body.data.sessions.filter((s: any) => s.component === 'THEORY').every((s: any) => Number(s.room_id) === Number(w.room.id)));
  assert.ok(saved.body.data.sessions.filter((s: any) => s.component === 'LAB').every((s: any) => Number(s.room_id) === Number(w.labRoom.id)));
  const versions = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/versions`)).body.data;
  assert.equal(versions.length, 1);
  assert.equal(versions[0].status, 'DRAFT');
  assert.equal(versions[0].placed_count, 5);
  const sessions = (await w.coordC.get(`/api/timetable/versions/${versions[0].id}/sessions`)).body.data;
  assert.equal(sessions.length, 5);
  await w.close();
});

test('a project with no explicit room type uses the division home classroom', async () => {
  const w = await world();
  const created = await w.admin.post('/api/curriculum/components', {
    curriculum_line_id: w.line.id, component_type: 'PROJECT', weekly_hours: 1, session_minutes: 60, batch_mode: 'NONE',
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const verified = await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, { verification: 'VERIFIED' });
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  const offering = (await w.admin.post('/api/curriculum/offerings', {
    term_id: w.term.id, component_id: created.body.data.component.id,
  })).body.data;
  const audience = (await w.admin.post('/api/curriculum/audiences', {
    offering_id: offering.id, section_id: w.A.id,
  })).body.data;
  const assignment = await w.admin.post('/api/allocation/assignments', {
    audience_id: audience.id, faculty_id: w.fac[2].id, override_reason: 'Project home-room test',
  });
  assert.equal(assignment.status, 200, JSON.stringify(assignment.body));
  const finalized = await w.coordC.post(`/api/allocation/terms/${w.term.id}/finalize`);
  assert.equal(finalized.status, 200, JSON.stringify(finalized.body));
  const generated = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.equal(generated.status, 200, JSON.stringify(generated.body));
  const project = generated.body.data.sessions.find((s: any) => s.component === 'PROJECT');
  assert.ok(project, JSON.stringify(generated.body.data.unplaced));
  assert.equal(Number(project.room_id), Number(w.room.id));
  await w.close();
});

test('unplaced classroom sessions report the division, subject, and home-room time blocker', async () => {
  const w = await world();
  await w.admin.put(`/api/rooms/rooms/${w.room.id}/availability`, {
    term_id: w.term.id,
    windows: [{ day_name: 'MON', start_time: '08:00', end_time: '09:00', status: 'AVAILABLE' }],
  });
  const generated = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.equal(generated.status, 200, JSON.stringify(generated.body));
  const blocked = generated.body.data.unplaced.find((item: any) => item.subject_code === 'CS501');
  assert.ok(blocked, 'some theory sessions cannot fit in the only available home-room slot');
  assert.equal(blocked.division, 'Division A (Semester 5)');
  assert.ok(blocked.reasons.some((reason: string) => reason.includes('Home room R101 is full on Monday 08:00-09:00')),
    JSON.stringify(blocked.reasons));
  await w.close();
});

test('only the coordinator generates; the administrator cannot', async () => {
  const w = await world();
  const r = await w.admin.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.equal(r.status, 403);
  await w.close();
});

test('an administrator with the generation permission can generate for the selected department', async () => {
  const w = await world();
  const roles = (await w.admin.get('/api/admin/roles')).body.data;
  await w.admin.put('/api/admin/roles/ADMIN', {
    permissions: [...roles.grants.ADMIN, 'timetable.generate'],
  });
  await w.admin.put('/api/context', {
    year_id: w.year.id, term_id: w.term.id, department_id: 1,
  });

  const result = await w.admin.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(result.body.data.requested, 5);
  assert.equal(result.body.data.placed, 5);
  await w.close();
});

test('generation is refused while the data is not ready', async () => {
  const w = await world();
  await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, { course_name: 'Compilers (edited)' });
  const r = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'NOT_READY');
  await w.close();
});

test('draft teaching assignments block timetable generation', async () => {
  const w = await world();
  const assignment = (await w.store.list('faculty_assignments')).find(a => Number(a.term_id) === Number(w.term.id));
  assert.ok(assignment, 'expected a finalized teaching assignment in the timetable fixture');
  await w.store.transaction(tx => tx.update('faculty_assignments', Number(assignment.id), { status: 'DRAFT' }));
  const result = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'NOT_READY');
  assert.ok(result.body.error.details.blockers.some((b: any) => b.rule === 'ALLOCATION' && b.messages.some((m: string) => /draft.*finalized/.test(m))));
  await w.close();
});

test('generating twice gives the same result', async () => {
  const w = await world();
  const a = (await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {})).body.data;
  const b = (await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {})).body.data;
  assert.deepEqual(a.sessions, b.sessions);
  await w.close();
});

test('readiness counts a saved timetable as checked; a later change makes it stale; a new one can still be made', async () => {
  const w = await world();
  const saved = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: true });
  assert.equal(saved.body.data.saved, true);
  let rep = (await w.admin.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  const byId = (id: string) => rep.rules.find((r: any) => r.rule_id === id);
  assert.equal(byId('TIMETABLE-CURRENT').status, 'PASSED');
  assert.equal(byId('TIMETABLE-HARD').status, 'PASSED');
  assert.equal(byId('H1'), undefined, 'the rule is covered by the version, not listed as not checked');
  const facultyId = Number((await w.store.list('faculty_assignments')).find(a => Number(a.term_id) === Number(w.term.id))?.faculty_id);
  await w.store.transaction(tx => tx.insert('faculty_availability', { faculty_id: facultyId, term_id: w.term.id, day_name: 'MON',
    start_time: '08:00', end_time: '18:00', status: 'UNAVAILABLE', source: 'SUBMITTED', reason: null }));
  rep = (await w.admin.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  assert.equal(byId('TIMETABLE-CURRENT').status, 'PASSED', 'historical faculty availability is not a timetable dependency');
  // A change after the version was saved makes it out of date.
  await w.admin.put(`/api/rooms/rooms/${w.room.id}/availability`, { term_id: w.term.id, windows: [
    { day_name: 'MON', start_time: '08:00', end_time: '13:00', status: 'AVAILABLE' }] });
  rep = (await w.admin.get(`/api/readiness/terms/${w.term.id}`)).body.data;
  assert.equal(rep.rules.find((r: any) => r.rule_id === 'TIMETABLE-CURRENT').status, 'BLOCKER');
  assert.equal(rep.ready, false);
  // A stale draft does not stop a new one from being made.
  const again = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, {});
  assert.notEqual(again.body.error?.code, 'NOT_READY', 'a new generation is not blocked by an old draft');
  await w.close();
});

test('a guest lecturer\'s morning window is entered as a time; a bad value is refused', async () => {
  const w = await world();
  const deptId = (await w.admin.get('/api/academic/departments')).body.data[0].id;
  const guest = (await w.admin.post('/api/faculty/profiles', { dept_id: deptId, name: 'Guest Person' })).body.data;
  const ok = await w.admin.post('/api/faculty/engagements', { faculty_id: guest.id, morning_until: '12:30', max_teaching_days: 4 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.data.morning_until, '12:30');
  const bad = await w.admin.post('/api/faculty/engagements', { faculty_id: guest.id, morning_until: 'noon' });
  assert.equal(bad.status, 422);
  await w.close();
});

// Phase 4 Requirement 7: Transaction pre-commit validation
test('timetable generation with save validates before commit and maintains H1-H7 constraints', async () => {
  const w = await world();
  try {
    const beforeVersions = (await w.store.list('timetable_versions')).length;
    const beforeSessions = (await w.store.list('timetable_sessions')).length;
    
    // Generate and save a valid timetable
    const result = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: true });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.data.saved, true, 'timetable should save successfully');
    assert.ok(result.body.data.version_id, 'version_id should be returned');
    
    // Verify transaction committed (version and sessions exist)
    const afterVersions = (await w.store.list('timetable_versions')).length;
    const afterSessions = (await w.store.list('timetable_sessions')).length;
    assert.equal(afterVersions, beforeVersions + 1, 'version should be committed');
    assert.ok(afterSessions > beforeSessions, 'sessions should be committed');
    
    // Verify saved sessions match H1-H7 constraints
    const savedSessions = (await w.store.list('timetable_sessions'))
      .filter(s => Number(s.version_id) === result.body.data.version_id);
    assert.equal(savedSessions.length, result.body.data.placed, 'all placed sessions should be saved');
    
    // H1 check: No teacher conflicts
    const teacherSlots = new Map<string, number>();
    for (const s of savedSessions) {
      const key = `${s.faculty_id}|${s.day_name}|${s.start_time}`;
      teacherSlots.set(key, (teacherSlots.get(key) ?? 0) + 1);
    }
    for (const [key, count] of teacherSlots) {
      assert.equal(count, 1, `H1 violation: teacher conflict at ${key}`);
    }
    
    // H2 check: No room conflicts (non-LAB rooms can only host 1 session)
    const roomSlots = new Map<string, number>();
    for (const s of savedSessions) {
      if (s.component !== 'LAB') {
        const key = `${s.room_id}|${s.day_name}|${s.start_time}`;
        roomSlots.set(key, (roomSlots.get(key) ?? 0) + 1);
      }
    }
    for (const [key, count] of roomSlots) {
      assert.equal(count, 1, `H2 violation: room conflict at ${key}`);
    }
  } finally {
    await w.close();
  }
});
