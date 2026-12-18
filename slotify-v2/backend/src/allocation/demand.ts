import { Store, Row } from '../index.js';
import type { PublicUser } from '../identity/service.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { assertActiveTerm, deptOfSemester } from '../academic/structure.js';
import { semesterMatchesParity, TermParity } from '../academic/semesterMapping.js';
import { serviceStateOn, classifyWeeklyLoad, sumWeeklyHours } from '../faculty/rules.js';
import { hoursForAudience, requiredRoleFor } from './service.js';
import { notFound, HttpError } from '../http/errors.js';
import { usableForTimetable } from '../curriculum/service.js';
import { loadEligibility, eligibilityReason, MAX_SUBJECTS_PER_FACULTY } from '../preferences/eligibility.js';

const scoped = (actor: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(actor.role);
const d10 = (v: unknown) => v == null ? null : String(v).slice(0, 10);

/** Reads auditable demand from existing curriculum/offerings. No assignment writes occur here. */
export async function allocationDemand(store: Store, actor: PublicUser, termId: number, departmentId?: number, semesterIds?: number[]) {
  const term = await store.get('terms', termId);
  if (!term) throw notFound();
  await assertActiveTerm(store, termId);
  const deptId = scoped(actor) ? actor.department_id : departmentId;
  if (scoped(actor) && departmentId != null && departmentId !== actor.department_id) throw notFound();
  const semesters = (await store.list('term_program_semesters')).filter(x => Number(x.term_id) === termId && x.is_active &&
    (!semesterIds || semesterIds.includes(Number(x.semester_id))));
  // Semester ownership is derived through curriculum/program relations; link records may not carry department_id.
  const schemes = await store.list('curriculum_schemes');
  const programs = await store.list('programs');
  const semesterRows = new Map((await store.list('semesters')).map(s => [Number(s.id), s]));
  const validLinks = semesters.filter(link => {
    const sem = semesterRows.get(Number(link.semester_id));
    if (!sem || sem.is_active === false || !semesterMatchesParity(Number(sem.semester_no), term.parity as TermParity)) return false;
    const scheme = schemes.find(row => Number(row.id) === Number(sem.scheme_id));
    const program = scheme && programs.find(row => Number(row.id) === Number(scheme.program_id));
    if (!scheme || scheme.is_active === false || !program || program.is_active === false) return false;
    const owner = deptOfSemester({ schemes, programs }, Number(sem.scheme_id));
    return owner != null && (deptId == null || owner === deptId);
  });
  if (semesterIds && semesterIds.some(id => !validLinks.some(x => Number(x.semester_id) === id))) throw new HttpError(422, 'SEMESTER_SCOPE', 'Every selected semester must be active in this term and department');
  if (deptId != null && validLinks.length === 0) throw notFound();
  const semesterSet = new Set(validLinks.map(x => Number(x.semester_id)));
  const subjects = new Map((await store.list('subjects')).map(x => [Number(x.id), x]));
  const lines = (await store.list('curriculum_lines')).filter(l => semesterSet.has(Number(l.semester_id)) && l.is_active &&
    subjects.get(Number(l.subject_id))?.is_active !== false && subjects.has(Number(l.subject_id)));
  const lineById = new Map(lines.map(x => [Number(x.id), x]));
  const components = (await store.list('subject_components')).filter(c => lineById.has(Number(c.curriculum_line_id)));
  const componentById = new Map(components.map(x => [Number(x.id), x]));
  const offerings = (await store.list('course_offerings')).filter(o => Number(o.term_id) === termId && o.status === 'ACTIVE' && componentById.has(Number(o.component_id)));
  const audiences = await store.list('offering_audiences');
  const sections = new Map((await store.list('sections')).map(x => [Number(x.id), x]));
  const batches = new Map((await store.list('batches')).map(x => [Number(x.id), x]));
  const assignments = (await store.list('faculty_assignments')).filter(a => Number(a.term_id) === termId && a.status !== 'SUPERSEDED');
  const items: any[] = [];
  const warnings: string[] = [];
  const issues: any[] = [];
  for (const offer of offerings) {
    const component = componentById.get(Number(offer.component_id))!;
    const line = lineById.get(Number(component.curriculum_line_id))!;
    const link = validLinks.find(x => Number(x.semester_id) === Number(line.semester_id));
    const owner = deptOfSemester({ schemes, programs }, Number(semesterRows.get(Number(line.semester_id))?.scheme_id));
    if (deptId != null && owner !== deptId) continue;
    const rawAudienceRows = audiences.filter(a => Number(a.offering_id) === Number(offer.id));
    const audienceGroups = new Map<string, Row[]>();
    for (const row of rawAudienceRows) {
      const key = `${Number(row.section_id)}:${row.batch_id == null ? 'division' : Number(row.batch_id)}`;
      audienceGroups.set(key, [...(audienceGroups.get(key) ?? []), row]);
    }
    const audienceRows = [...audienceGroups.values()].map(group => group[0]);
    if (audienceGroups.size > 1 && new Set(audienceRows.map(a => Number(a.section_id))).size > 1) {
      warnings.push(`Offering ${offer.id} spans multiple divisions but has no shared-session identity; audiences are counted separately. Shared delivery cannot be inferred.`);
    }
    for (const group of audienceGroups.values()) if (group.length > 1) {
      warnings.push(`Offering ${offer.id} contains duplicate rows for one division/batch audience; they are counted once.`);
    }
    const curriculum = await usableForTimetable(store, Number(line.id));
    const structureWarnings = [...(!curriculum.usable ? curriculum.reasons : [])];
    if (component.batch_mode !== 'NONE' && (!Number.isInteger(Number(component.batches_per_division)) || Number(component.batches_per_division) < 1)) structureWarnings.push('Batch configuration is missing or invalid');
    if (component.component_type === 'LAB' && Number(component.session_minutes) <= 0) structureWarnings.push('Lab session duration is missing or invalid');
    if (!audienceRows.length) {
      issues.push({ offering_id: Number(offer.id), semester_id: Number(line.semester_id), subject_code: line.course_code,
        component: component.component_type, required_weekly_hours: Number(component.weekly_hours),
        warnings: [...structureWarnings, 'Active offering has no division or batch audiences'] });
      continue;
    }
    const expected = component.batch_mode !== 'NONE' ? Number(component.batches_per_division) : 1;
    for (const audience of audienceRows) {
      const sec = sections.get(Number(audience.section_id));
      const audienceWarnings = [...structureWarnings];
      if (!sec?.is_active) audienceWarnings.push('Audience division is missing or inactive');
      const activeBatches = [...batches.values()].filter(b => Number(b.section_id) === Number(sec?.id) && b.is_active);
      if (component.batch_mode !== 'NONE' && audience.batch_id == null) audienceWarnings.push('Batch component contains a division-level audience');
      if (component.batch_mode !== 'NONE' && activeBatches.length && activeBatches.length !== expected) audienceWarnings.push(`Configured ${expected} batches but ${activeBatches.length} active batches exist`);
      if (audience.batch_id != null && !batches.get(Number(audience.batch_id))?.is_active) audienceWarnings.push('Audience batch is missing or inactive');
      if (audience.batch_id != null && Number(batches.get(Number(audience.batch_id))?.section_id) !== Number(sec?.id)) audienceWarnings.push('Audience batch does not belong to its division');
      const groupedAudienceIds = new Set(audienceGroups.get(`${Number(audience.section_id)}:${audience.batch_id == null ? 'division' : Number(audience.batch_id)}`)!.map(a => Number(a.id)));
      const mine = assignments.filter(a => groupedAudienceIds.has(Number(a.audience_id)));
      const role = requiredRoleFor(String(component.component_type));
      const required = hoursForAudience(component);
      const valid = mine.filter(a => a.role === role && (a.status === 'DRAFT' || a.status === 'FINAL'));
      const assignedHours = sumWeeklyHours(valid.map(a => ({ weekly_hours: Number(a.weekly_hours) })));
      items.push({ department_id: owner, semester_id: Number(line.semester_id), subject_id: Number(line.subject_id), subject_code: line.course_code,
        subject_name: subjects.get(Number(line.subject_id))?.course_name ?? line.course_name, component_id: Number(component.id), component: component.component_type,
        offering_id: Number(offer.id), audience_id: Number(audience.id), audience_ids: [...groupedAudienceIds], division: sec?.section_name ?? null,
        batch: audience.batch_id == null ? null : batches.get(Number(audience.batch_id))?.batch_name ?? null,
        required_role: role, required_weekly_hours: required, session_minutes: Number(component.session_minutes),
        total_required_hours: required, assigned_hours: assignedHours, remaining_hours: Math.max(0, Math.round((required - assignedHours) * 100) / 100),
        assignments: mine.map(a => ({ id: Number(a.id), status: a.status, role: a.role, weekly_hours: Number(a.weekly_hours), is_locked: !!a.is_locked })),
        ready: audienceWarnings.length === 0, warnings: audienceWarnings });
    }
    void link;
  }
  return { term_id: termId, year_id: Number(term.year_id), department_id: deptId ?? null, semester_ids: validLinks.map(x => Number(x.semester_id)),
    total_required_hours: sumWeeklyHours(items.map(i => ({ weekly_hours: i.total_required_hours }))),
    assigned_hours: sumWeeklyHours(items.map(i => ({ weekly_hours: i.assigned_hours }))),
    remaining_hours: sumWeeklyHours(items.map(i => ({ weekly_hours: i.remaining_hours }))), items, issues,
    warnings: [...new Set(warnings)] };
}

export async function eligibleFaculty(store: Store, actor: PublicUser, termId: number, audienceId: number, departmentId?: number, adminOverride = false) {
  const demand = await allocationDemand(store, actor, termId, departmentId);
  const item = demand.items.find(i => i.audience_id === audienceId);
  if (!item) throw notFound();
  const term = await store.get('terms', termId);
  const profiles = (await store.list('faculty_profiles')).filter(p => p.is_active && (!scoped(actor) || Number(p.dept_id) === actor.department_id));
  const periods = await store.list('faculty_service_periods');
  const eligibility = await loadEligibility(store, termId);
  const assignments = (await store.list('faculty_assignments')).filter(a => a.status !== 'SUPERSEDED');
  const subjectOf = new Map(demand.items.map(i => [Number(i.audience_id), Number(i.subject_id)]));
  const duties = await store.list('faculty_duties');
  const engagements = await store.list('faculty_engagements');
  const rules = await store.list('workload_rules');
  const year = await store.get('academic_years', Number(term?.year_id));
  const yearTerms = new Set((await store.list('terms')).filter(t => Number(t.year_id) === Number(term?.year_id)).map(t => Number(t.id)));
  const rows = [];
  for (const p of profiles) {
    const reasons: string[] = [];
    const eligibilityStatus = eligibility.status(Number(p.id), item.subject_id, item.semester_id);
    const hasEligibility = eligibilityStatus === 'APPROVED';
    if (Number(p.dept_id) !== item.department_id) reasons.push('Faculty belongs to another department');
    if (!p.is_active) reasons.push('Faculty is inactive');
    const state = serviceStateOn(periods.filter(x => Number(x.faculty_id) === Number(p.id)).map(x => ({ status: x.status, effective_from: d10(x.effective_from)!, effective_to: d10(x.effective_to) })), d10(term?.start_date)!);
    if (state === 'ON_LEAVE' || state === 'RELIEVED' || state === 'NOT_IN_SERVICE') reasons.push(`Service state is ${state.toLowerCase().replaceAll('_', ' ')}`);
    if (!hasEligibility && !(actor.role === 'ADMIN' && adminOverride)) reasons.push(eligibilityReason(eligibility, Number(p.id), item.subject_id, item.semester_id) ?? 'No approved eligibility');
    const heldSubjects = new Set(assignments.filter(a => Number(a.term_id) === termId && Number(a.faculty_id) === Number(p.id))
      .map(a => subjectOf.get(Number(a.audience_id))).filter((x): x is number => x != null));
    if (!heldSubjects.has(item.subject_id) && heldSubjects.size >= MAX_SUBJECTS_PER_FACULTY) reasons.push(`Maximum ${MAX_SUBJECTS_PER_FACULTY}-subject limit reached`);
    if (p.teaching_role === 'TEACHING_ASSISTANT') reasons.push('Teaching assistants cannot fill primary teaching roles');
    else if (item.component === 'LAB' && p.teaching_role !== 'PRIMARY') reasons.push('Faculty teaching role is unclassified; primary lab eligibility requires explicit classification');
    const duplicate = assignments.some(a => Number(a.term_id) === termId && item.audience_ids.includes(Number(a.audience_id)) && Number(a.faculty_id) === Number(p.id));
    if (duplicate) reasons.push('Faculty already has an assignment for this audience');
    const teaching = assignments.filter(a => Number(a.faculty_id) === Number(p.id) && yearTerms.has(Number(a.term_id)));
    const dutyHours = sumWeeklyHours(duties.filter(d => Number(d.faculty_id) === Number(p.id) && Number(d.year_id) === Number(term?.year_id)).map(d => ({ weekly_hours: Number(d.weekly_hours) })));
    const existing = sumWeeklyHours([...teaching.map(a => ({ weekly_hours: Number(a.weekly_hours) })), { weekly_hours: dutyHours }]);
    const projected = Math.round((existing + (duplicate ? 0 : item.remaining_hours)) * 100) / 100;
    const rule = rules.find(r => Number(r.designation_id) === Number(p.designation_id) && Number(r.year_id) === Number(term?.year_id));
    const engagement = engagements.filter(e => Number(e.faculty_id) === Number(p.id) &&
      (!e.effective_from || d10(e.effective_from)! <= d10(year?.end_date)!) && (!e.effective_to || d10(e.effective_to)! >= d10(year?.start_date)!))
      .sort((a,b) => String(b.effective_from ?? '').localeCompare(String(a.effective_from ?? '')))[0];
    const load = classifyWeeklyLoad(projected, rule ? { max_weekly_hours: rule.max_weekly_hours == null ? null : Number(rule.max_weekly_hours), tolerance_hours: rule.tolerance_hours == null ? null : Number(rule.tolerance_hours) } : null,
      engagement ? { min_weekly_hours: engagement.min_weekly_hours == null ? null : Number(engagement.min_weekly_hours), max_weekly_hours: engagement.max_weekly_hours == null ? null : Number(engagement.max_weekly_hours), max_teaching_days: null } : null);
    if (load.verdict === 'BLOCKED') reasons.push('Projected workload exceeds the hard workload limit');
    rows.push({ faculty_id: Number(p.id), name: p.name, teaching_role: p.teaching_role ?? null, eligible: reasons.length === 0 && load.verdict !== 'BLOCKED', reasons,
      preference_status: hasEligibility ? 'ACCEPTED' : 'NONE', eligibility_status: eligibilityStatus, form_state: eligibility.formState(Number(p.id)),
      subject_count: heldSubjects.size, subject_limit: MAX_SUBJECTS_PER_FACULTY,
      override_available: actor.role === 'ADMIN' && !hasEligibility, service_state: state,
      workload: { existing_hours: existing, proposed_hours: duplicate ? 0 : item.remaining_hours, projected_hours: projected, limit: load.limit,
        tolerance: load.tolerance, remaining_capacity: load.remaining, verdict: load.verdict, warnings: load.messages } });
  }
  return { term_id: termId, requirement: item, faculty: rows };
}

export async function allocationReadiness(store: Store, actor: PublicUser, termId: number, departmentId?: number, semesterIds?: number[]) {
  const demand = await allocationDemand(store, actor, termId, departmentId, semesterIds);
  const blockers = demand.items.flatMap(i => [ ...i.warnings, ...(i.remaining_hours > 0 ? [`Audience ${i.audience_id} has ${i.remaining_hours} weekly hours unassigned`] : []) ]);
  blockers.push(...demand.issues.flatMap((i: any) => i.warnings));
  const unfinalized = demand.items.filter(i => i.assignments.some((a: any) => a.status !== 'FINAL'));
  for (const item of unfinalized) blockers.push(`Audience ${item.audience_id} has draft allocation(s); finalization is still required`);
  const allocation_complete = demand.items.every(i => i.remaining_hours === 0);
  const finalized = allocation_complete && unfinalized.length === 0;
  return { ...demand, allocation_complete, finalized, ready: finalized && blockers.length === 0, blockers: [...new Set(blockers)] };
}
