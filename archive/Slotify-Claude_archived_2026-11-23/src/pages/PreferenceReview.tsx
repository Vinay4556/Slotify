import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Notice, Msg, Table, useList } from '../components/kit';
import { messageOf, useSession } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';

interface Submission { faculty_id: number; name: string; status: string; remarks: string | null; picks: Array<{ rank: number; course_code: string; semester_id: number }> }
interface Rules { max_faculty_per_subject: number; max_picks_per_faculty: number; set: boolean }
const WORDS: Record<string, string> = { SUBMITTED: 'Waiting for review', ACCEPTED: 'Accepted', RETURNED: 'Sent back' };

export default function PreferenceReview() {
  const { me } = useSession();
  const { terms, termId, setTermId } = useTerms();
  const subs = useList<Submission>(termId ? `/api/preferences/terms/${termId}/submissions` : null);
  const [rules, setRules] = useState<Rules | null>(null);
  const [remarks, setRemarks] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<Msg | null>(null);
  useEffect(() => { if (termId != null) void api.get<Rules>(`/api/preferences/terms/${termId}/rules`).then(setRules).catch(() => setRules(null)); }, [termId]);

  const review = async (s: Submission, decision: 'ACCEPT' | 'RETURN') => {
    try {
      await api.post(`/api/preferences/terms/${termId}/review`, { faculty_id: s.faculty_id, decision, remarks: remarks[s.faculty_id] ?? null });
      setMsg({ kind: 'ok', text: decision === 'ACCEPT' ? `${s.name}'s choices are accepted.` : `${s.name}'s choices were sent back.` });
      await subs.reload();
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const saveRules = async () => {
    if (!rules || termId == null) return;
    try { await api.put(`/api/preferences/terms/${termId}/rules`, { max_faculty_per_subject: rules.max_faculty_per_subject, max_picks_per_faculty: rules.max_picks_per_faculty }); setMsg({ kind: 'ok', text: 'Limits saved.' }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  return (
    <>
      <div className="card">
        <h2>Review subject preferences</h2>
        <div className="row"><TermPicker terms={terms} termId={termId} onChange={setTermId} /></div>
        {rules && <p className="note">Each teacher may choose up to {rules.max_picks_per_faculty} subjects; each subject takes up to {rules.max_faculty_per_subject} teachers. Accepting a choice does not assign a class; that is done in Allocation.</p>}
      </div>
      {me?.user.role === 'ADMIN' && rules && (
        <div className="card">
          <h2>Limits for this term</h2>
          <div className="row">
            <label><span>Choices per teacher (1 to 3)</span><input type="number" min={1} max={3} value={rules.max_picks_per_faculty} onChange={e => setRules({ ...rules, max_picks_per_faculty: Number(e.target.value) })} /></label>
            <label><span>Teachers per subject (1 to 3)</span><input type="number" min={1} max={3} value={rules.max_faculty_per_subject} onChange={e => setRules({ ...rules, max_faculty_per_subject: Number(e.target.value) })} /></label>
          </div>
          <button className="btn" type="button" onClick={() => void saveRules()}>Save limits</button>
        </div>
      )}
      <Notice msg={msg} />
      <div className="card"><Table rows={subs.rows} keyOf={r => r.faculty_id} empty="No choices have been sent yet." columns={[
        { label: 'Teacher', render: r => r.name },
        { label: 'Choices', render: r => <ol style={{ margin: 0, paddingLeft: 18 }}>{r.picks.map(p => <li key={p.rank}>{p.course_code}</li>)}</ol> },
        { label: 'Status', render: r => <><span className={`status ${r.status === 'ACCEPTED' ? 'PASSED' : r.status === 'RETURNED' ? 'BLOCKER' : 'WARNING'}`}>{WORDS[r.status] ?? r.status}</span>{r.remarks ? <div className="note">{r.remarks}</div> : null}</> },
        { label: 'Decide', render: r => r.status === 'ACCEPTED' ? null : (
          <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className="btn" type="button" onClick={() => void review(r, 'ACCEPT')}>Accept</button>
            <input aria-label={`Reason for ${r.name}`} placeholder="Reason, if sending back" value={remarks[r.faculty_id] ?? ''} onChange={e => setRemarks({ ...remarks, [r.faculty_id]: e.target.value })} />
            <button className="btn secondary" type="button" disabled={(remarks[r.faculty_id] ?? '').trim().length < 3} onClick={() => void review(r, 'RETURN')}>Send back</button>
          </span>) },
      ]} /></div>
    </>
  );
}
