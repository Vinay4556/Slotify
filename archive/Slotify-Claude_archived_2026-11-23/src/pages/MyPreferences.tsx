import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { messageOf } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';

interface Option { subject_id: number; course_code: string; course_name: string; semester_id: number; semester_no: number;
  faculty_taken: number; faculty_limit: number; status: 'AVAILABLE' | 'BOOKED' | 'MINE' }
interface Rules { max_faculty_per_subject: number; max_picks_per_faculty: number }

export default function MyPreferences() {
  const { terms, termId, setTermId } = useTerms();
  const [options, setOptions] = useState<Option[]>([]);
  const [rules, setRules] = useState<Rules | null>(null);
  const [picked, setPicked] = useState<Option[]>([]);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);

  const load = async (id: number) => {
    const [opts, r] = await Promise.all([
      api.get<Option[]>(`/api/preferences/terms/${id}/options`),
      api.get<Rules>(`/api/preferences/terms/${id}/rules`),
    ]);
    setOptions(opts); setRules(r);
    setPicked(opts.filter(o => o.status === 'MINE'));
  };
  useEffect(() => { if (termId != null) void load(termId).catch(e => setMsg({ kind: 'error', text: messageOf(e) })); }, [termId]);

  const max = rules?.max_picks_per_faculty ?? 3;
  const semesterUsed = (o: Option) => picked.some(p => p.semester_id === o.semester_id && p.subject_id !== o.subject_id);
  const toggle = (o: Option) => {
    setMsg(null);
    if (picked.some(p => p.subject_id === o.subject_id)) { setPicked(picked.filter(p => p.subject_id !== o.subject_id)); return; }
    if (picked.length >= max) { setMsg({ kind: 'warn', text: `You may choose at most ${max} subjects.` }); return; }
    if (semesterUsed(o)) { setMsg({ kind: 'warn', text: 'Each choice must be from a different semester.' }); return; }
    setPicked([...picked, o]);
  };
  const save = async () => {
    if (termId == null) return;
    try {
      await api.put(`/api/preferences/terms/${termId}/mine`, { picks: picked.map((p, i) => ({ rank: i + 1, subject_id: p.subject_id, semester_id: p.semester_id })) });
      setMsg({ kind: 'ok', text: 'Your choices have been sent. The coordinator will review them.' });
      await load(termId);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  return (
    <>
      <div className="card">
        <h2>My subject preferences</h2>
        <div className="row"><TermPicker terms={terms} termId={termId} onChange={setTermId} /></div>
        {rules && <p className="note">Choose up to {rules.max_picks_per_faculty} subjects, each from a different semester.
          A subject can be taken by up to {rules.max_faculty_per_subject} teachers; after that it shows as booked.</p>}
      </div>
      {msg && <div className={`msg ${msg.kind}`} role="alert">{msg.text}</div>}
      <div className="card">
        <h2>Chosen: {picked.length} of {max}</h2>
        {picked.length === 0 ? <p className="note">You have not chosen any subject yet.</p> : (
          <ol>{picked.map(p => <li key={p.subject_id}>{p.course_code} — {p.course_name} (semester {p.semester_no})</li>)}</ol>
        )}
        <button className="btn" type="button" disabled={picked.length === 0} onClick={() => void save()}>Send my choices</button>
      </div>
      <div className="card">
        <table>
          <thead><tr><th>Semester</th><th>Code</th><th>Subject</th><th>Teachers</th><th style={{ width: 140 }}></th></tr></thead>
          <tbody>
            {options.map(o => {
              const chosen = picked.some(p => p.subject_id === o.subject_id);
              return (
                <tr key={`${o.semester_id}:${o.subject_id}`}>
                  <td>{o.semester_no}</td><td>{o.course_code}</td><td>{o.course_name}</td>
                  <td>{o.faculty_taken} of {o.faculty_limit}</td>
                  <td>
                    {o.status === 'BOOKED' && !chosen ? <span className="status BLOCKER">Booked</span> : (
                      <button className={chosen ? 'btn' : 'btn secondary'} type="button" onClick={() => toggle(o)}>
                        {chosen ? 'Chosen — remove' : 'Choose'}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
