/**
 * Faculty subject information form (replaces the compulsory three-ranked-preference workflow).
 *
 *  - Current teaching capability: ANY number of subjects offered in the department's semesters of the term,
 *    grouped by semester. Each may be marked "preferred" (optional, soft guidance for the allocator only).
 *  - Future interest: a separate list. It is never current eligibility (see eligibility.ts).
 *  - Submitting requires the faculty member's confirmation that the current subjects are subjects they can teach.
 *  - A submission is locked until the coordinator returns it; a second submit of the same form is refused, so
 *    double clicks never create duplicate submissions.
 *  - The coordinator's per-subject approval (eligibility.ts) decides eligibility. Selection alone never does.
 *
 * Earlier clients that send `picks` with consecutive ranks are still accepted (ranks become the order); they are
 * treated as current capability. Rows saved before this form existed are shown as they were.
 */
import { Store, Row, StoreTx } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, notFound, forbidden } from '../http/errors.js';
import type { PublicUser } from '../identity/service.js';
import { deptOfSemester, semestersForParity } from '../academic/structure.js';
import { syncFormEligibility, approveAllPending, getFormPeriod, loadEligibility, MAX_SUBJECTS_PER_FACULTY } from './eligibility.js';

export const DEFAULT_MAX_FACULTY = 3;
/** Kept for compatibility: the form has no selection limit. The allocation limit is MAX_SUBJECTS_PER_FACULTY. */
export const DEFAULT_MAX_PICKS = 3;
export const FORM_VERSION = 2;
const MAX_FORM_ITEMS = 100;

export interface CurrentPick { rank: number; subject_id: number; semester_id: number; preferred?: boolean }
export interface FuturePick { subject_id: number; semester_id: number }
/** What a client sends: the new form fields, or (earlier clients) ranked `picks`. */
export interface FormInput {
  picks?: Array<{ rank: number; subject_id: number; semester_id: number }>;
  current_subjects?: Array<{ subject_id: number; semester_id: number; preferred?: boolean }>;
  future_subjects?: FuturePick[];
  confirmed?: boolean;
}
type Status = 'DRAFT' | 'SUBMITTED' | 'ACCEPTED' | 'RETURNED';
type Reader = Pick<Store, 'list' | 'get'> | Pick<StoreTx, 'list' | 'get'>;

export async function getRules(store: Store, termId: number) {
  const r = await store.get('term_preference_rules', termId);
  return {
    term_id: termId,
    max_faculty_per_subject: r ? Number(r.max_faculty_per_subject) : DEFAULT_MAX_FACULTY,
    /** No limit on how many subjects a faculty member may declare on the form. */
    max_picks_per_faculty: null as number | null,
    /** Hard allocation limit: distinct subjects per faculty member across all semesters of the term. */
    max_subjects_per_faculty: MAX_SUBJECTS_PER_FACULTY,
    set: !!r,
  };
}

export async function setRules(store: Store, actor: PublicUser, termId: number,
  input: { max_faculty_per_subject: number; max_picks_per_faculty?: number | null }) {
  if (actor.role !== 'ADMIN') throw forbidden('Only the coordinator sets preference limits');
  if (!Number.isInteger(input.max_faculty_per_subject) || input.max_faculty_per_subject < 1 || input.max_faculty_per_subject > 3)
    throw new HttpError(422, 'VALIDATION', 'The faculty-per-subject limit must be a whole number from 1 to 3');
  return store.transaction(async StoreTx => {
    if (!(await StoreTx.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
    const existing = await StoreTx.get('term_preference_rules', termId);
    // The stored max_picks value is retained only for record compatibility; the form itself has no limit.
    const data = { max_faculty_per_subject: input.max_faculty_per_subject, max_picks_per_faculty: DEFAULT_MAX_PICKS };
    const row = existing
      ? await StoreTx.update('term_preference_rules', termId, data)
      : await StoreTx.insert('term_preference_rules', { term_id: termId, ...data });
    await audit(StoreTx, actor.id, 'PREFERENCE_RULES_SET', 'term_preference_rules', termId, { max_faculty_per_subject: input.max_faculty_per_subject });
    return row;
  });
}

export interface TermOption { subject_id: number; course_code: string; course_name: string; semester_id: number; semester_no: number }

/** Subjects offered by active curriculum lines in the selected term and department, from stored ids. */
export async function termOptions(reader: Reader, termId: number, deptId: number): Promise<TermOption[]> {
  const term = await reader.get('terms', termId);
  if (!term) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const semesterNos = semestersForParity(term.parity as 'ODD' | 'EVEN');
  const links = (await reader.list('term_program_semesters')).filter(l => Number(l.term_id) === termId && l.is_active);
  const lines = await reader.list('curriculum_lines');
  const schemes = await reader.list('curriculum_schemes');
  const programs = await reader.list('programs');
  const subjects = new Map((await reader.list('subjects')).map(s => [Number(s.id), s]));
  const out: TermOption[] = [];
  for (const link of links) {
    const sem = await reader.get('semesters', Number(link.semester_id));
    const scheme = sem && schemes.find(s => Number(s.id) === Number(sem.scheme_id));
    const program = scheme && programs.find(p => Number(p.id) === Number(scheme.program_id));
    if (!sem || sem.is_active === false || !semesterNos.includes(Number(sem.semester_no)) ||
        scheme?.is_active === false || !program || program.is_active === false ||
        deptOfSemester({ schemes, programs }, Number(sem.scheme_id)) !== deptId) continue;
    for (const line of lines.filter(l => Number(l.semester_id) === Number(sem.id) && l.is_active)) {
      const subject = subjects.get(Number(line.subject_id));
      if (!subject || !subject.is_active || Number(subject.dept_id) !== deptId) continue;
      if (out.some(o => o.subject_id === Number(line.subject_id) && o.semester_id === Number(sem.id))) continue;
      out.push({ subject_id: Number(line.subject_id), course_code: String(line.course_code), course_name: String(line.course_name),
        semester_id: Number(sem.id), semester_no: Number(sem.semester_no) });
    }
  }
  return out.sort((a, b) => a.semester_no - b.semester_no || a.course_code.localeCompare(b.course_code));
}

async function profileForFaculty(reader: Reader, actor: PublicUser): Promise<Row> {
  if (actor.role !== 'FACULTY') throw forbidden('Only faculty accounts can submit the subject information form');
  const profile = (await reader.list('faculty_profiles')).find(p => Number(p.user_id) === actor.id);
  if (!profile || Number(profile.dept_id) !== actor.department_id) throw notFound();
  return profile;
}

function currentRows(rows: Row[], facultyId: number, termId: number) {
  return rows.filter(r => Number(r.faculty_id) === facultyId && Number(r.term_id) === termId);
}

function latestSubmission(rows: Row[], facultyId: number, termId: number): Row | null {
  return currentRows(rows, facultyId, termId)
    .sort((a, b) => Number(b.revision) - Number(a.revision) || Number(b.id) - Number(a.id))[0] ?? null;
}

function legacySubmission(prefs: Row[], facultyId: number, termId: number): Row | null {
  const rows = currentRows(prefs, facultyId, termId).sort((a, b) => Number(a.rank) - Number(b.rank));
  if (rows.length === 0) return null;
  return {
    id: 0, version: 0, revision: 0, faculty_id: facultyId, term_id: termId,
    status: rows.some(p => p.status === 'RETURNED') ? 'RETURNED' : rows.every(p => p.status === 'ACCEPTED') ? 'ACCEPTED' : 'SUBMITTED',
    picks: rows.map(p => ({ rank: Number(p.rank), subject_id: Number(p.subject_id), semester_id: Number(p.semester_id) })),
    future_picks: [], form_version: null, confirmed_capability: null,
    created_at: String(rows[0].submitted_at ?? ''), submitted_at: String(rows[0].submitted_at ?? ''),
    reviewed_at: null, reviewed_by: null, feedback: rows.find(p => p.remarks)?.remarks ?? null, legacy: true,
  };
}

async function currentSubmission(reader: Reader, facultyId: number, termId: number): Promise<Row | null> {
  const stored = latestSubmission(await reader.list('faculty_preference_submissions'), facultyId, termId);
  return stored ?? legacySubmission(await reader.list('faculty_preferences'), facultyId, termId);
}

/** Turns either request shape into the stored form, and checks it. Nothing here limits how many subjects are chosen. */
function normalizeForm(input: FormInput, mode: 'draft' | 'submit'): { current: CurrentPick[]; future: FuturePick[]; confirmed: boolean } {
  const hasNew = input.current_subjects !== undefined || input.future_subjects !== undefined;
  if (hasNew && input.picks !== undefined) throw new HttpError(422, 'VALIDATION', 'Send either picks or current_subjects, not both');
  let current: CurrentPick[];
  if (hasNew) {
    current = (input.current_subjects ?? []).map((c, i) => ({ rank: i + 1, subject_id: c.subject_id, semester_id: c.semester_id, preferred: !!c.preferred }));
  } else {
    const picks = input.picks ?? [];
    const ranks = picks.map(p => p.rank).sort((a, b) => a - b);
    if (ranks.some((rank, index) => !Number.isInteger(rank) || rank !== index + 1))
      throw new HttpError(422, 'INVALID_RANKS', 'Ranks must be consecutive, starting at 1');
    current = [...picks].sort((a, b) => a.rank - b.rank).map(p => ({ rank: p.rank, subject_id: p.subject_id, semester_id: p.semester_id }));
  }
  const future = (input.future_subjects ?? []).map(f => ({ subject_id: f.subject_id, semester_id: f.semester_id }));
  if (current.length > MAX_FORM_ITEMS || future.length > MAX_FORM_ITEMS) throw new HttpError(422, 'VALIDATION', 'Too many subjects in one form');
  for (const p of [...current, ...future]) {
    if (!Number.isInteger(p.subject_id) || p.subject_id <= 0 || !Number.isInteger(p.semester_id) || p.semester_id <= 0)
      throw new HttpError(422, 'INVALID_SUBJECT', 'Each subject must reference a valid subject and semester');
  }
  if (new Set(current.map(p => p.subject_id)).size !== current.length || new Set(future.map(p => p.subject_id)).size !== future.length)
    throw new HttpError(422, 'SAME_SUBJECT', 'A subject cannot be selected twice in the same section');
  if (current.some(c => future.some(f => f.subject_id === c.subject_id)))
    throw new HttpError(422, 'CURRENT_AND_FUTURE', 'A subject is either one you can teach now or a future interest, not both');
  const confirmed = input.confirmed === true;
  if (mode === 'submit') {
    if (current.length === 0 && future.length === 0) throw new HttpError(422, 'EMPTY_FORM', 'Select at least one subject before submitting');
    if (!confirmed) throw new HttpError(422, 'CONFIRMATION_REQUIRED',
      'Confirm that the subjects selected under current teaching capability are subjects you can teach');
  }
  return { current, future, confirmed };
}

async function validateOffered(reader: Reader, termId: number, deptId: number, items: Array<{ subject_id: number; semester_id: number }>) {
  const options = await termOptions(reader, termId, deptId);
  for (const item of items) {
    if (!options.some(o => o.subject_id === item.subject_id && o.semester_id === item.semester_id))
      throw new HttpError(422, 'NOT_OFFERED', 'That subject is not offered in that semester for this term and department');
  }
}

/** A closed period refuses changes, except to a form the coordinator returned for correction. */
async function assertPeriodAllows(reader: Reader, termId: number, deptId: number, current: Row | null) {
  const period = await getFormPeriod(reader, termId, deptId);
  if (period?.status === 'CLOSED' && current?.status !== 'RETURNED')
    throw new HttpError(409, 'FORM_CLOSED', 'The subject information form is closed for this term');
}

export async function listOptionsForMe(store: Store, actor: PublicUser, termId: number) {
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const me = await profileForFaculty(store, actor);
  const [current, options] = await Promise.all([
    currentSubmission(store, Number(me.id), termId), termOptions(store, termId, Number(me.dept_id)),
  ]);
  const own = (current?.picks ?? []) as CurrentPick[];
  const future = (current?.future_picks ?? []) as FuturePick[];
  return options.map(o => ({
    ...o,
    status: own.some(p => p.subject_id === o.subject_id && p.semester_id === o.semester_id) ? 'MINE'
      : future.some(p => p.subject_id === o.subject_id && p.semester_id === o.semester_id) ? 'FUTURE' : 'AVAILABLE',
  }));
}

async function labelled(reader: Reader, items: Array<{ subject_id: number; semester_id: number; rank?: number; preferred?: boolean }>) {
  const [subjects, lines, semesters] = await Promise.all([reader.list('subjects'), reader.list('curriculum_lines'), reader.list('semesters')]);
  return items.map(p => {
    const line = lines.find(l => Number(l.subject_id) === p.subject_id && Number(l.semester_id) === p.semester_id);
    const subject = subjects.find(s => Number(s.id) === p.subject_id);
    return { ...p, semester_no: semesters.find(s => Number(s.id) === p.semester_id)?.semester_no ?? null,
      course_code: String(line?.course_code ?? subject?.course_code ?? ''), course_name: String(line?.course_name ?? subject?.course_name ?? '') };
  });
}

async function serializeSubmission(reader: Reader, submission: Row) {
  const reviewer = submission.reviewed_by == null ? null : await reader.get('users', Number(submission.reviewed_by));
  const picks = ((submission.picks ?? []) as CurrentPick[]).slice().sort((a, b) => a.rank - b.rank);
  const eligibilityRows = (await reader.list('faculty_subject_eligibility')).filter(r => Number(r.term_id) === Number(submission.term_id) &&
    Number(r.faculty_id) === Number(submission.faculty_id));
  const current = (await labelled(reader, picks)).map(p => {
    const row = eligibilityRows.find(r => Number(r.subject_id) === p.subject_id && Number(r.semester_id) === p.semester_id);
    return { ...p, preferred: !!p.preferred, eligibility_status: row ? String(row.status) : null, eligibility_remarks: row?.remarks ?? null };
  });
  return {
    id: submission.id, revision: Number(submission.revision ?? 0), term_id: Number(submission.term_id), faculty_id: Number(submission.faculty_id),
    status: submission.status as Status, feedback: submission.feedback ?? null, remarks: submission.feedback ?? null,
    form_version: submission.form_version ?? null, confirmed: submission.confirmed_capability ?? null,
    created_at: submission.created_at ?? null, submitted_at: submission.submitted_at ?? null, reviewed_at: submission.reviewed_at ?? null,
    reviewed_by: reviewer ? { id: Number(reviewer.id), name: String(reviewer.display_name) } : null,
    picks: current,
    current_subjects: current,
    future_subjects: await labelled(reader, (submission.future_picks ?? []) as FuturePick[]),
  };
}

export async function getMineStatus(store: Store, actor: PublicUser, termId: number) {
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const profile = await profileForFaculty(store, actor);
  const [current, rows] = await Promise.all([currentSubmission(store, Number(profile.id), termId), store.list('faculty_preference_submissions')]);
  if (!current) return null;
  const history = rows.filter(r => Number(r.faculty_id) === Number(profile.id) && Number(r.term_id) === termId)
    .sort((a, b) => Number(a.revision) - Number(b.revision)).map(r => serializeSubmission(store, r));
  return { ...(await serializeSubmission(store, current)), history: await Promise.all(history) };
}

/** The faculty member's form period and whether the form is still waiting for them (shown in the faculty portal). */
export async function getMyFormTask(store: Store, actor: PublicUser, termId: number) {
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const profile = await profileForFaculty(store, actor);
  const period = await getFormPeriod(store, termId, Number(profile.dept_id));
  const current = await currentSubmission(store, Number(profile.id), termId);
  const status = current ? String(current.status) : 'NOT_SUBMITTED';
  const pending = (period?.status ?? 'NOT_OPENED') !== 'CLOSED' && (status === 'NOT_SUBMITTED' || status === 'DRAFT' || status === 'RETURNED');
  return { term_id: termId, period_status: period ? String(period.status) : 'NOT_OPENED', form_status: status,
    pending: pending && (period?.status === 'OPEN' || status === 'RETURNED') };
}

async function nextRevision(StoreTx: StoreTx, facultyId: number, termId: number) {
  const revisions = (await StoreTx.list('faculty_preference_submissions'))
    .filter(r => Number(r.faculty_id) === facultyId && Number(r.term_id) === termId).map(r => Number(r.revision));
  return (revisions.length ? Math.max(...revisions) : 0) + 1;
}

export async function saveDraft(store: Store, actor: PublicUser, termId: number, input: FormInput) {
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const form = normalizeForm(input, 'draft');
  return store.transaction(async StoreTx => {
    const me = await profileForFaculty(StoreTx, actor);
    await validateOffered(StoreTx, termId, Number(me.dept_id), [...form.current, ...form.future]);
    const current = await currentSubmission(StoreTx, Number(me.id), termId);
    if (current && current.status !== 'DRAFT' && current.status !== 'RETURNED')
      throw new HttpError(409, 'SUBMISSION_LOCKED', 'A submitted form cannot be changed unless it is returned for correction');
    await assertPeriodAllows(StoreTx, termId, Number(me.dept_id), current);
    const data = { picks: form.current, future_picks: form.future, confirmed_capability: form.confirmed, form_version: FORM_VERSION };
    const existingDraft = current?.status === 'DRAFT' && current.id ? current : null;
    const row = existingDraft
      ? await StoreTx.update('faculty_preference_submissions', Number(existingDraft.id), data)
      : await StoreTx.insert('faculty_preference_submissions', {
        term_id: termId, faculty_id: Number(me.id), revision: await nextRevision(StoreTx, Number(me.id), termId),
        status: 'DRAFT', submitted_at: null, reviewed_at: null, reviewed_by: null, feedback: null, ...data,
      });
    await audit(StoreTx, actor.id, 'PREFERENCES_DRAFT_SAVED', 'faculty_preference_submissions', row.id,
      { term_id: termId, faculty_id: Number(me.id), revision: row.revision, current: form.current.length, future: form.future.length });
    return { status: 'DRAFT', revision: Number(row.revision), count: form.current.length, future_count: form.future.length };
  });
}

async function syncLegacyPreferences(StoreTx: StoreTx, facultyId: number, termId: number, picks: CurrentPick[], submittedAt: string) {
  for (const row of currentRows(await StoreTx.list('faculty_preferences'), facultyId, termId)) await StoreTx.remove('faculty_preferences', row.id);
  for (const pick of picks) {
    await StoreTx.insert('faculty_preferences', { term_id: termId, faculty_id: facultyId, rank: pick.rank, subject_id: pick.subject_id,
      semester_id: pick.semester_id, status: 'SUBMITTED', remarks: null, submitted_at: submittedAt });
  }
}

async function submitForm(store: Store, actor: PublicUser, termId: number, input: FormInput) {
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const form = normalizeForm(input, 'submit');
  return store.transaction(async StoreTx => {
    const me = await profileForFaculty(StoreTx, actor);
    await validateOffered(StoreTx, termId, Number(me.dept_id), [...form.current, ...form.future]);
    const current = await currentSubmission(StoreTx, Number(me.id), termId);
    if (current && current.status !== 'DRAFT' && current.status !== 'RETURNED')
      throw new HttpError(409, 'SUBMISSION_LOCKED', 'This form is already submitted; it can be changed only after it is returned for correction');
    await assertPeriodAllows(StoreTx, termId, Number(me.dept_id), current);
    const now = new Date().toISOString();
    const resubmission = current?.status === 'RETURNED' || (await StoreTx.list('faculty_preference_submissions')).some(r =>
      Number(r.faculty_id) === Number(me.id) && Number(r.term_id) === termId && r.status === 'RETURNED');
    const data = { status: 'SUBMITTED', picks: form.current, future_picks: form.future, confirmed_capability: true, form_version: FORM_VERSION,
      submitted_at: now, reviewed_at: null, reviewed_by: null, feedback: null };
    const row = current?.status === 'DRAFT' && current.id
      ? await StoreTx.update('faculty_preference_submissions', Number(current.id), data)
      : await StoreTx.insert('faculty_preference_submissions', { term_id: termId, faculty_id: Number(me.id),
        revision: await nextRevision(StoreTx, Number(me.id), termId), ...data });
    await syncLegacyPreferences(StoreTx, Number(me.id), termId, form.current, now);
    await syncFormEligibility(StoreTx, { termId, deptId: Number(me.dept_id), facultyId: Number(me.id), submission: row,
      current: form.current, actorId: actor.id });
    await audit(StoreTx, actor.id, resubmission ? 'PREFERENCES_RESUBMITTED' : 'PREFERENCES_SUBMITTED', 'faculty_preference_submissions', row.id,
      { term_id: termId, faculty_id: Number(me.id), revision: row.revision, current: form.current.length, future: form.future.length, confirmed: true });
    return form.current.length;
  });
}

/** Compatibility endpoint for clients that submit directly rather than saving a draft first. */
export async function submitMine(store: Store, actor: PublicUser, termId: number, input: FormInput) {
  return submitForm(store, actor, termId, input);
}

export async function submitDraft(store: Store, actor: PublicUser, termId: number, input: FormInput) {
  return submitForm(store, actor, termId, input);
}

function assertReviewer(actor: PublicUser) {
  if (actor.role !== 'ADMIN' && actor.role !== 'COORDINATOR') throw forbidden('Only the coordinator or administrator reviews faculty forms');
  if (actor.role === 'COORDINATOR' && (!Number.isInteger(actor.department_id) || actor.department_id == null))
    throw forbidden('Administrator account must be assigned to a department');
}

async function submissionList(store: Store, termId: number) {
  const [stored, prefs] = await Promise.all([store.list('faculty_preference_submissions'), store.list('faculty_preferences')]);
  const facultyIds = new Set([
    ...stored.filter(r => Number(r.term_id) === termId).map(r => Number(r.faculty_id)),
    ...prefs.filter(r => Number(r.term_id) === termId).map(r => Number(r.faculty_id)),
  ]);
  const out: Row[] = [];
  for (const facultyId of facultyIds) {
    const latest = latestSubmission(stored, facultyId, termId) ?? legacySubmission(prefs, facultyId, termId);
    if (latest) out.push(latest);
  }
  return out;
}

async function withNames(store: Store, row: Row) {
  const serialized = await serializeSubmission(store, row);
  const profile = await store.get('faculty_profiles', Number(row.faculty_id));
  const user = profile?.user_id == null ? null : await store.get('users', Number(profile.user_id));
  return { ...serialized, version: Number(row.version ?? 0), name: String(profile?.name ?? user?.display_name ?? 'Faculty'), staff_code: profile?.staff_code ?? null };
}

async function visibleTo(store: Store, actor: PublicUser, facultyId: number) {
  if (actor.role === 'ADMIN') return true;
  const profile = await store.get('faculty_profiles', facultyId);
  return Number(profile?.dept_id) === actor.department_id;
}

export async function listSubmissions(store: Store, actor: PublicUser, termId: number, filters: { yearId?: number; semesterId?: number; status?: Status } = {}) {
  assertReviewer(actor);
  const term = await store.get('terms', termId);
  if (!term) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  if (filters.yearId != null && Number(term.year_id) !== filters.yearId) return [];
  const out = [];
  for (const row of await submissionList(store, termId)) {
    if (!(await visibleTo(store, actor, Number(row.faculty_id)))) continue;
    if (filters.status && row.status !== filters.status) continue;
    const picks = [...((row.picks ?? []) as CurrentPick[]), ...((row.future_picks ?? []) as FuturePick[])];
    if (filters.semesterId != null && !picks.some(p => Number(p.semester_id) === filters.semesterId)) continue;
    out.push(await withNames(store, row));
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

export async function listSubmissionHistory(store: Store, actor: PublicUser, termId: number, facultyId?: number) {
  assertReviewer(actor);
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const rows = (await store.list('faculty_preference_submissions'))
    .filter(r => Number(r.term_id) === termId && (facultyId == null || Number(r.faculty_id) === facultyId))
    .sort((a, b) => Number(b.id) - Number(a.id));
  const withLegacy = [...rows];
  const seen = new Set(rows.map(r => Number(r.faculty_id)));
  const prefs = (await store.list('faculty_preferences')).filter(p => Number(p.term_id) === termId);
  for (const id of new Set(prefs.map(p => Number(p.faculty_id)))) {
    if (seen.has(id) || (facultyId != null && id !== facultyId)) continue;
    const legacy = legacySubmission(prefs, id, termId);
    if (legacy) withLegacy.push(legacy);
  }
  const out = [];
  for (const row of withLegacy) if (await visibleTo(store, actor, Number(row.faculty_id))) out.push(await withNames(store, row));
  return out;
}

/**
 * Whole-form review. ACCEPT approves every pending current subject (the quick path when all selections are right);
 * RETURN sends the form back with feedback for correction. Per-subject approval is in eligibility.ts.
 */
export async function reviewSubmission(store: Store, actor: PublicUser, termId: number, facultyId: number,
  decision: 'ACCEPT' | 'RETURN', feedback: string | null) {
  assertReviewer(actor);
  if (decision === 'RETURN' && (!feedback || feedback.trim().length < 3))
    throw new HttpError(422, 'REMARKS_REQUIRED', 'Give a reason when returning a submission');
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  return store.transaction(async StoreTx => {
    const profile = await StoreTx.get('faculty_profiles', facultyId);
    if (!profile || (actor.role === 'COORDINATOR' && Number(profile.dept_id) !== actor.department_id)) throw notFound();
    let current = await currentSubmission(StoreTx, facultyId, termId);
    if (!current) throw notFound();
    if (current.status !== 'SUBMITTED') throw new HttpError(409, 'NOT_PENDING', 'Only a submitted form waiting for review can be reviewed');
    const now = new Date().toISOString();
    const status = decision === 'ACCEPT' ? 'ACCEPTED' : 'RETURNED';
    const patch = { status, reviewed_at: now, reviewed_by: actor.id, feedback: decision === 'RETURN' ? feedback!.trim() : null };
    if (current.id == null || current.legacy) {
      current = await StoreTx.insert('faculty_preference_submissions', { term_id: termId, faculty_id: facultyId,
        revision: await nextRevision(StoreTx, facultyId, termId), picks: current.picks, future_picks: [], form_version: null,
        confirmed_capability: null, submitted_at: current.submitted_at || now, ...patch });
      if (decision === 'ACCEPT') await syncFormEligibility(StoreTx, { termId, deptId: Number(profile.dept_id), facultyId, submission: current,
        current: current.picks as CurrentPick[], actorId: actor.id });
    } else {
      current = await StoreTx.update('faculty_preference_submissions', Number(current.id), patch);
    }
    const approved = decision === 'ACCEPT' ? await approveAllPending(StoreTx, termId, facultyId, actor.id, now) : 0;
    for (const pref of currentRows(await StoreTx.list('faculty_preferences'), facultyId, termId)) {
      await StoreTx.update('faculty_preferences', pref.id, { status, remarks: decision === 'RETURN' ? feedback!.trim() : null });
    }
    await audit(StoreTx, actor.id, decision === 'ACCEPT' ? 'PREFERENCES_ACCEPTED' : 'PREFERENCES_RETURNED', 'faculty_preference_submissions', current.id, {
      term_id: termId, faculty_id: facultyId, revision: current.revision, approved_subjects: approved,
      feedback: decision === 'RETURN' ? feedback!.trim() : null });
    return { faculty_id: facultyId, status, reviewed_at: now, revision: Number(current.revision), approved_subjects: approved };
  });
}

/** FAFA integration boundary: each faculty member's approved current subjects (not their raw selections). */
export async function listAcceptedPreferences(store: Store, actor: PublicUser, termId: number) {
  assertReviewer(actor);
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const index = await loadEligibility(store, termId);
  const out = [];
  for (const row of await submissionList(store, termId)) {
    if (row.status !== 'ACCEPTED' || !(await visibleTo(store, actor, Number(row.faculty_id)))) continue;
    const named = await withNames(store, row);
    const approved = named.current_subjects.filter(p => index.status(Number(row.faculty_id), p.subject_id, p.semester_id) === 'APPROVED');
    out.push({ ...named, picks: approved, current_subjects: approved });
  }
  return out;
}
