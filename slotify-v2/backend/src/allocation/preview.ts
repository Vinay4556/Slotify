import { createHash } from 'node:crypto';
import { Store, StoreTx, Row } from '../index.js';
import type { PublicUser } from '../identity/service.js';
import { HttpError, notFound } from '../http/errors.js';
import { audit } from '../audit/audit.js';
import { allocationDemand } from './demand.js';
import { loadEligibility, eligibilityReason, MAX_SUBJECTS_PER_FACULTY } from '../preferences/eligibility.js';
import { serviceStateOn } from '../faculty/rules.js';
import { optimizeAllocation, COVERAGE_CODES, type OptimizationResult, type AllocationRequirement, type FacultyCandidate } from './optimizer.js';
import { sumWeeklyHours } from '../faculty/rules.js';

type Reader = Store | StoreTx;
const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const scoped = (u: PublicUser) => ['COORDINATOR', 'FACULTY'].includes(u.role);
const owns = (u: PublicUser, d: number) => { if (scoped(u) && u.department_id !== d) throw notFound(); };

async function build(store: Reader, actor: PublicUser, termId: number, departmentId: number, semesterIds: number[], searchBudget: number, audienceIds?: number[]) {
  owns(actor, departmentId);
  const fullDemand = await allocationDemand(store as Store, actor, termId, departmentId, semesterIds);
  if (audienceIds && (audienceIds.length === 0 || audienceIds.some(id => !fullDemand.items.some(item => Number(item.audience_id) === id)))) {
    throw new HttpError(422, 'AUDIENCE_SCOPE', 'Partial regeneration must select one or more demand audiences in the selected semester and department scope');
  }
  const chosen = audienceIds ? new Set(audienceIds) : null;
  const selectedItems = fullDemand.items.filter(item => !chosen || chosen.has(Number(item.audience_id)));
  const demand = { ...fullDemand, items: selectedItems, ...(chosen ? { issues: [] } : {}),
    total_required_hours: sumWeeklyHours(selectedItems.map(i => ({ weekly_hours: i.total_required_hours }))),
    assigned_hours: sumWeeklyHours(selectedItems.map(i => ({ weekly_hours: i.assigned_hours }))),
    remaining_hours: sumWeeklyHours(selectedItems.map(i => ({ weekly_hours: i.remaining_hours }))) };
  const term = await store.get('terms', termId);
  if (!term) throw notFound();
  const all = await store.list('faculty_assignments');
  const inScopeAudiences = new Set(demand.items.flatMap(i => i.audience_ids));
  const replaceableDraftIds = new Set(all.filter(a => Number(a.term_id) === termId && a.status === 'DRAFT' && !a.is_locked && inScopeAudiences.has(Number(a.audience_id))).map(a => Number(a.id)));
  const yearTerms = new Set((await store.list('terms')).filter(t => Number(t.year_id) === Number(term.year_id)).map(t => Number(t.id)));
  const workloadRows = all.filter(a => Number(a.faculty_id) > 0 && yearTerms.has(Number(a.term_id)) && a.status !== 'SUPERSEDED' && !replaceableDraftIds.has(Number(a.id)));
  const duties = await store.list('faculty_duties');
  const profiles = await store.list('faculty_profiles');
  const preferences = await store.list('faculty_preferences');
  const eligibilityRows = (await store.list('faculty_subject_eligibility')).filter(r => Number(r.term_id) === termId);
  const submissions = (await store.list('faculty_preference_submissions')).filter(r => Number(r.term_id) === termId);
  const eligibility = await loadEligibility(store, termId);
  const periods = await store.list('faculty_service_periods');
  const engagements = await store.list('faculty_engagements');
  const rules = await store.list('workload_rules');
  const year = await store.get('academic_years', Number(term.year_id));
  const ruleFor = (f: Row) => rules.find(r => Number(r.designation_id) === Number(f.designation_id) && Number(r.year_id) === Number(term.year_id));
  // Subject of every audience in the term, so subjects already held anywhere in the cycle count towards the limit.
  const subjectOfAudience = await audienceSubjects(store, termId);
  const deptProfiles = profiles.filter(x => Number(x.dept_id) === departmentId && x.is_active);
  const termStart = String(term.start_date).slice(0, 10);
  const facts = new Map<number, Omit<FacultyCandidate, 'approved_eligibility' | 'eligibility_reason' | 'preference_rank' | 'duplicate_conflict' | 'current_assignment'>>();
  for (const f of deptProfiles) {
    const fid = Number(f.id);
    const base = sumWeeklyHours([...workloadRows.filter(a => Number(a.faculty_id) === fid).map(a => ({ weekly_hours: Number(a.weekly_hours) })),
      ...duties.filter(d => Number(d.faculty_id) === fid && Number(d.year_id) === Number(term.year_id)).map(d => ({ weekly_hours: Number(d.weekly_hours) }))]);
    const rule = ruleFor(f);
    const engagement = engagements.filter(e => Number(e.faculty_id) === fid && (!e.effective_from || String(e.effective_from) <= String(year?.end_date)) &&
      (!e.effective_to || String(e.effective_to) >= String(year?.start_date))).sort((a, b) => String(b.effective_from ?? '').localeCompare(String(a.effective_from ?? '')))[0];
    const existingSubjects = [...new Set(workloadRows.filter(a => Number(a.faculty_id) === fid && Number(a.term_id) === termId)
      .map(a => subjectOfAudience.get(Number(a.audience_id))).filter((x): x is number => x != null))].sort((a, b) => a - b);
    const service = serviceStateOn(periods.filter(x => Number(x.faculty_id) === fid).map(x => ({ status: x.status,
      effective_from: String(x.effective_from).slice(0, 10), effective_to: x.effective_to == null ? null : String(x.effective_to).slice(0, 10) })), termStart);
    facts.set(fid, { faculty_id: fid, department_id: Number(f.dept_id), active: !!f.is_active, service_state: service,
      teaching_role: f.teaching_role ?? null,
      compatible_roles: f.teaching_role === 'TEACHING_ASSISTANT' ? ['LAB_ASSISTANT'] : ['LECTURER', 'TUTOR', 'LAB_LEAD', 'LAB_ASSISTANT'],
      current_weekly_hours: base, designation_limit: rule?.max_weekly_hours == null ? null : Number(rule.max_weekly_hours),
      tolerance_hours: Number(rule?.tolerance_hours ?? 0), engagement_minimum: engagement?.min_weekly_hours == null ? null : Number(engagement.min_weekly_hours),
      engagement_limit: engagement?.max_weekly_hours == null ? null : Number(engagement.max_weekly_hours), existing_subject_ids: existingSubjects });
  }
  const requirements: AllocationRequirement[] = [];
  const errors: any[] = demand.issues.map(i => ({ code: 'DEMAND_ISSUE', message: 'Demand structure is incomplete', ...i }));
  for (const item of demand.items) {
    if (!item.ready) errors.push({ code: 'DEMAND_NOT_READY', audience_id: item.audience_id, messages: item.warnings });
    const finals = all.filter(a => Number(a.term_id) === termId && item.audience_ids.includes(Number(a.audience_id)) && a.status === 'FINAL');
    const final = finals.find(a => a.role === item.required_role);
    const locked = all.filter(a => Number(a.term_id) === termId && item.audience_ids.includes(Number(a.audience_id)) && a.status === 'DRAFT' && a.is_locked);
    const protectedLock = locked.find(a => a.role === item.required_role);
    if (finals.length > 1 || (finals.length && !final)) errors.push({ code: 'FINAL_ASSIGNMENT_CONFLICT', audience_id: item.audience_id, message: 'Final assignments are protected; conflicting final rows require manual review.' });
    if (locked.length > 1 || (locked.length && !protectedLock) || (final && locked.length)) errors.push({ code: 'LOCKED_ASSIGNMENT_CONFLICT', audience_id: item.audience_id, message: 'Locked assignments conflict with this requirement. Unlock or correct them before regeneration.' });
    const candidates: FacultyCandidate[] = [];
    for (const f of deptProfiles) {
      const fid = Number(f.id);
      const approved = eligibility.status(fid, item.subject_id, item.semester_id) === 'APPROVED';
      const duplicate = all.some(a => Number(a.term_id) === termId && item.audience_ids.includes(Number(a.audience_id)) && Number(a.faculty_id) === fid &&
        !replaceableDraftIds.has(Number(a.id)) && a.status !== 'SUPERSEDED' && !(a.status === 'FINAL' && a.role === item.required_role) && !(a.status === 'DRAFT' && a.is_locked && a.role === item.required_role));
      candidates.push({ ...facts.get(fid)!, approved_eligibility: approved,
        eligibility_reason: approved ? null : eligibilityReason(eligibility, fid, item.subject_id, item.semester_id),
        preference_rank: eligibility.preferenceRank(fid, item.subject_id, item.semester_id), duplicate_conflict: duplicate,
        current_assignment: all.some(a => Number(a.term_id) === termId && item.audience_ids.includes(Number(a.audience_id)) && Number(a.faculty_id) === fid && a.status === 'DRAFT') });
    }
    requirements.push({ requirement_id: item.audience_id, department_id: departmentId, semester_id: item.semester_id, subject_id: item.subject_id,
      audience_id: item.audience_id, role: item.required_role, weekly_hours: Number(item.required_weekly_hours), candidates,
      protected_assignment: final ? { assignment_id: Number(final.id), faculty_id: Number(final.faculty_id), status: 'FINAL' } : protectedLock ?
        { assignment_id: Number(protectedLock.id), faculty_id: Number(protectedLock.faculty_id), status: 'LOCKED', weekly_hours: Number(protectedLock.weekly_hours) } : null });
  }
  const rulesForTerm = (await store.list('term_preference_rules')).find(x => Number(x.term_id) === termId);
  const input = { requirements, max_faculty_per_subject: rulesForTerm ? Number(rulesForTerm.max_faculty_per_subject) : null,
    max_subjects_per_faculty: MAX_SUBJECTS_PER_FACULTY, search_budget: searchBudget };
  const result: OptimizationResult & { report?: unknown } = optimizeAllocation(input);
  if (errors.length) { result.status = 'INFEASIBLE'; result.optimal = false; result.exceptions.unshift(...errors); }
  result.report = shortageReport(result, demand.items, deptProfiles, eligibility);
  const source = { demand, all, duties, profiles, preferences, eligibilityRows, submissions, periods, engagements, rules, year, term, rulesForTerm };
  return { result, fingerprint: sha(source), replaceableDraftIds: [...replaceableDraftIds], demand };
}

/** Subject id of every offering audience in the term. */
async function audienceSubjects(store: Reader, termId: number): Promise<Map<number, number>> {
  const offerings = new Map((await store.list('course_offerings')).filter(o => Number(o.term_id) === termId).map(o => [Number(o.id), o]));
  const components = new Map((await store.list('subject_components')).map(c => [Number(c.id), c]));
  const lines = new Map((await store.list('curriculum_lines')).map(l => [Number(l.id), l]));
  const out = new Map<number, number>();
  for (const a of await store.list('offering_audiences')) {
    const off = offerings.get(Number(a.offering_id));
    const comp = off ? components.get(Number(off.component_id)) : null;
    const line = comp ? lines.get(Number(comp.curriculum_line_id)) : null;
    if (line) out.set(Number(a.id), Number(line.subject_id));
  }
  return out;
}

/**
 * The coordinator's shortage and workload report: demand, coverage, every faculty member's hours and distinct
 * subject count, and why anyone was not assigned. Built from the optimizer's actual result; nothing is invented.
 */
function shortageReport(result: OptimizationResult, items: any[], profiles: Row[], eligibility: Awaited<ReturnType<typeof loadEligibility>>) {
  const itemByAudience = new Map(items.map(i => [Number(i.audience_id), i]));
  const nameOf = new Map(profiles.map(p => [Number(p.id), String(p.name)]));
  const subjectCode = new Map(items.map(i => [Number(i.subject_id), String(i.subject_code)]));
  const label = (s: string) => s.replace(/Faculty (\d+)/g, (_m, id) => nameOf.get(Number(id)) ?? `Faculty ${id}`);
  const assignedInScope = new Map<number, number>();
  for (const a of result.assignments) assignedInScope.set(a.faculty_id, (assignedInScope.get(a.faculty_id) ?? 0) + a.weekly_hours);
  const faculty = result.faculty.map(f => ({ ...f, name: nameOf.get(f.faculty_id) ?? `Faculty ${f.faculty_id}`,
    form_state: eligibility.formState(f.faculty_id), approved_subjects: eligibility.approved(f.faculty_id).length,
    subjects: f.subject_ids.map(id => subjectCode.get(id) ?? `Subject ${id}`), hours_in_scope: Math.round((assignedInScope.get(f.faculty_id) ?? 0) * 100) / 100,
    not_assigned_reasons: f.not_assigned_reasons.map(label) }))
    .sort((a, b) => b.total_hours - a.total_hours || a.name.localeCompare(b.name));
  const unassigned = result.exceptions.filter(e => COVERAGE_CODES.includes(e.code)).map(e => {
    const item = itemByAudience.get(Number(e.audience_id));
    return { audience_id: e.audience_id, code: e.code, subject_code: item?.subject_code ?? null, subject_name: item?.subject_name ?? null,
      semester_id: e.semester_id, division: item?.division ?? null, batch: item?.batch ?? null, component: item?.component ?? null,
      weekly_hours: e.weekly_hours ?? item?.required_weekly_hours ?? null, reasons: (e.reasons ?? []).map(label), reason_codes: e.reason_codes ?? [] };
  });
  const available = faculty.filter(f => !f.not_assigned_reasons.some(r => /service state|inactive/i.test(r)));
  return {
    max_subjects_per_faculty: result.max_subjects_per_faculty,
    required_hours: result.totals.required_hours, allocated_hours: result.totals.allocated_hours, uncovered_hours: result.totals.uncovered_hours,
    unassigned,
    faculty_total: faculty.length, faculty_available: available.length,
    faculty_with_approved_eligibility: faculty.filter(f => f.approved_subjects > 0).length,
    faculty_assigned: faculty.filter(f => f.hours_in_scope > 0).length,
    faculty_not_assigned: faculty.filter(f => f.hours_in_scope === 0).length,
    faculty_at_subject_limit: faculty.filter(f => f.at_subject_limit).length,
    faculty,
  };
}

export async function createPreview(store: Store, actor: PublicUser, termId: number, input: { department_id?: number; semester_ids?: number[]; audience_ids?: number[]; admin_override?: boolean; override_reason?: string; search_budget?: number }) {
  const dept = scoped(actor) ? actor.department_id : input.department_id;
  if (!dept) throw new HttpError(422, 'DEPARTMENT_REQUIRED', 'department_id is required');
  if (input.admin_override) throw new HttpError(422, 'PREFERENCE_REQUIRED', 'The allocation planner only considers approved faculty-subject eligibility; make other assignments manually with a coordinator reason.');
  const semesterIds = input.semester_ids ?? (await store.list('term_program_semesters')).filter(x => Number(x.term_id) === termId && x.is_active).map(x => Number(x.semester_id));
  const settings = { department_id: dept, semester_ids: [...new Set(semesterIds)].sort((a,b)=>a-b), audience_ids: input.audience_ids ? [...new Set(input.audience_ids)].sort((a,b)=>a-b) : null,
    override_reason: null, search_budget: input.search_budget ?? 100000 };
  const built = await build(store, actor, termId, dept, settings.semester_ids, settings.search_budget, settings.audience_ids ?? undefined);
  const resultHash = sha(built.result);
  return store.transaction(async StoreTx => {
    const row = await StoreTx.insert('allocation_previews', { term_id: termId, department_id: dept, created_by: actor.id, status: 'PREVIEW', semester_ids: settings.semester_ids,
      search_budget: settings.search_budget, optimizer_status: built.result.status, optimal: built.result.optimal, input_fingerprint: built.fingerprint,
      result_hash: resultHash, settings, result: built.result });
    await audit(StoreTx, actor.id, 'ALLOCATION_PREVIEW_GENERATED', 'allocation_previews', row.id, { optimizer_status: built.result.status, optimal: built.result.optimal, assignment_count: built.result.assignments.length });
    return row;
  });
}

export async function listPreviews(store: Store, actor: PublicUser, termId: number, departmentId?: number) {
  const dept = scoped(actor) ? actor.department_id : departmentId;
  return (await store.list('allocation_previews')).filter(x => Number(x.term_id) === termId && (dept == null || Number(x.department_id) === dept));
}
export async function getPreview(store: Store, actor: PublicUser, id: number) {
  const p = await store.get('allocation_previews', id); if (!p) throw notFound(); owns(actor, Number(p.department_id)); return p;
}
export async function validatePreview(store: Store, actor: PublicUser, id: number) {
  const p = await getPreview(store, actor, id); const s: any = p.settings;
  const b = await build(store, actor, Number(p.term_id), Number(p.department_id), s.semester_ids, Number(p.search_budget), s.audience_ids ?? undefined);
  return { preview_id: id, current: p.status === 'PREVIEW' && b.fingerprint === p.input_fingerprint && sha(b.result) === p.result_hash,
    optimizer_status: p.optimizer_status, optimal: p.optimal, assignments: (p.result as OptimizationResult).assignments.length,
    exceptions: (p.result as OptimizationResult).exceptions, apply_requires_accept_suboptimal: p.optimizer_status === 'BUDGET_EXHAUSTED',
    apply_requires_accept_partial: (p.result as OptimizationResult).coverage_complete === false,
    blocking_exceptions: blocking((p.result as OptimizationResult).exceptions).length };
}

/** Exceptions that stop a preview from being applied: data problems. Uncovered demand only needs confirmation. */
function blocking(exceptions: OptimizationResult['exceptions']) {
  return exceptions.filter(e => !COVERAGE_CODES.includes(e.code) && e.code !== 'SEARCH_BUDGET_EXHAUSTED');
}

export async function applyPreview(store: Store, actor: PublicUser, id: number, input: { replace_drafts: boolean; accept_suboptimal: boolean; accept_partial?: boolean }) {
  let stale = false;
  const result = await store.transaction(async StoreTx => {
    const p = await StoreTx.get('allocation_previews', id); if (!p) throw notFound(); owns(actor, Number(p.department_id));
    if (p.status !== 'PREVIEW') throw new HttpError(409, 'PREVIEW_NOT_APPLICABLE', 'Preview is not in PREVIEW state');
    const s: any = p.settings;
    const b = await build(StoreTx, actor, Number(p.term_id), Number(p.department_id), s.semester_ids, Number(p.search_budget), s.audience_ids ?? undefined);
    if (b.fingerprint !== p.input_fingerprint || sha(b.result) !== p.result_hash) {
      await StoreTx.update('allocation_previews', id, { status: 'STALE' });
      await audit(StoreTx, actor.id, 'ALLOCATION_PREVIEW_STALE', 'allocation_previews', id, { reason: 'Source data changed after preview' }); stale = true; return null;
    }
    const opt = b.result;
    if (opt.status === 'INFEASIBLE' || blocking(opt.exceptions).length) throw new HttpError(409, 'PREVIEW_INFEASIBLE', 'Preview has unresolved data exceptions');
    if (opt.status === 'BUDGET_EXHAUSTED' && !input.accept_suboptimal) throw new HttpError(409, 'SUBOPTIMAL_CONFIRMATION_REQUIRED', 'Search budget was exhausted; explicit acceptance is required');
    const partial = !opt.coverage_complete || opt.assignments.length !== b.demand.items.length;
    if (partial && !input.accept_partial) throw new HttpError(409, 'PARTIAL_CONFIRMATION_REQUIRED',
      `${opt.totals.uncovered_hours} weekly hour(s) cannot be covered within the hard limits; confirm to apply the covered part and resolve the rest manually`);
    if (!opt.assignments.some(a => a.status === 'PROPOSED')) throw new HttpError(409, 'PREVIEW_INFEASIBLE', 'The preview proposes no new assignment');
    const scope = new Set(b.demand.items.flatMap(i => i.audience_ids));
    const existingDrafts = (await StoreTx.list('faculty_assignments')).filter(a => Number(a.term_id) === Number(p.term_id) && a.status === 'DRAFT' && !a.is_locked && scope.has(Number(a.audience_id)));
    if (existingDrafts.length && !input.replace_drafts) throw new HttpError(409, 'DRAFT_REPLACEMENT_REQUIRED', 'Existing draft allocations require replace_drafts=true');
    for (const d of existingDrafts) await StoreTx.update('faculty_assignments', d.id, { status: 'SUPERSEDED', change_reason: `Replaced by automatic preview ${id}` });
    const inserted: number[] = [];
    for (const a of opt.assignments) {
      if (a.status === 'PROTECTED_FINAL' || a.status === 'PROTECTED_LOCKED') continue;
      const row = await StoreTx.insert('faculty_assignments', { term_id: Number(p.term_id), audience_id: a.audience_id, faculty_id: a.faculty_id, role: a.role, weekly_hours: a.weekly_hours,
        source: 'ELIGIBILITY', override_reason: null, status: 'DRAFT', effective_from: null, effective_to: null, replaces_id: null,
        change_reason: null, allocation_preview_id: id }); inserted.push(Number(row.id));
    }
    await StoreTx.update('allocation_previews', id, { status: 'APPLIED', applied_by: actor.id, applied_at: new Date().toISOString(), applied_assignment_ids: inserted });
    await audit(StoreTx, actor.id, 'ALLOCATION_PREVIEW_APPLIED', 'allocation_previews', id, { assignment_ids: inserted, optimizer_status: opt.status, optimal: opt.optimal,
      partial, uncovered_hours: opt.totals.uncovered_hours });
    return { preview_id: id, status: 'APPLIED', assignment_ids: inserted, optimizer_status: opt.status, optimal: opt.optimal, partial, uncovered_hours: opt.totals.uncovered_hours };
  });
  if (stale) throw new HttpError(409, 'PREVIEW_STALE', 'Source data changed; generate a new preview');
  return result;
}
