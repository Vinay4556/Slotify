import test from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';

async function world() {
  const app = await freshApp('alloc');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
  const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 5 })).body.data;
  await admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
  const support = [];
  for (const semester_no of [3, 7]) {
    const semester = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no })).body.data;
    await admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: semester.id });
    const subject = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: `CS${semester_no}01`, course_name: `Support ${semester_no}` })).body.data;
    const line = (await admin.post('/api/curriculum/lines', { semester_id: semester.id, subject_id: subject.id })).body.data;
    support.push({ semester, subject, line });
  }
  const A = (await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'A', strength: 60 })).body.data;
  const B = (await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'B', strength: 60 })).body.data;
  const subj = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: 'CS501', course_name: 'Compilers' })).body.data;
  const line = (await admin.post('/api/curriculum/lines', { semester_id: sem.id, subject_id: subj.id })).body.data;
  const theory = (await admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE' })).body.data.component;
  const lab = (await admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'LAB', weekly_hours: 2, session_minutes: 60, batch_mode: 'NONE' })).body.data.component;
  const tOff = (await admin.post('/api/curriculum/offerings', { term_id: term.id, component_id: theory.id })).body.data;
  const lOff = (await admin.post('/api/curriculum/offerings', { term_id: term.id, component_id: lab.id })).body.data;
  const tA = (await admin.post('/api/curriculum/audiences', { offering_id: tOff.id, section_id: A.id })).body.data;
  const tB = (await admin.post('/api/curriculum/audiences', { offering_id: tOff.id, section_id: B.id })).body.data;
  const lA1 = (await admin.post('/api/curriculum/audiences', { offering_id: lOff.id, section_id: A.id })).body.data;
  const lA2 = (await admin.post('/api/curriculum/audiences', { offering_id: lOff.id, section_id: B.id })).body.data;
  // Designation with a verified limit for the year.
  const desig = (await admin.post('/api/faculty/designations', { code: 'ASSOC_PROF', name: 'Associate Professor' })).body.data;
  await admin.put('/api/faculty/workload-rules', { designation_id: desig.id, year_id: year.id, max_weekly_hours: 20, tolerance_hours: 2, status: 'VERIFIED' });
  // Four faculty; F1-F3 choose the subject (accepted), F4 does not choose it.
  const coordU = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coordU.temporaryPassword);
  const fac: any[] = [];
  for (let i = 1; i <= 4; i++) {
    const u = (await admin.post('/api/admin/users', { username: `fac.cs${i}`, display_name: `CS Fac ${i}`, role: 'FACULTY', department_id: cs.id })).body.data;
    const p = (await admin.post('/api/faculty/profiles', { dept_id: cs.id, name: `CS Faculty ${i}`, designation_id: desig.id })).body.data;
    await admin.put(`/api/faculty/profiles/${p.id}/login`, { user_id: u.user.id });
    const client = await signIn(app.base, `fac.cs${i}`, u.temporaryPassword);
    if (i <= 3) {
      await client.put(`/api/preferences/terms/${term.id}/mine`, { picks: [
        { rank: 1, subject_id: subj.id, semester_id: sem.id },
        { rank: 2, subject_id: support[0].subject.id, semester_id: support[0].semester.id },
        { rank: 3, subject_id: support[1].subject.id, semester_id: support[1].semester.id },
      ], confirmed: true });
    }
    fac.push({ profile: p, client });
  }
  const subs = (await coordC.get(`/api/preferences/terms/${term.id}/submissions`)).body.data;
  for (const s of subs) await coordC.post(`/api/preferences/terms/${term.id}/review`, { faculty_id: s.faculty_id, decision: 'ACCEPT' });
  return { ...app, admin, coordC, cs, term, year, sch, sem, support, A, B, subj, line, theory, lab, tA, tB, lA1, lA2, fac };
}

const assign = (w: any, client: any, audience: any, faculty: any, reason?: string) =>
  client.post('/api/allocation/assignments', { audience_id: audience.id, faculty_id: faculty.profile.id, override_reason: reason ?? null });

test('the plan lists every audience with the teacher still missing', async () => {
  const w = await world();
  const plan = (await w.admin.get(`/api/allocation/terms/${w.term.id}/plan`)).body.data;
  assert.equal(plan.length, 4, 'theory and whole-division lab for sections A and B');
  assert.ok(plan.every((p: any) => p.blockers.length === 1));
  await w.close();
});

test('inactive faculty are omitted from allocation eligibility and preview candidates', async () => {
  const w = await world();
  await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, { verification: 'VERIFIED' });
  const inactiveId = Number(w.fac[0].profile.id);
  await w.admin.patch(`/api/faculty/profiles/${inactiveId}`, { is_active: false });

  const eligible = await w.coordC.get(`/api/allocation/terms/${w.term.id}/audiences/${w.tA.id}/eligible-faculty`);
  assert.equal(eligible.status, 200, JSON.stringify(eligible.body));
  assert.ok(!eligible.body.data.faculty.some((item: any) => item.faculty_id === inactiveId));

  const preview = await w.coordC.post(`/api/allocation/terms/${w.term.id}/previews`, { semester_ids: [w.sem.id] });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.ok(!preview.body.data.result.report.faculty.some((item: any) => item.faculty_id === inactiveId));
  await w.close();
});

test('FAFA demand rejects semesters outside the selected term parity', async () => {
  const w = await world();
  try {
  const sem4 = (await w.admin.post('/api/academic/semesters', { scheme_id: w.sch.id, semester_no: 4 })).body.data;
  const even = (await w.admin.post('/api/academic/terms', {
    year_id: w.year.id, parity: 'EVEN', start_date: '2027-01-01', end_date: '2027-06-30',
  })).body.data;
  const configured = await w.admin.post(`/api/academic/terms/${even.id}/configure-semesters`, {});
  assert.equal(configured.status, 200, JSON.stringify(configured.body));

  const oddDemand = await w.admin.get(`/api/allocation/terms/${w.term.id}/demand?semester_ids=${sem4.id}`);
  const evenDemand = await w.admin.get(`/api/allocation/terms/${even.id}/demand?semester_ids=${w.sem.id}`);
  assert.equal(oddDemand.body.error.code, 'SEMESTER_SCOPE');
  assert.equal(evenDemand.body.error.code, 'SEMESTER_SCOPE');
  const validOdd = await w.admin.get(`/api/allocation/terms/${w.term.id}/demand?semester_ids=${w.sem.id}`);
  const validEven = await w.admin.get(`/api/allocation/terms/${even.id}/demand?semester_ids=${sem4.id}`);
  assert.equal(validOdd.status, 200, JSON.stringify(validOdd.body));
  assert.equal(validEven.status, 200, JSON.stringify(validEven.body));
  assert.deepEqual(validOdd.body.data.semester_ids, [w.sem.id]);
  assert.deepEqual(validEven.body.data.semester_ids, [sem4.id]);
  } finally { await w.close(); }
});

test('automatic preview uses one year workload baseline and never writes assignments', async () => {
  const w = await world();
  try {
  await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, { verification: 'VERIFIED' });
  const before = await w.store.list('faculty_assignments');
  const response = await w.coordC.post(`/api/allocation/terms/${w.term.id}/previews`, { semester_ids: [w.sem.id] });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const preview = response.body.data;
  assert.equal(preview.status, 'PREVIEW');
  assert.equal(preview.optimal, preview.optimizer_status === 'OPTIMAL');
  const acceptedFacultyIds = w.fac.slice(0, 3).map((f: any) => Number(f.profile.id));
  assert.ok(preview.result.assignments.filter((a: any) => a.status === 'PROPOSED')
    .every((a: any) => acceptedFacultyIds.includes(Number(a.faculty_id))), 'the planner must only propose faculty with accepted preference submissions');
  const override = await w.admin.post(`/api/allocation/terms/${w.term.id}/previews`, {
    department_id: w.cs.id, semester_ids: [w.sem.id], admin_override: true, override_reason: 'Planner override',
  });
  assert.equal(override.status, 422);
  assert.equal(override.body.error.code, 'PREFERENCE_REQUIRED');
  const after = await w.store.list('faculty_assignments');
  assert.deepEqual(after, before, 'preview generation must not mutate current assignments');
  const check = await w.coordC.get(`/api/allocation/previews/${preview.id}/validation`);
  assert.equal(check.status, 200, JSON.stringify(check.body));
  assert.equal(check.body.data.current, true);
  } finally { await w.close(); }
});

test('automatic preview writes drafts for review; the administrator can finalize them', async () => {
  const w = await world();
  try {
  await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, { verification: 'VERIFIED' });
  const made = await assign(w, w.coordC, w.tA, w.fac[0]);
  assert.equal(made.status, 200);
  const preview = await w.coordC.post(`/api/allocation/terms/${w.term.id}/previews`, { semester_ids: [w.sem.id] });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.notEqual(preview.body.data.optimizer_status, 'INFEASIBLE', JSON.stringify(preview.body.data.result));
  const denied = await w.coordC.post(`/api/allocation/previews/${preview.body.data.id}/apply`, {});
  assert.equal(denied.status, 409);
  assert.equal(denied.body.error.code, 'DRAFT_REPLACEMENT_REQUIRED');
  const applied = await w.coordC.post(`/api/allocation/previews/${preview.body.data.id}/apply`, { replace_drafts: true });
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  const assignments = await w.store.list('faculty_assignments');
  assert.ok(assignments.filter((a: any) => Number(a.allocation_preview_id) === Number(preview.body.data.id)).every((a: any) => a.status === 'DRAFT'));
  assert.ok(assignments.some((a: any) => a.id === made.body.data.assignment.id && a.status === 'SUPERSEDED'));
  const finalized = await w.admin.post(`/api/allocation/terms/${w.term.id}/finalize`);
  assert.equal(finalized.status, 200, JSON.stringify(finalized.body));
  assert.ok((await w.store.list('faculty_assignments')).filter((a: any) => Number(a.allocation_preview_id) === Number(preview.body.data.id))
    .every((a: any) => a.status === 'FINAL'));
  } finally { await w.close(); }
});

test('automatic preview preserves FINAL assignments and applies only remaining work as DRAFT', async () => {
  const w = await world();
  try {
    await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, { verification: 'VERIFIED' });
    const final = await w.store.transaction(tx => tx.insert('faculty_assignments', { term_id: w.term.id, audience_id: w.tA.id,
      faculty_id: w.fac[0].profile.id, role: 'LECTURER', weekly_hours: 3, source: 'PREFERENCE', override_reason: null,
      status: 'FINAL', effective_from: null, effective_to: null, replaces_id: null, change_reason: null }));
    const preview = await w.coordC.post(`/api/allocation/terms/${w.term.id}/previews`, { semester_ids: [w.sem.id] });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.ok(preview.body.data.result.assignments.some((a: any) => a.status === 'PROTECTED_FINAL' && a.assignment_id === final.id));
    const apply = await w.coordC.post(`/api/allocation/previews/${preview.body.data.id}/apply`, {});
    assert.equal(apply.status, 200, JSON.stringify(apply.body));
    const rows = await w.store.list('faculty_assignments');
    assert.equal((await w.store.get('faculty_assignments', final.id))?.status, 'FINAL');
    assert.ok(rows.filter((a: any) => Number(a.allocation_preview_id) === Number(preview.body.data.id)).every((a: any) => a.status === 'DRAFT'));
  } finally { await w.close(); }
});

test('budget exhaustion stays explicitly non-optimal and requires acceptance', async () => {
  const w = await world();
  try {
    await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, { verification: 'VERIFIED' });
    const preview = await w.coordC.post(`/api/allocation/terms/${w.term.id}/previews`, { semester_ids: [w.sem.id], search_budget: 1 });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.equal(preview.body.data.optimizer_status, 'BUDGET_EXHAUSTED');
    assert.equal(preview.body.data.optimal, false);
    const validation = await w.coordC.get(`/api/allocation/previews/${preview.body.data.id}/validation`);
    assert.equal(validation.body.data.apply_requires_accept_suboptimal, true);
    const apply = await w.coordC.post(`/api/allocation/previews/${preview.body.data.id}/apply`, { accept_suboptimal: false });
    assert.equal(apply.status, 409);
    assert.ok(['SUBOPTIMAL_CONFIRMATION_REQUIRED', 'PREVIEW_INFEASIBLE'].includes(apply.body.error.code));
    assert.equal((await w.store.list('faculty_assignments')).length, 0);
  } finally { await w.close(); }
});

test('apply revalidates source data transactionally and marks a changed preview stale', async () => {
  const w = await world();
  try {
    await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, { verification: 'VERIFIED' });
    const preview = await w.coordC.post(`/api/allocation/terms/${w.term.id}/previews`, { semester_ids: [w.sem.id] });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    const pref = (await w.store.list('faculty_preferences')).find((p: any) => Number(p.faculty_id) === Number(w.fac[0].profile.id));
    assert.ok(pref);
    await w.store.transaction(tx => tx.update('faculty_preferences', pref.id, { status: 'RETURNED' }));
    const before = await w.store.list('faculty_assignments');
    const apply = await w.coordC.post(`/api/allocation/previews/${preview.body.data.id}/apply`, {});
    assert.equal(apply.status, 409);
    assert.equal(apply.body.error.code, 'PREVIEW_STALE');
    assert.equal((await w.store.get('allocation_previews', preview.body.data.id))?.status, 'STALE');
    assert.deepEqual(await w.store.list('faculty_assignments'), before);
  } finally { await w.close(); }
});

test('locked drafts survive regeneration and cannot be removed until unlocked', async () => {
  const w = await world();
  try {
    await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, { verification: 'VERIFIED' });
    const made = await assign(w, w.coordC, w.tA, w.fac[0]);
    assert.equal(made.status, 200);
    const id = made.body.data.assignment.id;
    const lock = await w.coordC.post(`/api/allocation/assignments/${id}/lock`, { locked: true, reason: 'Keep this teacher' });
    assert.equal(lock.status, 200, JSON.stringify(lock.body));
    assert.equal(lock.body.data.is_locked, true);
    const revoke = await w.coordC.delete(`/api/allocation/assignments/${id}`);
    assert.equal(revoke.status, 409);
    assert.equal(revoke.body.error.code, 'ASSIGNMENT_LOCKED');
    const preview = await w.coordC.post(`/api/allocation/terms/${w.term.id}/previews`, { semester_ids: [w.sem.id] });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.ok(preview.body.data.result.assignments.some((a: any) => a.assignment_id === id && a.status === 'PROTECTED_LOCKED'));
    const applied = await w.coordC.post(`/api/allocation/previews/${preview.body.data.id}/apply`, {});
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    const still = await w.store.get('faculty_assignments', id);
    assert.equal(still?.status, 'DRAFT');
    assert.equal(still?.is_locked, true);
    const unlock = await w.coordC.post(`/api/allocation/assignments/${id}/lock`, { locked: false, reason: 'Schedule changed' });
    assert.equal(unlock.status, 200);
    assert.equal(unlock.body.data.is_locked, false);
  } finally { await w.close(); }
});

test('partial regeneration changes only selected audiences', async () => {
  const w = await world();
  try {
    await w.admin.patch(`/api/curriculum/lines/${w.line.id}`, { verification: 'VERIFIED' });
    const other = await assign(w, w.coordC, w.tB, w.fac[1]);
    assert.equal(other.status, 200);
    const preview = await w.coordC.post(`/api/allocation/terms/${w.term.id}/previews`, { semester_ids: [w.sem.id], audience_ids: [w.tA.id] });
    assert.equal(preview.status, 200, JSON.stringify(preview.body));
    assert.deepEqual(preview.body.data.settings.audience_ids, [w.tA.id]);
    const applied = await w.coordC.post(`/api/allocation/previews/${preview.body.data.id}/apply`, {});
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    const assignments = await w.store.list('faculty_assignments');
    assert.equal(assignments.find((a: any) => Number(a.id) === Number(other.body.data.assignment.id))?.status, 'DRAFT');
    assert.ok(assignments.some((a: any) => Number(a.audience_id) === Number(w.tA.id) && a.status === 'DRAFT'));
    assert.ok(!assignments.some((a: any) => Number(a.audience_id) === Number(w.tB.id) && a.status === 'SUPERSEDED'));
  } finally { await w.close(); }
});

test('demand reports audience hours, configured lab duration, and assignments without writing', async t => {
  const w = await world();
  t.after(() => w.close());
  const made = await assign(w, w.coordC, w.tA, w.fac[0]);
  assert.equal(made.status, 200);
  await w.store.transaction(tx => tx.insert('offering_audiences', { offering_id: w.tA.offering_id, section_id: w.tA.section_id, batch_id: null }));
  const sem3 = w.support[0].semester;
  const div3 = (await w.admin.post('/api/academic/sections', { term_id: w.term.id, semester_id: sem3.id, section_name: 'A' })).body.data;
  const divC = (await w.admin.post('/api/academic/sections', { term_id: w.term.id, semester_id: w.sem.id, section_name: 'C', strength: 60 })).body.data;
  const divD = (await w.admin.post('/api/academic/sections', { term_id: w.term.id, semester_id: w.sem.id, section_name: 'D', strength: 60 })).body.data;
  const theoryOffering = (await w.store.list('course_offerings')).find((o: any) => Number(o.component_id) === Number(w.theory.id));
  assert.ok(theoryOffering);
  for (const section of [divC, divD]) await w.admin.post('/api/curriculum/audiences', { offering_id: theoryOffering.id, section_id: section.id });
  const subj3 = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: 'CS301', course_name: 'Data Structures' })).body.data;
  const line3 = (await w.admin.post('/api/curriculum/lines', { semester_id: sem3.id, subject_id: subj3.id })).body.data;
  const component3 = (await w.admin.post('/api/curriculum/components', { curriculum_line_id: line3.id, component_type: 'THEORY', weekly_hours: 1.5, session_minutes: 45, batch_mode: 'NONE' })).body.data.component;
  const offering3 = (await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: component3.id })).body.data;
  const audience3 = (await w.admin.post('/api/curriculum/audiences', { offering_id: offering3.id, section_id: div3.id })).body.data;
  const lab3 = (await w.admin.post('/api/curriculum/components', { curriculum_line_id: line3.id, component_type: 'LAB', weekly_hours: 1.25,
    session_minutes: 120, batch_mode: 'NONE' })).body.data.component;
  const labOffering3 = (await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: lab3.id })).body.data;
  await w.admin.post('/api/curriculum/audiences', { offering_id: labOffering3.id, section_id: div3.id });
  const noAudienceComponent = (await w.admin.post('/api/curriculum/components', { curriculum_line_id: line3.id, component_type: 'PROJECT', weekly_hours: 2, session_minutes: 60, batch_mode: 'NONE' })).body.data.component;
  await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: noAudienceComponent.id });
  const before = await w.store.list('faculty_assignments');
  const response = await w.coordC.get(`/api/allocation/terms/${w.term.id}/demand?semester_ids=${w.sem.id},${sem3.id}`);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const demand = response.body.data;
  assert.equal(demand.items.length, 8);
  assert.ok(demand.warnings.some((warning: string) => warning.includes('duplicate rows')));
  assert.equal(demand.issues.length, 1, 'an active offering without audiences is surfaced as a diagnostic');
  assert.equal(demand.total_required_hours, 18.75); // whole-division demand and fractional hours across both semesters
  assert.equal(demand.assigned_hours, 3);
  assert.equal(demand.remaining_hours, 15.75);
  assert.equal(demand.items.filter((i: any) => i.subject_id === w.subj.id).length, 6, 'four divisions plus two lab batches');
  assert.ok(demand.items.some((i: any) => i.audience_id === audience3.id && i.semester_id === sem3.id));
  assert.equal(demand.items.find((i: any) => i.audience_id === w.lA1.id).session_minutes, 60);
  assert.equal(demand.items.find((i: any) => i.offering_id === labOffering3.id).session_minutes, 120);
  const readiness = await w.coordC.get(`/api/allocation/terms/${w.term.id}/readiness?semester_ids=${w.sem.id},${sem3.id}`);
  assert.equal(readiness.body.data.items.find((i: any) => i.audience_id === w.tA.id).assignments[0].status, 'DRAFT');
  assert.equal(readiness.body.data.allocation_complete, false);
  assert.equal(readiness.body.data.finalized, false, 'draft assignments do not count as finalized allocation');
  assert.equal(readiness.body.data.ready, false);
  assert.equal((await w.store.list('faculty_assignments')).length, before.length);
});

test('eligibility applies accepted preferences and excludes TAs from primary lab roles', async () => {
  const w = await world();
  const dutyType = (await w.admin.post('/api/faculty/duty-types', { code: 'B_REG', name: 'Registration duty' })).body.data;
  await w.admin.post('/api/faculty/duties', { faculty_id: w.fac[0].profile.id, year_id: w.year.id, duty_type_id: dutyType.id, weekly_hours: 19 });
  await w.admin.patch(`/api/faculty/profiles/${w.fac[0].profile.id}`, { teaching_role: 'PRIMARY' });
  await w.admin.patch(`/api/faculty/profiles/${w.fac[1].profile.id}`, { teaching_role: 'TEACHING_ASSISTANT' });
  const result = await w.coordC.get(`/api/allocation/terms/${w.term.id}/audiences/${w.lA1.id}/eligible-faculty`);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const faculty = result.body.data.faculty;
  assert.equal(faculty.find((f: any) => f.faculty_id === w.fac[0].profile.id).eligible, true);
  const warningLoad = faculty.find((f: any) => f.faculty_id === w.fac[0].profile.id).workload;
  assert.equal(warningLoad.projected_hours, 21);
  assert.equal(warningLoad.verdict, 'WARNING');
  const ta = faculty.find((f: any) => f.faculty_id === w.fac[1].profile.id);
  assert.equal(ta.eligible, false);
  assert.ok(ta.reasons.some((reason: string) => reason.includes('Teaching assistants')));
  assert.equal(faculty.find((f: any) => f.faculty_id === w.fac[3].profile.id).preference_status, 'NONE');
  const deniedOverride = await w.coordC.get(`/api/allocation/terms/${w.term.id}/audiences/${w.tA.id}/eligible-faculty`);
  assert.equal(deniedOverride.body.data.faculty.find((f: any) => f.faculty_id === w.fac[3].profile.id).eligible, false);
  const adminOverride = await w.admin.get(`/api/allocation/terms/${w.term.id}/audiences/${w.tA.id}/eligible-faculty?admin_override=true`);
  const overridden = adminOverride.body.data.faculty.find((f: any) => f.faculty_id === w.fac[3].profile.id);
  assert.equal(overridden.eligible, true);
  assert.equal(overridden.override_available, true);
  await w.admin.post('/api/faculty/duties', { faculty_id: w.fac[0].profile.id, year_id: w.year.id, duty_type_id: dutyType.id, weekly_hours: 2 });
  const hardLimit = await w.coordC.get(`/api/allocation/terms/${w.term.id}/audiences/${w.lA1.id}/eligible-faculty`);
  const exceeded = hardLimit.body.data.faculty.find((f: any) => f.faculty_id === w.fac[0].profile.id);
  assert.equal(exceeded.eligible, false);
  assert.equal(exceeded.workload.verdict, 'BLOCKED');
  await w.close();
});

test('manual allocation refuses a teaching assistant for a primary lab role', async () => {
  const w = await world();
  await w.admin.patch(`/api/faculty/profiles/${w.fac[0].profile.id}`, { teaching_role: 'TEACHING_ASSISTANT' });
  const response = await assign(w, w.coordC, w.lA1, w.fac[0]);
  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'INCOMPATIBLE_ROLE');
  assert.equal((await w.store.list('faculty_assignments')).length, 0);
  await w.close();
});

test('coordinators cannot request demand for another department or an inactive semester scope', async () => {
  const w = await world();
  const ece = (await w.admin.post('/api/academic/departments', { code: 'ECE', name: 'ECE' })).body.data;
  const prog = (await w.admin.post('/api/academic/programs', { dept_id: ece.id, program_code: 'BE_ECE', program_name: 'BE ECE' })).body.data;
  const scheme = (await w.admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'ECE24', effective_from: '2024-07-01' })).body.data;
  const sem = (await w.admin.post('/api/academic/semesters', { scheme_id: scheme.id, semester_no: 3 })).body.data;
  await w.admin.post('/api/academic/term-semesters', { term_id: w.term.id, semester_id: sem.id });
  const foreign = await w.coordC.get(`/api/allocation/terms/${w.term.id}/demand?department_id=${ece.id}`);
  assert.equal(foreign.status, 404);
  const wrongScope = await w.coordC.get(`/api/allocation/terms/${w.term.id}/demand?semester_ids=${sem.id}`);
  assert.equal(wrongScope.status, 422);
  await w.close();
});

test('a faculty member with approved eligibility for the subject is assigned', async () => {
  const w = await world();
  const r = await assign(w, w.coordC, w.tA, w.fac[0]);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.assignment.source, 'ELIGIBILITY');
  assert.equal(Number(r.body.data.assignment.weekly_hours), 3);
  assert.equal(r.body.data.assignment.status, 'DRAFT');
  await w.close();
});

test('a faculty member without approved eligibility needs the administrator and a reason', async () => {
  const w = await world();
  const byCoord = await assign(w, w.coordC, w.tA, w.fac[3]);
  assert.equal(byCoord.body.error.code, 'NO_APPROVED_ELIGIBILITY');
  assert.match(byCoord.body.error.message, /form not submitted/);
  const noReason = await assign(w, w.admin, w.tA, w.fac[3]);
  assert.equal(noReason.body.error.code, 'REASON_REQUIRED');
  const ok = await assign(w, w.admin, w.tA, w.fac[3], 'Expert in this area; approved by the Head of Department');
  assert.equal(ok.body.data.assignment.source, 'OVERRIDE');
  await w.close();
});

test('the same division and role cannot have two teachers; a replacement is used instead', async () => {
  const w = await world();
  await assign(w, w.coordC, w.tA, w.fac[0]);
  const dup = await assign(w, w.coordC, w.tA, w.fac[1]);
  assert.equal(dup.body.error.code, 'DUPLICATE');
  await w.close();
});

test('one subject takes at most three faculty across its divisions', async () => {
  const w = await world();
  await assign(w, w.coordC, w.tA, w.fac[0]);
  await assign(w, w.coordC, w.tB, w.fac[1]);
  await assign(w, w.coordC, w.lA1, w.fac[2]);
  const fourth = await assign(w, w.admin, w.lA2, w.fac[3], 'Override reason for the test');
  assert.equal(fourth.body.error.code, 'SUBJECT_CAP');
  // The same faculty may teach more divisions of the same subject.
  const again = await assign(w, w.coordC, w.lA2, w.fac[0]);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  await w.close();
});

test('two lab batches with different teachers: each teacher is credited the full lab hours', async () => {
  const w = await world();
  const r1 = await assign(w, w.coordC, w.lA1, w.fac[0]);
  const r2 = await assign(w, w.coordC, w.lA2, w.fac[1]);
  assert.equal(Number(r1.body.data.assignment.weekly_hours), 2);
  assert.equal(Number(r2.body.data.assignment.weekly_hours), 2);
  await w.close();
});

test('a load above the limit plus tolerance is refused; within tolerance is a warning', async () => {
  const w = await world();
  const duty = (await w.admin.post('/api/faculty/duty-types', { code: 'MINI', name: 'Mini project evaluator' })).body.data;
  await w.admin.post('/api/faculty/duties', { faculty_id: w.fac[0].profile.id, year_id: w.year.id, duty_type_id: duty.id, weekly_hours: 17 });
  const warn = await assign(w, w.coordC, w.tA, w.fac[0]); // 17 + 3 = 20: within the limit
  assert.equal(warn.status, 200);
  await w.admin.post('/api/faculty/duties', { faculty_id: w.fac[0].profile.id, year_id: w.year.id, duty_type_id: duty.id, weekly_hours: 2 });
  const over = await assign(w, w.coordC, w.tB, w.fac[0]); // 22 + 3 = 25: beyond 20 + 2
  assert.equal(over.body.error.code, 'OVER_LIMIT');
  await w.close();
});

test('workload totals include a faculty member\'s assignments across semesters in one academic year', async () => {
  const w = await world();
  const addSubject = async (semester: any, code: string, hours: number, division = 'A', existing?: { subject: any; line: any }) => {
    const sectionResponse = await w.admin.post('/api/academic/sections', { term_id: w.term.id, semester_id: semester.id, section_name: division });
    assert.equal(sectionResponse.status, 200, JSON.stringify(sectionResponse.body));
    const section = sectionResponse.body.data;
    const subjectResponse = existing ? { status: 200, body: { data: existing.subject } }
      : await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: code, course_name: code });
    assert.equal(subjectResponse.status, 200, JSON.stringify(subjectResponse.body));
    const subject = subjectResponse.body.data;
    const lineResponse = existing ? { status: 200, body: { data: existing.line } }
      : await w.admin.post('/api/curriculum/lines', { semester_id: semester.id, subject_id: subject.id });
    assert.equal(lineResponse.status, 200, JSON.stringify(lineResponse.body));
    const line = lineResponse.body.data;
    const componentResponse = await w.admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY',
      weekly_hours: hours, session_minutes: 60, batch_mode: 'NONE' });
    assert.equal(componentResponse.status, 200, JSON.stringify(componentResponse.body));
    const component = componentResponse.body.data.component;
    const offeringResponse = await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: component.id });
    assert.equal(offeringResponse.status, 200, JSON.stringify(offeringResponse.body));
    const offering = offeringResponse.body.data;
    const audienceResponse = await w.admin.post('/api/curriculum/audiences', { offering_id: offering.id, section_id: section.id });
    assert.equal(audienceResponse.status, 200, JSON.stringify(audienceResponse.body));
    const audience = audienceResponse.body.data;
    return { semester, subject, audience };
  };
  const sem3 = await addSubject(w.support[0].semester, 'CS301', 7, 'A', w.support[0]);
  const sem7 = await addSubject(w.support[1].semester, 'CS701', 11, 'A', w.support[1]);
  await w.fac[0].client.put(`/api/preferences/terms/${w.term.id}/mine`, { picks: [
    { rank: 1, subject_id: sem3.subject.id, semester_id: sem3.semester.id },
    { rank: 2, subject_id: w.subj.id, semester_id: w.sem.id },
    { rank: 3, subject_id: sem7.subject.id, semester_id: sem7.semester.id },
  ], confirmed: true });
  await w.coordC.post(`/api/preferences/terms/${w.term.id}/review`, { faculty_id: w.fac[0].profile.id, decision: 'ACCEPT' });
  await assign(w, w.coordC, w.tA, w.fac[0]); // Semester V: 3 hours.
  await assign(w, w.coordC, sem3.audience, w.fac[0]); // Semester III: total 10.
  const withinTolerance = await assign(w, w.coordC, sem7.audience, w.fac[0]); // Semester VII: total 21.
  assert.equal(withinTolerance.status, 200, JSON.stringify(withinTolerance.body));
  assert.equal(withinTolerance.body.data.weekly_load_after, 21);
  assert.ok(withinTolerance.body.data.warnings.some((message: string) => /within tolerance/.test(message)));
  const workload = await w.coordC.get(`/api/allocation/faculty/${w.fac[0].profile.id}/workload?year_id=${w.year.id}`);
  assert.equal(workload.body.data.weekly_hours_total, 21);
  assert.equal(workload.body.data.projected_hours, 21);
  assert.equal(workload.body.data.limit, 20);
  assert.equal(workload.body.data.verdict, 'WARNING');

  const sem7Extra = await addSubject(sem7.semester, 'CS702', 2, 'B');
  const overHardLimit = await assign(w, w.admin, sem7Extra.audience, w.fac[0], 'Coordinator-approved coverage override');
  assert.equal(overHardLimit.body.error.code, 'OVER_LIMIT', '23 hours exceeds the existing 20 + 2 tolerance ceiling');
  await w.close();
});

test('a faculty member on leave on the term start date cannot be assigned', async () => {
  const w = await world();
  await w.admin.post('/api/faculty/service', { faculty_id: w.fac[0].profile.id, status: 'IN_SERVICE', effective_from: '2026-01-01' });
  await w.admin.post('/api/faculty/service', { faculty_id: w.fac[0].profile.id, status: 'ON_LEAVE', effective_from: '2026-07-01', effective_to: '2026-07-31' });
  const r = await assign(w, w.coordC, w.tA, w.fac[0]);
  assert.equal(r.body.error.code, 'NOT_IN_SERVICE');
  await w.close();
});

test('missing faculty availability does not add an allocation warning', async () => {
  const w = await world();
  const r = await assign(w, w.coordC, w.tA, w.fac[0]);
  assert.ok(r.body.data.warnings.every((x: string) => !/availability/i.test(x)));
  await w.close();
});

test('finalization is refused while any audience has no teacher; succeeds when all are filled', async () => {
  const w = await world();
  await assign(w, w.coordC, w.tA, w.fac[0]);
  const early = await w.coordC.post(`/api/allocation/terms/${w.term.id}/finalize`);
  assert.equal(early.body.error.code, 'UNFILLED');
  await assign(w, w.coordC, w.tB, w.fac[1]);
  await assign(w, w.coordC, w.lA1, w.fac[2]);
  await assign(w, w.coordC, w.lA2, w.fac[0]);
  const done = await w.coordC.post(`/api/allocation/terms/${w.term.id}/finalize`);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.data.finalized, 4);
  const plan = (await w.admin.get(`/api/allocation/terms/${w.term.id}/plan`)).body.data;
  assert.ok(plan.every((p: any) => p.blockers.length === 0));
  await w.close();
});

test('coordinator cannot delete or finalize assignments in another department', async () => {
  const w = await world();
  const ece = (await w.admin.post('/api/academic/departments', { code: 'ECE', name: 'ECE' })).body.data;
  const prog = (await w.admin.post('/api/academic/programs', { dept_id: ece.id, program_code: 'BE', program_name: 'BE ECE' })).body.data;
  const scheme = (await w.admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'ECE24', effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
  const sem = (await w.admin.post('/api/academic/semesters', { scheme_id: scheme.id, semester_no: 5 })).body.data;
  await w.admin.post('/api/academic/term-semesters', { term_id: w.term.id, semester_id: sem.id });
  const section = (await w.admin.post('/api/academic/sections', { term_id: w.term.id, semester_id: sem.id, section_name: 'A' })).body.data;
  const subject = (await w.admin.post('/api/curriculum/subjects', { dept_id: ece.id, course_code: 'EC501', course_name: 'Signals' })).body.data;
  const line = (await w.admin.post('/api/curriculum/lines', { semester_id: sem.id, subject_id: subject.id })).body.data;
  const component = (await w.admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 2, session_minutes: 60, batch_mode: 'NONE' })).body.data.component;
  const offering = (await w.admin.post('/api/curriculum/offerings', { term_id: w.term.id, component_id: component.id })).body.data;
  const audience = (await w.admin.post('/api/curriculum/audiences', { offering_id: offering.id, section_id: section.id })).body.data;
  const faculty = (await w.admin.post('/api/faculty/profiles', { dept_id: ece.id, name: 'ECE Faculty' })).body.data;
  const foreign = await w.admin.post('/api/allocation/assignments', { audience_id: audience.id, faculty_id: faculty.id, override_reason: 'Authorized ECE assignment' });
  assert.equal(foreign.status, 200, JSON.stringify(foreign.body));
  const deleteForeign = await w.coordC.delete(`/api/allocation/assignments/${foreign.body.data.assignment.id}`);
  assert.equal(deleteForeign.status, 404);
  const lockForeign = await w.coordC.post(`/api/allocation/assignments/${foreign.body.data.assignment.id}/lock`, { locked: true, reason: 'Keep in ECE' });
  assert.equal(lockForeign.status, 404);
  const unchanged = await w.store.get('faculty_assignments', foreign.body.data.assignment.id);
  assert.equal(unchanged?.status, 'DRAFT');
  assert.equal(unchanged?.is_locked, false);
  assert.equal(Number(unchanged?.faculty_id), Number(faculty.id));
  for (const [aud, f] of [[w.tA, w.fac[0]], [w.tB, w.fac[1]], [w.lA1, w.fac[2]], [w.lA2, w.fac[0]]]) await assign(w, w.coordC, aud, f);
  const done = await w.coordC.post(`/api/allocation/terms/${w.term.id}/finalize`);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal((await w.store.get('faculty_assignments', foreign.body.data.assignment.id))?.status, 'DRAFT');
  await w.close();
});

test('finalization revalidates approved eligibility in its transaction', async () => {
  const w = await world();
  for (const [aud, f] of [[w.tA, w.fac[0]], [w.tB, w.fac[1]], [w.lA1, w.fac[2]], [w.lA2, w.fac[0]]]) await assign(w, w.coordC, aud, f);
  const row = (await w.store.list('faculty_subject_eligibility')).find(p => Number(p.faculty_id) === Number(w.fac[0].profile.id) && Number(p.subject_id) === Number(w.subj.id));
  assert.ok(row, 'expected approved eligibility for the assigned faculty');
  await w.store.transaction(tx => tx.update('faculty_subject_eligibility', row.id, { status: 'REJECTED' }));
  const result = await w.coordC.post(`/api/allocation/terms/${w.term.id}/finalize`);
  assert.equal(result.status, 409);
  assert.equal(result.body.error.code, 'ALLOCATION_INVALID');
  assert.ok(result.body.error.details.issues.some((x: string) => /approved eligibility/.test(x)));
  await w.close();
});

test('a final assignment is changed only by replacement, with a reason; the old one ends the day before', async () => {
  const w = await world();
  const first = (await assign(w, w.coordC, w.tA, w.fac[0])).body.data.assignment;
  await assign(w, w.coordC, w.tB, w.fac[1]);
  await assign(w, w.coordC, w.lA1, w.fac[2]);
  await assign(w, w.coordC, w.lA2, w.fac[0]);
  await w.coordC.post(`/api/allocation/terms/${w.term.id}/finalize`);
  const direct = await w.coordC.delete(`/api/allocation/assignments/${first.id}`);
  assert.equal(direct.body.error.code, 'FINAL');
  const noReason = await w.coordC.post(`/api/allocation/assignments/${first.id}/replace`, { faculty_id: w.fac[2].profile.id, effective_from: '2026-08-01', reason: '' });
  assert.equal(noReason.status, 422);
  const r = await w.coordC.post(`/api/allocation/assignments/${first.id}/replace`, { faculty_id: w.fac[2].profile.id, effective_from: '2026-08-01', reason: 'Faculty on medical leave' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const plan = (await w.admin.get(`/api/allocation/terms/${w.term.id}/plan`)).body.data;
  const theoryA = plan.find((p: any) => p.division === 'A' && p.component === 'THEORY');
  assert.equal(theoryA.assigned.length, 1, 'only the new teacher is live');
  assert.equal(theoryA.assigned[0].faculty, 'CS Faculty 3');
  await w.close();
});

test('a draft can be revoked; a faculty member cannot allocate teaching', async () => {
  const w = await world();
  const a = (await assign(w, w.coordC, w.tA, w.fac[0])).body.data.assignment;
  assert.equal((await w.coordC.delete(`/api/allocation/assignments/${a.id}`)).status, 200);
  assert.equal((await assign(w, w.fac[0].client, w.tA, w.fac[0])).status, 403);
  await w.close();
});
