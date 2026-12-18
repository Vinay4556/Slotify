import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateViolations, optimizeAllocation, workloadTargets, FacultyCandidate, AllocationRequirement } from '../src/allocation/optimizer.js';

function candidate(faculty_id: number, patch: Partial<FacultyCandidate> = {}): FacultyCandidate {
  return { faculty_id, department_id: 10, active: true, service_state: 'UNRECORDED', approved_eligibility: true,
    preference_rank: 1, teaching_role: 'PRIMARY', compatible_roles: ['LECTURER', 'TUTOR', 'LAB_LEAD'],
    current_weekly_hours: 0, designation_limit: null, tolerance_hours: 0, engagement_minimum: null, engagement_limit: null, ...patch };
}
function requirement(id: string, semester_id: number, subject_id: number, audience_id: number, weekly_hours: number,
  candidates: FacultyCandidate[], patch: Partial<AllocationRequirement> = {}): AllocationRequirement {
  return { requirement_id: id, department_id: 10, semester_id, subject_id, audience_id, role: 'LECTURER', weekly_hours, candidates, ...patch };
}

test('one faculty can cover three subjects across semesters and divisions; divisions of one subject count once', () => {
  const f1 = candidate(1, { designation_limit: 40 });
  const requirements = [2, 9, 14].flatMap((semester, s) => Array.from({ length: 4 }, (_, d) =>
    requirement(`${semester}-${d}`, semester, 100 + s, 1000 + s * 10 + d, 3, [f1])));
  const result = optimizeAllocation({ requirements, max_faculty_per_subject: null });
  assert.equal(result.status, 'OPTIMAL');
  assert.equal(result.assignments.length, 12);
  assert.equal(result.assignments.reduce((sum, x) => sum + x.weekly_hours, 0), 36, 'every division counts towards hours');
  assert.equal(result.faculty[0].subject_count, 3, '12 divisions of 3 subjects are 3 distinct subjects');
});

test('the global limit is three distinct subjects across ALL semesters, never three per semester', () => {
  const f1 = candidate(1);
  // Four subjects: two in semester 3, one in semester 5, one in semester 7. Only one faculty is eligible.
  const reqs = [requirement('java', 3, 1, 1, 4, [f1]), requirement('ds', 3, 2, 2, 4, [f1]),
    requirement('dbms', 5, 3, 3, 4, [f1]), requirement('ai', 7, 4, 4, 4, [f1])];
  const result = optimizeAllocation({ requirements: reqs, max_faculty_per_subject: null });
  assert.equal(result.status, 'PARTIAL');
  assert.equal(result.optimal, true, 'the search finished; the best possible result is partial');
  assert.equal(result.coverage_complete, false);
  assert.equal(new Set(result.assignments.map(a => a.subject_id)).size, 3, 'a fourth subject is never assigned silently');
  const uncovered = result.exceptions.filter(e => e.code === 'UNCOVERED_DEMAND');
  assert.equal(uncovered.length, 1);
  assert.ok(uncovered[0].reason_codes?.includes('SUBJECT_LIMIT'));
  assert.equal(result.totals.uncovered_hours, 4);
  assert.equal(result.faculty[0].at_subject_limit, true);
});

test('existing subjects held outside the preview scope count towards the limit', () => {
  const f1 = candidate(1, { existing_subject_ids: [90, 91] });
  const f2 = candidate(2);
  const reqs = [requirement('a', 5, 1, 1, 3, [f1, f2]), requirement('b', 5, 2, 2, 3, [f1, f2])];
  const result = optimizeAllocation({ requirements: reqs, max_faculty_per_subject: null });
  assert.equal(result.status, 'OPTIMAL');
  const f1Subjects = new Set(result.assignments.filter(a => a.faculty_id === 1).map(a => a.subject_id));
  assert.ok(f1Subjects.size <= 1, 'faculty 1 already has two subjects, so at most one more');
});

test('weekly hours are balanced first; the same subject is not concentrated on one teacher at the cost of fairness', () => {
  const f1 = candidate(1, { designation_limit: 20 });
  const f2 = candidate(2, { designation_limit: 20 });
  const reqs = [1, 2, 3, 4].map(d => requirement(`java-${d}`, 3, 10, d, 4, [f1, f2]));
  const result = optimizeAllocation({ requirements: reqs, max_faculty_per_subject: null });
  assert.equal(result.status, 'OPTIMAL');
  const hours = (fid: number) => result.assignments.filter(a => a.faculty_id === fid).reduce((s, a) => s + a.weekly_hours, 0);
  assert.equal(hours(1), 8);
  assert.equal(hours(2), 8);
});

test('eligible faculty are not left unused when valid demand exists', () => {
  const fs = [1, 2, 3].map(id => candidate(id, { designation_limit: 18 }));
  const reqs = [requirement('a1', 3, 1, 1, 4, fs), requirement('a2', 3, 1, 2, 4, fs), requirement('b1', 5, 2, 3, 4, fs)];
  const result = optimizeAllocation({ requirements: reqs, max_faculty_per_subject: null });
  assert.equal(new Set(result.assignments.map(a => a.faculty_id)).size, 3);
});

test('dynamic targets respect existing load, ceilings and eligibility instead of an equal split', () => {
  const t = workloadTargets(new Map([[1, { base: 10, capacity: 8 }], [2, { base: 0, capacity: 4 }], [3, { base: 0, capacity: 30 }]]), 24);
  assert.equal(t.get(2), 4, 'capped by what they can take');
  assert.equal(t.get(1)! + t.get(2)! + t.get(3)! - 10, 24, 'the whole demand is distributed');
  assert.ok(Math.abs(t.get(1)! - t.get(3)!) < 0.01, 'the others rise to a common level');
});

test('preference rank and preserving a current assignment break otherwise equal choices', () => {
  const firstChoice = candidate(8, { current_assignment: false, preference_rank: 1 });
  const secondChoice = candidate(2, { current_assignment: true, preference_rank: 2 });
  const byPreference = optimizeAllocation({ requirements: [requirement('rank', 6, 60, 600, 1, [firstChoice, secondChoice])], max_faculty_per_subject: 1 });
  assert.equal(byPreference.assignments[0].faculty_id, 8);
  const byExisting = optimizeAllocation({ requirements: [requirement('preserve', 6, 60, 601, 1,
    [candidate(8, { current_assignment: false }), candidate(2, { current_assignment: true })])], max_faculty_per_subject: 1 });
  assert.equal(byExisting.assignments[0].faculty_id, 2);
});

test('faculty without a preference are still used when eligibility is approved', () => {
  const noPreference = candidate(4, { preference_rank: null });
  const result = optimizeAllocation({ requirements: [requirement('x', 3, 3, 3, 2, [noPreference])], max_faculty_per_subject: null });
  assert.equal(result.status, 'OPTIMAL');
  assert.equal(result.assignments[0].faculty_id, 4);
});

test('insufficient workload capacity covers what it can and reports the rest', () => {
  const candidates = [candidate(1, { designation_limit: 6 }), candidate(2, { designation_limit: 6 })];
  const reqs = [requirement('a', 5, 31, 1, 6, candidates), requirement('b', 7, 31, 2, 6, candidates), requirement('c', 7, 31, 3, 6, candidates)];
  const result = optimizeAllocation({ requirements: reqs, max_faculty_per_subject: null });
  assert.equal(result.status, 'PARTIAL');
  assert.equal(result.assignments.length, 2, 'never fabricates an assignment to reach 100%');
  const gap = result.exceptions.find(x => x.code === 'UNCOVERED_DEMAND')!;
  assert.ok(gap.reason_codes?.includes('WORKLOAD_LIMIT'));
  assert.equal(result.totals.uncovered_hours, 6);
});

test('candidate validation excludes wrong department, inactive, unapproved, unavailable and incompatible faculty', () => {
  const req = requirement('lab', 8, 50, 500, 2, [], { role: 'LAB_LEAD' });
  const invalid = [
    candidate(1, { department_id: 11 }), candidate(2, { active: false }),
    candidate(3, { approved_eligibility: false, eligibility_reason: 'Subject information form not submitted (pending)' }),
    candidate(4, { service_state: 'ON_LEAVE' }), candidate(5, { compatible_roles: ['LECTURER'] }),
    candidate(6, { teaching_role: 'TEACHING_ASSISTANT' }),
  ];
  for (const c of invalid) assert.ok(candidateViolations(req, c).length > 0);
  const result = optimizeAllocation({ requirements: [{ ...req, candidates: invalid }], max_faculty_per_subject: 2 });
  assert.equal(result.status, 'PARTIAL');
  const ex = result.exceptions[0];
  assert.equal(ex.code, 'NO_ELIGIBLE_FACULTY');
  assert.ok(ex.reason_codes?.includes('PENDING_FORM_OR_APPROVAL'));
  assert.ok(ex.reason_codes?.includes('ROLE_INCOMPATIBLE'));
  assert.ok(ex.reason_codes?.includes('SERVICE_PERIOD'));
});

test('the planner never assigns a subject without approved eligibility (future interest included)', () => {
  const futureOnly = candidate(1, { approved_eligibility: false, eligibility_reason: 'No approved eligibility for this subject', preference_rank: null });
  const result = optimizeAllocation({ requirements: [requirement('f', 11, 70, 701, 2, [futureOnly])], max_faculty_per_subject: 2 });
  assert.equal(result.assignments.length, 0);
  assert.equal(result.exceptions[0].code, 'NO_ELIGIBLE_FACULTY');
  assert.equal(result.faculty[0].not_assigned_reasons[0], 'No approved eligibility for this subject');
});

test('workload tolerance warns but does not act as a hard rejection; engagement ceilings stay hard', () => {
  const tolerated = optimizeAllocation({ requirements: [requirement('tolerance', 1, 1, 1, 2,
    [candidate(1, { current_weekly_hours: 19, designation_limit: 20, tolerance_hours: 2 })])], max_faculty_per_subject: 1 });
  assert.equal(tolerated.status, 'OPTIMAL');
  assert.ok(tolerated.assignments[0].workload_warnings?.some(x => /within tolerance/.test(x)));
  const blocked = optimizeAllocation({ requirements: [requirement('engagement', 1, 1, 2, 1.25,
    [candidate(2, { current_weekly_hours: 5, designation_limit: 20, tolerance_hours: 5, engagement_limit: 6 })])], max_faculty_per_subject: 1 });
  assert.equal(blocked.status, 'PARTIAL');
  assert.ok(blocked.exceptions[0].reason_codes?.includes('WORKLOAD_LIMIT'));
  const belowMinimum = optimizeAllocation({ requirements: [requirement('minimum', 1, 1, 3, 1, [candidate(3, { engagement_minimum: 4 })])], max_faculty_per_subject: 1 });
  assert.ok(belowMinimum.assignments[0].workload_warnings?.some(x => /below the engagement minimum/.test(x)));
});

test('a finalized assignment stays protected and counts toward the subject faculty limit and the subject limit', () => {
  const f1 = candidate(1, { current_weekly_hours: 2, designation_limit: 10 });
  const f2 = candidate(2, { designation_limit: 10 });
  const fixed = requirement('final', 3, 99, 10, 2, [f1], { protected_assignment: { assignment_id: 701, faculty_id: 1, status: 'FINAL' } });
  const open = requirement('open', 3, 99, 11, 2, [f1, f2]);
  const result = optimizeAllocation({ requirements: [fixed, open], max_faculty_per_subject: 1 });
  assert.equal(result.status, 'OPTIMAL');
  assert.equal(result.assignments.find(x => x.requirement_id === 'final')?.status, 'PROTECTED_FINAL');
  assert.equal(result.assignments.find(x => x.requirement_id === 'open')?.faculty_id, 1);
  const changedDemand = optimizeAllocation({ requirements: [requirement('final-invalid', 3, 99, 10, 0, [f1],
    { protected_assignment: { assignment_id: 701, faculty_id: 1, status: 'FINAL' } })], max_faculty_per_subject: 1 });
  assert.equal(changedDemand.assignments[0].status, 'PROTECTED_FINAL');
  assert.ok(changedDemand.exceptions.some(x => x.code === 'INVALID_DEMAND'));
  // Three protected subjects fill the limit: a fourth open subject goes to someone else.
  const g1 = candidate(1), g2 = candidate(2);
  const prot = [1, 2, 3].map(s => requirement(`p${s}`, 3, s, s, 2, [g1], { protected_assignment: { assignment_id: 800 + s, faculty_id: 1, status: 'FINAL' } }));
  const next = optimizeAllocation({ requirements: [...prot, requirement('new', 5, 4, 9, 2, [g1, g2])], max_faculty_per_subject: null });
  assert.equal(next.assignments.find(a => a.requirement_id === 'new')?.faculty_id, 2);
});

test('duplicate requirement inputs are rejected; zero hours are explained', () => {
  const c = candidate(1);
  const req = requirement('same', 1, 1, 1, 1, [c]);
  const duplicate = optimizeAllocation({ requirements: [req, { ...req, requirement_id: 'also-same' }], max_faculty_per_subject: 2 });
  assert.equal(duplicate.status, 'INFEASIBLE');
  assert.equal(duplicate.exceptions[0].code, 'DUPLICATE_REQUIREMENT');
  const zero = optimizeAllocation({ requirements: [requirement('zero', 1, 1, 2, 0, [c])], max_faculty_per_subject: 2 });
  assert.equal(zero.exceptions[0].code, 'INVALID_DEMAND');
  assert.equal(zero.status, 'INFEASIBLE');
});

test('bounded search reports when it cannot prove an optimum and never claims optimality', () => {
  const candidates = [candidate(1), candidate(2)];
  const reqs = [1, 2, 3].map(id => requirement(`r${id}`, 1, 1, id, 1, candidates));
  const result = optimizeAllocation({ requirements: reqs, max_faculty_per_subject: 2, search_budget: 1 });
  assert.equal(result.status, 'BUDGET_EXHAUSTED');
  assert.equal(result.optimal, false);
  assert.ok(result.exceptions.some(x => x.code === 'SEARCH_BUDGET_EXHAUSTED'));
  const enough = optimizeAllocation({ requirements: reqs, max_faculty_per_subject: 2, search_budget: 5 });
  assert.equal(enough.status, 'BUDGET_EXHAUSTED');
  assert.equal(enough.assignments.length, 3, 'the best result found so far is still returned');
});

test('the same input always gives the same result', () => {
  const fs = [1, 2, 3, 4].map(id => candidate(id, { designation_limit: 16 }));
  const reqs = Array.from({ length: 8 }, (_, i) => requirement(`q${i}`, 3 + (i % 3) * 2, 1 + (i % 4), i + 1, 3, fs));
  const a = optimizeAllocation({ requirements: reqs, max_faculty_per_subject: null });
  const b = optimizeAllocation({ requirements: [...reqs].reverse(), max_faculty_per_subject: null });
  assert.deepEqual(a.assignments.map(x => [x.requirement_id, x.faculty_id]).sort(), b.assignments.map(x => [x.requirement_id, x.faculty_id]).sort());
});
