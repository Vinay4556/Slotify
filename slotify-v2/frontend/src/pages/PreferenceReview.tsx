/**
 * Coordinator review of faculty teaching-subject forms.
 * The coordinator approves (or removes, with a reason) each subject a teacher says they can teach now.
 * Only approved subjects can be allocated. Future interests are separate and are never eligibility unless
 * the coordinator explicitly approves one, with a reason. Requests and rules are unchanged.
 */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { Badge, EmptyState, Figures, Notice, Msg, Table, Tone, dateLabel, useConfirm, useList } from '../components/kit';
import { messageOf, useSession } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';
import { useOptionalAcademicContext } from '../components/AcademicContext';

type FormState = 'NOT_SUBMITTED' | 'DRAFT' | 'SUBMITTED' | 'RETURNED' | 'REVIEWED' | 'LEGACY_ACCEPTED';
interface SubjectRow { subject_id: number; semester_id: number; semester_no: number | null; course_code: string; course_name: string;
  preferred?: boolean; status?: string; remarks?: string | null; approved_as_current?: boolean }
interface FacultyRow { faculty_id: number; name: string; staff_code: string | null; is_active: boolean; has_login: boolean; form_state: FormState;
  revision: number | null; submitted_at: string | null; feedback: string | null; current: SubjectRow[]; future: SubjectRow[];
  approved_count: number; pending_count: number }
interface CoverageRow { subject_id: number; semester_id: number; semester_no: number; course_code: string; course_name: string;
  approved_faculty: Array<{ faculty_id: number; name: string }>; approved_count: number; pending_count: number; status: 'OK' | 'PENDING_ONLY' | 'NONE' }
interface Overview { department_id: number; form_period: { status: 'NOT_OPENED' | 'OPEN' | 'CLOSED' };
  counts: { faculty: number; not_submitted: number; pending_review: number; returned: number; reviewed: number; with_approved_eligibility: number; subjects_without_approved_faculty: number };
  faculty: FacultyRow[]; subjects: CoverageRow[] }
interface Rules { max_faculty_per_subject: number; set: boolean }
interface HistoryRow { faculty_id: number; name: string; revision: number; status: string; submitted_at: string | null; reviewed_at: string | null; feedback: string | null;
  current_subjects?: SubjectRow[]; future_subjects?: SubjectRow[] }

const FORM_WORDS: Record<FormState, { text: string; tone: Tone }> = {
  NOT_SUBMITTED: { text: 'Not submitted', tone: 'bad' }, DRAFT: { text: 'Draft, not sent', tone: 'bad' },
  SUBMITTED: { text: 'Waiting for review', tone: 'warn' }, RETURNED: { text: 'Returned for correction', tone: 'warn' },
  REVIEWED: { text: 'Reviewed', tone: 'ok' }, LEGACY_ACCEPTED: { text: 'Accepted (earlier form)', tone: 'ok' },
};
const SUBJECT_WORDS: Record<string, { text: string; tone: Tone }> = {
  APPROVED: { text: 'Approved', tone: 'ok' }, PENDING: { text: 'Pending', tone: 'warn' },
  REJECTED: { text: 'Removed', tone: 'bad' }, WITHDRAWN: { text: 'Withdrawn', tone: 'neutral' },
};
const COVERAGE_WORDS: Record<CoverageRow['status'], { text: string; tone: Tone }> = {
  OK: { text: 'Has approved teacher', tone: 'ok' }, PENDING_ONLY: { text: 'Only pending selections', tone: 'warn' }, NONE: { text: 'No approved teacher', tone: 'bad' },
};
const HISTORY_WORDS: Record<string, string> = { DRAFT: 'Draft', SUBMITTED: 'Sent', ACCEPTED: 'Reviewed', RETURNED: 'Returned' };
const subjectKey = (f: number, s: SubjectRow) => `${f}:${s.semester_id}:${s.subject_id}`;
type Filter = 'ALL' | 'SUBMITTED' | 'PENDING' | 'REVIEWED';

export default function PreferenceReview() {
  const { me } = useSession();
  const academic = useOptionalAcademicContext();
  const { terms, termId, setTermId } = useTerms();
  const isAdmin = me?.user.role === 'ADMIN';
  const departmentId = academic?.value?.context.department_id ?? me?.user.department_id ?? null;
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState('');
  const [rules, setRules] = useState<Rules | null>(null);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [removing, setRemoving] = useState<Record<string, boolean>>({});
  const [feedback, setFeedback] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const deptQuery = isAdmin && departmentId != null ? `?department_id=${departmentId}` : '';
  const history = useList<HistoryRow>(showHistory && termId ? `/api/preferences/terms/${termId}/history` : null);

  const reload = useCallback(async () => {
    if (termId == null || (isAdmin && departmentId == null)) { setOverview(null); return; }
    try { setOverview(await api.get<Overview>(`/api/preferences/terms/${termId}/eligibility` + deptQuery)); setLoadError(''); }
    catch (e) { setOverview(null); setLoadError(`Teaching subjects could not be loaded. ${messageOf(e)}`); }
  }, [termId, deptQuery, isAdmin, departmentId]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (termId == null) return;
    void api.get<Rules>(`/api/preferences/terms/${termId}/rules`).then(setRules).catch(() => setRules(null));
  }, [termId]);

  const act = async (label: string, run: () => Promise<unknown>) => {
    setBusy(true); setMsg(null);
    try { await run(); setMsg({ kind: 'ok', text: label }); await Promise.all([reload(), showHistory ? history.reload() : Promise.resolve()]); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
    finally { setBusy(false); }
  };
  const decide = (f: FacultyRow, s: SubjectRow, decision: 'APPROVE' | 'REJECT') => act(
    decision === 'APPROVE' ? `${s.course_code} approved for ${f.name}.` : `${s.course_code} removed from ${f.name}'s approved subjects.`,
    () => api.post(`/api/preferences/terms/${termId}/eligibility/decisions`, { faculty_id: f.faculty_id,
      decisions: [{ subject_id: s.subject_id, semester_id: s.semester_id, decision, remarks: notes[subjectKey(f.faculty_id, s)]?.trim() || null }] }));
  const approveAll = (f: FacultyRow) => act(`All pending subjects approved for ${f.name}.`,
    () => api.post(`/api/preferences/terms/${termId}/review`, { faculty_id: f.faculty_id, decision: 'ACCEPT', remarks: null }));
  const returnForm = (f: FacultyRow) => act(`${f.name}'s form was returned for correction. They have been notified.`,
    () => api.post(`/api/preferences/terms/${termId}/review`, { faculty_id: f.faculty_id, decision: 'RETURN', remarks: feedback[f.faculty_id] ?? '' }));
  const approveFuture = (f: FacultyRow, s: SubjectRow) => act(`${s.course_code} approved as a subject ${f.name} can teach now.`,
    () => api.post(`/api/preferences/terms/${termId}/eligibility/future-approvals`, { faculty_id: f.faculty_id, subject_id: s.subject_id,
      semester_id: s.semester_id, remarks: notes[`F${subjectKey(f.faculty_id, s)}`]?.trim() ?? '' }));
  const setPeriod = async (status: 'OPEN' | 'CLOSED') => {
    if (status === 'CLOSED' && !(await confirm({ title: 'Close the form?', confirmLabel: 'Close the form',
      body: <p>Faculty will no longer be able to send or change their subjects for this term. You can open it again later.</p> }))) return;
    await act(status === 'OPEN' ? 'The form is open. Faculty have been notified.' : 'The form is closed.',
      () => api.put(`/api/preferences/terms/${termId}/form-period`, { status, ...(isAdmin ? { department_id: departmentId } : {}) }));
  };
  const saveRules = () => rules && act('Teachers-per-subject limit saved.',
    () => api.put(`/api/preferences/terms/${termId}/rules`, { max_faculty_per_subject: rules.max_faculty_per_subject }));

  const all = overview?.faculty ?? [];
  const groupOf = (f: FacultyRow): Filter => f.form_state === 'SUBMITTED' ? 'SUBMITTED'
    : ['NOT_SUBMITTED', 'DRAFT', 'RETURNED'].includes(f.form_state) ? 'PENDING' : 'REVIEWED';
  const q = search.trim().toLowerCase();
  const rows = all.filter(f => (filter === 'ALL' || groupOf(f) === filter) && (!q || f.name.toLowerCase().includes(q) || (f.staff_code ?? '').toLowerCase().includes(q)))
    .sort((a, b) => ['SUBMITTED', 'PENDING', 'REVIEWED'].indexOf(groupOf(a)) - ['SUBMITTED', 'PENDING', 'REVIEWED'].indexOf(groupOf(b)) || a.name.localeCompare(b.name));
  const period = overview?.form_period.status ?? 'NOT_OPENED';
  const pills: Array<[Filter, string, number]> = [['ALL', 'All', all.length], ['SUBMITTED', 'Waiting for review', all.filter(f => groupOf(f) === 'SUBMITTED').length],
    ['PENDING', 'Not sent or returned', all.filter(f => groupOf(f) === 'PENDING').length], ['REVIEWED', 'Reviewed', all.filter(f => groupOf(f) === 'REVIEWED').length]];

  return (
    <>
      {confirmDialog}
      <div className="page-intro">
        <p className="page-intro-text">Approve the subjects each teacher can teach now. Only approved subjects are used for allocation. Future interests are listed separately and are never allocated unless you approve one with a reason.</p>
        <TermPicker terms={terms} termId={termId} onChange={setTermId} />
      </div>
      {isAdmin && departmentId == null && <p className="msg warn">Choose a department in the working context above to review its teachers.</p>}
      <Notice msg={msg} />
      {loadError && <Notice msg={{ kind: 'error', text: loadError }} />}

      {overview && <section className="card" aria-label="Submission period">
        <div className="eligibility-period" style={{ justifyContent: 'space-between' }}>
          <div className="eligibility-period">
            <span>Submission period</span>
            <Badge tone={period === 'OPEN' ? 'ok' : period === 'CLOSED' ? 'bad' : 'neutral'}>{period === 'OPEN' ? 'Open' : period === 'CLOSED' ? 'Closed' : 'Not opened yet'}</Badge>
            <span className="note">{period === 'OPEN' ? 'Faculty can send and change their subjects.' : 'Faculty cannot send subjects until you open the form.'}</span>
          </div>
          {period !== 'OPEN'
            ? <button className="btn" type="button" disabled={busy} onClick={() => void setPeriod('OPEN')}>Open the form for faculty</button>
            : <button className="btn secondary" type="button" disabled={busy} onClick={() => void setPeriod('CLOSED')}>Close the form</button>}
        </div>
      </section>}

      {overview && <Figures label="Faculty form counts" items={[
        { label: 'Teachers', value: overview.counts.faculty },
        { label: 'Waiting for review', value: overview.counts.pending_review, attention: overview.counts.pending_review > 0 },
        { label: 'Not sent yet', value: overview.counts.not_submitted },
        { label: 'Returned', value: overview.counts.returned },
        { label: 'Reviewed', value: overview.counts.reviewed },
        { label: 'Subjects without an approved teacher', value: overview.counts.subjects_without_approved_faculty, attention: overview.counts.subjects_without_approved_faculty > 0 },
      ]} />}

      {overview && <section className="card" aria-labelledby="forms-heading">
        <div className="section-head"><div><h2 id="forms-heading">Teachers</h2><p className="note">Open a teacher to review their subjects. Teachers waiting for review are listed first.</p></div></div>
        <div className="table-toolbar">
          <div className="filter-pills" role="group" aria-label="Show teachers">
            {pills.map(([key, label, n]) => <button key={key} type="button" className="filter-pill" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}<b>{n}</b></button>)}
          </div>
          <label><span className="sr-only">Find a teacher</span><input type="search" placeholder="Find a teacher" value={search} onChange={e => setSearch(e.target.value)} /></label>
        </div>
        {rows.length === 0 ? <EmptyState>No teachers match this filter.</EmptyState> : <div className="scroll">{rows.map(f => {
          const words = FORM_WORDS[f.form_state];
          const reviewable = f.form_state === 'SUBMITTED' || f.form_state === 'REVIEWED';
          return <details className="review-row" key={f.faculty_id} open={f.form_state === 'SUBMITTED'}>
            <summary>
              <span><strong>{f.name}</strong>{f.staff_code && <span className="note"> · {f.staff_code}</span>}{!f.has_login && <span className="note"> · no sign-in account</span>}</span>
              <span className="note">{f.current.length === 0 ? 'No subjects sent' : `${f.approved_count} approved${f.pending_count ? `, ${f.pending_count} pending` : ''}`}{f.future.length ? ` · ${f.future.length} future interest` : ''}</span>
              <Badge tone={words.tone}>{words.text}</Badge>
              {f.submitted_at ? <span className="note">Sent {dateLabel(f.submitted_at)}</span> : <span />}
            </summary>
            <div className="review-body">
              <div>
                <h3>Can teach now</h3>
                {f.current.length === 0 ? <p className="note">{f.form_state === 'NOT_SUBMITTED' ? 'This teacher has not sent the form yet.' : 'No subjects selected.'}</p> : <ul className="eligibility-list">
                  {f.current.map(s => { const k = subjectKey(f.faculty_id, s); const st = SUBJECT_WORDS[s.status ?? ''];
                    const canDecide = reviewable && (s.status === 'PENDING' || s.status === 'APPROVED' || s.status === 'REJECTED');
                    const showReason = s.status === 'PENDING' || removing[k];
                    return <li key={k}>
                      <div className="eligibility-line">
                        <span>Sem {s.semester_no ?? '—'} · <b>{s.course_code}</b> {s.course_name}{s.preferred ? <span className="note"> · preferred</span> : null}</span>
                        <span className="section-actions">
                          {st && <Badge tone={st.tone}>{st.text}</Badge>}
                          {canDecide && s.status !== 'APPROVED' && <button className="btn small" type="button" disabled={busy} onClick={() => void decide(f, s, 'APPROVE')}>Approve</button>}
                          {canDecide && s.status === 'APPROVED' && !removing[k] && <button className="btn ghost small" type="button" onClick={() => setRemoving({ ...removing, [k]: true })}>Remove…</button>}
                        </span>
                      </div>
                      {s.remarks && <p className="note" style={{ margin: '4px 0 0' }}>{s.remarks}</p>}
                      {canDecide && s.status !== 'REJECTED' && showReason && <div className="eligibility-actions">
                        <input aria-label={`Reason to remove ${s.course_code} for ${f.name}`} placeholder="Reason for removing (sent to the teacher)" value={notes[k] ?? ''}
                          onChange={e => setNotes({ ...notes, [k]: e.target.value })} />
                        <button className="btn danger small" type="button" disabled={busy || (notes[k] ?? '').trim().length < 3} onClick={() => void decide(f, s, 'REJECT')}>Remove</button>
                        {removing[k] && <button className="btn ghost small" type="button" onClick={() => setRemoving({ ...removing, [k]: false })}>Cancel</button>}
                      </div>}
                    </li>; })}
                </ul>}
                {f.future.length > 0 && <>
                  <h3 style={{ marginTop: 14 }}>Interested in future</h3>
                  <p className="note" style={{ marginBottom: 6 }}>Not used for allocation unless you approve one now, with a reason.</p>
                  <ul className="eligibility-list">{f.future.map(s => { const k = `F${subjectKey(f.faculty_id, s)}`;
                    return <li key={k}>
                      <div className="eligibility-line"><span>Sem {s.semester_no ?? '—'} · <b>{s.course_code}</b> {s.course_name}</span>
                        {s.approved_as_current && <Badge tone="ok">Approved to teach now</Badge>}</div>
                      {!s.approved_as_current && <div className="eligibility-actions">
                        <input aria-label={`Reason to approve ${s.course_code} now for ${f.name}`} placeholder="Reason to approve it now" value={notes[k] ?? ''}
                          onChange={e => setNotes({ ...notes, [k]: e.target.value })} />
                        <button className="btn secondary small" type="button" disabled={busy || (notes[k] ?? '').trim().length < 3} onClick={() => void approveFuture(f, s)}>Approve as current</button>
                      </div>}
                    </li>; })}</ul>
                </>}
              </div>
              <div>
                <h3>Decision</h3>
                {f.form_state !== 'SUBMITTED' ? <div className="preference-review-actions">
                  <p className="note" style={{ margin: 0 }}>{f.form_state === 'REVIEWED' ? 'This form has been reviewed. You can still approve or remove single subjects.' : f.form_state === 'RETURNED' ? 'Returned. Waiting for the teacher to send it again.' : 'Nothing to decide until the teacher sends the form.'}</p>
                  {f.feedback && <div className="feedback"><strong>Feedback sent</strong>{f.feedback}</div>}
                </div> : <div className="preference-review-actions">
                  <button className="btn" type="button" style={{ width: '100%' }} disabled={busy || f.pending_count === 0} onClick={() => void approveAll(f)}>Approve all pending</button>
                  <hr className="divider" />
                  <label><span>Feedback for correction</span>
                    <textarea aria-label={`Feedback for ${f.name}`} placeholder="What should the teacher change?" value={feedback[f.faculty_id] ?? ''}
                      onChange={e => setFeedback({ ...feedback, [f.faculty_id]: e.target.value })} />
                    <span className="field-hint">The teacher sees this message. At least 3 characters.</span></label>
                  <button className="btn secondary" type="button" disabled={busy || (feedback[f.faculty_id] ?? '').trim().length < 3} onClick={() => void returnForm(f)}>Return for correction</button>
                </div>}
              </div>
            </div>
          </details>;
        })}</div>}
      </section>}

      {overview && <section className="card" aria-labelledby="coverage-heading">
        <div className="section-head"><div><h2 id="coverage-heading">Subject coverage</h2><p className="note">Subjects without an approved teacher cannot be allocated automatically.</p></div></div>
        <Table rows={[...overview.subjects].sort((a, b) => ({ NONE: 0, PENDING_ONLY: 1, OK: 2 }[a.status] - { NONE: 0, PENDING_ONLY: 1, OK: 2 }[b.status]) || a.semester_no - b.semester_no)}
          keyOf={s => `${s.semester_id}:${s.subject_id}`} empty="No subjects are offered in this term." columns={[
          { label: 'Semester', render: s => s.semester_no },
          { label: 'Subject', render: s => <><b>{s.course_code}</b> {s.course_name}</> },
          { label: 'Approved teachers', render: s => s.approved_faculty.length ? s.approved_faculty.map(f => f.name).join(', ') : <span className="note">None</span> },
          { label: 'Pending', render: s => s.pending_count },
          { label: 'Status', render: s => <Badge tone={COVERAGE_WORDS[s.status].tone}>{COVERAGE_WORDS[s.status].text}</Badge> },
        ]} />
      </section>}

      {isAdmin && rules && termId != null && <section className="card" aria-labelledby="rules-heading">
        <h2 id="rules-heading">Teachers per subject</h2>
        <p className="note" style={{ marginBottom: 12 }}>The most teachers who can share one subject in a semester.</p>
        <div className="row">
          <label style={{ maxWidth: 220 }}><span>Teachers per subject (1 to 3)</span>
            <input type="number" min={1} max={3} value={rules.max_faculty_per_subject} onChange={e => setRules({ ...rules, max_faculty_per_subject: Number(e.target.value) })} /></label>
          <button className="btn" type="button" disabled={busy || rules.max_faculty_per_subject < 1 || rules.max_faculty_per_subject > 3} onClick={() => void saveRules()}>Save limit</button>
        </div>
      </section>}

      <section className="card" aria-labelledby="history-heading">
        <div className="section-head">
          <div><h2 id="history-heading">Review history</h2><p className="note">Earlier revisions and decisions, with dates and feedback.</p></div>
          <div className="section-actions"><button className="btn secondary small" type="button" onClick={() => setShowHistory(!showHistory)}>{showHistory ? 'Hide history' : 'Show history'}</button></div>
        </div>
        {showHistory && <Table rows={history.rows} keyOf={r => `${r.faculty_id}:${r.revision}`} empty={history.loading ? 'Loading review history…' : 'No earlier revisions yet.'} columns={[
          { label: 'Teacher', render: r => r.name },
          { label: 'Revision', render: r => r.revision },
          { label: 'Can teach now', render: r => (r.current_subjects ?? []).map(s => s.course_code).join(', ') || '—' },
          { label: 'Future interest', render: r => (r.future_subjects ?? []).map(s => s.course_code).join(', ') || '—' },
          { label: 'Status', render: r => HISTORY_WORDS[r.status] ?? r.status },
          { label: 'Sent / reviewed', render: r => <>{r.submitted_at ? dateLabel(r.submitted_at) : 'Draft'}<br /><span className="note">{r.reviewed_at ? dateLabel(r.reviewed_at) : 'Not reviewed'}</span></> },
          { label: 'Feedback', render: r => r.feedback ?? '—' },
        ]} />}
      </section>
    </>
  );
}
