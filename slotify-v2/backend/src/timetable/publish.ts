import { Store, Row } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, notFound, forbidden } from '../http/errors.js';
import type { PublicUser } from '../identity/service.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { deptOfSemester } from '../academic/structure.js';
import { validateVersionSnapshot } from './edit.js';
import { otherDepartmentRoomBookings, externalRoomConflicts } from './crossDepartment.js';
import type { StoreTx } from '../index.js';

const PUBLISH_DEPENDENCIES = ['faculty_assignments', 'faculty_service_periods', 'faculty_profiles', 'faculty_engagements',
  'rooms', 'room_types', 'room_availability', 'room_service_periods', 'time_slots',
  'terms', 'department_term_scheduling_policies', 'sections', 'batches', 'semesters',
  'curriculum_schemes', 'programs', 'term_program_semesters', 'curriculum_lines', 'subject_components',
  'course_offerings', 'offering_audiences', 'subjects'];

const scoped = (u: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(u.role);
const d10 = (v: unknown) => (v == null ? null : String(v).slice(0, 10));
const today = () => new Date().toISOString().slice(0, 10);

async function versionOf(store: Store, id: number): Promise<Row> {
  const v = await store.get('timetable_versions', id);
  if (!v) throw notFound();
  return v;
}

/**
 * Refuses a version whose classes sit in a shared room that another department's committed timetable already
 * holds at an overlapping time. Runs inside the transaction, so two departments submitting at once are
 * serialised and only the first keeps the room. The message names the room and time, never the other
 * department's teachers or subjects.
 */
async function assertNoSharedRoomConflict(StoreTx: StoreTx, v: Row): Promise<void> {
  if (v.dept_id == null) return; // historical term-wide versions are not department-scoped
  const bookings = await otherDepartmentRoomBookings(StoreTx, Number(v.term_id), Number(v.dept_id));
  if (bookings.length === 0) return;
  const rooms = new Map((await StoreTx.list('rooms')).map(r => [Number(r.id), String(r.room_code)]));
  const subjects = new Map((await StoreTx.list('subjects')).map(x => [Number(x.id), String(x.course_code)]));
  const mine = (await StoreTx.list('timetable_sessions')).filter(s => Number(s.version_id) === Number(v.id)).map(s => ({
    key: String(s.session_key), room_id: Number(s.room_id), day_name: String(s.day_name),
    start: String(s.start_time).slice(0, 5), end: String(s.end_time).slice(0, 5), subject_code: subjects.get(Number(s.subject_id)),
  }));
  const conflicts = externalRoomConflicts(mine, bookings, id => rooms.get(id) ?? String(id));
  if (conflicts.length) {
    throw new HttpError(409, 'ROOM_CONFLICT_OTHER_DEPARTMENT',
      `${conflicts.length} class(es) use a shared room that another department's timetable already holds; generate again or move them`,
      { conflicts: conflicts.map(c => c.message) });
  }
}

/** Administrator sends a draft for approval. */
// A version with unplaced sessions is incomplete: it cannot be submitted, approved or published.
// Classes the administrator cancelled (with a reason) are deliberate, so they do not block; only sessions the generator could not place do.
function assertComplete(v: any) {
  const n = Number(v.unplaced_count ?? 0) - Number(v.cancelled_count ?? 0);
  if (n > 0) throw new HttpError(409, 'UNPLACED_SESSIONS', `${n} session(s) are not placed. Resolve them, or regenerate, before this timetable can be submitted, approved or published.`);
}

export async function submit(store: Store, actor: PublicUser, id: number) {
  if (actor.role !== 'COORDINATOR') throw forbidden('Only the administrator submits a timetable for approval');
  const v = await versionOf(store, id);
  if (v.dept_id != null && Number(v.dept_id) !== actor.department_id) throw notFound();
  if (v.status !== 'DRAFT') throw new HttpError(409, 'NOT_DRAFT', `This version is ${String(v.status).toLowerCase()}; only a draft can be submitted`);
  assertComplete(v);
  return store.transaction(async StoreTx => {
    const current = await StoreTx.get('timetable_versions', id);
    if (!current || current.status !== 'DRAFT') throw new HttpError(409, 'NOT_DRAFT', 'Only a draft can be submitted');
    await assertNoSharedRoomConflict(StoreTx, current);
    const row = await StoreTx.update('timetable_versions', id, { status: 'SUBMITTED', submitted_by: actor.id, review_remarks: null });
    await audit(StoreTx, actor.id, 'TIMETABLE_SUBMITTED', 'timetable_versions', id, null);
    return row;
  });
}

/** Coordinator approves a submitted version, or returns it to draft with a reason. */
export async function review(store: Store, actor: PublicUser, id: number, decision: 'APPROVE' | 'RETURN', remarks: string | null) {
  if (actor.role !== 'ADMIN') throw forbidden('Only the coordinator approves a timetable');
  const v = await versionOf(store, id);
  if (v.status !== 'SUBMITTED') throw new HttpError(409, 'NOT_SUBMITTED', 'Only a submitted version can be approved or returned');
  if (decision === 'APPROVE') assertComplete(v);
  if (decision === 'RETURN' && (!remarks || remarks.trim().length < 3)) throw new HttpError(422, 'REMARKS_REQUIRED', 'Give a reason when returning a timetable');
  return store.transaction(async StoreTx => {
    if (decision === 'APPROVE') {
      const current = await StoreTx.get('timetable_versions', id);
      if (!current || current.status !== 'SUBMITTED') throw new HttpError(409, 'NOT_SUBMITTED', 'Only a submitted version can be approved or returned');
      await assertNoSharedRoomConflict(StoreTx, current);
    }
    const row = decision === 'APPROVE'
      ? await StoreTx.update('timetable_versions', id, { status: 'APPROVED', approved_by: actor.id, review_remarks: null })
      : await StoreTx.update('timetable_versions', id, { status: 'DRAFT', review_remarks: remarks!.trim() });
    await audit(StoreTx, actor.id, decision === 'APPROVE' ? 'TIMETABLE_APPROVED' : 'TIMETABLE_RETURNED', 'timetable_versions', id, { remarks });
    return row;
  });
}

/**
 * Publishes an approved version from a date (w.e.f.). Earlier published versions stay for the dates before
 * it. Two publications may not start on the same date. Each person affected receives an in-app notification.
 */
export async function publish(store: Store, actor: PublicUser, id: number, effectiveFrom: string, demoOverrideReason?: string) {
  if (actor.role !== 'ADMIN') throw forbidden('Only the coordinator publishes a timetable');
  return store.transaction(async StoreTx => {
    const v = await StoreTx.get('timetable_versions', id);
    if (!v) throw notFound();
    if (v.status !== 'APPROVED') throw new HttpError(409, 'NOT_APPROVED', 'Only an approved version can be published');
    assertComplete(v);
    const term = await StoreTx.get('terms', Number(v.term_id));
    if (!term) throw notFound();
    if (effectiveFrom < d10(term.start_date)! || effectiveFrom > d10(term.end_date)!) {
      throw new HttpError(422, 'OUTSIDE_TERM', 'The effective date must be inside the term');
    }
    const sessionRows = (await StoreTx.list('timetable_sessions')).filter(s => Number(s.version_id) === id);
    const termAssignments = (await StoreTx.list('faculty_assignments')).filter(a => Number(a.term_id) === Number(v.term_id));
    const facultyIds = new Set([...sessionRows.map(s => Number(s.faculty_id)), ...termAssignments.map(a => Number(a.faculty_id))]);
    const sectionIds = new Set(sessionRows.map(s => Number(s.section_id)));
    for (const s of await StoreTx.list('sections')) if (Number(s.term_id) === Number(v.term_id)) sectionIds.add(Number(s.id));
    const sectionsInScope = (await StoreTx.list('sections')).filter(s => sectionIds.has(Number(s.id)));
    const semesterIds = new Set(sectionsInScope.map(s => Number(s.semester_id)));
    for (const link of await StoreTx.list('term_program_semesters')) if (Number(link.term_id) === Number(v.term_id)) semesterIds.add(Number(link.semester_id));
    const semesters = await StoreTx.list('semesters');
    const schemeIds = new Set(semesters.filter(s => semesterIds.has(Number(s.id))).map(s => Number(s.scheme_id)));
    const schemes = await StoreTx.list('curriculum_schemes');
    const programIds = new Set(schemes.filter(s => schemeIds.has(Number(s.id))).map(s => Number(s.program_id)));
    const curriculumLines = (await StoreTx.list('curriculum_lines')).filter(l => semesterIds.has(Number(l.semester_id)));
    const lineIds = new Set(curriculumLines.map(l => Number(l.id)));
    const subjectIds = new Set([...sessionRows.map(s => Number(s.subject_id)), ...curriculumLines.map(l => Number(l.subject_id))]);
    const componentIds = new Set((await StoreTx.list('subject_components')).filter(c => lineIds.has(Number(c.curriculum_line_id))).map(c => Number(c.id)));
    const offerings = (await StoreTx.list('course_offerings')).filter(o => Number(o.term_id) === Number(v.term_id) || componentIds.has(Number(o.component_id)));
    const offeringIds = new Set(offerings.map(o => Number(o.id)));
    const audiences = (await StoreTx.list('offering_audiences')).filter(a => offeringIds.has(Number(a.offering_id)));
    const batchIds = new Set([...sessionRows.map(s => s.batch_id == null ? null : Number(s.batch_id)), ...audiences.map(a => a.batch_id == null ? null : Number(a.batch_id))]
      .filter((x): x is number => x != null));
    const roomIds = new Set(sessionRows.map(s => Number(s.room_id)));
    const rooms = (await StoreTx.list('rooms')).filter(r => roomIds.has(Number(r.id)));
    const roomTypeIds = new Set(rooms.map(r => Number(r.room_type_id)));
    const relevant = (table: string, row: Record<string, any>) => {
      switch (table) {
        case 'terms': return Number(row.id) === Number(v.term_id);
        case 'faculty_assignments': return Number(row.term_id) === Number(v.term_id);
        case 'faculty_service_periods': case 'faculty_profiles': case 'faculty_engagements': return facultyIds.has(Number(row.faculty_id ?? row.id));
        case 'rooms': return roomIds.has(Number(row.id));
        case 'room_types': return roomTypeIds.has(Number(row.id));
        case 'room_availability': return roomIds.has(Number(row.room_id)) && Number(row.term_id) === Number(v.term_id);
        case 'room_service_periods': return roomIds.has(Number(row.room_id));
        case 'time_slots': return Number(row.term_id) === Number(v.term_id) && Number(row.dept_id) === Number(v.dept_id);
        case 'term_program_semesters': return Number(row.term_id) === Number(v.term_id);
        case 'department_term_scheduling_policies': return Number(row.dept_id) === Number(v.dept_id);
        case 'course_offerings': return Number(row.term_id) === Number(v.term_id);
        case 'sections': return sectionIds.has(Number(row.id));
        case 'batches': return batchIds.has(Number(row.id));
        case 'semesters': return semesterIds.has(Number(row.id));
        case 'curriculum_schemes': return schemeIds.has(Number(row.id));
        case 'programs': return programIds.has(Number(row.id));
        case 'curriculum_lines': return semesterIds.has(Number(row.semester_id));
        case 'subject_components': return lineIds.has(Number(row.curriculum_line_id));
        case 'offering_audiences': return offeringIds.has(Number(row.offering_id));
        case 'subjects': return subjectIds.has(Number(row.id));
        default: return false;
      }
    };
    const stale: string[] = [];
    for (const table of PUBLISH_DEPENDENCIES) {
      for (const row of await StoreTx.list(table as never)) {
        if (!relevant(table, row)) continue;
        const changed = String(row.updated_at ?? row.created_at ?? '');
        if (changed > String(v.created_at ?? '')) stale.push(`${table} changed after version ${v.version_no} was created`);
      }
    }
    if (stale.length) throw new HttpError(409, 'STALE_TIMETABLE', 'Underlying academic, allocation, faculty, or room data changed after this version was created',
      { changes: [...new Set(stale)] });
    const checked = await validateVersionSnapshot(StoreTx, id);
    const overrideReason = demoOverrideReason?.trim() || null;
    const isDemoOverridable = (violation: { rule: string; message: string }) =>
      violation.rule === 'H_HOME_ROOM' || (violation.rule === 'H5' && violation.message.includes('ROOM_TYPE'));
    const canOverride = checked.violations.length > 0 && checked.violations.every(isDemoOverridable);
    const overrideRules = [...new Set(checked.violations.map(x => x.rule === 'H5' ? 'H5_ROOM_TYPE' : x.rule))];
    if (checked.violations.length && !(overrideReason && canOverride)) {
      throw new HttpError(409, 'INVALID_TIMETABLE', 'The timetable no longer satisfies hard scheduling rules',
        { violations: checked.violations.map(x => ({ rule: x.rule, message: x.message })) });
    }
    if (overrideReason && !canOverride) {
      throw new HttpError(409, 'OVERRIDE_NOT_REQUIRED', 'A demo override is only available for home-room and room-type violations');
    }
    const others = (await StoreTx.list('timetable_versions')).filter(x => Number(x.term_id) === Number(v.term_id) &&
      Number(x.dept_id ?? 0) === Number(v.dept_id ?? 0) && x.status === 'PUBLISHED');
    if (others.some(x => d10(x.effective_from) === effectiveFrom)) {
      throw new HttpError(409, 'SAME_START', `A timetable already starts on ${effectiveFrom}`);
    }
    const sessions = sessionRows;
    const profiles = await StoreTx.list('faculty_profiles');
    const studentProfiles = await StoreTx.list('student_profiles');
    await StoreTx.update('timetable_versions', id, {
      status: 'PUBLISHED', published_by: actor.id, published_at: new Date().toISOString(), effective_from: effectiveFrom,
      publish_override_reason: overrideReason,
      publish_override_count: overrideReason ? checked.violations.length : null,
      publish_override_rules: overrideReason ? overrideRules : null,
    });
    const notified = new Set<number>();
    const note = async (userId: number | null, message: string) => {
      if (userId == null || notified.has(userId)) return;
      notified.add(userId);
      await StoreTx.insert('notifications', { user_id: userId, kind: 'TIMETABLE_PUBLISHED', message, read: false });
    };
    const msg = `The timetable for the term is published from ${effectiveFrom}. Please check your classes.`;
    for (const s of sessions) {
      const prof = profiles.find(p => Number(p.id) === Number(s.faculty_id));
      if (prof?.user_id) await note(Number(prof.user_id), msg);
    }
    const divisions = new Set(sessions.map(s => Number(s.section_id)));
    for (const sp of studentProfiles) {
      if (sp.section_id != null && divisions.has(Number(sp.section_id)) && sp.user_id) await note(Number(sp.user_id), msg);
    }
    await audit(StoreTx, actor.id, overrideReason ? 'TIMETABLE_PUBLISHED_WITH_DEMO_OVERRIDE' : 'TIMETABLE_PUBLISHED',
      'timetable_versions', id, {
        effective_from: effectiveFrom, notified: notified.size,
        ...(overrideReason ? {
          override_reason: overrideReason,
          overridden_rules: overrideRules,
          violations: checked.violations.map(x => ({ rule: x.rule, message: x.message, keys: x.keys })),
        } : {}),
      });
    return { version_id: id, effective_from: effectiveFrom, notified: notified.size,
      demo_override: overrideReason != null, override_rules: overrideReason ? overrideRules : [],
      override_violation_count: overrideReason ? checked.violations.length : 0 };
  });
}

/** The published timetable that applies on a date, as the person may see it. */
export async function publishedView(store: Store, actor: PublicUser, termId: number, date: string | null) {
  const on = date ?? today();
  const candidates = (await store.list('timetable_versions')).filter(v => Number(v.term_id) === termId && v.status === 'PUBLISHED'
    && d10(v.effective_from)! <= on).sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)));
  if (candidates.length === 0) return { date: on, version_id: null, version_ids: [], sessions: [] };
  const sectionsAll = await store.list('sections');
  const semestersAll = await store.list('semesters');
  const schemesAll = await store.list('curriculum_schemes');
  const programsAll = await store.list('programs');
  const deptBySection = new Map<number, number | null>();
  for (const section of sectionsAll.filter(x => Number(x.term_id) === termId)) {
    const sem = semestersAll.find(x => Number(x.id) === Number(section.semester_id));
    deptBySection.set(Number(section.id), sem ? deptOfSemester({ schemes: schemesAll, programs: programsAll }, Number(sem.scheme_id)) : null);
  }
  const departmentIds = [...new Set([...deptBySection.values()].filter((x): x is number => x != null))];
  const selectedVersions: Row[] = [];
  for (const departmentId of departmentIds) {
    if (scoped(actor) && departmentId !== actor.department_id) continue;
    selectedVersions.push(candidates.find(v => Number(v.dept_id) === departmentId) ?? candidates.find(v => v.dept_id == null)!);
  }
  if (selectedVersions.length === 0 && !scoped(actor)) selectedVersions.push(candidates.find(v => v.dept_id == null) ?? candidates[0]);
  const selected = selectedVersions.filter(Boolean);
  const versionIds = new Set(selected.map(v => Number(v.id)));
  const sessions = (await store.list('timetable_sessions')).filter(s => versionIds.has(Number(s.version_id)));
  const v = selected[0] ?? candidates[0];
  const subjects = new Map((await store.list('subjects')).map(s => [Number(s.id), s]));
  const rooms = new Map((await store.list('rooms')).map(r => [Number(r.id), r]));
  const profiles = new Map((await store.list('faculty_profiles')).map(p => [Number(p.id), p]));
  const sections = new Map((await store.list('sections')).map(s => [Number(s.id), s]));
  const semesters = new Map((await store.list('semesters')).map(s => [Number(s.id), s]));
  const batches = new Map((await store.list('batches')).map(b => [Number(b.id), b]));
  let visible = sessions;
  if (actor.role === 'FACULTY') {
    const me = (await store.list('faculty_profiles')).find(p => Number(p.user_id) === actor.id);
    visible = sessions.filter(s => me && Number(s.faculty_id) === Number(me.id));
  } else if (actor.role === 'STUDENT') {
    const me = (await store.list('student_profiles')).find(p => Number(p.user_id) === actor.id);
    visible = sessions.filter(s => me && Number(s.section_id) === Number(me.section_id ?? -1));
  } else if (scoped(actor)) {
    visible = [];
    for (const s of sessions) {
      if (deptBySection.get(Number(s.section_id)) === actor.department_id) visible.push(s);
    }
  }
  return {
    date: on, version_id: Number(v.id), version_ids: selected.map(x => Number(x.id)), version_no: Number(v.version_no), effective_from: d10(v.effective_from),
    publication_override: v.publish_override_reason ? {
      kind: 'DEMO', rules: Array.isArray(v.publish_override_rules) ? v.publish_override_rules : [],
      reason: String(v.publish_override_reason), violation_count: Number(v.publish_override_count ?? 0),
    } : null,
    sessions: visible.map(s => ({
      version_id: Number(s.version_id),
      session_key: String(s.session_key),
      section_id: Number(s.section_id),
      day_name: s.day_name, start_time: String(s.start_time).slice(0, 5), end_time: String(s.end_time).slice(0, 5),
      subject_code: String(subjects.get(Number(s.subject_id))?.course_code ?? ''),
      subject_name: String(subjects.get(Number(s.subject_id))?.course_name ?? ''),
      component: s.component,
      teacher: profiles.get(Number(s.faculty_id))?.name ?? '',
      room: rooms.get(Number(s.room_id))?.room_code ?? '',
      division: sections.get(Number(s.section_id))?.section_name ?? '',
      semester_no: semesters.get(Number(sections.get(Number(s.section_id))?.semester_id))?.semester_no ?? null,
      batch: s.batch_id == null ? null : batches.get(Number(s.batch_id))?.batch_name ?? null,
    })).sort((a, b) => a.day_name.localeCompare(b.day_name) || a.start_time.localeCompare(b.start_time)),
  };
}

export async function myNotifications(store: Store, actor: PublicUser) {
  return (await store.list('notifications')).filter(n => Number(n.user_id) === actor.id)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).map(n => ({ id: Number(n.id), kind: n.kind, message: n.message, read: !!n.read, created_at: n.created_at }));
}
