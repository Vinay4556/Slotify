import { Store, Row, StoreTx } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, notFound, forbidden } from '../http/errors.js';
import type { PublicUser } from '../identity/service.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { assertActiveTerm, deptOfSemester } from '../academic/structure.js';
import { DEFAULT_MAX_FACULTY, getRules } from '../preferences/service.js';
import { serviceStateOn, classifyWeeklyLoad, sumWeeklyHours } from '../faculty/rules.js';
import { subjectCapExceeded, unfilledRoles, Live } from './rules.js';
import { AllocationRequirement, validateAllocationSnapshot } from './validation.js';
import { loadEligibility, eligibilityReason, MAX_SUBJECTS_PER_FACULTY } from '../preferences/eligibility.js';

const scoped = (u: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(u.role);
const d10 = (v: unknown) => (v == null ? null : String(v).slice(0, 10));
const dayBefore = (d: string) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };

/** Required role per audience, from the component type (lab -> lab lead, tutorial -> tutor, else lecturer). */
export function requiredRoleFor(componentType: string): 'LECTURER' | 'TUTOR' | 'LAB_LEAD' {
  if (componentType === 'LAB') return 'LAB_LEAD';
  if (componentType === 'TUTORIAL') return 'TUTOR';
  return 'LECTURER';
}

/** Hours credited to the faculty member for one audience (Amendment 06/07 and Phase 05A batch rule). */
export function hoursForAudience(component: Row): number {
  const w = Number(component.weekly_hours);
  if (component.batch_mode === 'HOURS_SPLIT') return Math.round((w / Math.max(1, Number(component.batches_per_division ?? 1))) * 100) / 100;
  return w;
}

interface Unit { audience: Row; offering: Row; component: Row; line: Row; semesterId: number; deptId: number | null }

async function units(store: Store | StoreTx, termId: number): Promise<Unit[]> {
  const schemes = await store.list('curriculum_schemes');
  const programs = await store.list('programs');
  const out: Unit[] = [];
  for (const o of (await store.list('course_offerings')).filter(x => Number(x.term_id) === termId && x.status === 'ACTIVE')) {
    const component = await store.get('subject_components', Number(o.component_id));
    const line = component ? await store.get('curriculum_lines', Number(component.curriculum_line_id)) : null;
    if (!component || !line) continue;
    const sem = await store.get('semesters', Number(line.semester_id));
    const deptId = sem ? deptOfSemester({ schemes, programs }, Number(sem.scheme_id)) : null;
    for (const a of (await store.list('offering_audiences')).filter(x => Number(x.offering_id) === Number(o.id))) {
      out.push({ audience: a, offering: o, component, line, semesterId: Number(line.semester_id), deptId });
    }
  }
  return out;
}

/** For each audience of the term: its subject and semester (the assignment itself stores only the audience). */
async function audienceInfo(store: Store, termId: number): Promise<Map<number, { subject_id: number; semester_id: number }>> {
  const out = new Map<number, { subject_id: number; semester_id: number }>();
  for (const u of await units(store, termId)) {
    out.set(Number(u.audience.id), { subject_id: Number(u.line.subject_id), semester_id: u.semesterId });
  }
  return out;
}

async function liveFor(store: Store, termId: number): Promise<Row[]> {
  return (await store.list('faculty_assignments')).filter(a => Number(a.term_id) === termId && a.status !== 'SUPERSEDED');
}

function visible(actor: PublicUser, deptId: number | null) {
  if (scoped(actor) && deptId !== actor.department_id) throw notFound();
}

async function departmentForAudience(store: Store | StoreTx, audienceId: number): Promise<number | null> {
  const audience = await store.get('offering_audiences', audienceId);
  const offering = audience ? await store.get('course_offerings', Number(audience.offering_id)) : null;
  const component = offering ? await store.get('subject_components', Number(offering.component_id)) : null;
  const line = component ? await store.get('curriculum_lines', Number(component.curriculum_line_id)) : null;
  const semester = line ? await store.get('semesters', Number(line.semester_id)) : null;
  if (!semester) return null;
  return deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') }, Number(semester.scheme_id));
}

/** Plan view: every audience of the term, who teaches it, and what is still missing. */
export async function plan(store: Store, actor: PublicUser, termId: number) {
  const us = (await units(store, termId)).filter(u => !scoped(actor) || u.deptId === actor.department_id);
  const live = await liveFor(store, termId);
  const profiles = new Map((await store.list('faculty_profiles')).map(p => [Number(p.id), p]));
  const sections = new Map((await store.list('sections')).map(s => [Number(s.id), s]));
  const batches = new Map((await store.list('batches')).map(b => [Number(b.id), b]));
  const subjects = new Map((await store.list('subjects')).map(s => [Number(s.id), s]));
  return us.map(u => {
    const subjectId = Number(u.line.subject_id);
    const mine = live.filter(a => Number(a.audience_id) === Number(u.audience.id));
    const need = requiredRoleFor(String(u.component.component_type));
    const missing = unfilledRoles([need], mine as unknown as Array<{ role: string }>);
    return {
      audience_id: Number(u.audience.id),
      offering_id: Number(u.offering.id),
      subject_code: String(u.line.course_code),
      subject_name: String(subjects.get(subjectId)?.course_name ?? u.line.course_name),
      component: String(u.component.component_type),
      division: sections.get(Number(u.audience.section_id))?.section_name ?? null,
      batch: u.audience.batch_id ? batches.get(Number(u.audience.batch_id))?.batch_name ?? null : null,
      required_role: need,
      assigned: mine.map(a => ({ assignment_id: Number(a.id), faculty: profiles.get(Number(a.faculty_id))?.name ?? '?',
        role: a.role, status: a.status, source: a.source, weekly_hours: Number(a.weekly_hours), is_locked: !!a.is_locked, lock_reason: a.lock_reason ?? null })),
      blockers: missing.map(r => `No ${r.replace('_', ' ').toLowerCase()} assigned`),
    };
  });
}

export async function assign(store: Store, actor: PublicUser, input: {
  audience_id: number; faculty_id: number; override_reason?: string | null; replacing?: number | null;
  /** Explicit, audited reason to exceed the three-distinct-subject limit (never used by the automatic planner). */
  subject_limit_override_reason?: string | null;
}) {
  if (actor.role !== 'ADMIN' && actor.role !== 'COORDINATOR') throw forbidden('Only the coordinator or administrator allocates teaching');
  const audience = await store.get('offering_audiences', input.audience_id);
  if (!audience) throw notFound();
  const offering = await store.get('course_offerings', Number(audience.offering_id));
  if (!offering || offering.status !== 'ACTIVE') throw new HttpError(422, 'CANCELLED', 'This offering is cancelled');
  const u = (await units(store, Number(offering.term_id))).find(x => Number(x.audience.id) === input.audience_id);
  if (!u) throw notFound();
  visible(actor, u.deptId);
  const term = await store.get('terms', Number(offering.term_id));
  await assertActiveTerm(store, Number(offering.term_id));
  const profile = await store.get('faculty_profiles', input.faculty_id);
  if (!profile || Number(profile.dept_id) !== u.deptId) throw new HttpError(422, 'WRONG_DEPARTMENT', 'That faculty member belongs to a different department');
  if (!profile.is_active) throw new HttpError(422, 'INACTIVE', 'That faculty member is inactive');
  const role = requiredRoleFor(String(u.component.component_type));
  if (profile.teaching_role === 'TEACHING_ASSISTANT') {
    throw new HttpError(422, 'INCOMPATIBLE_ROLE', 'Teaching assistants cannot be assigned to primary teaching roles; assistant-role demand is not configured');
  }
  const termStart = d10(term?.start_date)!;
  const service = serviceStateOn((await store.list('faculty_service_periods')).filter(p => Number(p.faculty_id) === input.faculty_id)
    .map(p => ({ status: p.status, effective_from: d10(p.effective_from)!, effective_to: d10(p.effective_to) })), termStart);
  if (service === 'ON_LEAVE' || service === 'RELIEVED' || service === 'NOT_IN_SERVICE') {
    throw new HttpError(422, 'NOT_IN_SERVICE', `The faculty member is ${service.replace(/_/g, ' ').toLowerCase()} on ${termStart}`);
  }
  // When replacing, the assignment being replaced does not count against the new one.
  const live = (await liveFor(store, Number(offering.term_id))).filter(a => Number(a.id) !== (input.replacing ?? -1));
  const info = await audienceInfo(store, Number(offering.term_id));
  if (live.some(a => Number(a.audience_id) === input.audience_id && a.role === role)) {
    throw new HttpError(409, 'DUPLICATE', `This ${role.toLowerCase().replace('_', ' ')} is already assigned; use replacement to change it`);
  }
  const rules = await getRules(store, Number(offering.term_id));
  const subjectId = Number(u.line.subject_id);
  const sameSubject: Live[] = live.map(a => ({ audience_id: Number(a.audience_id), faculty_id: Number(a.faculty_id),
    subject_id: info.get(Number(a.audience_id))?.subject_id ?? -1, semester_id: info.get(Number(a.audience_id))?.semester_id ?? -1 }))
    .filter(a => a.subject_id === subjectId && a.semester_id === u.semesterId);
  if (subjectCapExceeded(sameSubject, subjectId, u.semesterId, input.faculty_id, rules.max_faculty_per_subject)) {
    throw new HttpError(409, 'SUBJECT_CAP', `${u.line.course_code} already has ${rules.max_faculty_per_subject} faculty this term`);
  }
  // Eligibility: only coordinator-approved subjects. Selections, future interests and preferences are not enough.
  const eligibility = await loadEligibility(store, Number(offering.term_id));
  const approved = eligibility.status(input.faculty_id, subjectId, u.semesterId) === 'APPROVED';
  let source: 'ELIGIBILITY' | 'OVERRIDE' = 'ELIGIBILITY';
  let overrideReason: string | null = null;
  if (!approved) {
    const why = eligibilityReason(eligibility, input.faculty_id, subjectId, u.semesterId) ?? 'No approved eligibility';
    if (actor.role !== 'ADMIN') throw new HttpError(422, 'NO_APPROVED_ELIGIBILITY', `This faculty member is not approved for ${u.line.course_code}: ${why}`);
    if (!input.override_reason || input.override_reason.trim().length < 3) throw new HttpError(422, 'REASON_REQUIRED', `Give a reason for assigning a faculty member without approved eligibility (${why})`);
    source = 'OVERRIDE';
    overrideReason = input.override_reason.trim();
  }
  const hours = hoursForAudience(u.component);
  const load = await workloadHours(store, input.faculty_id, Number(term?.year_id), live, input.replacing ?? null);
  const projected = Math.round((load.hours + hours) * 100) / 100;
  const designation = profile.designation_id == null ? null : (await store.list('workload_rules')).find(r =>
    Number(r.designation_id) === Number(profile.designation_id) && Number(r.year_id) === Number(term?.year_id)) ?? null;
  const engagement = (await store.list('faculty_engagements')).find(e => Number(e.faculty_id) === input.faculty_id) ?? null;
  const result = classifyWeeklyLoad(projected,
    designation ? { max_weekly_hours: designation.max_weekly_hours == null ? null : Number(designation.max_weekly_hours), tolerance_hours: designation.tolerance_hours == null ? null : Number(designation.tolerance_hours) } : null,
    engagement ? { min_weekly_hours: engagement.min_weekly_hours == null ? null : Number(engagement.min_weekly_hours), max_weekly_hours: engagement.max_weekly_hours == null ? null : Number(engagement.max_weekly_hours), max_teaching_days: null } : null);
  if (result.verdict === 'BLOCKED') throw new HttpError(422, 'OVER_LIMIT', `Weekly load would be ${projected} hours: ${result.messages.join('; ')}`);
  // Global limit: at most three distinct subjects per faculty member across all semesters of the term.
  const heldSubjects = new Set(live.filter(a => Number(a.faculty_id) === input.faculty_id).map(a => info.get(Number(a.audience_id))?.subject_id)
    .filter((x): x is number => x != null));
  let subjectLimitOverride: string | null = null;
  if (!heldSubjects.has(subjectId) && heldSubjects.size >= MAX_SUBJECTS_PER_FACULTY) {
    if (!input.subject_limit_override_reason || input.subject_limit_override_reason.trim().length < 3)
      throw new HttpError(409, 'SUBJECT_LIMIT', `This faculty member already teaches ${heldSubjects.size} distinct subjects this term; the limit is ${MAX_SUBJECTS_PER_FACULTY}`,
        { subject_count: heldSubjects.size, limit: MAX_SUBJECTS_PER_FACULTY });
    subjectLimitOverride = input.subject_limit_override_reason.trim();
  }
  return store.transaction(async StoreTx => {
    const row = await StoreTx.insert('faculty_assignments', { term_id: Number(offering.term_id), audience_id: input.audience_id, faculty_id: input.faculty_id,
      role, weekly_hours: hours, source, override_reason: overrideReason, status: 'DRAFT', effective_from: null, effective_to: null,
      replaces_id: null, change_reason: null, subject_limit_override_reason: subjectLimitOverride });
    await audit(StoreTx, actor.id, 'ASSIGNMENT_CREATED', 'faculty_assignments', row.id, { audience_id: input.audience_id, faculty_id: input.faculty_id, source });
    if (subjectLimitOverride) await audit(StoreTx, actor.id, 'ASSIGNMENT_SUBJECT_LIMIT_OVERRIDE', 'faculty_assignments', row.id,
      { faculty_id: input.faculty_id, subject_count_after: heldSubjects.size + 1, limit: MAX_SUBJECTS_PER_FACULTY, reason: subjectLimitOverride });
    const subjectCount = heldSubjects.has(subjectId) ? heldSubjects.size : heldSubjects.size + 1;
    return { assignment: row, weekly_load_after: projected, load_verdict: result.verdict, subject_count_after: subjectCount, warnings: [
      ...(result.verdict === 'WARNING' ? [`Weekly load ${projected} is within tolerance (${result.messages.join('; ')})`] : []),
      ...(subjectLimitOverride ? [`Emergency override: ${subjectCount} distinct subjects exceed the limit of ${MAX_SUBJECTS_PER_FACULTY} (${subjectLimitOverride})`] : []),
    ] };
  });
}

/** Hours already taken by a faculty member in the year: live assignments plus duties (every duty counts). */
async function workloadHours(store: Store, facultyId: number, yearId: number, live: Row[], excludeId: number | null = null) {
  const termIds = new Set((await store.list('terms')).filter(t => Number(t.year_id) === yearId).map(t => Number(t.id)));
  const teaching = (await store.list('faculty_assignments')).filter(a => Number(a.faculty_id) === facultyId && termIds.has(Number(a.term_id)) &&
    a.status !== 'SUPERSEDED' && Number(a.id) !== (excludeId ?? -1));
  const duties = (await store.list('faculty_duties')).filter(d => Number(d.faculty_id) === facultyId && Number(d.year_id) === yearId);
  void live;
  return { hours: sumWeeklyHours([...teaching.map(a => ({ weekly_hours: Number(a.weekly_hours) })), ...duties.map(d => ({ weekly_hours: Number(d.weekly_hours) }))]), teaching: teaching.length };
}

export async function revoke(store: Store, actor: PublicUser, id: number) {
  if (actor.role !== 'ADMIN' && actor.role !== 'COORDINATOR') throw forbidden('Only the coordinator or administrator changes allocations');
  return store.transaction(async StoreTx => {
    const a = await StoreTx.get('faculty_assignments', id);
    if (!a) throw notFound();
    if (a.status !== 'DRAFT') throw new HttpError(409, 'FINAL', 'A final assignment is changed by replacement, with a reason');
    if (a.is_locked) throw new HttpError(409, 'ASSIGNMENT_LOCKED', 'Unlock this draft assignment before removing it');
    if (scoped(actor)) {
      visible(actor, await departmentForAudience(StoreTx, Number(a.audience_id)));
    }
    await StoreTx.remove('faculty_assignments', id);
    await audit(StoreTx, actor.id, 'ASSIGNMENT_REVOKED', 'faculty_assignments', id, null);
    return { revoked: id };
  });
}

/** Locks or unlocks a draft so automatic regeneration cannot replace it. */
export async function setAssignmentLock(store: Store, actor: PublicUser, id: number, input: { locked: boolean; reason: string }) {
  if (actor.role !== 'ADMIN' && actor.role !== 'COORDINATOR') throw forbidden('Only the coordinator or administrator locks allocations');
  const reason = input.reason.trim();
  if (reason.length < 3) throw new HttpError(422, 'LOCK_REASON_REQUIRED', 'Give a reason of at least three characters');
  return store.transaction(async StoreTx => {
    const assignment = await StoreTx.get('faculty_assignments', id);
    if (!assignment) throw notFound();
    if (assignment.status !== 'DRAFT') throw new HttpError(409, 'FINAL', 'Only draft assignments can be locked; final assignments are already protected');
    if (scoped(actor)) visible(actor, await departmentForAudience(StoreTx, Number(assignment.audience_id)));
    if (!!assignment.is_locked === input.locked) return assignment;
    const updated = await StoreTx.update('faculty_assignments', id, input.locked ? {
      is_locked: true, locked_by: actor.id, locked_at: new Date().toISOString(), lock_reason: reason,
    } : { is_locked: false, locked_by: null, locked_at: null, lock_reason: null });
    await audit(StoreTx, actor.id, input.locked ? 'ASSIGNMENT_LOCKED' : 'ASSIGNMENT_UNLOCKED', 'faculty_assignments', id, { reason });
    return updated;
  });
}

/** Administrator finalizes the term: refused while any audience has an unfilled required role. */
export async function finalize(store: Store, actor: PublicUser, termId: number) {
  if (actor.role !== 'COORDINATOR' && actor.role !== 'ADMIN') throw forbidden('Only the administrator or coordinator finalizes allocation');
  return store.transaction(async StoreTx => {
    // Rebuild scope, coverage and eligibility from the transaction snapshot. This
    // also prevents a stale pre-transaction plan from finalizing another department.
    const term = await StoreTx.get('terms', termId);
    if (!term) throw notFound();
    const allUnits = await units(StoreTx, termId);
    const scopedUnits = allUnits.filter(u => !scoped(actor) || u.deptId === actor.department_id);
    const requirements: AllocationRequirement[] = scopedUnits.map(u => ({ audience_id: Number(u.audience.id),
      subject_id: Number(u.line.subject_id), semester_id: u.semesterId, department_id: u.deptId,
      role: requiredRoleFor(String(u.component.component_type)) }));
    const audienceIds = new Set(requirements.map(r => r.audience_id));
    const termAssignments = (await StoreTx.list('faculty_assignments')).filter(a => Number(a.term_id) === termId && a.status !== 'SUPERSEDED' && audienceIds.has(Number(a.audience_id)));
    const eligibility = await loadEligibility(StoreTx, termId);
    const assignments = termAssignments.map(a => {
      const req = requirements.find(r => r.audience_id === Number(a.audience_id));
      return { id: Number(a.id), audience_id: Number(a.audience_id), faculty_id: Number(a.faculty_id),
        role: String(a.role), status: String(a.status), source: String(a.source), override_reason: a.override_reason == null ? null : String(a.override_reason),
        subject_limit_override_reason: a.subject_limit_override_reason == null ? null : String(a.subject_limit_override_reason),
        has_approved_eligibility: !!req && eligibility.status(Number(a.faculty_id), req.subject_id, req.semester_id) === 'APPROVED' };
    });
    const assignmentFaculty = [...new Set(assignments.map(a => a.faculty_id))];
    const profiles = await StoreTx.list('faculty_profiles');
    const servicePeriods = await StoreTx.list('faculty_service_periods');
    const allAssignments = await StoreTx.list('faculty_assignments');
    const duties = await StoreTx.list('faculty_duties');
    const engagements = await StoreTx.list('faculty_engagements');
    const workloadRules = await StoreTx.list('workload_rules');
    const yearTermIds = new Set((await StoreTx.list('terms')).filter(t => Number(t.year_id) === Number(term.year_id)).map(t => Number(t.id)));
    const yearAssignments = allAssignments.filter(a => yearTermIds.has(Number(a.term_id)) && a.status !== 'SUPERSEDED');
    const facultyFacts = [] as Array<{ id: number; department_id: number; active: boolean; service_state: string;
      workload_verdict: string }>;
    for (const facultyId of assignmentFaculty) {
      const profile = profiles.find(p => Number(p.id) === facultyId);
      if (!profile) continue;
      const periods = servicePeriods.filter(p => Number(p.faculty_id) === facultyId).map(p => ({ status: p.status as 'IN_SERVICE' | 'ON_LEAVE' | 'RELIEVED',
        effective_from: d10(p.effective_from)!, effective_to: d10(p.effective_to) }));
      const service = serviceStateOn(periods, d10(term.start_date)!);
      const load = sumWeeklyHours([
        ...yearAssignments.filter(a => Number(a.faculty_id) === facultyId).map(a => ({ weekly_hours: Number(a.weekly_hours) })),
        ...duties.filter(d => Number(d.faculty_id) === facultyId && Number(d.year_id) === Number(term.year_id)).map(d => ({ weekly_hours: Number(d.weekly_hours) })),
      ]);
      const designation = profile.designation_id == null ? null : workloadRules.find(r => Number(r.designation_id) === Number(profile.designation_id) && Number(r.year_id) === Number(term.year_id)) ?? null;
      const engagement = engagements.find(e => Number(e.faculty_id) === facultyId) ?? null;
      const workload = classifyWeeklyLoad(load,
        designation ? { max_weekly_hours: designation.max_weekly_hours == null ? null : Number(designation.max_weekly_hours),
          tolerance_hours: designation.tolerance_hours == null ? null : Number(designation.tolerance_hours) } : null,
        engagement ? { min_weekly_hours: engagement.min_weekly_hours == null ? null : Number(engagement.min_weekly_hours),
          max_weekly_hours: engagement.max_weekly_hours == null ? null : Number(engagement.max_weekly_hours), max_teaching_days: null } : null);
      facultyFacts.push({ id: facultyId, department_id: Number(profile.dept_id), active: !!profile.is_active, service_state: service,
        workload_verdict: workload.verdict });
    }
    const missing = requirements.filter(req => !assignments.some(a => a.audience_id === req.audience_id && a.role === req.role));
    if (missing.length) {
      const labels = new Map(scopedUnits.map(u => [Number(u.audience.id), `${u.line.course_code} ${u.audience.section_id}${u.audience.batch_id ? ` batch ${u.audience.batch_id}` : ''}`]));
      throw new HttpError(409, 'UNFILLED', `${missing.length} audience(s) still have no teacher`, { open: missing.map(r => labels.get(r.audience_id) ?? String(r.audience_id)) });
    }
    const preferenceRules = await StoreTx.get('term_preference_rules', termId);
    const issues = validateAllocationSnapshot({ requirements, assignments, faculty: facultyFacts,
      max_faculty_per_subject: preferenceRules ? Number(preferenceRules.max_faculty_per_subject) : DEFAULT_MAX_FACULTY,
      max_subjects_per_faculty: MAX_SUBJECTS_PER_FACULTY });
    if (issues.length) throw new HttpError(409, 'ALLOCATION_INVALID', 'Allocation changed or no longer satisfies its constraints', { issues });
    const drafts = termAssignments.filter(a => a.status === 'DRAFT');
    for (const d of drafts) await StoreTx.update('faculty_assignments', d.id, { status: 'FINAL' });
    await audit(StoreTx, actor.id, 'ALLOCATION_FINALIZED', 'faculty_assignments', termId, { count: drafts.length });
    return { finalized: drafts.length };
  });
}

/** A final assignment is changed only by replacement: the old one ends the day before, with a reason. */
export async function replace(store: Store, actor: PublicUser, id: number, input: { faculty_id: number; effective_from: string; reason: string; subject_limit_override_reason?: string | null }) {
  if (actor.role !== 'COORDINATOR' && actor.role !== 'ADMIN') throw forbidden('Only the coordinator or administrator changes allocations');
  if (input.reason.trim().length < 3) throw new HttpError(422, 'REASON_REQUIRED', 'Give a reason for the change');
  const old = await store.get('faculty_assignments', id);
  if (!old) throw notFound();
  if (old.status !== 'FINAL') throw new HttpError(409, 'NOT_FINAL', 'Only a final assignment is replaced; a draft is revoked and reassigned');
  const audience = await store.get('offering_audiences', Number(old.audience_id));
  if (!audience) throw notFound();
  const created = await assign(store, actor, { audience_id: Number(old.audience_id), faculty_id: input.faculty_id, override_reason: input.reason, replacing: id,
    subject_limit_override_reason: input.subject_limit_override_reason ?? null });
  return store.transaction(async StoreTx => {
    await StoreTx.update('faculty_assignments', id, { status: 'SUPERSEDED', effective_to: dayBefore(input.effective_from) });
    await StoreTx.update('faculty_assignments', Number(created.assignment.id), { status: 'FINAL', replaces_id: id,
      effective_from: input.effective_from, change_reason: input.reason.trim() });
    await audit(StoreTx, actor.id, 'ASSIGNMENT_REPLACED', 'faculty_assignments', id, { replaced_by: Number(created.assignment.id), reason: input.reason.trim() });
    return { old_id: id, new_id: Number(created.assignment.id), effective_from: input.effective_from };
  });
}

export async function workloadView(store: Store, actor: PublicUser, facultyId: number, yearId: number) {
  const profile = await store.get('faculty_profiles', facultyId);
  if (!profile) throw notFound();
  if (scoped(actor) && Number(profile.dept_id) !== actor.department_id) throw notFound();
  const w = await workloadHours(store, facultyId, yearId, []);
  const year = await store.get('academic_years', yearId);
  if (!year) throw notFound();
  const rule = profile.designation_id == null ? null : (await store.list('workload_rules')).find(r => Number(r.designation_id) === Number(profile.designation_id) && Number(r.year_id) === yearId) ?? null;
  const engagements = (await store.list('faculty_engagements')).filter(e => Number(e.faculty_id) === facultyId &&
    (!e.effective_from || d10(e.effective_from)! <= d10(year.end_date)!) && (!e.effective_to || d10(e.effective_to)! >= d10(year.start_date)!))
    .sort((a, b) => String(b.effective_from ?? '').localeCompare(String(a.effective_from ?? '')));
  const engagement = engagements[0] ?? null;
  const result = classifyWeeklyLoad(w.hours,
    rule ? { max_weekly_hours: rule.max_weekly_hours == null ? null : Number(rule.max_weekly_hours), tolerance_hours: rule.tolerance_hours == null ? null : Number(rule.tolerance_hours) } : null,
    engagement ? { min_weekly_hours: engagement.min_weekly_hours == null ? null : Number(engagement.min_weekly_hours), max_weekly_hours: engagement.max_weekly_hours == null ? null : Number(engagement.max_weekly_hours), max_teaching_days: null } : null);
  return { faculty_id: facultyId, year_id: yearId, teaching_assignments: w.teaching, weekly_hours_total: w.hours,
    existing_hours: w.hours, projected_hours: w.hours, limit: result.limit, tolerance: result.tolerance,
    remaining_capacity: result.remaining, verdict: result.verdict, warnings: result.messages };
}

/**
 * Current workload distribution for the department in a term: every faculty member's weekly teaching hours (all
 * divisions count), duties, distinct subjects (each subject counted once across divisions and semesters), the
 * three-subject limit, and their subject-form state. Read-only.
 */
export async function workloadSummary(store: Store, actor: PublicUser, termId: number, departmentId?: number) {
  const term = await store.get('terms', termId);
  if (!term) throw notFound();
  await assertActiveTerm(store, termId);
  const deptId = scoped(actor) ? actor.department_id : departmentId ?? null;
  if (scoped(actor) && departmentId != null && departmentId !== actor.department_id) throw notFound();
  if (deptId == null) throw new HttpError(422, 'DEPARTMENT_REQUIRED', 'department_id is required');
  const info = await audienceInfo(store, termId);
  const subjects = new Map((await store.list('subjects')).map(s => [Number(s.id), s]));
  const live = await liveFor(store, termId);
  const eligibility = await loadEligibility(store, termId);
  const duties = (await store.list('faculty_duties')).filter(d => Number(d.year_id) === Number(term.year_id));
  const rules = await store.list('workload_rules');
  const engagements = await store.list('faculty_engagements');
  const rows = (await store.list('faculty_profiles')).filter(p => Number(p.dept_id) === deptId).map(p => {
    const fid = Number(p.id);
    const mine = live.filter(a => Number(a.faculty_id) === fid);
    const subjectIds = [...new Set(mine.map(a => info.get(Number(a.audience_id))?.subject_id).filter((x): x is number => x != null))];
    const teaching = sumWeeklyHours(mine.map(a => ({ weekly_hours: Number(a.weekly_hours) })));
    const duty = sumWeeklyHours(duties.filter(d => Number(d.faculty_id) === fid).map(d => ({ weekly_hours: Number(d.weekly_hours) })));
    const rule = p.designation_id == null ? null : rules.find(r => Number(r.designation_id) === Number(p.designation_id) && Number(r.year_id) === Number(term.year_id)) ?? null;
    const eng = engagements.find(e => Number(e.faculty_id) === fid) ?? null;
    const load = classifyWeeklyLoad(sumWeeklyHours([{ weekly_hours: teaching }, { weekly_hours: duty }]),
      rule ? { max_weekly_hours: rule.max_weekly_hours == null ? null : Number(rule.max_weekly_hours), tolerance_hours: rule.tolerance_hours == null ? null : Number(rule.tolerance_hours) } : null,
      eng ? { min_weekly_hours: eng.min_weekly_hours == null ? null : Number(eng.min_weekly_hours), max_weekly_hours: eng.max_weekly_hours == null ? null : Number(eng.max_weekly_hours), max_teaching_days: null } : null);
    return { faculty_id: fid, name: String(p.name), is_active: !!p.is_active, teaching_role: p.teaching_role ?? null,
      teaching_hours: teaching, duty_hours: duty, total_hours: load.load, limit: load.limit, verdict: load.verdict,
      assignments: mine.length, final_assignments: mine.filter(a => a.status === 'FINAL').length,
      subject_count: subjectIds.length, subject_limit: MAX_SUBJECTS_PER_FACULTY, at_subject_limit: subjectIds.length >= MAX_SUBJECTS_PER_FACULTY,
      over_subject_limit: subjectIds.length > MAX_SUBJECTS_PER_FACULTY,
      subjects: subjectIds.map(id => String(subjects.get(id)?.course_code ?? id)).sort(),
      form_state: eligibility.formState(fid), approved_subjects: eligibility.approved(fid).length };
  }).sort((a, b) => b.teaching_hours - a.teaching_hours || a.name.localeCompare(b.name));
  return { term_id: termId, department_id: deptId, subject_limit: MAX_SUBJECTS_PER_FACULTY, faculty: rows };
}
