/**
 * Faculty teaching-subjects form.
 *  - "Can teach now": any number of subjects, grouped by semester; each may be marked preferred (guidance only).
 *    The coordinator approves these, and only approved subjects can be allocated.
 *  - "Interested in future": recorded for planning only; never used for this term's allocation.
 * A subject is in at most one of the two lists. Requests and business rules are unchanged.
 */
import { useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import { messageOf } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';
import { Badge, EmptyState, Notice, Msg, Tone, dateTimeLabel } from '../components/kit';

interface Option { subject_id: number; course_code: string; course_name: string; semester_id: number; semester_no: number;
  status: 'AVAILABLE' | 'MINE' | 'FUTURE' }
interface Item { subject_id: number; semester_id: number; semester_no?: number | null; course_code?: string; course_name?: string;
  preferred?: boolean; eligibility_status?: string | null; eligibility_remarks?: string | null }
type FormStatus = 'DRAFT' | 'SUBMITTED' | 'ACCEPTED' | 'RETURNED';
interface Submission {
  id: number | null; revision: number; status: FormStatus; feedback: string | null; remarks: string | null; confirmed?: boolean | null;
  submitted_at: string | null; reviewed_at: string | null; picks: Item[]; current_subjects?: Item[]; future_subjects?: Item[];
  history?: Array<{ revision: number; status: string; submitted_at: string | null; reviewed_at: string | null; feedback: string | null }>;
}
interface Period { status: 'NOT_OPENED' | 'OPEN' | 'CLOSED' }

export const CONFIRMATION_TEXT = 'I confirm that the subjects selected under current teaching capability are subjects I can teach.';
const STATUS_WORDS: Record<FormStatus, { text: string; tone: Tone; detail: string }> = {
  DRAFT: { text: 'Draft saved', tone: 'neutral', detail: 'Your coordinator cannot see your subjects until you send them for approval.' },
  SUBMITTED: { text: 'Waiting for coordinator approval', tone: 'warn', detail: 'You can change your subjects again if your coordinator returns the form.' },
  ACCEPTED: { text: 'Reviewed by your coordinator', tone: 'ok', detail: 'Approved subjects are used to allocate teaching for this term.' },
  RETURNED: { text: 'Returned for correction', tone: 'bad', detail: 'Change your subjects as your coordinator asks, then send them again.' },
};
const ELIGIBILITY_WORDS: Record<string, { text: string; tone: Tone }> = {
  APPROVED: { text: 'Approved', tone: 'ok' }, PENDING: { text: 'Waiting for approval', tone: 'warn' },
  REJECTED: { text: 'Not approved', tone: 'bad' }, WITHDRAWN: { text: 'Removed by you', tone: 'neutral' },
};
const keyOf = (x: { subject_id: number; semester_id: number }) => `${x.semester_id}:${x.subject_id}`;

export default function MyPreferences() {
  const { terms, termId, setTermId } = useTerms();
  const [options, setOptions] = useState<Option[]>([]);
  const [current, setCurrent] = useState<Map<string, { preferred: boolean }>>(new Map());
  const [future, setFuture] = useState<Set<string>>(new Set());
  const [confirmed, setConfirmed] = useState(false);
  const [submission, setSubmission] = useState<Submission | null>(null);
  const [period, setPeriod] = useState<Period | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [saving, setSaving] = useState<'draft' | 'send' | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState('');
  const [dirty, setDirty] = useState(false);

  const load = async (id: number) => {
    const [opts, mine, p] = await Promise.all([
      api.get<Option[]>(`/api/preferences/terms/${id}/options`),
      api.get<Submission | null>(`/api/preferences/terms/${id}/mine-status`),
      api.get<Period>(`/api/preferences/terms/${id}/form-period`).catch(() => null),
    ]);
    setOptions(opts); setSubmission(mine); setPeriod(p);
    const cur = mine?.current_subjects ?? mine?.picks ?? [];
    setCurrent(new Map(cur.map(c => [keyOf(c), { preferred: !!c.preferred }])));
    setFuture(new Set((mine?.future_subjects ?? []).map(keyOf)));
    setConfirmed(!!mine?.confirmed && mine.status !== 'RETURNED');
    setDirty(false);
    setLoaded(true);
  };
  useEffect(() => {
    if (termId == null) return;
    setMsg(null); setLoaded(false);
    void load(termId).catch(e => { setLoaded(true); setMsg({ kind: 'error', text: `Your subjects could not be loaded. ${messageOf(e)}` }); });
  }, [termId]);

  const locked = submission != null && submission.status !== 'DRAFT' && submission.status !== 'RETURNED';
  const closed = period?.status === 'CLOSED' && submission?.status !== 'RETURNED';
  const readOnly = locked || closed;
  const semesters = useMemo(() => [...new Set(options.map(o => o.semester_no))].sort((a, b) => a - b), [options]);
  const eligibilityOf = new Map((submission?.current_subjects ?? []).map(c => [keyOf(c), c]));
  const q = query.trim().toLowerCase();
  const matches = (o: Option) => !q || o.course_code.toLowerCase().includes(q) || o.course_name.toLowerCase().includes(q);

  const changed = () => { setConfirmed(false); setMsg(null); setDirty(true); };
  const toggleCurrent = (o: Option) => {
    if (readOnly) return;
    const k = keyOf(o); const next = new Map(current);
    if (next.has(k)) next.delete(k);
    else { next.set(k, { preferred: false }); if (future.has(k)) { const f = new Set(future); f.delete(k); setFuture(f); } }
    setCurrent(next); changed();
  };
  const togglePreferred = (o: Option) => {
    if (readOnly) return;
    const k = keyOf(o); const next = new Map(current);
    next.set(k, { preferred: !next.get(k)?.preferred }); setCurrent(next); setDirty(true);
  };
  const toggleFuture = (o: Option) => {
    if (readOnly) return;
    const k = keyOf(o); const next = new Set(future);
    if (next.has(k)) next.delete(k);
    else { next.add(k); if (current.has(k)) { const c = new Map(current); c.delete(k); setCurrent(c); } }
    setFuture(next); changed();
  };

  const body = () => ({
    current_subjects: options.filter(o => current.has(keyOf(o))).map(o => ({ subject_id: o.subject_id, semester_id: o.semester_id,
      ...(current.get(keyOf(o))?.preferred ? { preferred: true } : {}) })),
    future_subjects: options.filter(o => future.has(keyOf(o))).map(o => ({ subject_id: o.subject_id, semester_id: o.semester_id })),
  });
  const saveDraft = async () => {
    if (termId == null || readOnly || saving) return;
    setSaving('draft');
    try {
      await api.put(`/api/preferences/terms/${termId}/draft`, { ...body(), confirmed });
      await load(termId);
      setMsg({ kind: 'ok', text: 'Draft saved. Your coordinator cannot see it until you send it for approval.' });
    } catch (e) { setMsg({ kind: 'error', text: `Your draft was not saved. ${messageOf(e)}` }); }
    finally { setSaving(null); }
  };
  const submit = async () => {
    if (termId == null || readOnly || saving) return;
    if (!confirmed) { setMsg({ kind: 'error', text: 'Tick the confirmation before sending your subjects.' }); return; }
    setSaving('send');
    try {
      await api.post(`/api/preferences/terms/${termId}/submit`, { ...body(), confirmed: true });
      await load(termId);
      setMsg({ kind: 'ok', text: 'Subjects sent for approval. Your coordinator will review each subject you can teach.' });
    } catch (e) { setMsg({ kind: 'error', text: `Your subjects were not sent. ${messageOf(e)}` }); }
    finally { setSaving(null); }
  };

  const nothingChosen = current.size === 0 && future.size === 0;
  const canSubmit = !readOnly && !saving && confirmed && !nothingChosen;
  const words = submission ? STATUS_WORDS[submission.status] : null;
  const feedback = submission?.feedback ?? submission?.remarks;
  const chosenNow = options.filter(o => current.has(keyOf(o)));
  const chosenFuture = options.filter(o => future.has(keyOf(o)));
  const resend = submission?.status === 'RETURNED';

  return (
    <>
      <div className="page-intro">
        <p className="page-intro-text">Tell your coordinator which subjects you can teach this term. You can also note subjects you would like to teach later.</p>
        <TermPicker terms={terms} termId={termId} onChange={setTermId} />
      </div>
      {period?.status === 'OPEN' && !submission && <p className="msg info" role="status">Your coordinator has opened this form. Choose your subjects and send them for approval.</p>}
      {closed && <p className="msg warn" role="status">The form is closed for this term. Ask your coordinator if you need to change your subjects.</p>}
      <Notice msg={msg} />

      <div className="capability-layout">
        <section className="card subject-form-section" aria-labelledby="subjects-heading">
          <div className="section-head">
            <div><h2 id="subjects-heading">Subjects offered this term</h2><p className="note">Choose one option for each subject that applies to you. Leave the rest blank.</p></div>
            {options.length > 8 && <div className="section-actions"><label style={{ margin: 0 }}><span className="sr-only">Find a subject</span>
              <input type="search" placeholder="Find by code or name" value={query} onChange={e => setQuery(e.target.value)} style={{ width: 220 }} /></label></div>}
          </div>
          <div className="choice-legend">
            <div><strong>Can teach now</strong><span>You are ready to teach it this term. Your coordinator approves it before it is used for allocation. No limit on how many.</span></div>
            <div><strong>Interested in future</strong><span>You would like to teach it later. Recorded for planning only; never allocated this term.</span></div>
          </div>
          {!loaded && termId != null && <p className="note" role="status">Loading subjects…</p>}
          {loaded && semesters.length === 0 && <EmptyState title="No subjects offered yet">No subjects are offered to your department in this term yet. Your coordinator will open the form when the curriculum is ready.</EmptyState>}
          {semesters.map(n => {
            const rows = options.filter(o => o.semester_no === n && matches(o));
            if (rows.length === 0) return null;
            return (
              <fieldset key={n} className="subject-semester">
                <legend>Semester {n}</legend>
                <div className="subject-table">
                  {rows.map(o => {
                    const k = keyOf(o); const now = current.has(k); const later = future.has(k);
                    const elig = eligibilityOf.get(k);
                    const eligWords = now && elig?.eligibility_status ? ELIGIBILITY_WORDS[elig.eligibility_status] : null;
                    return (
                      <div className={`subject-row${now ? ' selected-now' : later ? ' selected-future' : ''}`} key={k}>
                        <div className="subject-name">
                          <b>{o.course_code}</b> {o.course_name}
                          {(now || eligWords) && <div className="subject-sub">
                            {now && <label className="subject-preferred">
                              <input type="checkbox" checked={!!current.get(k)?.preferred} disabled={readOnly} onChange={() => togglePreferred(o)}
                                aria-label={`Prefer ${o.course_code}`} /> I would prefer to teach this
                            </label>}
                            {eligWords && <Badge tone={eligWords.tone}>{eligWords.text}</Badge>}
                            {now && elig?.eligibility_remarks && <span className="note">{elig.eligibility_remarks}</span>}
                          </div>}
                        </div>
                        <div className="choice-group" role="group" aria-label={`${o.course_code} choice`}>
                          <label><input type="checkbox" checked={now} disabled={readOnly} onChange={() => toggleCurrent(o)}
                            aria-label={`I can teach ${o.course_code} ${o.course_name} (semester ${n})`} /><span aria-hidden="true">Can teach now</span></label>
                          <label><input type="checkbox" checked={later} disabled={readOnly} onChange={() => toggleFuture(o)}
                            aria-label={`Future interest in ${o.course_code} ${o.course_name} (semester ${n})`} /><span aria-hidden="true">Interested in future</span></label>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
          {q && semesters.every(n => options.filter(o => o.semester_no === n && matches(o)).length === 0) && <EmptyState>No subject matches “{query}”.</EmptyState>}
        </section>

        <div className="capability-side">
          <section className="card" aria-labelledby="status-heading">
            <h2 id="status-heading" style={{ marginBottom: 10 }}>Status</h2>
            <p role="status" style={{ margin: 0 }}>{words ? <Badge tone={words.tone}>{words.text}</Badge> : <Badge tone="neutral">Not sent yet</Badge>}
              {submission?.revision ? <span className="note"> Revision {submission.revision}</span> : null}</p>
            <p className="note" style={{ marginTop: 8 }}>{words?.detail ?? 'Choose your subjects, then send them for approval.'}</p>
            {feedback && <div className="feedback"><p style={{ margin: 0 }}>Coordinator feedback: {feedback}</p></div>}
            {submission?.history && submission.history.length > 1 && (
              <details className="preference-history">
                <summary>Earlier revisions</summary>
                <ol>{submission.history.map(item => <li key={item.revision}>
                  Revision {item.revision}: {STATUS_WORDS[item.status as FormStatus]?.text ?? item.status}
                  {item.reviewed_at ? `, reviewed ${dateTimeLabel(item.reviewed_at)}` : ''}
                  {item.feedback ? `. Feedback: ${item.feedback}` : ''}
                </li>)}</ol>
              </details>
            )}
          </section>

          <section className="card" aria-labelledby="summary-heading">
            <h2 id="summary-heading" style={{ marginBottom: 10 }}>Your selection</h2>
            <h3 style={{ marginTop: 0 }}>Subjects I can teach now ({chosenNow.length} selected)</h3>
            {chosenNow.length === 0 ? <p className="note">None yet.</p> : <ul className="review-list">{chosenNow.map(o => <li key={keyOf(o)}>
              <b>{o.course_code}</b> {o.course_name}{current.get(keyOf(o))?.preferred ? ' · preferred' : ''}</li>)}</ul>}
            <h3>Subjects I am interested in teaching in the future ({chosenFuture.length} selected)</h3>
            {chosenFuture.length === 0 ? <p className="note">None.</p> : <ul className="review-list">{chosenFuture.map(o => <li key={keyOf(o)}><b>{o.course_code}</b> {o.course_name}</li>)}</ul>}

            {readOnly ? <p className="note" style={{ marginTop: 14 }}>{locked ? 'Your subjects are with your coordinator. You can change them if the form is returned to you.' : 'The form is closed.'}</p> : <>
              <label className="subject-confirm">
                <input type="checkbox" checked={confirmed} onChange={e => { setConfirmed(e.target.checked); setMsg(null); }} />
                <span>{CONFIRMATION_TEXT}</span>
              </label>
              {nothingChosen && <p className="field-hint note">Choose at least one subject to send the form.</p>}
              {dirty && <p className="field-hint note">You have unsaved changes.</p>}
              <div className="section-actions" style={{ marginTop: 10 }}>
                <button className="btn" type="button" disabled={!canSubmit} onClick={() => void submit()}>
                  {saving === 'send' ? 'Sending…' : resend ? 'Send again for approval' : 'Send for approval'}
                </button>
                <button className="btn secondary" type="button" disabled={!!saving} onClick={() => void saveDraft()}>{saving === 'draft' ? 'Saving…' : 'Save draft'}</button>
              </div>
            </>}
          </section>
        </div>
      </div>
    </>
  );
}
