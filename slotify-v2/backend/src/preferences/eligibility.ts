/**
 * Faculty-subject eligibility (current teaching capability approved by the coordinator).
 *
 *  - A faculty member's form selection creates a PENDING row. Only the coordinator's approval makes it APPROVED,
 *    and only APPROVED rows let the allocator assign that subject in that term (allocation cycle).
 *  - Future-interest subjects are stored on the submission only. They never create eligibility. The coordinator may
 *    independently approve one as current eligibility, with a reason (source COORDINATOR_FROM_FUTURE_INTEREST).
 *  - Rows use stable ids (faculty, subject, semester, term, department), never names.
 *  - Department isolation is enforced here, in the backend, for every read and write.
 *
 * Backward compatibility: terms decided before this form existed have no eligibility rows. For a faculty member
 * with no eligibility rows in a term, coordinator-ACCEPTED legacy preference rows count as approved eligibility
 * (that acceptance was the coordinator's decision for that subject and semester). As soon as the faculty member has
 * any eligibility row in the term, only the rows decide.
 */
import { Store, Row, StoreTx } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, notFound, forbidden } from '../http/errors.js';
import type { PublicUser } from '../identity/service.js';
import { termOptions } from './service.js';

type Reader = Pick<Store, 'list' | 'get'> | Pick<StoreTx, 'list' | 'get'>;

export const MAX_SUBJECTS_PER_FACULTY = 3;

export type EligibilityStatus = 'APPROVED' | 'PENDING' | 'REJECTED' | 'WITHDRAWN' | 'NOT_SELECTED';
export type FormState = 'NOT_SUBMITTED' | 'DRAFT' | 'SUBMITTED' | 'RETURNED' | 'REVIEWED' | 'LEGACY_ACCEPTED';

const key = (facultyId: number, subjectId: number, semesterId: number) => `${facultyId}:${subjectId}:${semesterId}`;

export interface EligibilityIndex {
  status(facultyId: number, subjectId: number, semesterId: number): EligibilityStatus;
  /** Soft preference: 1 for a subject the faculty member marked as preferred (or a legacy rank); null otherwise. */
  preferenceRank(facultyId: number, subjectId: number, semesterId: number): number | null;
  formState(facultyId: number): FormState;
  approved(facultyId: number): Array<{ subject_id: number; semester_id: number; source: string }>;
  /** True when any approved eligibility exists for the faculty member in this term. */
  hasApproved(facultyId: number): boolean;
}

function latestSubmission(rows: Row[], facultyId: number, termId: number): Row | null {
  return rows.filter(r => Number(r.faculty_id) === facultyId && Number(r.term_id) === termId)
    .sort((a, b) => Number(b.revision) - Number(a.revision) || Number(b.id) - Number(a.id))[0] ?? null;
}

/** Reads the whole term once and answers eligibility questions for every faculty member. */
export async function loadEligibility(reader: Reader, termId: number): Promise<EligibilityIndex> {
  const [rows, submissions, legacy] = await Promise.all([
    reader.list('faculty_subject_eligibility'), reader.list('faculty_preference_submissions'), reader.list('faculty_preferences'),
  ]);
  const termRows = rows.filter(r => Number(r.term_id) === termId);
  const byKey = new Map(termRows.map(r => [key(Number(r.faculty_id), Number(r.subject_id), Number(r.semester_id)), r]));
  const withRows = new Set(termRows.map(r => Number(r.faculty_id)));
  const legacyAccepted = new Map<string, number>();
  for (const p of legacy.filter(x => Number(x.term_id) === termId && x.status === 'ACCEPTED')) {
    if (withRows.has(Number(p.faculty_id))) continue;
    legacyAccepted.set(key(Number(p.faculty_id), Number(p.subject_id), Number(p.semester_id)), Number(p.rank));
  }
  const legacyFaculty = new Set([...legacyAccepted.keys()].map(k => Number(k.split(':')[0])));
  const termSubmissions = submissions.filter(s => Number(s.term_id) === termId);
  const preferred = new Map<string, number>();
  for (const s of termSubmissions) {
    const latest = latestSubmission(termSubmissions, Number(s.faculty_id), termId);
    if (!latest || latest.id !== s.id) continue;
    for (const p of (s.picks ?? []) as Array<{ rank: number; subject_id: number; semester_id: number; preferred?: boolean }>) {
      if (s.form_version === 2) { if (p.preferred) preferred.set(key(Number(s.faculty_id), p.subject_id, p.semester_id), 1); }
      else preferred.set(key(Number(s.faculty_id), p.subject_id, p.semester_id), Number(p.rank));
    }
  }
  return {
    status(f, s, sem) {
      const row = byKey.get(key(f, s, sem));
      if (row) return row.status as EligibilityStatus;
      if (legacyAccepted.has(key(f, s, sem))) return 'APPROVED';
      return 'NOT_SELECTED';
    },
    preferenceRank(f, s, sem) {
      return preferred.get(key(f, s, sem)) ?? legacyAccepted.get(key(f, s, sem)) ?? null;
    },
    formState(f) {
      const latest = latestSubmission(termSubmissions, f, termId);
      if (!latest) return legacyFaculty.has(f) ? 'LEGACY_ACCEPTED' : 'NOT_SUBMITTED';
      if (latest.status === 'ACCEPTED') return 'REVIEWED';
      return latest.status as FormState;
    },
    approved(f) {
      const out = termRows.filter(r => Number(r.faculty_id) === f && r.status === 'APPROVED')
        .map(r => ({ subject_id: Number(r.subject_id), semester_id: Number(r.semester_id), source: String(r.source) }));
      for (const k of legacyAccepted.keys()) {
        const [ff, s, sem] = k.split(':').map(Number);
        if (ff === f) out.push({ subject_id: s, semester_id: sem, source: 'LEGACY_ACCEPTED_PREFERENCE' });
      }
      return out;
    },
    hasApproved(f) {
      return termRows.some(r => Number(r.faculty_id) === f && r.status === 'APPROVED') || legacyFaculty.has(f);
    },
  };
}

/** Human explanation used in allocation reports and manual assignment errors. */
export function eligibilityReason(index: EligibilityIndex, facultyId: number, subjectId: number, semesterId: number): string | null {
  const st = index.status(facultyId, subjectId, semesterId);
  if (st === 'APPROVED') return null;
  const form = index.formState(facultyId);
  if (form === 'NOT_SUBMITTED' || form === 'DRAFT') return 'Subject information form not submitted (pending)';
  if (form === 'RETURNED') return 'Subject information form returned for correction (pending)';
  if (st === 'PENDING') return 'Selection is waiting for coordinator approval';
  if (st === 'REJECTED') return 'Coordinator did not approve this subject';
  if (st === 'WITHDRAWN') return 'Faculty member withdrew this subject';
  return 'No approved eligibility for this subject';
}

/** Live (non-superseded) assignments in the term for this faculty member and subject/semester. */
async function liveAssignmentsFor(reader: Reader, termId: number, facultyId: number, subjectId: number, semesterId: number): Promise<Row[]> {
  const assignments = (await reader.list('faculty_assignments')).filter(a => Number(a.term_id) === termId &&
    Number(a.faculty_id) === facultyId && a.status !== 'SUPERSEDED');
  if (!assignments.length) return [];
  const audiences = new Map((await reader.list('offering_audiences')).map(a => [Number(a.id), a]));
  const offerings = new Map((await reader.list('course_offerings')).map(o => [Number(o.id), o]));
  const components = new Map((await reader.list('subject_components')).map(c => [Number(c.id), c]));
  const lines = new Map((await reader.list('curriculum_lines')).map(l => [Number(l.id), l]));
  return assignments.filter(a => {
    const aud = audiences.get(Number(a.audience_id));
    const off = aud ? offerings.get(Number(aud.offering_id)) : null;
    const comp = off ? components.get(Number(off.component_id)) : null;
    const line = comp ? lines.get(Number(comp.curriculum_line_id)) : null;
    return !!line && Number(line.subject_id) === subjectId && Number(line.semester_id) === semesterId;
  });
}

/**
 * Keeps eligibility rows in step with a submitted form. Selected subjects become PENDING unless already APPROVED
 * (an approval is not lost by resubmitting). A subject the faculty member removed is WITHDRAWN, except when it
 * still backs a live assignment: then it stays APPROVED so existing assignments and timetables remain safe, and the
 * coordinator is told in the remarks.
 */
export async function syncFormEligibility(StoreTx: StoreTx, input: { termId: number; deptId: number; facultyId: number; submission: Row;
  current: Array<{ subject_id: number; semester_id: number }>; actorId: number }) {
  const rows = (await StoreTx.list('faculty_subject_eligibility')).filter(r => Number(r.term_id) === input.termId &&
    Number(r.faculty_id) === input.facultyId && r.source === 'FACULTY_FORM');
  const selected = new Set(input.current.map(c => `${c.subject_id}:${c.semester_id}`));
  for (const c of input.current) {
    const row = rows.find(r => Number(r.subject_id) === c.subject_id && Number(r.semester_id) === c.semester_id);
    const ref = { submission_id: Number(input.submission.id), submission_revision: Number(input.submission.revision) };
    if (!row) {
      await StoreTx.insert('faculty_subject_eligibility', { term_id: input.termId, dept_id: input.deptId, faculty_id: input.facultyId,
        subject_id: c.subject_id, semester_id: c.semester_id, status: 'PENDING', source: 'FACULTY_FORM', ...ref,
        reviewed_by: null, reviewed_at: null, remarks: null });
    } else if (row.status === 'APPROVED') {
      await StoreTx.update('faculty_subject_eligibility', row.id, ref);
    } else {
      await StoreTx.update('faculty_subject_eligibility', row.id, { ...ref, status: 'PENDING', reviewed_by: null, reviewed_at: null, remarks: null });
    }
  }
  for (const row of rows.filter(r => !selected.has(`${Number(r.subject_id)}:${Number(r.semester_id)}`) && r.status !== 'WITHDRAWN')) {
    const inUse = row.status === 'APPROVED' &&
      (await liveAssignmentsFor(StoreTx, input.termId, input.facultyId, Number(row.subject_id), Number(row.semester_id))).length > 0;
    if (inUse) {
      await StoreTx.update('faculty_subject_eligibility', row.id, {
        remarks: `Kept approved: the faculty member removed it at revision ${input.submission.revision}, but it backs an existing assignment` });
    } else {
      await StoreTx.update('faculty_subject_eligibility', row.id, { status: 'WITHDRAWN', submission_id: Number(input.submission.id),
        submission_revision: Number(input.submission.revision) });
    }
  }
  await audit(StoreTx, input.actorId, 'ELIGIBILITY_SYNCED_FROM_FORM', 'faculty_preference_submissions', input.submission.id,
    { term_id: input.termId, faculty_id: input.facultyId, selected: input.current.length });
}

/** Approves every pending selection of the faculty member's current submission (the "approve all" review action). */
export async function approveAllPending(StoreTx: StoreTx, termId: number, facultyId: number, actorId: number, now: string): Promise<number> {
  const pending = (await StoreTx.list('faculty_subject_eligibility')).filter(r => Number(r.term_id) === termId &&
    Number(r.faculty_id) === facultyId && r.status === 'PENDING');
  for (const row of pending) {
    await StoreTx.update('faculty_subject_eligibility', row.id, { status: 'APPROVED', reviewed_by: actorId, reviewed_at: now });
  }
  return pending.length;
}

function assertReviewer(actor: PublicUser) {
  if (actor.role !== 'ADMIN' && actor.role !== 'COORDINATOR') throw forbidden('Only the coordinator or administrator reviews faculty subjects');
  if (actor.role === 'COORDINATOR' && actor.department_id == null) throw forbidden('Administrator account must be assigned to a department');
}

async function profileInScope(reader: Reader, actor: PublicUser, facultyId: number): Promise<Row> {
  const profile = await reader.get('faculty_profiles', facultyId);
  if (!profile || (actor.role === 'COORDINATOR' && Number(profile.dept_id) !== actor.department_id)) throw notFound();
  return profile;
}

export interface Decision { subject_id: number; semester_id: number; decision: 'APPROVE' | 'REJECT'; remarks?: string | null }

/**
 * Coordinator decisions on individual selections. Approving makes the subject eligible for allocation; rejecting
 * (with a reason) removes it. Rejecting an approved subject that backs a live assignment is refused, so existing
 * assignments are never left without their basis. When nothing is pending any more, the form is marked reviewed.
 */
export async function decide(store: Store, actor: PublicUser, termId: number, facultyId: number, decisions: Decision[]) {
  assertReviewer(actor);
  if (!decisions.length) throw new HttpError(422, 'VALIDATION', 'Give at least one decision');
  if (new Set(decisions.map(d => `${d.subject_id}:${d.semester_id}`)).size !== decisions.length)
    throw new HttpError(422, 'VALIDATION', 'Each subject can be decided once per request');
  for (const d of decisions) if (d.decision === 'REJECT' && (!d.remarks || d.remarks.trim().length < 3))
    throw new HttpError(422, 'REMARKS_REQUIRED', 'Give a reason when removing a selected subject');
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  return store.transaction(async StoreTx => {
    await profileInScope(StoreTx, actor, facultyId);
    const submission = latestSubmission(await StoreTx.list('faculty_preference_submissions'), facultyId, termId);
    if (!submission || (submission.status !== 'SUBMITTED' && submission.status !== 'ACCEPTED'))
      throw new HttpError(409, 'NOT_PENDING', 'Only a submitted form can be reviewed');
    const rows = (await StoreTx.list('faculty_subject_eligibility')).filter(r => Number(r.term_id) === termId && Number(r.faculty_id) === facultyId);
    const now = new Date().toISOString();
    const results: Array<{ subject_id: number; semester_id: number; status: string }> = [];
    for (const d of decisions) {
      const row = rows.find(r => Number(r.subject_id) === d.subject_id && Number(r.semester_id) === d.semester_id);
      if (!row || row.status === 'WITHDRAWN') throw new HttpError(422, 'NOT_SELECTED', 'That subject is not among the faculty member\'s current selections');
      if (d.decision === 'APPROVE') {
        if (row.status !== 'APPROVED') await StoreTx.update('faculty_subject_eligibility', row.id, {
          status: 'APPROVED', reviewed_by: actor.id, reviewed_at: now, remarks: d.remarks?.trim() || null });
        results.push({ subject_id: d.subject_id, semester_id: d.semester_id, status: 'APPROVED' });
      } else {
        if (row.status === 'APPROVED' && (await liveAssignmentsFor(StoreTx, termId, facultyId, d.subject_id, d.semester_id)).length)
          throw new HttpError(409, 'ELIGIBILITY_IN_USE', 'This subject is already assigned to the faculty member; remove or replace that assignment first');
        await StoreTx.update('faculty_subject_eligibility', row.id, { status: 'REJECTED', reviewed_by: actor.id, reviewed_at: now, remarks: d.remarks!.trim() });
        results.push({ subject_id: d.subject_id, semester_id: d.semester_id, status: 'REJECTED' });
      }
      await audit(StoreTx, actor.id, d.decision === 'APPROVE' ? 'ELIGIBILITY_APPROVED' : 'ELIGIBILITY_REJECTED', 'faculty_subject_eligibility', row.id,
        { term_id: termId, faculty_id: facultyId, subject_id: d.subject_id, semester_id: d.semester_id, remarks: d.remarks ?? null });
    }
    const stillPending = (await StoreTx.list('faculty_subject_eligibility')).some(r => Number(r.term_id) === termId &&
      Number(r.faculty_id) === facultyId && r.status === 'PENDING');
    let formStatus = String(submission.status);
    if (!stillPending && submission.status === 'SUBMITTED') {
      await StoreTx.update('faculty_preference_submissions', submission.id, { status: 'ACCEPTED', reviewed_at: now, reviewed_by: actor.id, feedback: null });
      formStatus = 'ACCEPTED';
      await audit(StoreTx, actor.id, 'SUBJECT_FORM_REVIEWED', 'faculty_preference_submissions', submission.id, { term_id: termId, faculty_id: facultyId });
    }
    return { faculty_id: facultyId, decisions: results, form_status: formStatus, pending_remaining: stillPending };
  });
}

/** The coordinator independently approves a future-interest subject as current eligibility (explicit, with a reason). */
export async function approveFutureInterest(store: Store, actor: PublicUser, termId: number, input: {
  faculty_id: number; subject_id: number; semester_id: number; remarks: string;
}) {
  assertReviewer(actor);
  if (!input.remarks || input.remarks.trim().length < 3) throw new HttpError(422, 'REMARKS_REQUIRED', 'Give a reason for approving a future-interest subject now');
  return store.transaction(async StoreTx => {
    const profile = await profileInScope(StoreTx, actor, input.faculty_id);
    const submission = latestSubmission(await StoreTx.list('faculty_preference_submissions'), input.faculty_id, termId);
    const future = (submission?.future_picks ?? []) as Array<{ subject_id: number; semester_id: number }>;
    if (!submission || submission.status === 'DRAFT' || !future.some(f => f.subject_id === input.subject_id && f.semester_id === input.semester_id))
      throw new HttpError(422, 'NOT_FUTURE_INTEREST', 'That subject is not in the faculty member\'s submitted future interests');
    const existing = (await StoreTx.list('faculty_subject_eligibility')).find(r => Number(r.term_id) === termId &&
      Number(r.faculty_id) === input.faculty_id && Number(r.subject_id) === input.subject_id && Number(r.semester_id) === input.semester_id);
    const now = new Date().toISOString();
    const row = existing
      ? await StoreTx.update('faculty_subject_eligibility', existing.id, { status: 'APPROVED', source: 'COORDINATOR_FROM_FUTURE_INTEREST',
        reviewed_by: actor.id, reviewed_at: now, remarks: input.remarks.trim() })
      : await StoreTx.insert('faculty_subject_eligibility', { term_id: termId, dept_id: Number(profile.dept_id), faculty_id: input.faculty_id,
        subject_id: input.subject_id, semester_id: input.semester_id, status: 'APPROVED', source: 'COORDINATOR_FROM_FUTURE_INTEREST',
        submission_id: Number(submission.id), submission_revision: Number(submission.revision), reviewed_by: actor.id, reviewed_at: now,
        remarks: input.remarks.trim() });
    await audit(StoreTx, actor.id, 'ELIGIBILITY_APPROVED_FROM_FUTURE_INTEREST', 'faculty_subject_eligibility', row.id,
      { term_id: termId, faculty_id: input.faculty_id, subject_id: input.subject_id, semester_id: input.semester_id, remarks: input.remarks.trim() });
    return row;
  });
}

// ---------- Submission period ----------

function deptFor(actor: PublicUser, departmentId?: number | null): number {
  if (actor.role === 'ADMIN') {
    if (departmentId == null) throw new HttpError(422, 'DEPARTMENT_REQUIRED', 'department_id is required');
    return departmentId;
  }
  if (actor.department_id == null) throw forbidden('Your account has no department');
  if (departmentId != null && departmentId !== actor.department_id) throw notFound();
  return actor.department_id;
}

export async function getFormPeriod(store: Reader, termId: number, deptId: number): Promise<Row | null> {
  return (await store.list('faculty_form_periods')).filter(p => Number(p.term_id) === termId && Number(p.dept_id) === deptId)
    .sort((a, b) => Number(b.id) - Number(a.id))[0] ?? null;
}

export async function readFormPeriod(store: Store, actor: PublicUser, termId: number, departmentId?: number | null) {
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const deptId = deptFor(actor, departmentId);
  const row = await getFormPeriod(store, termId, deptId);
  return { term_id: termId, department_id: deptId, status: row ? String(row.status) : 'NOT_OPENED', opened_at: row?.opened_at ?? null,
    closed_at: row?.closed_at ?? null, note: row?.note ?? null };
}

/** The coordinator opens or closes the submission period for their department. */
export async function setFormPeriod(store: Store, actor: PublicUser, termId: number, input: { status: 'OPEN' | 'CLOSED'; department_id?: number | null; note?: string | null }) {
  assertReviewer(actor);
  const deptId = deptFor(actor, input.department_id);
  if (!(await store.get('departments', deptId))) throw notFound();
  return store.transaction(async StoreTx => {
    if (!(await StoreTx.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
    const current = await getFormPeriod(StoreTx, termId, deptId);
    const now = new Date().toISOString();
    const patch = input.status === 'OPEN'
      ? { status: 'OPEN', opened_by: actor.id, opened_at: now, closed_by: null, closed_at: null, note: input.note ?? null }
      : { status: 'CLOSED', closed_by: actor.id, closed_at: now, ...(input.note !== undefined ? { note: input.note } : {}) };
    const blank: Record<string, unknown> = { term_id: termId, dept_id: deptId, opened_by: null, opened_at: null, closed_by: null, closed_at: null, note: null };
    const row = current
      ? await StoreTx.update('faculty_form_periods', current.id, patch)
      : await StoreTx.insert('faculty_form_periods', Object.assign(blank, patch));
    await audit(StoreTx, actor.id, input.status === 'OPEN' ? 'SUBJECT_FORM_PERIOD_OPENED' : 'SUBJECT_FORM_PERIOD_CLOSED', 'faculty_form_periods', row.id,
      { term_id: termId, dept_id: deptId });
    if (input.status === 'OPEN') {
      // Tell every active faculty member of the department that the form is waiting for them.
      for (const p of (await StoreTx.list('faculty_profiles')).filter(x => Number(x.dept_id) === deptId && x.is_active && x.user_id != null)) {
        await StoreTx.insert('notifications', { user_id: Number(p.user_id), kind: 'SUBJECT_FORM_OPEN',
          message: 'The faculty subject information form is open. Select the subjects you can teach this term.', read: false });
      }
    }
    return { term_id: termId, department_id: deptId, status: row.status };
  });
}

// ---------- Coordinator overview ----------

/**
 * Who is pending, who is approved, which subjects lack approved faculty, and each faculty member's selections.
 * Always limited to the reviewer's department (an administrator may name one).
 */
export async function eligibilityOverview(store: Store, actor: PublicUser, termId: number, departmentId?: number | null) {
  assertReviewer(actor);
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const deptId = deptFor(actor, departmentId);
  const [profiles, users, submissions, rows, semesters, subjects] = await Promise.all([
    store.list('faculty_profiles'), store.list('users'), store.list('faculty_preference_submissions'),
    store.list('faculty_subject_eligibility'), store.list('semesters'), store.list('subjects'),
  ]);
  const index = await loadEligibility(store, termId);
  const options = await termOptions(store, termId, deptId);
  const optionOf = (s: number, sem: number) => options.find(o => o.subject_id === s && o.semester_id === sem);
  const semNo = (id: number) => Number(semesters.find(x => Number(x.id) === id)?.semester_no ?? 0) || null;
  const subjectLabel = (s: number, sem: number) => {
    const o = optionOf(s, sem);
    const sub = subjects.find(x => Number(x.id) === s);
    return { course_code: String(o?.course_code ?? sub?.course_code ?? ''), course_name: String(o?.course_name ?? sub?.course_name ?? ''), semester_no: semNo(sem) };
  };
  const deptFaculty = profiles.filter(p => Number(p.dept_id) === deptId).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const termRows = rows.filter(r => Number(r.term_id) === termId && Number(r.dept_id) === deptId);
  const faculty = deptFaculty.map(p => {
    const fid = Number(p.id);
    const latest = latestSubmission(submissions.filter(s => Number(s.term_id) === termId), fid, termId);
    const mine = termRows.filter(r => Number(r.faculty_id) === fid);
    const picks = ((latest?.picks ?? []) as Array<{ subject_id: number; semester_id: number; preferred?: boolean }>);
    const current = (latest?.status === 'DRAFT' ? [] : picks).map(c => {
      const row = mine.find(r => Number(r.subject_id) === c.subject_id && Number(r.semester_id) === c.semester_id);
      return { subject_id: c.subject_id, semester_id: c.semester_id, ...subjectLabel(c.subject_id, c.semester_id), preferred: !!c.preferred,
        status: (row?.status ?? index.status(fid, c.subject_id, c.semester_id)) as EligibilityStatus,
        remarks: row?.remarks ?? null, reviewed_at: row?.reviewed_at ?? null };
    });
    const extraApproved = index.approved(fid).filter(a => !current.some(c => c.subject_id === a.subject_id && c.semester_id === a.semester_id))
      .map(a => ({ subject_id: a.subject_id, semester_id: a.semester_id, ...subjectLabel(a.subject_id, a.semester_id), preferred: false,
        status: 'APPROVED' as EligibilityStatus, source: a.source,
        remarks: mine.find(r => Number(r.subject_id) === a.subject_id && Number(r.semester_id) === a.semester_id)?.remarks ?? null, reviewed_at: null }));
    const future = (latest?.status === 'DRAFT' ? [] : ((latest?.future_picks ?? []) as Array<{ subject_id: number; semester_id: number }>)).map(f => ({
      subject_id: f.subject_id, semester_id: f.semester_id, ...subjectLabel(f.subject_id, f.semester_id),
      approved_as_current: index.status(fid, f.subject_id, f.semester_id) === 'APPROVED',
    }));
    const all = [...current, ...extraApproved];
    const user = p.user_id == null ? null : users.find(u => Number(u.id) === Number(p.user_id));
    return {
      faculty_id: fid, name: String(p.name ?? user?.display_name ?? 'Faculty'), staff_code: p.staff_code ?? null,
      teaching_role: p.teaching_role ?? null, is_active: !!p.is_active, has_login: p.user_id != null,
      form_state: index.formState(fid), submission_status: latest?.status ?? null, revision: latest ? Number(latest.revision) : null,
      submitted_at: latest?.submitted_at ?? null, reviewed_at: latest?.reviewed_at ?? null, feedback: latest?.feedback ?? null,
      confirmed: latest?.confirmed_capability ?? null,
      current: all, future,
      approved_count: all.filter(c => c.status === 'APPROVED').length,
      pending_count: all.filter(c => c.status === 'PENDING').length,
    };
  });
  const subjectsOut = options.map(o => {
    const approved = faculty.filter(f => f.current.some(c => c.subject_id === o.subject_id && c.semester_id === o.semester_id && c.status === 'APPROVED'));
    const pending = faculty.filter(f => f.current.some(c => c.subject_id === o.subject_id && c.semester_id === o.semester_id && c.status === 'PENDING'));
    return { ...o, approved_faculty: approved.map(f => ({ faculty_id: f.faculty_id, name: f.name })), approved_count: approved.length,
      pending_count: pending.length,
      status: approved.length > 0 ? 'OK' : pending.length > 0 ? 'PENDING_ONLY' : 'NONE' };
  });
  const count = (s: FormState) => faculty.filter(f => f.form_state === s).length;
  return {
    term_id: termId, department_id: deptId, form_period: await readFormPeriod(store, actor, termId, deptId),
    counts: { faculty: faculty.length, not_submitted: count('NOT_SUBMITTED') + count('DRAFT'), pending_review: count('SUBMITTED'),
      returned: count('RETURNED'), reviewed: count('REVIEWED') + count('LEGACY_ACCEPTED'),
      with_approved_eligibility: faculty.filter(f => f.approved_count > 0).length,
      subjects_without_approved_faculty: subjectsOut.filter(s => s.approved_count === 0).length },
    faculty, subjects: subjectsOut,
  };
}
