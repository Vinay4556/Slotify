import { Store, Row, StoreTx } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, notFound, forbidden } from '../http/errors.js';
import type { PublicUser } from '../identity/service.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { toMinutes, DAYS, dayEndFor, blockedWindowsFor, DepartmentTimePolicy } from '../academic/timePolicy.js';
import { deptOfSemester } from '../academic/structure.js';
import { validate, VSession, VContext, VRoom, FacultySchedulingRule, Violation, VQuality } from './validate.js';
import type { RoomFacts, AvailabilityFact, OutageFact } from '../rooms/fit.js';
import { otherDepartmentRoomBookings } from './crossDepartment.js';
import { homeRoomAssignmentOnDate } from './homeRooms.js';

const scoped = (u: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(u.role);
const d10 = (v: unknown) => (v == null ? null : String(v).slice(0, 10));
const hm = (v: unknown) => String(v).slice(0, 5);

async function departmentOfSection(store: Store | StoreTx, sectionId: number): Promise<number | null> {
  const section = await store.get('sections', sectionId);
  const semester = section ? await store.get('semesters', Number(section.semester_id)) : null;
  return semester ? deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') }, Number(semester.scheme_id)) : null;
}

/** The department's timing grid and resource data needed by the validator. */
export async function contextFor(store: Store | StoreTx, termId: number, departmentId: number | null = null): Promise<VContext> {
  const term = await store.get('terms', termId);
  if (!term) throw notFound();
  if (departmentId == null) throw new HttpError(409, 'DEPARTMENT_REQUIRED', 'A department is required to validate timetable timing');
  const depPolicy = await store.get('department_term_scheduling_policies', departmentId);
  if (!depPolicy) throw new HttpError(409, 'POLICY_MISSING', `Department ${departmentId} has no time policy`);
  const termStart = d10(term.start_date)!;
  const teaching = depPolicy.working_days as string[];
  const teachingDays = DAYS.filter(d => teaching.includes(d)) as string[];
  const allSlots = (await store.list('time_slots')).filter(s => Number(s.term_id) === termId && s.slot_type === 'TEACHING');
  const deptRows = departmentId == null ? [] : allSlots.filter(s => Number(s.dept_id) === departmentId);
  const slotRows = deptRows;
  const slots = slotRows
    .sort((a, b) => toMinutes(hm(a.start_time)) - toMinutes(hm(b.start_time)))
    .map(s => ({ start: hm(s.start_time), end: hm(s.end_time) }));
  const slotsByDay: Record<string, Array<{ start: string; end: string }>> = {};
  for (const day of teachingDays) {
    slotsByDay[day] = deptRows.filter(s => String(s.day_name) === day).sort((a, b) => toMinutes(hm(a.start_time)) - toMinutes(hm(b.start_time)))
      .map(s => ({ start: hm(s.start_time), end: hm(s.end_time) }));
  }
  const timing = depPolicy as unknown as DepartmentTimePolicy;
  const blocked: Record<string, Array<{ start: string; end: string; label: string }>> = {};
  for (const day of teachingDays) blocked[day] = blockedWindowsFor(timing, day).map(w => ({ start: w.start, end: w.end, label: w.label }));
  const roomTypes = new Map((await store.list('room_types')).map(t => [Number(t.id), t]));
  const roomWindows = await store.list('room_availability');
  const outages = await store.list('room_service_periods');
  const rooms = new Map<number, VRoom>();
  const activeRooms = (await store.list('rooms')).filter(x => x.is_active);
  const hasDepartmentRooms = departmentId != null && activeRooms.some(x => Number(x.owner_dept_id) === departmentId);
  for (const r of activeRooms.filter(x => Number(x.owner_dept_id) === departmentId || (!hasDepartmentRooms && x.owner_dept_id == null))) {
    const t = roomTypes.get(Number(r.room_type_id));
    const facts: RoomFacts = { id: Number(r.id), room_code: String(r.room_code), capacity: r.capacity == null ? null : Number(r.capacity),
      type_code: String(t?.type_code ?? ''), supports_practical: !!t?.supports_practical, practical_approved: !!r.practical_approved,
      is_active: true, owner_dept_id: r.owner_dept_id == null ? null : Number(r.owner_dept_id),
      batch_capacity: r.batch_capacity == null ? null : Number(r.batch_capacity) } as RoomFacts;
    rooms.set(facts.id, {
      facts, batch_capacity: facts.batch_capacity ?? null,
      windows: roomWindows.filter(w => Number(w.room_id) === facts.id && Number(w.term_id) === termId)
        .map(w => ({ day_name: String(w.day_name), start_time: hm(w.start_time), end_time: hm(w.end_time), status: w.status })) as AvailabilityFact[],
      outages: outages.filter(o => Number(o.room_id) === facts.id).map(o => ({ status: String(o.status), effective_from: d10(o.effective_from)!,
        effective_to: d10(o.effective_to), reason: String(o.reason) })) as OutageFact[],
    });
  }
  const facultyRules = new Map<number, FacultySchedulingRule>();
  const engagements = await store.list('faculty_engagements');
  for (const p of await store.list('faculty_profiles')) {
    const id = Number(p.id);
    const eng = engagements.find(e => Number(e.faculty_id) === id) ?? null;
    facultyRules.set(id, { faculty_id: id,
      guest_max_days: eng?.max_teaching_days == null ? null : Number(eng.max_teaching_days),
      morning_until: eng?.morning_until == null ? null : hm(eng.morning_until) });
  }
  const sectionIds = new Set((await store.list('sections'))
    .filter(s => Number(s.term_id) === termId).map(s => Number(s.id)));
  const roomAssignments = await store.list('section_room_assignments');
  const homeRoomBySection: Record<number, number> = {};
  for (const sectionId of sectionIds) {
    const assignment = homeRoomAssignmentOnDate(roomAssignments, sectionId, termStart);
    if (assignment) homeRoomBySection[sectionId] = Number(assignment.room_id);
  }
  return {
    slots, slotsByDay: Object.keys(slotsByDay).length ? slotsByDay : undefined, teachingDays, rooms, facultyRules, date: termStart,
    homeRoomBySection, dayEnd: (_sectionId: number, day: string) => dayEndFor(timing, day),
    blocked,
    externalRoomBookings: await otherDepartmentRoomBookings(store, termId, departmentId),
  };
}

export async function sessionsOf(store: Store | StoreTx, versionId: number): Promise<VSession[]> {
  const subjects = new Map((await store.list('subjects')).map(s => [Number(s.id), s]));
  const sections = new Map((await store.list('sections')).map(s => [Number(s.id), s]));
  const lines = await store.list('curriculum_lines');
  const components = await store.list('subject_components');
  const roomTypes = new Map((await store.list('room_types')).map(t => [Number(t.id), t]));
  return (await store.list('timetable_sessions')).filter(s => Number(s.version_id) === versionId).map(s => {
    const sub = subjects.get(Number(s.subject_id));
    const semesterId = Number(sections.get(Number(s.section_id))?.semester_id);
    const lineIds = new Set(lines.filter(l => Number(l.subject_id) === Number(s.subject_id) && Number(l.semester_id) === semesterId).map(l => Number(l.id)));
    const component = components.find(c => lineIds.has(Number(c.curriculum_line_id)) && String(c.component_type) === String(s.component));
    const roomTypeCode = component?.required_room_type_id == null
      ? (['THEORY', 'TUTORIAL', 'PROJECT'].includes(String(s.component)) ? 'CLASSROOM' : null)
      : String(roomTypes.get(Number(component.required_room_type_id))?.type_code ?? '');
    return { key: String(s.session_key), section_id: Number(s.section_id), batch_id: s.batch_id == null ? null : Number(s.batch_id),
      subject_id: Number(s.subject_id), subject_code: String(sub?.course_code ?? ''), component: String(s.component),
      faculty_id: Number(s.faculty_id), room_id: Number(s.room_id), day_name: String(s.day_name), start: hm(s.start_time), end: hm(s.end_time),
      strength: null, room_type_code: roomTypeCode };
  });
}

/** Strength of each session's audience: the batch's, else the division's. Needed by the room check. */
async function withStrength(store: Store | StoreTx, sessions: VSession[]): Promise<VSession[]> {
  const sections = new Map((await store.list('sections')).map(s => [Number(s.id), s]));
  const batches = new Map((await store.list('batches')).map(b => [Number(b.id), b]));
  return sessions.map(s => ({ ...s, strength: s.batch_id != null ? (batches.get(s.batch_id)?.strength ?? sections.get(s.section_id)?.strength ?? null)
    : (sections.get(s.section_id)?.strength ?? null) }));
}

async function labelOf(store: Store | StoreTx, sessions: VSession[]): Promise<VSession[]> {
  return withStrength(store, sessions);
}

async function requireDraft(store: Store, actor: PublicUser, versionId: number): Promise<Row> {
  const v = await store.get('timetable_versions', versionId);
  if (!v) throw notFound();
  if (scoped(actor)) {
    if (v.dept_id != null) {
      if (Number(v.dept_id) !== actor.department_id) throw notFound();
      return v;
    }
    // An administrator changes only versions of their own department's sessions; the term is shared, so check a session.
    const rows = (await store.list('timetable_sessions')).filter(s => Number(s.version_id) === versionId);
    const sec = rows[0] ? (await store.list('sections')).find(x => Number(x.id) === Number(rows[0].section_id)) : null;
    const semester = sec ? await store.get('semesters', Number(sec.semester_id)) : null;
    const schemes = await store.list('curriculum_schemes');
    const programs = await store.list('programs');
    const dept = semester ? deptOfSemester({ schemes, programs }, Number(semester.scheme_id)) : null;
    if (dept !== actor.department_id && Number(v.dept_id) !== actor.department_id) throw notFound();
  }
  return v;
}

export interface Change {
  op: 'MOVE' | 'REMOVE' | 'ADD';
  session_key?: string;
  day_name?: string; start_time?: string; end_time?: string; room_id?: number; faculty_id?: number;
  section_id?: number; batch_id?: number | null; subject_id?: number; component?: string;
  reason: string;
}

/**
 * Applies one change to a draft version. The change is checked against the hard rules on the whole timetable
 * before it is accepted; if it introduces any violation, it is refused and nothing is saved. An accepted change
 * is saved as a new version (the earlier version is kept), with the change recorded.
 */
export async function editVersion(store: Store, actor: PublicUser, versionId: number, change: Change) {
  if (actor.role !== 'COORDINATOR') throw forbidden('Only the administrator changes a timetable');
  if (!change.reason || change.reason.trim().length < 3) throw new HttpError(422, 'REASON_REQUIRED', 'Give a reason for the change');
  const version = await requireDraft(store, actor, versionId);
  const termId = Number(version.term_id);
  const ctx = await contextFor(store, termId, version!.dept_id == null ? null : Number(version!.dept_id));
  const before = await labelOf(store, await sessionsOf(store, versionId));
  const beforeViolations = validate(before, ctx).violations.map(v => `${v.rule}:${v.message}`);

  let after: VSession[] = before.map(s => ({ ...s }));
  let touched: string[] = [];
  const subjects = new Map((await store.list('subjects')).map(s => [Number(s.id), s]));
  if (change.op === 'REMOVE') {
    if (!after.some(s => s.key === change.session_key)) throw notFound();
    after = after.filter(s => s.key !== change.session_key);
  } else if (change.op === 'MOVE') {
    const idx = after.findIndex(s => s.key === change.session_key);
    if (idx < 0) throw notFound();
    const cur = after[idx];
    const moved: VSession = { ...cur,
      day_name: change.day_name ?? cur.day_name, start: change.start_time ?? cur.start, end: change.end_time ?? cur.end,
      room_id: change.room_id ?? cur.room_id, faculty_id: change.faculty_id ?? cur.faculty_id };
    after[idx] = moved;
    touched = [moved.key];
  } else if (change.op === 'ADD') {
    if (!change.section_id || !change.subject_id || !change.faculty_id || !change.room_id || !change.day_name || !change.start_time || !change.end_time) {
      throw new HttpError(422, 'VALIDATION', 'A new class needs section, subject, teacher, room, day, start and end');
    }
    const key = `manual:${Date.now()}:${after.length}`;
    if (version.dept_id != null && await departmentOfSection(store, Number(change.section_id)) !== Number(version.dept_id)) throw notFound();
    const sub = subjects.get(Number(change.subject_id));
    const added: VSession = { key, section_id: change.section_id, batch_id: change.batch_id ?? null, subject_id: change.subject_id,
      subject_code: String(sub?.course_code ?? ''), component: change.component ?? 'THEORY', faculty_id: change.faculty_id, room_id: change.room_id,
      day_name: change.day_name, start: change.start_time, end: change.end_time, strength: null };
    after.push(added);
    touched = [key];
  } else throw new HttpError(422, 'VALIDATION', 'Unknown change');

  after = await labelOf(store, after);
  const check = validate(after, ctx);
  const newViolations = check.violations.filter(v => !beforeViolations.includes(`${v.rule}:${v.message}`));
  const touchesChange = newViolations.filter(v => v.keys.some(k => touched.includes(k) || change.op === 'REMOVE'));
  if (newViolations.length > 0) {
    throw new HttpError(422, 'BREAKS_RULE', `${newViolations.length} hard rule(s) would be broken by this change`,
      { violations: newViolations.map(v => ({ rule: v.rule, message: v.message })), touches_changed_session: touchesChange.length > 0 });
  }
  return store.transaction(async StoreTx => {
    const versions = (await StoreTx.list('timetable_versions')).filter(v => Number(v.term_id) === termId && Number(v.dept_id) === Number(version.dept_id));
    const removedUnplaced = change.op === 'REMOVE' ? 1 : 0;
    const v2 = await StoreTx.insert('timetable_versions', {
      term_id: termId, dept_id: version.dept_id ?? null, version_no: versions.length + 1, status: 'DRAFT', created_by: actor.id, steps_used: 0, budget_reached: false,
      placed_count: after.length, unplaced_count: Number(version.unplaced_count) + removedUnplaced,
      cancelled_count: Number(version.cancelled_count ?? 0) + removedUnplaced,
      quality: check.quality as unknown as Record<string, unknown>, parent_id: versionId,
      edit_log: [{ op: change.op, session_key: change.session_key ?? touched[0] ?? null, reason: change.reason.trim(), at: new Date().toISOString() }],
    } as Record<string, unknown>);
    const oldRows = (await StoreTx.list('timetable_sessions')).filter(s => Number(s.version_id) === versionId);
    for (const r of oldRows) {
      const s = after.find(x => x.key === String(r.session_key));
      if (!s) continue; // removed
      await StoreTx.insert('timetable_sessions', { version_id: Number(v2.id), term_id: termId, session_key: s.key, section_id: s.section_id,
        batch_id: s.batch_id, subject_id: s.subject_id, component: s.component, faculty_id: s.faculty_id, day_name: s.day_name,
        start_time: s.start, end_time: s.end, room_id: s.room_id });
    }
    for (const s of after.filter(x => !oldRows.some(r => String(r.session_key) === x.key))) {
      await StoreTx.insert('timetable_sessions', { version_id: Number(v2.id), term_id: termId, session_key: s.key, section_id: s.section_id,
        batch_id: s.batch_id, subject_id: s.subject_id, component: s.component, faculty_id: s.faculty_id, day_name: s.day_name,
        start_time: s.start, end_time: s.end, room_id: s.room_id });
    }
    await audit(StoreTx, actor.id, 'TIMETABLE_CHANGED', 'timetable_versions', v2.id, { from: versionId, op: change.op, reason: change.reason.trim() });
    return { version_id: Number(v2.id), version_no: Number(v2.version_no), parent_id: versionId, placed_count: after.length,
      unplaced_count: Number(v2.unplaced_count), quality: check.quality, violations: [] };
  });
}

/** Checks a saved version against the hard rules; returns its violations and quality counts. */
export async function validateVersion(store: Store, actor: PublicUser, versionId: number) {
  await requireDraft(store, actor, versionId);
  const version = await store.get('timetable_versions', versionId);
  const ctx = await contextFor(store, Number(version!.term_id), version!.dept_id == null ? null : Number(version!.dept_id));
  const sessions = await labelOf(store, await sessionsOf(store, versionId));
  const r = validate(sessions, ctx);
  return { version_id: versionId, violations: r.violations, quality: r.quality as VQuality };
}

/** Validates a version snapshot without applying route-level visibility rules; used at publication commit. */
export async function validateVersionSnapshot(store: Store | StoreTx, versionId: number) {
  const version = await store.get('timetable_versions', versionId);
  if (!version) throw notFound();
  const ctx = await contextFor(store, Number(version.term_id), version.dept_id == null ? null : Number(version.dept_id));
  const sessions = await labelOf(store, await sessionsOf(store, versionId));
  return validate(sessions, ctx);
}

/** Compares two versions by session: moved, added, removed, unchanged. */
export async function compareVersions(store: Store, actor: PublicUser, a: number, b: number) {
  await requireDraft(store, actor, a);
  await requireDraft(store, actor, b);
  const A = new Map((await sessionsOf(store, a)).map(s => [s.key, s]));
  const B = new Map((await sessionsOf(store, b)).map(s => [s.key, s]));
  const moved: Array<{ key: string; subject: string; from: string; to: string }> = [];
  const added: Array<{ key: string; subject: string; at: string }> = [];
  const removed: Array<{ key: string; subject: string; at: string }> = [];
  let unchanged = 0;
  for (const [k, s] of B) {
    const old = A.get(k);
    if (!old) added.push({ key: k, subject: s.subject_code, at: `${s.day_name} ${s.start}` });
    else if (old.day_name !== s.day_name || old.start !== s.start || old.room_id !== s.room_id || old.faculty_id !== s.faculty_id) {
      moved.push({ key: k, subject: s.subject_code, from: `${old.day_name} ${old.start} room ${old.room_id} teacher ${old.faculty_id}`,
        to: `${s.day_name} ${s.start} room ${s.room_id} teacher ${s.faculty_id}` });
    } else unchanged++;
  }
  for (const [k, s] of A) if (!B.has(k)) removed.push({ key: k, subject: s.subject_code, at: `${s.day_name} ${s.start}` });
  return { a, b, moved, added, removed, unchanged };
}

export type { Violation };
