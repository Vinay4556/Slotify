import { Store } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, notFound, forbidden } from '../http/errors.js';
import type { PublicUser } from '../identity/service.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { assertActiveTerm, deptOfSemester } from '../academic/structure.js';
import { toMinutes, DAYS, dayEndFor, blockedWindowsFor, afternoonStartFor, DepartmentTimePolicy } from '../academic/timePolicy.js';
import { planComponent } from '../curriculum/rules.js';
import { serviceStateOn } from '../faculty/rules.js';
import { readinessFor, TIMETABLE_RULES } from '../readiness/service.js';
import { runEngineBest, EngineInput, SessionInput, RoomInput, Slot } from './engine.js';
import { requiredRoleFor } from '../allocation/service.js';
import type { RoomFacts, AvailabilityFact, OutageFact } from '../rooms/fit.js';
import { semesterMatchesParity, TermParity } from '../academic/semesterMapping.js';
import { otherDepartmentRoomBookings } from './crossDepartment.js';
import { contextFor } from './edit.js';
import { validate, type VSession } from './validate.js';
import { tidyUp } from './tidy.js';
import { homeRoomAssignmentOnDate } from './homeRooms.js';

export { homeRoomsForSections } from './homeRooms.js';

export const SEARCH_BUDGET = 100000;
export const RESTARTS = 5;
const scoped = (u: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(u.role);
const d10 = (v: unknown) => (v == null ? null : String(v).slice(0, 10));

/** Builds the engine input for a term from the data already checked by the earlier phases. */
async function buildInput(store: Store, termId: number, departmentId: number): Promise<{
  input: EngineInput;
  problems: Array<{ key: string; section_id: number; subject_code: string; reasons: string[] }>;
  allocationIssues: string[];
  deptOf: Map<number, number | null>;
  derivedHomeRooms: Array<{ section_id: number; room_id: number }>;
}> {
  const term = await store.get('terms', termId);
  if (!term) throw notFound();
  await assertActiveTerm(store, termId);
  const termStart = d10(term.start_date)!;
  const sections = new Map((await store.list('sections')).map(s => [Number(s.id), s]));
  const batches = new Map((await store.list('batches')).map(b => [Number(b.id), b]));
  // Schemes, semesters and departments for scoping and the department of each division.
  const schemes = await store.list('curriculum_schemes');
  const programs = await store.list('programs');
  const semesters = new Map((await store.list('semesters')).map(s => [Number(s.id), s]));
  const deptOf = new Map<number, number | null>();
  for (const sec of sections.values()) {
    const sem = semesters.get(Number(sec.semester_id));
    const d = sem ? deptOfSemester({ schemes, programs }, Number(sem.scheme_id)) : null;
    deptOf.set(Number(sec.id), d);
  }
  const depPolicy = await store.get('department_term_scheduling_policies', departmentId);
  if (!depPolicy) throw new HttpError(409, 'POLICY_MISSING', `Department ${departmentId} has no time policy`);
  const allTimeSlots = (await store.list('time_slots')).filter(s => Number(s.term_id) === termId && s.slot_type === 'TEACHING');
  const teaching = depPolicy.working_days as string[];
  const orderedDays = DAYS.filter(d => teaching.includes(d)) as string[];
  const slotsByDay: Record<string, Slot[]> = {};
  const gridRows = allTimeSlots.filter(s => Number(s.dept_id) === departmentId);
  for (const day of orderedDays) {
    const rows = gridRows.filter(s => String(s.day_name) === day).sort((a, b) => toMinutes(String(a.start_time)) - toMinutes(String(b.start_time)));
    slotsByDay[day] = rows.map((s, i) => ({ idx: i, start: String(s.start_time).slice(0, 5), end: String(s.end_time).slice(0, 5) }));
  }
  const slots: Slot[] = slotsByDay[orderedDays[0]] ?? [];
  if (!slots.length || orderedDays.some(d => !slotsByDay[d]?.length)) throw new HttpError(409, 'SLOTS_MISSING', 'This department has no teaching periods for one or more working days; generate its periods first');
  const timing = depPolicy as unknown as DepartmentTimePolicy;
  const blocked: Record<string, Array<{ start: string; end: string; label: string }>> = {};
  for (const day of orderedDays) blocked[day] = blockedWindowsFor(timing, day).map(w => ({ start: w.start, end: w.end, label: w.label }));

  // Sessions: every live assignment's audience, split into its weekly sessions.
  // A draft is a proposal in the allocation workflow, not a teaching responsibility.
  const live = (await store.list('faculty_assignments')).filter(a => Number(a.term_id) === termId && a.status === 'FINAL');
  const profiles = new Map((await store.list('faculty_profiles')).map(p => [Number(p.id), p]));
  const servicePeriods = await store.list('faculty_service_periods');
  const audiences = await store.list('offering_audiences');
  const offerings = new Map((await store.list('course_offerings')).map(o => [Number(o.id), o]));
  const components = new Map((await store.list('subject_components')).map(c => [Number(c.id), c]));
  const lines = new Map((await store.list('curriculum_lines')).map(l => [Number(l.id), l]));
  const subjects = new Map((await store.list('subjects')).map(s => [Number(s.id), s]));
  const roomTypes = new Map((await store.list('room_types')).map(t => [Number(t.id), t]));
  const engagements = await store.list('faculty_engagements');
  const sessions: SessionInput[] = [];
  const problems: Array<{ key: string; section_id: number; subject_code: string; reasons: string[] }> = [];
  const allocationIssues: string[] = [];
  const validFinalIds = new Set<number>();
  const scopedAudienceIds = new Set<number>();
  const activeSemesterIds = new Set((await store.list('term_program_semesters'))
    .filter(link => {
      if (Number(link.term_id) !== termId || !link.is_active) return false;
      const sem = semesters.get(Number(link.semester_id));
      const scheme = sem && schemes.find(s => Number(s.id) === Number(sem.scheme_id));
      const program = scheme && programs.find(p => Number(p.id) === Number(scheme.program_id));
      return !!sem && sem.is_active !== false && !!scheme && scheme.is_active !== false && !!program && program.is_active !== false;
    }).map(link => Number(link.semester_id)));
  for (const aud of audiences) {
    const off = offerings.get(Number(aud.offering_id));
    if (!off || off.status !== 'ACTIVE' || Number(off.term_id) !== termId) continue;
    const comp = components.get(Number(off.component_id));
    const line = comp ? lines.get(Number(comp.curriculum_line_id)) : null;
    if (!comp || !line || line.is_active === false || subjects.get(Number(line.subject_id))?.is_active === false) continue;
    const semester = semesters.get(Number(line.semester_id));
    if (!semester || !activeSemesterIds.has(Number(semester.id)) ||
      !semesterMatchesParity(Number(semester.semester_no), term.parity as TermParity)) {
      allocationIssues.push(`Offering ${off.id} has a semester outside the selected ${term.parity} term`);
      continue;
    }
    const sectionId = Number(aud.section_id);
    const section = sections.get(sectionId);
    if (!section || Number(section.term_id) !== termId || Number(section.semester_id) !== Number(semester.id)) {
      allocationIssues.push(`Offering ${off.id} has an audience outside the selected term and semester`);
      continue;
    }
    if (deptOf.get(sectionId) !== departmentId) continue;
    scopedAudienceIds.add(Number(aud.id));
    const batchId = aud.batch_id == null ? null : Number(aud.batch_id);
    const strength = batchId != null ? (batches.get(batchId)?.strength ?? sections.get(sectionId)?.strength ?? null)
      : (sections.get(sectionId)?.strength ?? null);
    const role = requiredRoleFor(String(comp.component_type));
    const audienceFinals = live.filter(a => Number(a.audience_id) === Number(aud.id));
    const roleFinals = audienceFinals.filter(a => a.role === role);
    if (roleFinals.length > 1) allocationIssues.push(`audience ${aud.id}: multiple FINAL ${role} assignments exist`);
    const teacher = roleFinals[0] ?? null;
    for (const assignment of audienceFinals) {
      validFinalIds.add(Number(assignment.id));
      if (assignment.role !== role) allocationIssues.push(`audience ${aud.id}: FINAL role ${assignment.role} does not match required role ${role}`);
      const assignedFaculty = profiles.get(Number(assignment.faculty_id));
      const section = sections.get(sectionId);
      const deptId = deptOf.get(sectionId);
      if (!assignedFaculty) allocationIssues.push(`audience ${aud.id}: assigned faculty ${assignment.faculty_id} no longer exists`);
      else {
        if (!assignedFaculty.is_active) allocationIssues.push(`audience ${aud.id}: assigned faculty ${assignment.faculty_id} is inactive`);
        if (Number(assignedFaculty.dept_id) !== deptId) allocationIssues.push(`audience ${aud.id}: assigned faculty ${assignment.faculty_id} belongs to another department`);
        if (assignedFaculty.teaching_role === 'TEACHING_ASSISTANT') allocationIssues.push(`audience ${aud.id}: teaching assistants cannot fill primary teaching role ${assignment.role}`);
        const serviceState = serviceStateOn(servicePeriods.filter(p => Number(p.faculty_id) === Number(assignment.faculty_id)).map(p => ({
          status: p.status, effective_from: d10(p.effective_from) ?? '', effective_to: d10(p.effective_to),
        })), termStart);
        if (serviceState === 'ON_LEAVE' || serviceState === 'RELIEVED' || serviceState === 'NOT_IN_SERVICE') {
          allocationIssues.push(`audience ${aud.id}: assigned faculty ${assignment.faculty_id} is ${serviceState.toLowerCase().replace(/_/g, ' ')}`);
        }
      }
      if (!section) allocationIssues.push(`audience ${aud.id}: section ${sectionId} no longer exists`);
    }
    const plan = planComponent({ component_type: comp.component_type, weekly_hours: Number(comp.weekly_hours), session_minutes: Number(comp.session_minutes),
      batch_mode: comp.batch_mode, batches_per_division: Number(comp.batches_per_division ?? 1), required_room_type_id: comp.required_room_type_id == null ? null : Number(comp.required_room_type_id) });
    const count = plan.sessions_per_week_per_batch;
    const span = Number(comp.session_minutes) / Number(depPolicy.period_minutes);
    const roomType = comp.required_room_type_id == null
      ? (comp.component_type === 'THEORY' || comp.component_type === 'TUTORIAL' || comp.component_type === 'PROJECT' ? 'CLASSROOM' : null)
      : roomTypes.get(Number(comp.required_room_type_id))?.type_code ?? null;
    for (let n = 1; n <= count; n++) {
      const key = `aud${aud.id}:${comp.component_type}:s${n}`;
      if (!teacher) { problems.push({ key, section_id: sectionId, subject_code: String(line.course_code), reasons: ['NO_TEACHER_ALLOCATED'] }); continue; }
      if (!Number.isInteger(span) || span < 1) { problems.push({ key, section_id: sectionId, subject_code: String(line.course_code), reasons: ['SESSION_LENGTH_NOT_ON_SLOT_GRID'] }); continue; }
      const eng = engagements.find(e => Number(e.faculty_id) === Number(teacher.faculty_id));
      sessions.push({ key, audience_id: Number(aud.id), section_id: sectionId, batch_id: batchId, subject_id: Number(line.subject_id),
        subject_code: String(line.course_code), component: comp.component_type, faculty_id: Number(teacher.faculty_id), strength,
        span, practical: comp.component_type === 'LAB', room_type_code: roomType,
        elective: String(line.elective_group ?? '').trim() !== '',
        guest_max_days: eng?.max_teaching_days == null ? null : Number(eng.max_teaching_days),
        guest_morning_until: eng?.morning_until == null ? null : String(eng.morning_until).slice(0, 5) });
    }
  }
  for (const assignment of live.filter(a => scopedAudienceIds.has(Number(a.audience_id)))) {
    if (!validFinalIds.has(Number(assignment.id))) allocationIssues.push(`FINAL assignment ${assignment.id} does not belong to an active timetable audience`);
  }

  // Rooms: active, shared or owned by a department in the term, with their availability and outages.
  const roomWindows = await store.list('room_availability');
  const outages = await store.list('room_service_periods');
  const activeRooms = (await store.list('rooms')).filter(r => r.is_active && roomTypes.get(Number(r.room_type_id))?.is_active);
  const hasDepartmentRooms = activeRooms.some(r => Number(r.owner_dept_id) === departmentId);
  const rooms: RoomInput[] = activeRooms.filter(r => Number(r.owner_dept_id) === departmentId || (!hasDepartmentRooms && r.owner_dept_id == null)).map(r => {
    const t = roomTypes.get(Number(r.room_type_id));
    const facts: RoomFacts = { id: Number(r.id), room_code: String(r.room_code), capacity: r.capacity == null ? null : Number(r.capacity),
      type_code: String(t?.type_code ?? ''), supports_practical: !!t?.supports_practical, practical_approved: !!r.practical_approved,
      is_active: true, owner_dept_id: r.owner_dept_id == null ? null : Number(r.owner_dept_id),
      batch_capacity: r.batch_capacity == null ? null : Number(r.batch_capacity) };
    return {
      facts, batch_capacity: r.batch_capacity == null ? null : Number(r.batch_capacity),
      windows: roomWindows.filter(w => Number(w.room_id) === facts.id && Number(w.term_id) === termId)
        .map(w => ({ day_name: String(w.day_name), start_time: String(w.start_time).slice(0, 5), end_time: String(w.end_time).slice(0, 5), status: w.status })) as AvailabilityFact[],
      outages: outages.filter(o => Number(o.room_id) === facts.id).map(o => ({ status: String(o.status), effective_from: d10(o.effective_from)!,
        effective_to: d10(o.effective_to), reason: String(o.reason) })) as OutageFact[],
    };
  });

  // Shared rooms already held by other departments' committed timetables in this term.
  const external = await otherDepartmentRoomBookings(store, termId, departmentId);
  // Saved homes take precedence. Missing homes are derived deterministically and saved with a draft.
  const roomAssignments = await store.list('section_room_assignments');
  const classrooms = rooms.filter(r => r.facts.type_code === 'CLASSROOM')
    .sort((a, b) => a.facts.room_code.localeCompare(b.facts.room_code));
  const eligibleClassrooms = new Set(classrooms.map(r => r.facts.id));
  const sectionIds = [...new Set(sessions.filter(s => s.room_type_code === 'CLASSROOM').map(s => s.section_id))].sort((a, b) => a - b);
  const homeRoomBySection: Record<number, number> = {};
  const derivedHomeRooms: Array<{ section_id: number; room_id: number }> = [];
  const savedCounts = new Map(classrooms.map(r => [r.facts.id, 0]));
  for (const sectionId of sectionIds) {
    const assignment = homeRoomAssignmentOnDate(roomAssignments, sectionId, termStart);
    if (!assignment) continue;
    const roomId = Number(assignment.room_id);
    if (!eligibleClassrooms.has(roomId)) {
      const section = sections.get(sectionId);
      const sem = section && semesters.get(Number(section.semester_id));
      throw new HttpError(409, 'HOME_ROOM_INVALID',
        `The saved home room ${roomId} for Division ${section?.section_name ?? sectionId} (Semester ${sem?.semester_no ?? '?'}) is not an active classroom available to this department`);
    }
    homeRoomBySection[sectionId] = roomId;
    savedCounts.set(roomId, (savedCounts.get(roomId) ?? 0) + 1);
  }
  for (const sectionId of sectionIds) {
    if (homeRoomBySection[sectionId] != null || classrooms.length === 0) continue;
    const room = [...classrooms].sort((a, b) =>
      (savedCounts.get(a.facts.id) ?? 0) - (savedCounts.get(b.facts.id) ?? 0) ||
      a.facts.room_code.localeCompare(b.facts.room_code))[0];
    homeRoomBySection[sectionId] = room.facts.id;
    savedCounts.set(room.facts.id, (savedCounts.get(room.facts.id) ?? 0) + 1);
    derivedHomeRooms.push({ section_id: sectionId, room_id: room.facts.id });
  }
  const input: EngineInput = {
    homeRoomBySection,
    sessions, slots, slotsByDay, days: orderedDays, rooms, date: termStart, budget: SEARCH_BUDGET, external, blocked,
    afternoonFrom: afternoonStartFor(timing),
    // Every division uses the same department boundary for a day (Saturday: department start + 4 h 30 min).
    // Divisions with fewer sessions on a day finish earlier; there is no per-division end-time setting.
    dayEnd: (_sectionId: number, day: string) => dayEndFor(timing, day),
  };
  return { input, problems, allocationIssues: [...new Set(allocationIssues)], deptOf, derivedHomeRooms };
}

/** Runs the generator. Refused unless the data is ready (no blockers in the data checks). */
export async function generate(store: Store, actor: PublicUser, termId: number, opts: { save: boolean },
  selectedDepartmentId?: number | null) {
  if (actor.role !== 'COORDINATOR' && actor.role !== 'ADMIN') {
    throw forbidden('Only an administrator or coordinator may generate the timetable');
  }
  const departmentId = actor.role === 'ADMIN' ? selectedDepartmentId : actor.department_id;
  if (departmentId == null) throw new HttpError(403, 'DEPARTMENT_REQUIRED', 'Choose a department before generating the timetable');
  const readinessActor: PublicUser = actor.role === 'ADMIN'
    ? { ...actor, role: 'COORDINATOR', department_id: departmentId }
    : actor;
  const ready = await readinessFor(store, readinessActor, termId);
  // The gate looks at the data only. Rules about an earlier saved version do not stop a new one being made.
  const dataBlockers = ready.summary.blockers.filter(b => !TIMETABLE_RULES.includes(b.rule_id));
  if (dataBlockers.length > 0) {
    throw new HttpError(409, 'NOT_READY', `${dataBlockers.length} blocker(s) must be fixed first`,
      { blockers: dataBlockers.map(b => ({ rule: b.rule_id, messages: b.messages })) });
  }
  const { input, problems, allocationIssues, derivedHomeRooms } = await buildInput(store, termId, Number(departmentId));
  if (allocationIssues.length) {
    throw new HttpError(409, 'NOT_READY', 'Finalized allocations no longer satisfy timetable requirements',
      { blockers: [{ rule: 'ALLOCATION', messages: allocationIssues }] });
  }
  const result = runEngineBest(input, RESTARTS);
  const byKey = new Map(input.sessions.map(s => [s.key, s]));
  const sections = new Map((await store.list('sections')).map(s => [Number(s.id), s]));
  const semesters = new Map((await store.list('semesters')).map(s => [Number(s.id), s]));
  const unplaced = [...problems, ...result.unplaced].map(item => {
    const sectionId = 'section_id' in item ? Number(item.section_id) : byKey.get(item.key)?.section_id;
    const section = sectionId == null ? null : sections.get(sectionId);
    const semester = section ? semesters.get(Number(section.semester_id)) : null;
    return { ...item, section_id: sectionId, division: section
      ? `Division ${section.section_name} (Semester ${semester?.semester_no ?? '?'})`
      : `Section ${sectionId ?? 'unknown'}` };
  });
  // Tidy-up: close idle periods inside each division's day. Each move is checked against the same hard rules as an edit.
  const ctx = await contextFor(store, termId, departmentId);
  ctx.homeRoomBySection = { ...(ctx.homeRoomBySection ?? {}), ...(input.homeRoomBySection ?? {}) };
  const asVSession = (p: { key: string; day: string; start: string; end: string; room_id: number }): VSession => {
    const s = byKey.get(p.key)!;
    return { key: p.key, section_id: s.section_id, batch_id: s.batch_id, subject_id: s.subject_id, subject_code: s.subject_code,
      component: s.component, faculty_id: s.faculty_id, room_id: p.room_id, day_name: p.day, start: p.start, end: p.end,
      strength: s.strength, room_type_code: s.room_type_code ?? null } as VSession;
  };
  const tidied = tidyUp(result.placements.map(asVSession), {
    slotsFor: day => ctx.slotsByDay?.[day] ?? ctx.slots,
    afternoonFrom: afternoonStartFor((await store.get('department_term_scheduling_policies', departmentId)) as any),
    violations: ss => validate(ss, ctx).violations.map(v => `${v.rule}:${v.message}`),
    altRoomsFor: s => {
      const homeRoom = ctx.homeRoomBySection?.[s.section_id];
      const usesHomeRoom = s.room_type_code === 'CLASSROOM' ||
        (s.room_type_code == null && ['THEORY', 'TUTORIAL', 'PROJECT'].includes(s.component));
      if (homeRoom != null && usesHomeRoom) return [homeRoom];
      const type = ctx.rooms.get(s.room_id)?.facts.type_code;
      return [...ctx.rooms.values()].filter(r => r.facts.type_code === type && r.facts.is_active !== false).map(r => Number(r.facts.id));
    },
  });
  const placedNow = new Map(tidied.sessions.map(x => [x.key, x]));
  const sessionsOut = result.placements.map(p => {
    const s = byKey.get(p.key)!;
    const t = placedNow.get(p.key)!;
    return { session_key: p.key, section_id: s.section_id, batch_id: s.batch_id, subject_id: s.subject_id, component: s.component,
      faculty_id: s.faculty_id, day_name: t.day_name, start_time: t.start, end_time: t.end, room_id: t.room_id };
  });
  const summary = { term_id: termId, department_id: departmentId, requested: input.sessions.length + problems.length, placed: sessionsOut.length,
    unplaced, steps_used: result.steps_used, budget_reached: result.budget_reached, quality: result.quality,
    restarts_run: result.restarts_run, best_restart: result.best_restart, sessions: sessionsOut,
    tidy: { moves: tidied.moves.length, idle_before: tidied.idleBefore, idle_after: tidied.idleAfter } };
  if (!opts.save) return { saved: false, ...summary };
  return store.transaction(async StoreTx => {
    const currentAssignments = await StoreTx.list('section_room_assignments');
    const storedTerm = await StoreTx.get('terms', termId);
    const termStart = d10(storedTerm?.start_date)!;
    const termEnd = d10(storedTerm?.end_date) ?? termStart;
    const derivedSections = new Set(derivedHomeRooms.map(home => home.section_id));
    for (const [sectionText, roomId] of Object.entries(input.homeRoomBySection ?? {})) {
      const sectionId = Number(sectionText);
      const current = homeRoomAssignmentOnDate(currentAssignments, sectionId, termStart);
      const matches = current != null && Number(current.room_id) === roomId;
      if ((!derivedSections.has(sectionId) && !matches) ||
        (derivedSections.has(sectionId) && current != null && !matches)) {
        throw new HttpError(409, 'HOME_ROOM_CHANGED',
          `Division ${sections.get(sectionId)?.section_name ?? sectionId} received a different saved home room while generation was running`);
      }
    }
    for (const derived of derivedHomeRooms) {
      const current = homeRoomAssignmentOnDate(currentAssignments, derived.section_id, termStart);
      if (current) {
        if (Number(current.room_id) !== derived.room_id) {
          throw new HttpError(409, 'HOME_ROOM_CHANGED', `Division ${sections.get(derived.section_id)?.section_name ?? derived.section_id} received a different saved home room while generation was running`);
        }
        continue;
      }
      const overlapsTerm = currentAssignments.some(a => Number(a.section_id) === derived.section_id && a.purpose === 'HOME_ROOM' &&
        (!a.effective_to || d10(a.effective_to)! >= termStart) &&
        (!a.effective_from || d10(a.effective_from)! <= termEnd));
      if (overlapsTerm) {
        throw new HttpError(409, 'HOME_ROOM_ASSIGNMENT_CONFLICT',
          `Division ${sections.get(derived.section_id)?.section_name ?? derived.section_id} has a home-room assignment change inside this term; resolve it before saving a generated timetable`);
      }
      const assignment = await StoreTx.insert('section_room_assignments', {
        section_id: derived.section_id, room_id: derived.room_id, purpose: 'HOME_ROOM',
        effective_from: termStart, effective_to: termEnd, reason: 'Automatically assigned during timetable generation',
      });
      await audit(StoreTx, actor.id, 'DIVISION_ROOM_ASSIGNED', 'section_room_assignments', assignment.id, {
        section_id: derived.section_id, room_id: derived.room_id, purpose: 'HOME_ROOM', generated: true,
      });
    }
    const versions = (await StoreTx.list('timetable_versions')).filter(v => Number(v.term_id) === termId && Number(v.dept_id) === departmentId);
    const version = await StoreTx.insert('timetable_versions', { term_id: termId, dept_id: departmentId, version_no: versions.length + 1, status: 'DRAFT',
      created_by: actor.id, steps_used: result.steps_used, budget_reached: result.budget_reached, placed_count: sessionsOut.length,
      unplaced_count: unplaced.length, quality: result.quality });
    for (const s of sessionsOut) {
      await StoreTx.insert('timetable_sessions', { version_id: Number(version.id), term_id: termId, ...s });
    }
    // Validate complete timetable before commit (Phase 4 Req 7: Transaction-safe generation)
    const insertedSessions = (await StoreTx.list('timetable_sessions')).filter(s => Number(s.version_id) === Number(version.id));
    const toValidate: VSession[] = insertedSessions.map(s => ({
      key: String(s.session_key), section_id: Number(s.section_id), batch_id: s.batch_id == null ? null : Number(s.batch_id),
      subject_id: Number(s.subject_id), subject_code: byKey.get(String(s.session_key))?.subject_code ?? '',
      component: String(s.component), faculty_id: Number(s.faculty_id), room_id: Number(s.room_id),
      day_name: String(s.day_name), start: String(s.start_time).slice(0, 5), end: String(s.end_time).slice(0, 5),
      strength: byKey.get(String(s.session_key))?.strength ?? null,
      room_type_code: byKey.get(String(s.session_key))?.room_type_code ?? null
    }));
    const validationCtx = await contextFor(StoreTx, termId, departmentId);
    validationCtx.homeRoomBySection = { ...(validationCtx.homeRoomBySection ?? {}), ...(input.homeRoomBySection ?? {}) };
    const { violations } = validate(toValidate, validationCtx);
    if (violations.length > 0) {
      const violationSummary = violations.map(v => `${v.rule}: ${v.message}`).join('; ');
      throw new HttpError(422, 'VALIDATION_FAILED',
        `Generated timetable violates ${violations.length} constraint(s). ${violationSummary.slice(0, 200)}`);
    }
    await audit(StoreTx, actor.id, 'TIMETABLE_GENERATED', 'timetable_versions', version.id, { placed: sessionsOut.length, unplaced: unplaced.length });
    return { saved: true, version_id: Number(version.id), version_no: Number(version.version_no), ...summary };
  });
}

export async function listVersions(store: Store, actor: PublicUser, termId: number) {
  if (actor.role !== 'ADMIN' && actor.role !== 'COORDINATOR' && actor.role !== 'FACULTY' && actor.role !== 'STUDENT') throw forbidden();
  return (await store.list('timetable_versions')).filter(v => Number(v.term_id) === termId && (!scoped(actor) || v.dept_id == null || Number(v.dept_id) === actor.department_id)).map(v => ({
    id: Number(v.id), version_no: Number(v.version_no), status: v.status, placed_count: Number(v.placed_count),
    unplaced_count: Number(v.unplaced_count), quality: v.quality, budget_reached: !!v.budget_reached, created_at: v.created_at,
    publish_override_reason: v.publish_override_reason ?? null, publish_override_count: v.publish_override_count ?? null,
    publish_override_rules: v.publish_override_rules ?? null }));
}

export async function versionSessions(store: Store, actor: PublicUser, versionId: number) {
  const v = await store.get('timetable_versions', versionId);
  if (!v) throw notFound();
  if (actor.role === 'STUDENT' || actor.role === 'FACULTY') throw forbidden('Drafts are not visible to students or faculty');
  const sections = new Map((await store.list('sections')).map(s => [Number(s.id), s]));
  const rows = (await store.list('timetable_sessions')).filter(s => Number(s.version_id) === versionId);
  const deptOfSection = new Map<number, number | null>();
  const schemes = await store.list('curriculum_schemes');
  const programs = await store.list('programs');
  for (const sec of sections.values()) {
    const sem = await store.get('semesters', Number(sec.semester_id));
    deptOfSection.set(Number(sec.id), sem ? deptOfSemester({ schemes, programs }, Number(sem.scheme_id)) : null);
  }
  return rows.filter(r => !scoped(actor) || deptOfSection.get(Number(r.section_id)) === actor.department_id);
}

/** Fetch timetable version data for Excel export. Applies same authorization as versionSessions. */
export async function getVersionExportData(store: Store, actor: PublicUser, versionId: number) {
  const v = await store.get('timetable_versions', versionId);
  if (!v) throw notFound();
  if (actor.role === 'STUDENT' || actor.role === 'FACULTY') throw forbidden('Drafts are not visible to students or faculty');
  
  // Load all reference data
  const sections = new Map((await store.list('sections')).map(s => [Number(s.id), s]));
  const batches = new Map((await store.list('batches')).map(b => [Number(b.id), b]));
  const faculty = new Map((await store.list('faculty_profiles')).map(f => [Number(f.id), f]));
  const rooms = new Map((await store.list('rooms')).map(r => [Number(r.id), r]));
  const subjects = new Map((await store.list('subjects')).map(s => [Number(s.id), s]));
  const terms = new Map((await store.list('terms')).map(t => [Number(t.id), t]));
  const departments = new Map((await store.list('departments')).map(d => [Number(d.id), d]));
  const schemes = await store.list('curriculum_schemes');
  const programs = await store.list('programs');
  
  // Get sessions for this version
  const rows = (await store.list('timetable_sessions')).filter(s => Number(s.version_id) === versionId);
  
  // Apply department scoping (same as versionSessions)
  const deptOfSection = new Map<number, number | null>();
  for (const sec of sections.values()) {
    const sem = await store.get('semesters', Number(sec.semester_id));
    deptOfSection.set(Number(sec.id), sem ? deptOfSemester({ schemes, programs }, Number(sem.scheme_id)) : null);
  }
  const filteredRows = rows.filter(r => !scoped(actor) || deptOfSection.get(Number(r.section_id)) === actor.department_id);
  
  // Build session export data
  const sessions = filteredRows.map(s => ({
    day_name: String(s.day_name),
    start_time: String(s.start_time).slice(0, 5),
    end_time: String(s.end_time).slice(0, 5),
    subject_code: subjects.get(Number(s.subject_id))?.course_code ?? 'UNKNOWN',
    section_name: sections.get(Number(s.section_id))?.section_name ?? 'UNKNOWN',
    faculty_name: faculty.get(Number(s.faculty_id))?.name ?? 'UNKNOWN',
    room_code: rooms.get(Number(s.room_id))?.room_code ?? 'UNKNOWN',
    component: String(s.component),
    batch_name: s.batch_id == null ? null : (batches.get(Number(s.batch_id))?.batch_name ?? null),
  }));
  
  // Calculate faculty schedule
  const facultyStats = new Map<number, { name: string; sessions: number; hours: number; days: Set<string> }>();
  for (const s of filteredRows) {
    const facultyId = Number(s.faculty_id);
    if (!facultyStats.has(facultyId)) {
      facultyStats.set(facultyId, {
        name: faculty.get(facultyId)?.name ?? 'UNKNOWN',
        sessions: 0,
        hours: 0,
        days: new Set(),
      });
    }
    const stats = facultyStats.get(facultyId)!;
    stats.sessions += 1;
    stats.days.add(String(s.day_name));
    
    // Calculate duration in hours
    const start = String(s.start_time).slice(0, 5);
    const end = String(s.end_time).slice(0, 5);
    const [startHour, startMin] = start.split(':').map(Number);
    const [endHour, endMin] = end.split(':').map(Number);
    const durationHours = ((endHour * 60 + endMin) - (startHour * 60 + startMin)) / 60;
    stats.hours += durationHours;
  }
  
  const faculty_schedule = Array.from(facultyStats.values()).map(f => ({
    faculty_name: f.name,
    total_hours: f.hours,
    sessions_count: f.sessions,
    days: Array.from(f.days).sort(),
  }));
  
  // Get term and department info
  const term = terms.get(Number(v.term_id));
  const dept = departments.get(Number(v.dept_id));
  
  return {
    sessions,
    faculty_schedule,
    term_name: term?.term_name ?? 'Unknown Term',
    department_name: dept?.dept_name ?? 'Unknown Department',
    version_status: String(v.status),
  };
}
