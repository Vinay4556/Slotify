/**
 * Deterministic, bounded search for audience-level teaching assignments (FAFA).
 * This module is deliberately storage- and HTTP-independent. It never writes assignments.
 *
 * Hard rules (never broken by the search):
 *   1. approved faculty-subject eligibility, department, service, role (a teaching assistant is never primary);
 *   2. the hard weekly workload ceiling;
 *   3. at most `max_subjects_per_faculty` (default 3) DISTINCT subjects per faculty member across every semester
 *      of the allocation cycle (the term). The same subject in several divisions counts once; its hours all count;
 *   4. FINAL and locked assignments are preserved verbatim;
 *   5. the optional per-subject faculty cap (existing term rule).
 *
 * Objective, in priority order (lexicographic):
 *   a. cover as much valid demand as possible (fewest uncovered weekly hours) — uncovered demand is reported,
 *      never hidden and never filled by breaking a hard rule;
 *   b. fair weekly teaching hours: squared distance of each faculty member's load from a dynamic target
 *      (water-filling the demand over the faculty who can actually take it, capped by each person's ceiling and by
 *      what they are eligible for — not a blind equal split);
 *   c. prefer about two to three distinct subjects per faculty member (fewer than two is penalised when possible);
 *   d. faculty preference (soft guidance only);
 *   e. keep valid existing draft assignments (minimise reassignment);
 *   f. fewer faculty per subject (a last tie-breaker; never bought with unfair workload).
 *
 * The search is depth-first with branch-and-bound and a fixed node budget. When the budget runs out the best result
 * found is returned with status BUDGET_EXHAUSTED; it is never described as optimal.
 */

export type ServiceState = 'IN_SERVICE' | 'UNRECORDED' | 'ON_LEAVE' | 'RELIEVED' | 'NOT_IN_SERVICE';
export type TeachingRole = 'LECTURER' | 'TUTOR' | 'LAB_LEAD' | 'LAB_ASSISTANT';

export const DEFAULT_MAX_SUBJECTS_PER_FACULTY = 3;

export interface FacultyCandidate {
  faculty_id: number;
  department_id: number;
  active: boolean;
  service_state: ServiceState;
  /** Coordinator-approved eligibility for this requirement's subject and semester. */
  approved_eligibility: boolean;
  /** Why eligibility is missing (pending form, awaiting approval, not approved…), for the report. */
  eligibility_reason?: string | null;
  preference_rank: number | null;
  teaching_role: 'PRIMARY' | 'TEACHING_ASSISTANT' | null;
  compatible_roles: TeachingRole[];
  current_weekly_hours: number;
  designation_limit: number | null;
  tolerance_hours: number;
  engagement_minimum: number | null;
  engagement_limit: number | null;
  /** Distinct subjects the faculty member already holds in this allocation cycle outside the replaceable drafts. */
  existing_subject_ids?: number[];
  duplicate_conflict?: boolean;
  /** Preference for retaining a valid, currently assigned draft when constraints permit. */
  current_assignment?: boolean;
}

export interface AllocationRequirement {
  requirement_id: number | string;
  department_id: number;
  semester_id: number;
  subject_id: number;
  audience_id: number;
  role: TeachingRole;
  weekly_hours: number;
  candidates: FacultyCandidate[];
  /** Final assignments are immutable inputs; the engine preserves them verbatim. */
  protected_assignment?: { assignment_id: number; faculty_id: number; status: 'FINAL' | 'LOCKED'; weekly_hours?: number } | null;
}

export interface OptimizationInput {
  requirements: AllocationRequirement[];
  /** Existing manual allocation policy, scoped to a subject in a semester. */
  max_faculty_per_subject: number | null;
  /** Global limit of distinct subjects per faculty member in the cycle. Default 3. */
  max_subjects_per_faculty?: number | null;
  search_budget?: number;
}

export interface ProposedAssignment {
  requirement_id: number | string;
  audience_id: number;
  semester_id: number;
  subject_id: number;
  role: TeachingRole;
  faculty_id: number;
  weekly_hours: number;
  status: 'PROPOSED' | 'PROTECTED_FINAL' | 'PROTECTED_LOCKED';
  assignment_id?: number;
  source?: 'ELIGIBILITY';
  workload_warnings?: string[];
}

export interface AllocationException {
  requirement_id: number | string;
  department_id?: number;
  audience_id: number;
  semester_id: number;
  subject_id: number;
  code: string;
  message: string;
  reasons?: string[];
  reason_codes?: string[];
  weekly_hours?: number;
}

export interface FacultyOutcome {
  faculty_id: number;
  base_hours: number;
  proposed_hours: number;
  total_hours: number;
  target_hours: number;
  ceiling: number | null;
  subject_ids: number[];
  subject_count: number;
  at_subject_limit: boolean;
  at_workload_limit: boolean;
  eligible_requirements: number;
  /** Why this faculty member received nothing new (empty when they did). */
  not_assigned_reasons: string[];
}

export interface Objective {
  uncovered_hours: number; workload_deviation: number; subject_count_penalty: number;
  preference_penalty: number; reassignment_penalty: number; subject_faculty_count: number;
  /** Kept for compatibility with earlier readers: equal to workload_deviation. */
  workload_imbalance: number;
}

export interface OptimizationResult {
  status: 'OPTIMAL' | 'BUDGET_EXHAUSTED' | 'INFEASIBLE' | 'PARTIAL';
  /** The search finished, so the result is the best possible under the hard rules (it may still be partial). */
  optimal: boolean;
  /** Every requirement is covered. */
  coverage_complete: boolean;
  nodes_visited: number;
  assignments: ProposedAssignment[];
  exceptions: AllocationException[];
  objective: Objective | null;
  max_subjects_per_faculty: number;
  faculty: FacultyOutcome[];
  totals: { required_hours: number; allocated_hours: number; uncovered_hours: number; requirements: number; uncovered_requirements: number };
}

const r2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const subjectKey = (r: AllocationRequirement) => `${r.department_id}:${r.semester_id}:${r.subject_id}`;
const reqLabel = (r: AllocationRequirement) => ({ requirement_id: r.requirement_id, audience_id: r.audience_id,
  semester_id: r.semester_id, subject_id: r.subject_id });
/** Codes for exceptions that describe demand left uncovered (as opposed to invalid data). */
export const COVERAGE_CODES = ['NO_ELIGIBLE_FACULTY', 'UNCOVERED_DEMAND'];
const INFO_CODES = ['SEARCH_BUDGET_EXHAUSTED'];

/** Returns all hard-rule reasons from the supplied authoritative eligibility facts. */
export function candidateViolations(requirement: AllocationRequirement, candidate: FacultyCandidate): string[] {
  const reasons: string[] = [];
  if (candidate.department_id !== requirement.department_id) reasons.push('Faculty belongs to another department');
  if (!candidate.active) reasons.push('Faculty is inactive');
  if (candidate.service_state === 'ON_LEAVE' || candidate.service_state === 'RELIEVED' || candidate.service_state === 'NOT_IN_SERVICE') {
    reasons.push(`Faculty service state is ${candidate.service_state.toLowerCase().replaceAll('_', ' ')}`);
  }
  if (!candidate.approved_eligibility) reasons.push(candidate.eligibility_reason || 'No approved eligibility for this subject');
  if (!candidate.compatible_roles.includes(requirement.role)) reasons.push(`Faculty is not compatible with ${requirement.role}`);
  if (candidate.duplicate_conflict) reasons.push('Faculty already has a conflicting assignment for this audience');
  if (candidate.teaching_role === 'TEACHING_ASSISTANT' && requirement.role !== 'LAB_ASSISTANT') {
    reasons.push('Teaching assistants cannot fill primary teaching roles');
  }
  if (!Number.isFinite(candidate.current_weekly_hours) || candidate.current_weekly_hours < 0) reasons.push('Existing workload is invalid');
  if (!Number.isFinite(candidate.tolerance_hours) || candidate.tolerance_hours < 0) reasons.push('Workload tolerance is invalid');
  if (candidate.designation_limit != null && (!Number.isFinite(candidate.designation_limit) || candidate.designation_limit < 0)) reasons.push('Designation workload limit is invalid');
  if (candidate.engagement_limit != null && (!Number.isFinite(candidate.engagement_limit) || candidate.engagement_limit < 0)) reasons.push('Engagement workload limit is invalid');
  if (candidate.engagement_minimum != null && (!Number.isFinite(candidate.engagement_minimum) || candidate.engagement_minimum < 0)) reasons.push('Engagement workload minimum is invalid');
  if (candidate.current_weekly_hours > ceiling(candidate)) reasons.push('Existing workload already exceeds the applicable hard ceiling');
  return reasons;
}

/** Short reason code for a hard-rule reason (used by the shortage report). */
export function reasonCode(reason: string): string {
  if (/form not submitted|returned for correction|waiting for coordinator/i.test(reason)) return 'PENDING_FORM_OR_APPROVAL';
  if (/eligib|not approve|withdrew/i.test(reason)) return 'NO_APPROVED_ELIGIBILITY';
  if (/service state/i.test(reason)) return 'SERVICE_PERIOD';
  if (/teaching assistant|not compatible|unclassified/i.test(reason)) return 'ROLE_INCOMPATIBLE';
  if (/inactive|another department/i.test(reason)) return 'NOT_AVAILABLE';
  if (/ceiling|workload/i.test(reason)) return 'WORKLOAD_LIMIT';
  if (/conflicting assignment/i.test(reason)) return 'LOCKED_OR_EXISTING_ASSIGNMENT';
  return 'OTHER';
}

function ceiling(c: FacultyCandidate): number {
  if (c.engagement_limit != null) return c.engagement_limit; // Engagement maximum is always hard; tolerance does not apply.
  return c.designation_limit == null ? Number.POSITIVE_INFINITY : c.designation_limit + c.tolerance_hours;
}

function loadWarnings(c: FacultyCandidate, after: number): string[] {
  const warnings: string[] = [];
  if (c.designation_limit != null && after > c.designation_limit && c.engagement_limit == null) {
    warnings.push(`Projected workload ${r2(after)} is above the designation limit ${c.designation_limit}, within tolerance ${c.tolerance_hours}`);
  }
  if (c.engagement_minimum != null && after < c.engagement_minimum) warnings.push(`Projected workload ${r2(after)} is below the engagement minimum ${c.engagement_minimum}`);
  return warnings;
}

function compareObjective(a: Objective, b: Objective): number {
  return a.uncovered_hours - b.uncovered_hours || a.workload_deviation - b.workload_deviation ||
    a.subject_count_penalty - b.subject_count_penalty || a.preference_penalty - b.preference_penalty ||
    a.reassignment_penalty - b.reassignment_penalty || a.subject_faculty_count - b.subject_faculty_count;
}

/**
 * Dynamic workload targets. The open demand is "poured" over the faculty who can take it: everybody rises to a
 * common level (counting their existing load), but nobody beyond what they can feasibly take (their hard ceiling,
 * and the demand they are eligible for within the subject limit). So a faculty member eligible for one small subject
 * gets a lower target than one eligible for several, and nobody is pushed past a ceiling to look "balanced".
 */
export function workloadTargets(pool: Map<number, { base: number; capacity: number }>, demand: number): Map<number, number> {
  const entries = [...pool.entries()];
  if (!entries.length) return new Map();
  const totalCap = entries.reduce((s, [, f]) => s + f.capacity, 0);
  const pour = Math.min(demand, totalCap);
  const filled = (level: number) => entries.reduce((s, [, f]) => s + Math.min(f.capacity, Math.max(0, level - f.base)), 0);
  let lo = Math.min(...entries.map(([, f]) => f.base));
  let hi = Math.max(...entries.map(([, f]) => f.base)) + demand + 1;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (filled(mid) < pour - 1e-9) lo = mid; else hi = mid; }
  return new Map(entries.map(([id, f]) => [id, r2(f.base + Math.min(f.capacity, Math.max(0, hi - f.base)))]));
}

interface Choice { requirement: AllocationRequirement; candidate: FacultyCandidate }

export function optimizeAllocation(input: OptimizationInput): OptimizationResult {
  const budget = Math.max(1, Math.floor(input.search_budget ?? 100_000));
  const maxSubjects = input.max_subjects_per_faculty == null ? DEFAULT_MAX_SUBJECTS_PER_FACULTY : input.max_subjects_per_faculty;
  const empty = (exceptions: AllocationException[]): OptimizationResult => ({ status: 'INFEASIBLE', optimal: false, coverage_complete: false,
    nodes_visited: 0, assignments: [], exceptions, objective: null, max_subjects_per_faculty: maxSubjects, faculty: [],
    totals: { required_hours: 0, allocated_hours: 0, uncovered_hours: 0, requirements: input.requirements.length, uncovered_requirements: 0 } });
  const duplicateKeys = new Set<string>();
  const duplicateExceptions: AllocationException[] = [];
  for (const r of input.requirements) {
    const key = `${r.department_id}:${r.audience_id}:${r.role}`;
    if (duplicateKeys.has(key)) duplicateExceptions.push({ ...reqLabel(r), code: 'DUPLICATE_REQUIREMENT', message: 'The input contains duplicate requirements for one audience and role' });
    duplicateKeys.add(key);
  }
  if (input.max_faculty_per_subject != null && (!Number.isInteger(input.max_faculty_per_subject) || input.max_faculty_per_subject < 1)) {
    return empty([{ requirement_id: 'ENGINE', audience_id: 0, semester_id: 0, subject_id: 0, code: 'INVALID_POLICY', message: 'Maximum faculty per subject must be a positive integer or null' }]);
  }
  if (!Number.isInteger(maxSubjects) || maxSubjects < 1) {
    return empty([{ requirement_id: 'ENGINE', audience_id: 0, semester_id: 0, subject_id: 0, code: 'INVALID_POLICY', message: 'Maximum distinct subjects per faculty must be a positive integer' }]);
  }
  if (duplicateExceptions.length) return empty(duplicateExceptions);
  const commonFacts = new Map<number, string>();
  const facts = new Map<number, FacultyCandidate>();
  for (const r of input.requirements) for (const c of r.candidates) {
    const f = JSON.stringify({ department_id: c.department_id, active: c.active, service_state: c.service_state,
      teaching_role: c.teaching_role, compatible_roles: [...c.compatible_roles].sort(), current_weekly_hours: c.current_weekly_hours,
      designation_limit: c.designation_limit, tolerance_hours: c.tolerance_hours, engagement_minimum: c.engagement_minimum,
      engagement_limit: c.engagement_limit, existing_subject_ids: [...new Set(c.existing_subject_ids ?? [])].sort((a, b) => a - b) });
    const prior = commonFacts.get(c.faculty_id);
    if (prior != null && prior !== f) return empty([{ ...reqLabel(r), code: 'INCONSISTENT_FACULTY_FACTS',
      message: `Faculty ${c.faculty_id} has inconsistent department, service, role, or workload facts across requirements` }]);
    commonFacts.set(c.faculty_id, f);
    if (!facts.has(c.faculty_id)) facts.set(c.faculty_id, c);
  }
  const staticOk = (r: AllocationRequirement, c: FacultyCandidate) => candidateViolations(r, c).length === 0;
  const requirements = [...input.requirements].sort((a, b) => {
    const ac = a.candidates.filter(c => staticOk(a, c)).length;
    const bc = b.candidates.filter(c => staticOk(b, c)).length;
    return ac - bc || b.weekly_hours - a.weekly_hours || String(a.requirement_id).localeCompare(String(b.requirement_id));
  });
  const assignments: ProposedAssignment[] = [];
  const exceptions: AllocationException[] = [];
  const open: AllocationRequirement[] = [];
  for (const r of requirements) {
    if (r.protected_assignment?.status === 'FINAL' || r.protected_assignment?.status === 'LOCKED') {
      const locked = r.protected_assignment.status === 'LOCKED';
      assignments.push({ ...reqLabel(r), role: r.role, faculty_id: r.protected_assignment.faculty_id, weekly_hours: r.weekly_hours,
        status: locked ? 'PROTECTED_LOCKED' : 'PROTECTED_FINAL', assignment_id: r.protected_assignment.assignment_id });
      if (!Number.isFinite(r.weekly_hours) || r.weekly_hours <= 0) {
        exceptions.push({ ...reqLabel(r), code: 'INVALID_DEMAND', message: 'Protected assignment is preserved, but its current requirement has invalid weekly hours' });
      }
      if (locked && r.protected_assignment.weekly_hours != null && Math.abs(r.protected_assignment.weekly_hours - r.weekly_hours) > 0.001) {
        exceptions.push({ ...reqLabel(r), code: 'LOCKED_HOURS_MISMATCH', message: 'Locked assignment hours differ from current demand. Unlock and correct it before regenerating this requirement.' });
      }
      if (!['LECTURER', 'TUTOR', 'LAB_LEAD', 'LAB_ASSISTANT'].includes(r.role)) {
        exceptions.push({ ...reqLabel(r), code: 'UNSUPPORTED_ROLE', message: `Protected role ${r.role} is not supported by the allocation engine` });
      }
      const fixedFaculty = r.candidates.find(c => c.faculty_id === r.protected_assignment!.faculty_id);
      if (!fixedFaculty) exceptions.push({ ...reqLabel(r), code: 'PROTECTED_ASSIGNMENT_UNVERIFIED',
        message: 'Protected assignment is preserved, but the faculty eligibility facts are missing from the engine input' });
      else {
        const reasons = candidateViolations(r, fixedFaculty);
        if (reasons.length) exceptions.push({ ...reqLabel(r), code: 'PROTECTED_ASSIGNMENT_INVALID',
          message: `${locked ? 'Locked' : 'Final'} assignment is preserved, but current facts show a constraint conflict`, reasons });
      }
    } else if (!Number.isFinite(r.weekly_hours) || r.weekly_hours <= 0) {
      exceptions.push({ ...reqLabel(r), code: 'INVALID_DEMAND', message: 'Requirement must have positive finite weekly hours' });
    } else if (!['LECTURER', 'TUTOR', 'LAB_LEAD', 'LAB_ASSISTANT'].includes(r.role)) {
      exceptions.push({ ...reqLabel(r), code: 'UNSUPPORTED_ROLE', message: `Role ${r.role} is not supported by the allocation engine` });
    } else {
      open.push(r);
    }
  }

  const staticCandidates = new Map<AllocationRequirement, FacultyCandidate[]>();
  for (const r of open) {
    const rejected = r.candidates.map(c => ({ candidate: c, reasons: candidateViolations(r, c) })).filter(x => x.reasons.length > 0);
    const accepted = r.candidates.filter(c => staticOk(r, c));
    staticCandidates.set(r, accepted);
    if (accepted.length === 0) {
      const reasons = [...new Set(rejected.flatMap(x => x.reasons))];
      const shown = reasons.length ? reasons : ['No faculty member has approved eligibility for this subject'];
      exceptions.push({ ...reqLabel(r), code: 'NO_ELIGIBLE_FACULTY', weekly_hours: r.weekly_hours,
        message: 'No faculty member has approved eligibility and satisfies department, service, role and workload requirements',
        reasons: shown, reason_codes: [...new Set(shown.map(reasonCode))] });
    }
  }
  const searchable = open.filter(r => (staticCandidates.get(r) ?? []).length > 0);

  // ---- subject holdings: existing (outside replaceable drafts) + protected, per faculty member ----
  const held = new Map<number, Map<number, number>>(); // faculty -> subject -> number of holdings
  const hold = (fid: number, sid: number, sign: 1 | -1) => {
    const m = held.get(fid) ?? new Map<number, number>();
    const n = (m.get(sid) ?? 0) + sign;
    if (n <= 0) m.delete(sid); else m.set(sid, n);
    held.set(fid, m);
  };
  for (const c of facts.values()) for (const sid of new Set(c.existing_subject_ids ?? [])) hold(c.faculty_id, sid, 1);
  for (const r of requirements) if (r.protected_assignment) {
    const fid = r.protected_assignment.faculty_id;
    if (!(facts.get(fid)?.existing_subject_ids ?? []).includes(r.subject_id) && !held.get(fid)?.has(r.subject_id)) hold(fid, r.subject_id, 1);
  }
  const subjectsOf = (fid: number) => held.get(fid) ?? new Map<number, number>();
  for (const [fid, subjects] of held) if (subjects.size > maxSubjects) {
    exceptions.push({ requirement_id: `FACULTY:${fid}`, audience_id: 0, semester_id: 0, subject_id: 0, code: 'PROTECTED_SUBJECT_LIMIT',
      message: `Faculty ${fid} already holds ${subjects.size} distinct subjects through final, locked or other existing assignments; the limit is ${maxSubjects}` });
  }

  // ---- pool and dynamic targets ----
  const pool = new Map<number, { base: number; capacity: number }>();
  const eligibleReqCount = new Map<number, number>();
  const eligibleSubjects = new Map<number, Set<number>>();
  for (const r of searchable) for (const c of staticCandidates.get(r)!) {
    eligibleReqCount.set(c.faculty_id, (eligibleReqCount.get(c.faculty_id) ?? 0) + 1);
    eligibleSubjects.set(c.faculty_id, new Set([...(eligibleSubjects.get(c.faculty_id) ?? []), r.subject_id]));
  }
  for (const [fid] of eligibleReqCount) {
    const c = facts.get(fid)!;
    const bySubject = new Map<number, number>();
    for (const r of searchable) if (staticCandidates.get(r)!.some(x => x.faculty_id === fid)) bySubject.set(r.subject_id, (bySubject.get(r.subject_id) ?? 0) + r.weekly_hours);
    const existing = subjectsOf(fid);
    const free = Math.max(0, maxSubjects - existing.size);
    let reachable = 0;
    const others: number[] = [];
    for (const [sid, h] of bySubject) { if (existing.has(sid)) reachable += h; else others.push(h); }
    reachable += others.sort((a, b) => b - a).slice(0, free).reduce((s, h) => s + h, 0);
    pool.set(fid, { base: c.current_weekly_hours, capacity: Math.max(0, Math.min(ceiling(c) - c.current_weekly_hours, reachable)) });
  }
  const demandHours = searchable.reduce((s, r) => s + r.weekly_hours, 0);
  const targets = workloadTargets(pool, demandHours);

  // ---- search state ----
  const usedHours = new Map<number, number>();
  const selectedFaculty = new Map<string, Set<number>>();
  const maxBySubject = input.max_faculty_per_subject;
  for (const r of requirements) if (r.protected_assignment) {
    const key = subjectKey(r);
    if (!selectedFaculty.has(key)) selectedFaculty.set(key, new Set());
    selectedFaculty.get(key)!.add(r.protected_assignment.faculty_id);
  }
  if (maxBySubject != null) for (const [key, ids] of selectedFaculty) if (ids.size > maxBySubject) {
    const [departmentId, semesterId, subjectId] = key.split(':').map(Number);
    exceptions.push({ requirement_id: `SUBJECT:${key}`, audience_id: 0, department_id: departmentId, semester_id: semesterId, subject_id: subjectId,
      code: 'PROTECTED_SUBJECT_CAP', message: `Protected final assignments already use ${ids.size} faculty for a subject with a limit of ${maxBySubject}` });
  }
  const loadOf = (fid: number) => r2((facts.get(fid)?.current_weekly_hours ?? 0) + (usedHours.get(fid) ?? 0));
  const deviationLowerBound = () => {
    let s = 0;
    for (const [fid, t] of targets) { const l = loadOf(fid); if (l > t) s += (l - t) ** 2; }
    return s;
  };
  const score = (path: Choice[], uncovered: number): Objective => {
    let dev = 0, subjectPenalty = 0, pref = 0, reassign = 0;
    for (const [fid, t] of targets) {
      dev += (loadOf(fid) - t) ** 2;
      const want = Math.min(2, eligibleSubjects.get(fid)?.size ?? 0, maxSubjects);
      subjectPenalty += Math.max(0, want - subjectsOf(fid).size);
    }
    for (const { candidate } of path) {
      pref += candidate.preference_rank == null ? 100 : Math.max(0, candidate.preference_rank - 1);
      if (candidate.current_assignment === false) reassign++;
    }
    const sfc = [...selectedFaculty.values()].reduce((s, ids) => s + ids.size, 0);
    return { uncovered_hours: r2(uncovered), workload_deviation: r2(dev), workload_imbalance: r2(dev), subject_count_penalty: subjectPenalty,
      preference_penalty: pref, reassignment_penalty: reassign, subject_faculty_count: sfc };
  };

  const path: Choice[] = [];
  let best: Choice[] | null = null;
  let bestObjective: Objective | null = null;
  let nodes = 0;
  let budgetHit = false;
  let uncovered = 0;

  const canTake = (r: AllocationRequirement, c: FacultyCandidate) => {
    if (r2(loadOf(c.faculty_id) + r.weekly_hours) > ceiling(c)) return false;
    const subjects = subjectsOf(c.faculty_id);
    if (!subjects.has(r.subject_id) && subjects.size >= maxSubjects) return false; // global distinct-subject limit
    const members = selectedFaculty.get(subjectKey(r));
    if (maxBySubject != null && !(members?.has(c.faculty_id)) && (members?.size ?? 0) >= maxBySubject) return false;
    return true;
  };

  const walk = (index: number): void => {
    if (nodes >= budget) { budgetHit = true; return; }
    nodes++;
    if (bestObjective) {
      if (uncovered > bestObjective.uncovered_hours + 1e-9) return;
      if (Math.abs(uncovered - bestObjective.uncovered_hours) < 1e-9 && deviationLowerBound() > bestObjective.workload_deviation + 1e-9) return;
    }
    if (index === searchable.length) {
      const s = score(path, uncovered);
      if (!bestObjective || compareObjective(s, bestObjective) < 0) { bestObjective = s; best = [...path]; }
      return;
    }
    const r = searchable[index];
    const options = staticCandidates.get(r)!.filter(c => canTake(r, c)).sort((a, b) => {
      const da = loadOf(a.faculty_id) + r.weekly_hours - (targets.get(a.faculty_id) ?? 0);
      const db = loadOf(b.faculty_id) + r.weekly_hours - (targets.get(b.faculty_id) ?? 0);
      const ha = subjectsOf(a.faculty_id).has(r.subject_id) ? 0 : 1, hb = subjectsOf(b.faculty_id).has(r.subject_id) ? 0 : 1;
      return da - db || ha - hb || (a.preference_rank ?? 100) - (b.preference_rank ?? 100) ||
        Number(b.current_assignment === true) - Number(a.current_assignment === true) || a.faculty_id - b.faculty_id;
    });
    for (const c of options) {
      const key = subjectKey(r);
      let members = selectedFaculty.get(key);
      if (!members) { members = new Set(); selectedFaculty.set(key, members); }
      const newMember = !members.has(c.faculty_id);
      members.add(c.faculty_id);
      usedHours.set(c.faculty_id, r2((usedHours.get(c.faculty_id) ?? 0) + r.weekly_hours));
      hold(c.faculty_id, r.subject_id, 1);
      path.push({ requirement: r, candidate: c });
      walk(index + 1);
      path.pop();
      hold(c.faculty_id, r.subject_id, -1);
      const rest = r2((usedHours.get(c.faculty_id) ?? 0) - r.weekly_hours);
      if (rest === 0) usedHours.delete(c.faculty_id); else usedHours.set(c.faculty_id, rest);
      if (newMember) members.delete(c.faculty_id);
      if (members.size === 0) selectedFaculty.delete(key);
      if (budgetHit) return;
    }
    // Leave this requirement uncovered (and reported), so one blocked requirement never stops the rest.
    uncovered = r2(uncovered + r.weekly_hours);
    walk(index + 1);
    uncovered = r2(uncovered - r.weekly_hours);
  };
  walk(0);

  // ---- rebuild the final state from the best path ----
  const bestChoices: Choice[] = (best as Choice[] | null) ?? [];
  for (const { requirement, candidate } of bestChoices) {
    usedHours.set(candidate.faculty_id, r2((usedHours.get(candidate.faculty_id) ?? 0) + requirement.weekly_hours));
    hold(candidate.faculty_id, requirement.subject_id, 1);
    const key = subjectKey(requirement);
    selectedFaculty.set(key, new Set([...(selectedFaculty.get(key) ?? []), candidate.faculty_id]));
  }
  for (const { requirement, candidate } of bestChoices) {
    const warnings = loadWarnings(candidate, loadOf(candidate.faculty_id));
    assignments.push({ ...reqLabel(requirement), role: requirement.role, faculty_id: candidate.faculty_id, weekly_hours: requirement.weekly_hours,
      status: 'PROPOSED', source: 'ELIGIBILITY', ...(warnings.length ? { workload_warnings: warnings } : {}) });
  }
  const covered = new Set(bestChoices.map(c => c.requirement));
  for (const r of searchable.filter(x => !covered.has(x))) {
    const reasons: string[] = [];
    const codes = new Set<string>();
    for (const c of staticCandidates.get(r)!) {
      const subjects = subjectsOf(c.faculty_id);
      const members = selectedFaculty.get(subjectKey(r));
      if (!subjects.has(r.subject_id) && subjects.size >= maxSubjects) { reasons.push(`Faculty ${c.faculty_id}: maximum ${maxSubjects}-subject limit reached`); codes.add('SUBJECT_LIMIT'); }
      else if (r2(loadOf(c.faculty_id) + r.weekly_hours) > ceiling(c)) { reasons.push(`Faculty ${c.faculty_id}: maximum workload reached`); codes.add('WORKLOAD_LIMIT'); }
      else if (maxBySubject != null && !(members?.has(c.faculty_id)) && (members?.size ?? 0) >= maxBySubject) {
        reasons.push(`Faculty ${c.faculty_id}: the subject already has its maximum number of faculty`); codes.add('SUBJECT_FACULTY_CAP');
      } else { reasons.push(`Faculty ${c.faculty_id}: optimizer search budget exhausted before this could be covered`); codes.add('SEARCH_BUDGET_EXHAUSTED'); }
    }
    exceptions.push({ ...reqLabel(r), code: 'UNCOVERED_DEMAND', weekly_hours: r.weekly_hours,
      message: 'Eligible faculty exist, but the hard limits leave this requirement uncovered', reasons, reason_codes: [...codes] });
  }
  if (budgetHit) exceptions.push({ requirement_id: 'ENGINE', audience_id: 0, semester_id: 0, subject_id: 0,
    code: 'SEARCH_BUDGET_EXHAUSTED', message: `Search reached its ${budget}-node budget; optimality could not be proven` });

  // ---- per-faculty outcome ----
  const proposedBy = new Map<number, number>();
  for (const { requirement, candidate } of bestChoices) proposedBy.set(candidate.faculty_id, r2((proposedBy.get(candidate.faculty_id) ?? 0) + requirement.weekly_hours));
  const faculty: FacultyOutcome[] = [...facts.values()].sort((a, b) => a.faculty_id - b.faculty_id).map(c => {
    const proposed = proposedBy.get(c.faculty_id) ?? 0;
    const subjects = [...subjectsOf(c.faculty_id).keys()].sort((a, b) => a - b);
    const total = loadOf(c.faculty_id);
    const cap = ceiling(c);
    const eligibleReqs = eligibleReqCount.get(c.faculty_id) ?? 0;
    const why: string[] = [];
    if (proposed === 0) {
      const mine = input.requirements.flatMap(r => r.candidates.filter(x => x.faculty_id === c.faculty_id).map(x => ({ r, x })));
      const nonEligibility = mine.length ? candidateViolations(mine[0].r, c).filter(x => !/eligib|approv|form|withdrew|another department/i.test(x)) : [];
      if (nonEligibility.length) why.push(...nonEligibility);
      else if (eligibleReqs === 0) {
        const approvedSomewhere = mine.some(({ x }) => x.approved_eligibility);
        const eligReasons = [...new Set(mine.filter(({ x }) => !x.approved_eligibility).map(({ x }) => x.eligibility_reason || 'No approved eligibility for the subjects in demand'))];
        why.push(approvedSomewhere ? 'No open demand for the approved subjects (covered by final or locked assignments)'
          : (eligReasons[0] ?? 'No approved eligibility for the subjects in demand'));
      } else if (subjects.length >= maxSubjects) why.push(`Maximum ${maxSubjects}-subject limit already reached`);
      else if (total >= cap) why.push('Maximum workload already reached');
      else if (budgetHit) why.push('Optimizer search budget exhausted');
      else why.push('Eligible demand went to faculty further below their workload target (fair balance)');
    }
    return { faculty_id: c.faculty_id, base_hours: c.current_weekly_hours, proposed_hours: proposed, total_hours: total,
      target_hours: targets.get(c.faculty_id) ?? c.current_weekly_hours, ceiling: Number.isFinite(cap) ? cap : null,
      subject_ids: subjects, subject_count: subjects.length, at_subject_limit: subjects.length >= maxSubjects,
      at_workload_limit: Number.isFinite(cap) && total + 1e-9 >= cap, eligible_requirements: eligibleReqs, not_assigned_reasons: why };
  });

  const valid = (h: number) => Number.isFinite(h) && h > 0 ? h : 0;
  const requiredHours = r2(requirements.reduce((s, r) => s + valid(r.weekly_hours), 0));
  const allocatedHours = r2(assignments.reduce((s, a) => s + valid(a.weekly_hours), 0));
  const uncoveredExceptions = exceptions.filter(e => COVERAGE_CODES.includes(e.code));
  const hard = exceptions.filter(e => !COVERAGE_CODES.includes(e.code) && !INFO_CODES.includes(e.code));
  const coverageComplete = uncoveredExceptions.length === 0 && assignments.length === requirements.length;
  const status: OptimizationResult['status'] = hard.length ? 'INFEASIBLE' : budgetHit ? 'BUDGET_EXHAUSTED' : coverageComplete ? 'OPTIMAL' : 'PARTIAL';
  return { status, optimal: !budgetHit && hard.length === 0, coverage_complete: coverageComplete, nodes_visited: nodes, assignments, exceptions,
    objective: bestObjective, max_subjects_per_faculty: maxSubjects, faculty,
    totals: { required_hours: requiredHours, allocated_hours: allocatedHours, uncovered_hours: r2(Math.max(0, requiredHours - allocatedHours)),
      requirements: requirements.length, uncovered_requirements: uncoveredExceptions.length } };
}
