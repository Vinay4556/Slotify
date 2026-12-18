import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, signIn, ADMIN_PASSWORD, Client } from './helpers.js';

const activeWorldClosers = new Set<() => Promise<void>>();
afterEach(async () => {
  await Promise.all([...activeWorldClosers].map(close => close()));
});

async function world() {
  const app = await freshApp('prefs');
  let closing: Promise<void> | null = null;
  const close = () => {
    if (!closing) {
      closing = app.close().finally(() => activeWorldClosers.delete(close));
    }
    return closing;
  };
  activeWorldClosers.add(close);
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const ec = (await admin.post('/api/academic/departments', { code: 'EC', name: 'EC' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
  const sems: Record<number, any> = {};
  const subj: Record<string, any> = {};
  for (const n of [3, 5, 7]) {
    const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: n })).body.data;
    sems[n] = sem;
    await admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
    for (const tag of ['A', 'B']) {
      const s = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: `S${n}${tag}`, course_name: `Sub ${n}${tag}` })).body.data;
      await admin.post('/api/curriculum/lines', { semester_id: sem.id, subject_id: s.id });
      subj[`S${n}${tag}`] = s;
    }
  }
  // Four CS faculty, each with a faculty login.
  const fac: any[] = [];
  for (let i = 1; i <= 4; i++) {
    const u = (await admin.post('/api/admin/users', { username: `fac.cs${i}`, display_name: `CS Fac ${i}`, role: 'FACULTY', department_id: cs.id })).body.data;
    const p = (await admin.post('/api/faculty/profiles', { dept_id: cs.id, name: `CS Faculty ${i}` })).body.data;
    await admin.put(`/api/faculty/profiles/${p.id}/login`, { user_id: u.user.id });
    fac.push({ profile: p, client: await signIn(app.base, `fac.cs${i}`, u.temporaryPassword) });
  }
  const eu = (await admin.post('/api/admin/users', { username: 'fac.ec1', display_name: 'EC Fac', role: 'FACULTY', department_id: ec.id })).body.data;
  const ecProf = (await admin.post('/api/faculty/profiles', { dept_id: ec.id, name: 'EC Faculty' })).body.data;
  await admin.put(`/api/faculty/profiles/${ecProf.id}/login`, { user_id: eu.user.id });
  const ecClient = await signIn(app.base, 'fac.ec1', eu.temporaryPassword);
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  await admin.put('/api/admin/roles/COORDINATOR', { permissions: ['academic.read', 'preferences.review', 'timetable.view_drafts', 'timetable.view_published'] });
  return { ...app, close, admin, term, sems, subj, fac, ecProf, ecClient, coordC: await signIn(app.base, 'coord.cs', coord.temporaryPassword) };
}

const pick = (w: any, n: number, tag: string, rank: number) => ({ rank, subject_id: w.subj[`S${n}${tag}`].id, semester_id: w.sems[n].id });
const cur = (w: any, n: number, tag: string, preferred = false) => ({ subject_id: w.subj[`S${n}${tag}`].id, semester_id: w.sems[n].id, ...(preferred ? { preferred } : {}) });
const fut = (w: any, n: number, tag: string) => ({ subject_id: w.subj[`S${n}${tag}`].id, semester_id: w.sems[n].id });
const validPicks = (w: any, middle = 'A') => [pick(w, 3, 'A', 1), pick(w, 5, middle, 2), pick(w, 7, 'A', 3)];
const submit = (w: any, client: any, picks: any[]) => client.put(`/api/preferences/terms/${w.term.id}/mine`, { picks, confirmed: true });
const form = (w: any, client: any, body: any) => client.post(`/api/preferences/terms/${w.term.id}/submit`, body);

test('a faculty member may select any number of current subjects across semesters, grouped by semester', async () => {
  const w = await world();
  const all = [cur(w, 3, 'A', true), cur(w, 3, 'B'), cur(w, 5, 'A'), cur(w, 5, 'B'), cur(w, 7, 'A')];
  const r = await form(w, w.fac[0].client, { current_subjects: all, future_subjects: [fut(w, 7, 'B')], confirmed: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data, 5, 'five subjects: no three-subject limit on the form');
  const one = await form(w, w.fac[1].client, { current_subjects: [cur(w, 5, 'B')], confirmed: true });
  assert.equal(one.status, 200, 'one subject is also fine: three is not compulsory');
  const mine = (await w.fac[0].client.get(`/api/preferences/terms/${w.term.id}/mine-status`)).body.data;
  assert.deepEqual(mine.current_subjects.map((p: any) => p.course_code), ['S3A', 'S3B', 'S5A', 'S5B', 'S7A']);
  assert.deepEqual(mine.current_subjects.map((p: any) => p.semester_no), [3, 3, 5, 5, 7]);
  assert.equal(mine.current_subjects[0].preferred, true);
  assert.deepEqual(mine.future_subjects.map((p: any) => p.course_code), ['S7B']);
  assert.equal(mine.confirmed, true);
  assert.ok(mine.current_subjects.every((p: any) => p.eligibility_status === 'PENDING'), 'selection alone is pending, never approved');
  const opts = (await w.fac[2].client.get(`/api/preferences/terms/${w.term.id}/options`)).body.data;
  assert.ok(opts.every((o: any) => o.status === 'AVAILABLE'), 'no subject is booked by other faculty selections');
  assert.equal((await w.coordC.get(`/api/preferences/terms/${w.term.id}/submissions?status=SUBMITTED&semester_id=${w.sems[7].id}`)).body.data.length, 1);
  await w.close();
});

test('submission needs the capability confirmation and at least one subject; drafts do not', async () => {
  const w = await world();
  const body = { current_subjects: [cur(w, 3, 'A')], future_subjects: [fut(w, 5, 'A')] };
  assert.equal((await form(w, w.fac[0].client, body)).body.error.code, 'CONFIRMATION_REQUIRED');
  assert.equal((await form(w, w.fac[0].client, { ...body, confirmed: false })).body.error.code, 'CONFIRMATION_REQUIRED');
  assert.equal((await form(w, w.fac[0].client, { current_subjects: [], confirmed: true })).body.error.code, 'EMPTY_FORM');
  const draft = await w.fac[0].client.put(`/api/preferences/terms/${w.term.id}/draft`, body);
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  assert.equal(draft.body.data.status, 'DRAFT');
  assert.equal((await w.store.list('faculty_preferences')).length, 0, 'drafts do not populate legacy preference rows');
  assert.equal((await w.store.list('faculty_subject_eligibility')).length, 0, 'drafts create no eligibility');
  assert.deepEqual((await w.coordC.get(`/api/preferences/terms/${w.term.id}/accepted`)).body.data, []);
  assert.equal((await w.fac[0].client.put(`/api/preferences/terms/${w.term.id}/draft`, {
    faculty_id: w.fac[1].profile.id, ...body })).body.error.code, 'VALIDATION', 'faculty ownership cannot be overridden');
  assert.equal((await form(w, w.fac[0].client, { ...body, confirmed: true })).status, 200);
  assert.equal((await form(w, w.fac[0].client, { ...body, confirmed: true })).body.error.code, 'SUBMISSION_LOCKED',
    'a second submit is refused, so no duplicate submission is created');
  const revisions = (await w.store.list('faculty_preference_submissions')).filter(x => x.faculty_id === w.fac[0].profile.id);
  assert.equal(revisions.length, 1, 'the draft became the submission');
  await w.close();
});

test('duplicates, a subject in both sections, invalid ranks and subjects not offered are refused', async () => {
  const w = await world();
  assert.equal((await form(w, w.fac[0].client, { current_subjects: [cur(w, 3, 'A'), cur(w, 3, 'A')], confirmed: true })).body.error.code, 'SAME_SUBJECT');
  assert.equal((await form(w, w.fac[0].client, { current_subjects: [cur(w, 3, 'A')], future_subjects: [fut(w, 3, 'A')], confirmed: true })).body.error.code, 'CURRENT_AND_FUTURE');
  assert.equal((await submit(w, w.fac[0].client, [pick(w, 3, 'A', 1), pick(w, 5, 'A', 1)])).body.error.code, 'INVALID_RANKS');
  assert.equal((await form(w, w.fac[0].client, { current_subjects: [{ subject_id: w.subj.S3B.id, semester_id: w.sems[7].id }], confirmed: true })).body.error.code, 'NOT_OFFERED');
  assert.equal((await form(w, w.fac[0].client, { current_subjects: [], future_subjects: [{ subject_id: w.subj.S3B.id, semester_id: w.sems[7].id }], confirmed: true })).body.error.code, 'NOT_OFFERED');
  await w.close();
});

test('the coordinator approves or removes individual subjects; only approved subjects are eligibility', async () => {
  const w = await world();
  await form(w, w.fac[0].client, { current_subjects: [cur(w, 3, 'A'), cur(w, 5, 'A'), cur(w, 7, 'A')], future_subjects: [fut(w, 5, 'B')], confirmed: true });
  const base = `/api/preferences/terms/${w.term.id}/eligibility`;
  assert.equal((await w.coordC.post(`${base}/decisions`, { faculty_id: w.fac[0].profile.id, decisions: [
    { subject_id: w.subj.S7A.id, semester_id: w.sems[7].id, decision: 'REJECT' }] })).body.error.code, 'REMARKS_REQUIRED');
  const partial = await w.coordC.post(`${base}/decisions`, { faculty_id: w.fac[0].profile.id, decisions: [
    { subject_id: w.subj.S3A.id, semester_id: w.sems[3].id, decision: 'APPROVE' },
    { subject_id: w.subj.S7A.id, semester_id: w.sems[7].id, decision: 'REJECT', remarks: 'Not taught this cycle' }] });
  assert.equal(partial.status, 200, JSON.stringify(partial.body));
  assert.equal(partial.body.data.form_status, 'SUBMITTED', 'one subject is still pending');
  let overview = (await w.coordC.get(base)).body.data;
  const f0 = overview.faculty.find((f: any) => f.faculty_id === w.fac[0].profile.id);
  assert.deepEqual(f0.current.map((c: any) => [c.course_code, c.status]), [['S3A', 'APPROVED'], ['S5A', 'PENDING'], ['S7A', 'REJECTED']]);
  assert.equal(f0.future[0].course_code, 'S5B');
  assert.equal(overview.counts.pending_review, 1);
  assert.equal(overview.counts.not_submitted, 3, 'faculty who never submitted are pending');
  assert.equal(overview.subjects.find((s: any) => s.course_code === 'S5A').status, 'PENDING_ONLY');
  assert.equal(overview.subjects.find((s: any) => s.course_code === 'S7B').status, 'NONE');
  const done = await w.coordC.post(`${base}/decisions`, { faculty_id: w.fac[0].profile.id, decisions: [
    { subject_id: w.subj.S5A.id, semester_id: w.sems[5].id, decision: 'APPROVE' }] });
  assert.equal(done.body.data.form_status, 'ACCEPTED', 'review is complete once nothing is pending');
  // Future interest: approved as current only by an explicit coordinator action with a reason.
  assert.equal((await w.coordC.post(`${base}/future-approvals`, { faculty_id: w.fac[0].profile.id, subject_id: w.subj.S7B.id,
    semester_id: w.sems[7].id, remarks: 'Not a future interest' })).body.error.code, 'NOT_FUTURE_INTEREST');
  const promoted = await w.coordC.post(`${base}/future-approvals`, { faculty_id: w.fac[0].profile.id, subject_id: w.subj.S5B.id,
    semester_id: w.sems[5].id, remarks: 'Covers a shortage; trained last year' });
  assert.equal(promoted.status, 200, JSON.stringify(promoted.body));
  overview = (await w.coordC.get(base)).body.data;
  const f0b = overview.faculty.find((f: any) => f.faculty_id === w.fac[0].profile.id);
  assert.equal(f0b.approved_count, 3);
  assert.equal(f0b.future[0].approved_as_current, true);
  assert.ok((await w.store.list('audit_log')).some(a => a.action === 'ELIGIBILITY_APPROVED_FROM_FUTURE_INTEREST'));
  // Department isolation in the backend.
  assert.equal((await w.coordC.post(`${base}/decisions`, { faculty_id: w.ecProf.id, decisions: [
    { subject_id: w.subj.S3A.id, semester_id: w.sems[3].id, decision: 'APPROVE' }] })).status, 404);
  assert.equal((await w.fac[0].client.get(base)).status, 403);
  await w.close();
});

test('the coordinator opens and closes the form period; a closed period refuses new submissions', async () => {
  const w = await world();
  const url = `/api/preferences/terms/${w.term.id}/form-period`;
  assert.equal((await w.fac[0].client.get(url)).body.data.status, 'NOT_OPENED');
  assert.equal((await w.fac[0].client.put(url, { status: 'OPEN' })).status, 403);
  assert.equal((await w.coordC.put(url, { status: 'OPEN' })).status, 200);
  const task = (await w.fac[0].client.get(`/api/preferences/terms/${w.term.id}/my-task`)).body.data;
  assert.equal(task.pending, true, 'the faculty portal shows the pending form');
  assert.ok((await w.store.list('notifications')).some(n => n.kind === 'SUBJECT_FORM_OPEN'));
  assert.equal((await submit(w, w.fac[0].client, validPicks(w))).status, 200);
  assert.equal((await w.fac[0].client.get(`/api/preferences/terms/${w.term.id}/my-task`)).body.data.pending, false);
  await w.coordC.post(`/api/preferences/terms/${w.term.id}/review`, { faculty_id: w.fac[0].profile.id, decision: 'RETURN', remarks: 'Add your lab subject' });
  assert.equal((await w.coordC.put(url, { status: 'CLOSED' })).status, 200);
  assert.equal((await submit(w, w.fac[1].client, validPicks(w))).body.error.code, 'FORM_CLOSED');
  assert.equal((await submit(w, w.fac[0].client, validPicks(w, 'B'))).status, 200, 'a returned form can still be corrected');
  await w.close();
});

test('resubmitting keeps earlier approvals, withdraws removed subjects and re-opens rejected ones', async () => {
  const w = await world();
  await form(w, w.fac[0].client, { current_subjects: [cur(w, 3, 'A'), cur(w, 5, 'A'), cur(w, 7, 'A')], confirmed: true });
  await w.coordC.post(`/api/preferences/terms/${w.term.id}/eligibility/decisions`, { faculty_id: w.fac[0].profile.id, decisions: [
    { subject_id: w.subj.S3A.id, semester_id: w.sems[3].id, decision: 'APPROVE' },
    { subject_id: w.subj.S5A.id, semester_id: w.sems[5].id, decision: 'REJECT', remarks: 'Check this one' }] });
  await w.coordC.post(`/api/preferences/terms/${w.term.id}/review`, { faculty_id: w.fac[0].profile.id, decision: 'RETURN', remarks: 'Please check S5A' });
  assert.equal((await form(w, w.fac[0].client, { current_subjects: [cur(w, 3, 'A'), cur(w, 5, 'A')], confirmed: true })).status, 200);
  const rows = (await w.store.list('faculty_subject_eligibility')).filter(x => x.faculty_id === w.fac[0].profile.id);
  const st = (id: number) => rows.find(x => x.subject_id === id)?.status;
  assert.equal(st(w.subj.S3A.id), 'APPROVED');
  assert.equal(st(w.subj.S5A.id), 'PENDING');
  assert.equal(st(w.subj.S7A.id), 'WITHDRAWN');
  assert.equal(rows.length, 3, 'no duplicate eligibility rows');
  await w.close();
});

test('submitted preferences are locked until returned for correction', async () => {
  const w = await world();
  await submit(w, w.fac[0].client, validPicks(w));
  const opts = (await w.fac[0].client.get(`/api/preferences/terms/${w.term.id}/options`)).body.data;
  assert.equal(opts.find((o: any) => o.course_code === 'S5A').status, 'MINE');
  assert.equal((await submit(w, w.fac[0].client, validPicks(w, 'B'))).body.error.code, 'SUBMISSION_LOCKED');
  const returned = await w.coordC.post(`/api/preferences/terms/${w.term.id}/review`, { faculty_id: w.fac[0].profile.id, decision: 'RETURN', remarks: 'Update the subject list' });
  assert.equal(returned.status, 200, JSON.stringify(returned.body));
  const resubmitted = await submit(w, w.fac[0].client, validPicks(w, 'B'));
  assert.equal(resubmitted.status, 200, JSON.stringify(resubmitted.body));
  const subs = (await w.coordC.get(`/api/preferences/terms/${w.term.id}/submissions`)).body.data;
  const mine = subs.find((s: any) => s.faculty_id === w.fac[0].profile.id);
  assert.deepEqual(mine.picks.map((p: any) => p.course_code), ['S3A', 'S5B', 'S7A']);
  await w.close();
});

test('a submission can be returned with a reason; the faculty member corrects and resubmits', async () => {
  const w = await world();
  await submit(w, w.fac[0].client, validPicks(w));
  const noReason = await w.admin.post(`/api/preferences/terms/${w.term.id}/review`, { faculty_id: w.fac[0].profile.id, decision: 'RETURN' });
  assert.equal(noReason.body.error.code, 'REMARKS_REQUIRED');
  const returned = await w.admin.post(`/api/preferences/terms/${w.term.id}/review`, { faculty_id: w.fac[0].profile.id, decision: 'RETURN', remarks: 'Pick the lab subject instead' });
  assert.equal(returned.status, 200, JSON.stringify(returned.body));
  let subs = (await w.coordC.get(`/api/preferences/terms/${w.term.id}/submissions`)).body.data;
  assert.equal(subs.find((s: any) => s.faculty_id === w.fac[0].profile.id).status, 'RETURNED');
  assert.equal(subs.find((s: any) => s.faculty_id === w.fac[0].profile.id).remarks, 'Pick the lab subject instead');
  const status = (await w.fac[0].client.get(`/api/preferences/terms/${w.term.id}/mine-status`)).body.data;
  assert.equal(status.status, 'RETURNED');
  assert.equal(status.remarks, 'Pick the lab subject instead');
  assert.equal(status.picks[0].course_code, 'S3A');
  assert.equal((await w.fac[1].client.get(`/api/preferences/terms/${w.term.id}/mine-status`)).body.data, null,
    'a faculty member sees only their own submission');
  const updatedPicks = validPicks(w, 'B');
  const draft = await w.fac[0].client.put(`/api/preferences/terms/${w.term.id}/draft`, { picks: updatedPicks });
  assert.equal(draft.status, 200);
  assert.equal((await w.fac[0].client.get(`/api/preferences/terms/${w.term.id}/mine-status`)).body.data.status, 'DRAFT');
  const resubmitted = await w.fac[0].client.post(`/api/preferences/terms/${w.term.id}/submit`, { picks: updatedPicks, confirmed: true });
  assert.equal(resubmitted.status, 200, JSON.stringify(resubmitted.body));
  subs = (await w.coordC.get(`/api/preferences/terms/${w.term.id}/submissions`)).body.data;
  assert.equal(subs.find((s: any) => s.faculty_id === w.fac[0].profile.id).status, 'SUBMITTED');
  const mine = (await w.fac[0].client.get(`/api/preferences/terms/${w.term.id}/mine-status`)).body.data;
  assert.equal(mine.status, 'SUBMITTED');
  const history = (await w.coordC.get(`/api/preferences/terms/${w.term.id}/history?faculty_id=${w.fac[0].profile.id}`)).body.data;
  assert.equal(history.length, 2);
  assert.deepEqual(history.map((revision: any) => revision.status), ['SUBMITTED', 'RETURNED']);
  assert.equal(history[1].feedback, 'Pick the lab subject instead');
  assert.ok(history[1].reviewed_at);
  assert.ok((await w.store.list('audit_log')).some(row => row.action === 'PREFERENCES_RESUBMITTED'));
  await w.close();
});

test('accepting a whole form approves every pending current subject; future interests stay out of eligibility', async () => {
  const w = await world();
  const r = await w.fac[0].client.post(`/api/preferences/terms/${w.term.id}/submit`, {
    current_subjects: [cur(w, 3, 'A'), cur(w, 5, 'A')], future_subjects: [fut(w, 7, 'B')], confirmed: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const accepted = await w.admin.post(`/api/preferences/terms/${w.term.id}/review`, { faculty_id: w.fac[0].profile.id, decision: 'ACCEPT' });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.data.approved_subjects, 2);
  const rows = (await w.store.list('faculty_subject_eligibility')).filter(x => x.faculty_id === w.fac[0].profile.id);
  assert.deepEqual(rows.map(x => x.status).sort(), ['APPROVED', 'APPROVED']);
  assert.ok(!rows.some(x => x.subject_id === w.subj.S7B.id), 'a future interest never becomes eligibility automatically');
  const acceptedRows = (await w.coordC.get(`/api/preferences/terms/${w.term.id}/accepted`)).body.data;
  assert.deepEqual(acceptedRows[0].picks.map((p: any) => p.course_code), ['S3A', 'S5A']);
  const history = (await w.coordC.get(`/api/preferences/terms/${w.term.id}/history?faculty_id=${w.fac[0].profile.id}`)).body.data;
  assert.equal(history[0].status, 'ACCEPTED');
  assert.ok(history[0].reviewed_by);
  assert.equal((await submit(w, w.fac[0].client, validPicks(w, 'B'))).body.error.code, 'SUBMISSION_LOCKED');
  await w.close();
});

test('a coordinator reviews only their own department; a faculty member without a login sees no profile', async () => {
  const w = await world();
  await submit(w, w.fac[0].client, validPicks(w));
  const ecProgram = (await w.admin.post('/api/academic/programs', {
    dept_id: w.ecProf.dept_id, program_code: 'EC', program_name: 'BE EC',
  })).body.data;
  const ecScheme = (await w.admin.post('/api/academic/schemes', {
    program_id: ecProgram.id, scheme_code: 'EC24', effective_from: '2024-07-01', notation: 'CREDIT_UNITS',
  })).body.data;
  const ecSem = (await w.admin.post('/api/academic/semesters', { scheme_id: ecScheme.id, semester_no: 3 })).body.data;
  await w.admin.post('/api/academic/term-semesters', { term_id: w.term.id, semester_id: ecSem.id });
  const ecPicks = [];
  for (let rank = 1; rank <= 3; rank++) {
    const subject = (await w.admin.post('/api/curriculum/subjects', {
      dept_id: w.ecProf.dept_id, course_code: `EC${rank}01`, course_name: `EC Subject ${rank}`,
    })).body.data;
    await w.admin.post('/api/curriculum/lines', { semester_id: ecSem.id, subject_id: subject.id });
    ecPicks.push({ rank, subject_id: subject.id, semester_id: ecSem.id });
  }
  assert.equal((await w.ecClient.get(`/api/preferences/terms/${w.term.id}/options`)).body.data.length, 3);
  assert.equal((await w.ecClient.put(`/api/preferences/terms/${w.term.id}/mine`, { picks: ecPicks, confirmed: true })).status, 200);
  assert.equal((await w.fac[0].client.put(`/api/preferences/terms/${w.term.id}/mine`, { picks: ecPicks, confirmed: true })).body.error.code, 'NOT_OFFERED');
  const ownDeptRows = (await w.coordC.get(`/api/preferences/terms/${w.term.id}/submissions`)).body.data;
  assert.deepEqual(ownDeptRows.map((row: any) => row.faculty_id), [w.fac[0].profile.id]);
  const ecReview = await w.coordC.post(`/api/preferences/terms/${w.term.id}/review`, { faculty_id: w.ecProf.id, decision: 'ACCEPT' });
  assert.equal(ecReview.status, 404);
  const stranger = new Client(w.base);
  assert.equal((await stranger.get(`/api/preferences/terms/${w.term.id}/options`)).status, 401);
  await w.close();
});
