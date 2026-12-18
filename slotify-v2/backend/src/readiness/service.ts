import { Store } from '../index.js';
import type { PublicUser } from '../identity/service.js';
import { HttpError, notFound } from '../http/errors.js';
import { assertActiveTerm, listTermSemesters } from '../academic/structure.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { structureChecks, departmentTimingChecks } from '../academic/structure.js';
import { roomChecks } from '../rooms/service.js';
import { curriculumChecks, usableForTimetable } from '../curriculum/service.js';
import { offeringChecks } from '../curriculum/offerings.js';
import { plan } from '../allocation/service.js';
import { classifyWeeklyLoad } from '../faculty/rules.js';
import { fromMessages, combine, RuleResult, ReadinessSummary } from './combine.js';
import { NOT_BUILT } from './catalogue.js';
import { loadEligibility, MAX_SUBJECTS_PER_FACULTY } from '../preferences/eligibility.js';
import { deptOfSemester } from '../academic/structure.js';

const scoped = (u: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(u.role);

/** Rules that describe the saved timetable itself. They are excluded from the generator's data gate. */
export const TIMETABLE_RULES = ['TIMETABLE-CURRENT', 'TIMETABLE-HARD', 'TIMETABLE-QUALITY'];
/** Rules the generator checks; reported as checked only for a current saved version. */
const GENERATOR_RULE_IDS = ['H1', 'H2', 'H3', 'H4', 'H6', 'H8', 'Q1', 'Q2', 'Q3'];

/** Tables whose changes make a saved timetable out of date. */
const DEPENDS_ON = ['faculty_assignments', 'room_availability', 'rooms', 'room_service_periods', 'curriculum_lines', 'subject_components',
  'course_offerings', 'offering_audiences', 'time_slots', 'department_term_scheduling_policies',
  'faculty_engagements', 'sections', 'batches', 'faculty_profiles'];

async function timetableRules(store: Store, termId: number, departmentId: number | null): Promise<{ rules: RuleResult[]; covered: boolean }> {
  // A department-scoped reader sees only its own department's versions; historical term-wide versions
  // (dept_id null) span departments and are shown only to the coordinator.
  const versions = (await store.list('timetable_versions')).filter(v => Number(v.term_id) === termId &&
    (departmentId == null || (v.dept_id != null && Number(v.dept_id) === departmentId)));
  if (versions.length === 0) return { rules: [], covered: false };
  const latest = versions.reduce((a, b) => (Number(b.version_no) > Number(a.version_no) ||
    (Number(b.version_no) === Number(a.version_no) && Number(b.id) > Number(a.id)) ? b : a));
  const created = String(latest.created_at);
  let lastChange = '';
  for (const table of DEPENDS_ON) {
    for (const row of await store.list(table as never)) {
      if (table === 'time_slots' && (Number(row.term_id) !== termId ||
        (departmentId != null && Number(row.dept_id) !== departmentId))) continue;
      if (table === 'department_term_scheduling_policies' &&
        (departmentId != null && Number(row.dept_id) !== departmentId)) continue;
      const u = String(row.updated_at ?? row.created_at ?? '');
      if (u > lastChange) lastChange = u;
    }
  }
  const stale = lastChange > created;
  const rules: RuleResult[] = [];
  rules.push(stale
    ? { rule_id: 'TIMETABLE-CURRENT', title: 'Saved timetable is current', status: 'BLOCKER',
        messages: [`Version ${latest.version_no} was saved before the data changed; generate again`] }
    : { rule_id: 'TIMETABLE-CURRENT', title: 'Saved timetable is current', status: 'PASSED', messages: [`Version ${latest.version_no} is current`] });
  const unplaced = Number(latest.unplaced_count);
  rules.push(unplaced === 0
    ? { rule_id: 'TIMETABLE-HARD', title: 'Timetable hard rules: no clashes, every session placed', status: 'PASSED',
        messages: ['Checked by the generator: teachers, rooms, divisions, slots, day ends, guest limits'] }
    : { rule_id: 'TIMETABLE-HARD', title: 'Timetable hard rules: no clashes, every session placed', status: 'BLOCKER',
        messages: [`${unplaced} session(s) not placed in version ${latest.version_no}`] });
  const q = (latest.quality ?? {}) as Record<string, number>;
  const soft = ['q1_violations', 'q2_violations'].map(k => q[k] ?? 0);
  const total = soft.reduce((a, b) => a + b, 0);
  rules.push(total === 0
    ? { rule_id: 'TIMETABLE-QUALITY', title: 'Timetable quality rules', status: 'PASSED', messages: [] }
    : { rule_id: 'TIMETABLE-QUALITY', title: 'Timetable quality rules', status: 'WARNING',
        messages: [`Same subject twice in one day: ${soft[0]}; more than two of the same subject in a row: ${soft[1]}`] });
  return { rules, covered: !stale };
}

export async function readinessFor(store: Store, actor: PublicUser, termId: number): Promise<{ term_id: number; ready: boolean; summary: ReadinessSummary; rules: RuleResult[] }> {
  const term = await store.get('terms', termId);
  if (!term) throw notFound();
  await assertActiveTerm(store, termId);
  const rules: RuleResult[] = [];

  // Term setup (time rules and the day grid).
  rules.push(fromMessages('TERM-STRUCTURE', 'Term structure: time policy, teaching days, slots and divisions',
    (await structureChecks(store, actor, termId)).map(c => ({ severity: c.severity, message: c.message }))));

  // Department timing: valid start/end, morning break and lunch, Saturday cutoff, and periods that respect them.
  rules.push(fromMessages('DEPARTMENT-TIMING', 'Department timing: working hours, morning break, lunch and Saturday cutoff',
    (await departmentTimingChecks(store, actor, termId)).map(c => ({ severity: c.severity, message: c.message }))));

  // Rooms: capacity, availability and home rooms.
  rules.push(fromMessages('ROOMS', 'Rooms: capacity, availability and division home rooms',
    (await roomChecks(store, actor, termId)).map(c => ({ severity: c.severity, message: c.message }))));

  // Curriculum: each semester's subjects and their checks, plus the verification gate.
  const links = (await listTermSemesters(store, actor, termId)).filter(l => l.is_active);
  const curr: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; message: string }> = [];
  for (const l of links) {
    if (scoped(actor)) {
      const sem = await store.get('semesters', Number(l.semester_id));
      const scheme = sem ? await store.get('curriculum_schemes', Number(sem.scheme_id)) : null;
      const prog = scheme ? await store.get('programs', Number(scheme.program_id)) : null;
      if (!prog || Number(prog.dept_id) !== actor.department_id) continue;
    }
    for (const c of await curriculumChecks(store, actor, Number(l.semester_id))) {
      if (c.code === 'NOT_VERIFIED') continue; // counted by the gate below
      curr.push({ severity: c.severity, message: c.message });
    }
  }
  rules.push(fromMessages('CURRICULUM', 'Curriculum: subjects, parts and planning checks', curr));

  // Verification gate: every curriculum line the term uses must be verified and have entered hours.
  const gate: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; message: string }> = [];
  for (const l of links) {
    if (scoped(actor)) {
      const sem = await store.get('semesters', Number(l.semester_id));
      const scheme = sem ? await store.get('curriculum_schemes', Number(sem.scheme_id)) : null;
      const prog = scheme ? await store.get('programs', Number(scheme.program_id)) : null;
      if (!prog || Number(prog.dept_id) !== actor.department_id) continue;
    }
    for (const line of (await store.list('curriculum_lines')).filter(x => Number(x.semester_id) === Number(l.semester_id) && x.is_active)) {
      const u = await usableForTimetable(store, Number(line.id));
      if (!u.usable) gate.push({ severity: 'ERROR', message: `${line.course_code}: ${u.reasons.join('; ')}` });
    }
  }
  rules.push(fromMessages('CURR-GATE', 'Verified curriculum with entered hours (timetable gate)', gate));

  // Offerings and elective seats.
  rules.push(fromMessages('OFFERINGS', 'Offerings, audiences and elective seats', (await offeringChecks(store, actor, termId))
    .map(c => ({ severity: c.severity, message: c.message }))));

  // Allocation: every audience has its teacher.
  const pl = await plan(store, actor, termId);
  const open = pl.filter(p => p.blockers.length > 0 || p.assigned.some(a => a.status !== 'FINAL'));
  rules.push(fromMessages('ALLOCATION', 'Allocation: every division and batch has its teacher',
    open.map(o => ({ severity: 'ERROR' as const, message: `${o.subject_code} ${o.division ?? ''}${o.batch ? ' ' + o.batch : ''}: ${o.blockers.length
      ? o.blockers.join('; ') : 'assignment is still a draft and must be finalized'}` }))));

  // Faculty eligibility and the three-subject limit.
  rules.push(fromMessages('FACULTY-ELIGIBILITY', 'Faculty: subject forms, approved eligibility and the three-subject limit',
    await eligibilityChecks(store, actor, termId)));

  // Workload: each teacher within the limit plus tolerance (the engagement maximum is hard).
  const live = (await store.list('faculty_assignments')).filter(a => Number(a.term_id) === termId && a.status !== 'SUPERSEDED');
  const loads = new Map<number, number>();
  for (const a of live) loads.set(Number(a.faculty_id), (loads.get(Number(a.faculty_id)) ?? 0) + Number(a.weekly_hours));
  const wl: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; message: string }> = [];
  const year = Number(term.year_id);
  for (const [fid, hours] of loads) {
    const prof = await store.get('faculty_profiles', fid);
    if (!prof) continue;
    if (scoped(actor) && Number(prof.dept_id) !== actor.department_id) continue;
    const rule = prof.designation_id == null ? null : (await store.list('workload_rules')).find(r =>
      Number(r.designation_id) === Number(prof.designation_id) && Number(r.year_id) === year) ?? null;
    const eng = (await store.list('faculty_engagements')).find(e => Number(e.faculty_id) === fid) ?? null;
    const dutyHours = (await store.list('faculty_duties')).filter(d => Number(d.faculty_id) === fid && Number(d.year_id) === year)
      .reduce((a, d) => a + Number(d.weekly_hours), 0);
    const total = Math.round((hours + dutyHours) * 100) / 100;
    const r = classifyWeeklyLoad(total,
      rule ? { max_weekly_hours: rule.max_weekly_hours == null ? null : Number(rule.max_weekly_hours), tolerance_hours: rule.tolerance_hours == null ? null : Number(rule.tolerance_hours) } : null,
      eng ? { min_weekly_hours: eng.min_weekly_hours == null ? null : Number(eng.min_weekly_hours), max_weekly_hours: eng.max_weekly_hours == null ? null : Number(eng.max_weekly_hours), max_teaching_days: null } : null);
    if (r.verdict === 'BLOCKED') wl.push({ severity: 'ERROR', message: `${prof.name}: weekly load ${total} is over the limit (${r.messages.join('; ')})` });
    else if (r.verdict === 'WARNING') wl.push({ severity: 'WARNING', message: `${prof.name}: weekly load ${total} is within tolerance` });
    else if (r.verdict === 'NO_LIMIT') wl.push({ severity: 'WARNING', message: `${prof.name}: no weekly limit recorded for this designation` });
  }
  rules.push(fromMessages('WORKLOAD', 'Workload: every teacher within limit plus tolerance', wl));

  // Faculty data: designation for teachers who are assigned.
  const fdata: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; message: string }> = [];
  for (const fid of loads.keys()) {
    const prof = await store.get('faculty_profiles', fid);
    if (!prof) continue;
    if (scoped(actor) && Number(prof.dept_id) !== actor.department_id) continue;
    if (prof.designation_id == null) fdata.push({ severity: 'WARNING', message: `${prof.name}: no designation recorded` });
  }
  rules.push(fromMessages('FACULTY-DATA', 'Faculty: designation', fdata));

  // Timetable rules: from the latest saved version, if it is current. Otherwise they are not checked yet.
  const tt = await timetableRules(store, termId, scoped(actor) ? Number(actor.department_id) : null);
  rules.push(...tt.rules);
  for (const nb of NOT_BUILT) {
    if (tt.covered && GENERATOR_RULE_IDS.includes(nb.rule_id)) continue; // covered by the saved version
    rules.push({ rule_id: nb.rule_id, title: nb.title, status: 'NOT_CHECKED', messages: [`Not checked yet: ${nb.phase}`] });
  }

  const summary = combine(rules);
  return { term_id: termId, ready: summary.ready, summary, rules };
}

export async function readiness(store: Store, actor: PublicUser, termId: number) {
  if (actor.role !== 'ADMIN' && actor.role !== 'COORDINATOR') throw new HttpError(403, 'FORBIDDEN', 'Only the coordinator or administrator views readiness');
  return readinessFor(store, actor, termId);
}

/**
 * Eligibility readiness (Phase 9). Blockers: an assignment whose teacher has no approved eligibility for its
 * subject (unless it is a coordinator override with a reason), and a teacher above the distinct-subject limit
 * without an explicit override. Warnings: pending forms, subjects in demand with no approved teacher, and demand the
 * latest allocation preview could not cover within the subject limit.
 */
async function eligibilityChecks(store: Store, actor: PublicUser, termId: number) {
  const out: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; message: string }> = [];
  const schemes = await store.list('curriculum_schemes');
  const programs = await store.list('programs');
  const semesters = new Map((await store.list('semesters')).map(x => [Number(x.id), x]));
  const offerings = new Map((await store.list('course_offerings')).filter(o => Number(o.term_id) === termId && o.status === 'ACTIVE').map(o => [Number(o.id), o]));
  const components = new Map((await store.list('subject_components')).map(c => [Number(c.id), c]));
  const lines = new Map((await store.list('curriculum_lines')).map(l => [Number(l.id), l]));
  const activeSemesters = new Set((await store.list('term_program_semesters')).filter(l => Number(l.term_id) === termId && l.is_active).map(l => Number(l.semester_id)));
  const audience = new Map<number, { subject_id: number; semester_id: number; code: string; dept: number | null }>();
  for (const a of await store.list('offering_audiences')) {
    const off = offerings.get(Number(a.offering_id));
    const comp = off ? components.get(Number(off.component_id)) : null;
    const line = comp ? lines.get(Number(comp.curriculum_line_id)) : null;
    if (!line || !activeSemesters.has(Number(line.semester_id))) continue;
    const sem = semesters.get(Number(line.semester_id));
    audience.set(Number(a.id), { subject_id: Number(line.subject_id), semester_id: Number(line.semester_id), code: String(line.course_code),
      dept: sem ? deptOfSemester({ schemes, programs }, Number(sem.scheme_id)) : null });
  }
  const visibleDept = (d: number | null) => d != null && (!scoped(actor) || d === actor.department_id);
  const depts = new Set([...audience.values()].map(a => a.dept).filter((d): d is number => visibleDept(d)));
  if (scoped(actor) && actor.department_id != null) depts.add(Number(actor.department_id));
  const eligibility = await loadEligibility(store, termId);
  const profiles = await store.list('faculty_profiles');
  const live = (await store.list('faculty_assignments')).filter(a => Number(a.term_id) === termId && a.status !== 'SUPERSEDED');
  const subjectsBy = new Map<number, Set<number>>();
  const overridden = new Set<number>();
  for (const a of live) {
    const info = audience.get(Number(a.audience_id));
    if (!info || !visibleDept(info.dept)) continue;
    const fid = Number(a.faculty_id);
    subjectsBy.set(fid, new Set([...(subjectsBy.get(fid) ?? []), info.subject_id]));
    if (a.subject_limit_override_reason) overridden.add(fid);
    if ((a.source === 'PREFERENCE' || a.source === 'ELIGIBILITY') && eligibility.status(fid, info.subject_id, info.semester_id) !== 'APPROVED') {
      const name = profiles.find(p => Number(p.id) === fid)?.name ?? `Faculty ${fid}`;
      out.push({ severity: 'ERROR', message: `${name} is assigned ${info.code} without approved eligibility for it` });
    }
  }
  for (const [fid, set] of subjectsBy) {
    if (set.size <= MAX_SUBJECTS_PER_FACULTY) continue;
    const name = profiles.find(p => Number(p.id) === fid)?.name ?? `Faculty ${fid}`;
    out.push(overridden.has(fid)
      ? { severity: 'WARNING', message: `${name} teaches ${set.size} distinct subjects under an explicit emergency override (limit ${MAX_SUBJECTS_PER_FACULTY})` }
      : { severity: 'ERROR', message: `${name} teaches ${set.size} distinct subjects; the limit is ${MAX_SUBJECTS_PER_FACULTY}` });
  }
  for (const dept of depts) {
    const faculty = profiles.filter(p => Number(p.dept_id) === dept && p.is_active);
    const pending = faculty.filter(p => ['NOT_SUBMITTED', 'DRAFT', 'SUBMITTED', 'RETURNED'].includes(eligibility.formState(Number(p.id))));
    const awaiting = pending.filter(p => eligibility.formState(Number(p.id)) === 'SUBMITTED');
    const notIn = pending.filter(p => eligibility.formState(Number(p.id)) !== 'SUBMITTED');
    if (notIn.length) out.push({ severity: 'WARNING', message: `${notIn.length} faculty subject form(s) not yet submitted or returned for correction: ${notIn.slice(0, 8).map(p => p.name).join(', ')}${notIn.length > 8 ? 'â€¦' : ''}` });
    if (awaiting.length) out.push({ severity: 'WARNING', message: `${awaiting.length} faculty subject form(s) waiting for coordinator approval: ${awaiting.slice(0, 8).map(p => p.name).join(', ')}${awaiting.length > 8 ? 'â€¦' : ''}` });
    const demand = new Map<string, string>();
    for (const a of audience.values()) if (a.dept === dept) demand.set(`${a.subject_id}:${a.semester_id}`, a.code);
    const uncoveredSubjects = [...demand.entries()].filter(([k]) => {
      const [sid, sem] = k.split(':').map(Number);
      return !faculty.some(p => eligibility.status(Number(p.id), sid, sem) === 'APPROVED');
    }).map(([, code]) => code);
    if (uncoveredSubjects.length) out.push({ severity: 'WARNING', message: `No faculty member has approved eligibility for: ${[...new Set(uncoveredSubjects)].sort().join(', ')}` });
    const preview = (await store.list('allocation_previews')).filter(p => Number(p.term_id) === termId && Number(p.department_id) === dept && p.status !== 'STALE')
      .sort((a, b) => Number(b.id) - Number(a.id))[0];
    const limited = ((preview?.result as any)?.exceptions ?? []).filter((e: any) => e.code === 'UNCOVERED_DEMAND' && (e.reason_codes ?? []).includes('SUBJECT_LIMIT'));
    if (limited.length) out.push({ severity: 'WARNING', message: `The latest allocation preview could not cover ${limited.length} requirement(s) within the ${MAX_SUBJECTS_PER_FACULTY}-subject limit` });
  }
  return out;
}
