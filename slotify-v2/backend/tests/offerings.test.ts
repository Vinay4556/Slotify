import test from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';

async function world() {
  const app = await freshApp('offer');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const ec = (await admin.post('/api/academic/departments', { code: 'EC', name: 'EC' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
  const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 5 })).body.data;
  await admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
  const secA = (await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'A', strength: 60 })).body.data;
  const secB = (await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'B', strength: 60 })).body.data;
  const subj = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: 'CS501', course_name: 'Compilers' })).body.data;
  const line = (await admin.post('/api/curriculum/lines', { semester_id: sem.id, subject_id: subj.id, elective_group: null })).body.data;
  const theory = (await admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE' })).body.data.component;
  const lab = (await admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'LAB', weekly_hours: 2, session_minutes: 60, batch_mode: 'NONE', required_room_type_id: null })).body.data.component;
  const slotLine = (await admin.post('/api/curriculum/lines', { semester_id: sem.id, subject_id: (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: 'PE-SLOT', course_name: 'Professional Elective-1' })).body.data.id, elective_group: 'PE1' })).body.data;
  const opt1 = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: 'CS-OPT1', course_name: 'Cyber Security' })).body.data;
  const opt2 = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: 'CS-OPT2', course_name: 'Edge Computing' })).body.data;
  const ecSub = (await admin.post('/api/curriculum/subjects', { dept_id: ec.id, course_code: 'EC-OPT', course_name: 'Signals' })).body.data;
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coord.temporaryPassword);
  await admin.put('/api/admin/roles/COORDINATOR', { permissions: ['academic.read', 'academic.write', 'faculty.manage', 'timetable.generate', 'assignments.manage', 'preferences.review', 'reports.generate', 'timetable.view_drafts', 'timetable.view_published', 'assignments.finalize'] });
  return { ...app, admin, cs, ec, term, sem, secA, secB, theory, lab, line, slotLine, opt1, opt2, ecSub, sch, coordC };
}

test('an offering puts one part of a subject into a term; each part is offered once', async () => {
  const w = await world();
  const off = await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: w.theory.id });
  assert.equal(off.status, 200);
  assert.equal((await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: w.theory.id })).body.error.code, 'DUPLICATE');
  await w.close();
});

test('an offering needs its semester to be part of the term', async () => {
  const w = await world();
  const otherSemester = (await w.admin.post('/api/academic/semesters', { scheme_id: w.sch.id, semester_no: 7 })).body.data;
  const otherSubject = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: 'CS701', course_name: 'Distributed Systems' })).body.data;
  const otherLine = (await w.admin.post('/api/curriculum/lines', { semester_id: otherSemester.id, subject_id: otherSubject.id })).body.data;
  const otherComponent = (await w.admin.post('/api/curriculum/components', {
    curriculum_line_id: otherLine.id, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE',
  })).body.data.component;
  assert.equal((await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: otherComponent.id })).body.error.code, 'NOT_IN_TERM');
  await w.close();
});

test('a division takes an offering only if it is in the same term and semester', async () => {
  const w = await world();
  const off = (await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: w.theory.id })).body.data;
  assert.equal((await w.admin.post('/api/curriculum/audiences', { offering_id: off.id, section_id: w.secA.id })).status, 200);
  assert.equal((await w.admin.post('/api/curriculum/audiences', { offering_id: off.id, section_id: w.secA.id })).body.error.code, 'DUPLICATE');
  await w.close();
});

test('offering audiences are restricted to whole divisions', async () => {
  const w = await world();
  const theoryOff = (await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: w.theory.id })).body.data;
  const labOff = (await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: w.lab.id })).body.data;
  assert.equal((await w.admin.post('/api/curriculum/audiences', { offering_id: theoryOff.id, section_id: w.secA.id, batch_id: 1 })).body.error.code, 'BATCHES_DISABLED');
  assert.equal((await w.admin.post('/api/curriculum/audiences', { offering_id: labOff.id, section_id: w.secA.id })).status, 200);
  assert.equal((await w.admin.post('/api/curriculum/audiences', { offering_id: labOff.id, section_id: w.secA.id })).body.error.code, 'DUPLICATE');
  await w.close();
});

test('a cancelled offering takes no new divisions', async () => {
  const w = await world();
  const off = (await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: w.theory.id })).body.data;
  await w.admin.patch(`/api/curriculum/offerings/${off.id}/cancel`);
  assert.equal((await w.admin.post('/api/curriculum/audiences', { offering_id: off.id, section_id: w.secA.id })).body.error.code, 'CANCELLED');
  await w.close();
});

test('subjects, curriculum lines, components, offerings and elective options can be safely edited and deactivated', async () => {
  const w = await world();
  const subjectEdit = await w.admin.patch(`/api/curriculum/subjects/${w.line.subject_id}`, {
    course_name: 'Compiler Design', short_name: 'CD', credits: 5,
  });
  assert.equal(subjectEdit.body.data.course_name, 'Compiler Design');
  assert.equal((await w.admin.delete(`/api/curriculum/subjects/${w.line.subject_id}`)).status, 409);

  const lineEdit = await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, {
    course_code: 'CS502', course_name: 'Compiler Design', printed_structure: '4-0-0',
  });
  assert.equal(lineEdit.body.data.course_code, 'CS502');
  assert.equal((await w.admin.delete(`/api/curriculum/lines/${w.line.id}`)).status, 409);
  const componentEdit = await w.admin.patch(`/api/curriculum/components/${w.theory.id}`, { weekly_hours: 4, must_be_consecutive: true });
  assert.equal(componentEdit.body.data.weekly_hours, 4);

  const offering = (await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: w.theory.id })).body.data;
  assert.equal((await w.admin.patch(`/api/curriculum/offerings/${offering.id}/status`, { status: 'CANCELLED' })).body.data.status, 'CANCELLED');
  assert.equal((await w.admin.patch(`/api/curriculum/offerings/${offering.id}/status`, { status: 'ACTIVE' })).body.data.status, 'ACTIVE');

  const option = (await w.admin.post('/api/curriculum/elective-options', {
    term_id: w.term.id, semester_id: w.sem.id, elective_group: 'PE1', subject_id: w.opt1.id, seats: 60,
  })).body.data;
  const optionEdit = await w.admin.patch(`/api/curriculum/elective-options/${option.id}/details`, {
    subject_id: w.opt2.id, seats: 55,
  });
  assert.equal(optionEdit.body.data.subject_id, w.opt2.id);
  assert.equal(optionEdit.body.data.seats, 55);
  assert.equal((await w.admin.patch(`/api/curriculum/elective-options/${option.id}/details`, { is_active: false })).body.data.is_active, false);
  assert.equal((await w.admin.patch(`/api/curriculum/elective-options/${option.id}/details`, { is_active: true })).body.data.is_active, true);
  assert.equal((await w.admin.delete(`/api/curriculum/elective-options/${option.id}`)).status, 200);

  const audit = await w.store.list('audit_log');
  assert.ok(audit.some(entry => entry.action === 'SUBJECT_UPDATED' && Number(entry.record_id) === w.line.subject_id));
  assert.ok(audit.some(entry => entry.action === 'CURRICULUM_LINE_UPDATED' && Number(entry.record_id) === w.line.id));
  assert.ok(audit.some(entry => entry.action === 'COMPONENT_UPDATED' && Number(entry.record_id) === w.theory.id));
  assert.ok(audit.some(entry => entry.action === 'OFFERING_ACTIVATED' && Number(entry.record_id) === offering.id));
  await w.close();
});

test('elective options must match a placeholder slot of the semester and belong to the department', async () => {
  const w = await world();
  const ecProgram = (await w.admin.post('/api/academic/programs', { dept_id: w.ec.id, program_code: 'BE', program_name: 'BE EC' })).body.data;
  const ecScheme = (await w.admin.post('/api/academic/schemes', { program_id: ecProgram.id, scheme_code: 'EC24', effective_from: '2024-07-01' })).body.data;
  const ecSemester = (await w.admin.post('/api/academic/semesters', { scheme_id: ecScheme.id, semester_no: 3 })).body.data;
  await w.admin.post('/api/academic/term-semesters', { term_id: w.term.id, semester_id: ecSemester.id });
  const ok = await w.admin.post('/api/curriculum/elective-options', { term_id: w.term.id, semester_id: w.sem.id, elective_group: 'PE1', subject_id: w.opt1.id, seats: 60 });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await w.admin.post('/api/curriculum/elective-options', { term_id: w.term.id, semester_id: w.sem.id, elective_group: 'PE9', subject_id: w.opt2.id, seats: 60 })).body.error.code, 'NO_SUCH_SLOT');
  assert.equal((await w.admin.post('/api/curriculum/elective-options', { term_id: w.term.id, semester_id: w.sem.id, elective_group: 'PE1', subject_id: w.ecSub.id, seats: 60 })).body.error.code, 'WRONG_DEPARTMENT');
  await w.close();
});

test('elective seats: the sum must cover the cohort; a missing number is an error, never assumed', async () => {
  const w = await world();
  await w.admin.post('/api/curriculum/elective-options', { term_id: w.term.id, semester_id: w.sem.id, elective_group: 'PE1', subject_id: w.opt1.id, seats: 50 });
  await w.admin.post('/api/curriculum/elective-options', { term_id: w.term.id, semester_id: w.sem.id, elective_group: 'PE1', subject_id: w.opt2.id });
  let checks = (await w.admin.get(`/api/curriculum/terms/${w.term.id}/offering-checks`)).body.data;
  assert.ok(checks.some((c: any) => c.code === 'ELECTIVE_SEATS_MISSING' && c.severity === 'ERROR'));
  const opts = (await w.admin.get(`/api/curriculum/elective-options?term_id=${w.term.id}&semester_id=${w.sem.id}`)).body.data;
  await w.admin.patch(`/api/curriculum/elective-options/${opts[1].id}`, { seats: 60 });
  checks = (await w.admin.get(`/api/curriculum/terms/${w.term.id}/offering-checks`)).body.data;
  assert.ok(checks.some((c: any) => c.code === 'ELECTIVE_SEATS_SHORT' && /110 seats for 120 students/.test(c.message)));
  await w.admin.patch(`/api/curriculum/elective-options/${opts[0].id}`, { seats: 60 });
  checks = (await w.admin.get(`/api/curriculum/terms/${w.term.id}/offering-checks`)).body.data;
  assert.ok(!checks.some((c: any) => c.code === 'ELECTIVE_SEATS_SHORT' || c.code === 'ELECTIVE_SEATS_MISSING'), 'seats now cover the cohort');
  await w.close();
});

test('an elective slot with one option is a warning; a division with no offering is a warning', async () => {
  const w = await world();
  await w.admin.post('/api/curriculum/elective-options', { term_id: w.term.id, semester_id: w.sem.id, elective_group: 'PE1', subject_id: w.opt1.id, seats: 120 });
  await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: w.theory.id });
  const checks = (await w.admin.get(`/api/curriculum/terms/${w.term.id}/offering-checks`)).body.data;
  assert.ok(checks.some((c: any) => c.code === 'ELECTIVE_SLOT_FEW_OPTIONS' && c.severity === 'WARNING'));
  assert.ok(checks.some((c: any) => c.code === 'OFFERING_HAS_NO_AUDIENCE' && c.severity === 'WARNING'));
  assert.ok(checks.every((c: any) => c.severity !== 'ERROR' || c.code.startsWith('ELECTIVE_SEATS')));
  await w.close();
});

test('a coordinator sees only their department\'s offerings and cannot read another department\'s slots', async () => {
  const w = await world();
  await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: w.theory.id });
  const mine = (await w.coordC.get(`/api/curriculum/offerings?term_id=${w.term.id}`)).body.data;
  assert.equal(mine.length, 1);
  const ecSem = (await w.admin.post('/api/academic/semesters', { scheme_id: (await w.admin.post('/api/academic/schemes', { program_id: (await w.admin.post('/api/academic/programs', { dept_id: w.ec.id, program_code: 'BE', program_name: 'BE EC' })).body.data.id, scheme_code: 'EC24', effective_from: '2024-07-01' })).body.data.id, semester_no: 3 })).body.data;
  await w.admin.post('/api/academic/term-semesters', { term_id: w.term.id, semester_id: ecSem.id });
  assert.equal((await w.coordC.get(`/api/curriculum/elective-options?term_id=${w.term.id}&semester_id=${ecSem.id}`)).status, 404);
  await w.close();
});
