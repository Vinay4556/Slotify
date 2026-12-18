import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { messageOf } from '../components/Session';
import { useSession } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';

interface Profile { id: number; name: string; user_id: number | null }
interface Entry { id: number; day_name: string; start_time: string; end_time: string; status: string; source: string; reason: string | null }
const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

export default function MyAvailability() {
  const { me } = useSession();
  const { terms, termId, setTermId } = useTerms();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [rows, setRows] = useState<Array<{ day_name: string; start_time: string; end_time: string; status: 'AVAILABLE' | 'UNAVAILABLE' }>>([]);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    void api.get<Profile[]>('/api/faculty/profiles').then(list => setProfile(list.find(p => p.user_id === me?.user.id) ?? null)).catch(() => setProfile(null));
  }, [me?.user.id]);
  useEffect(() => {
    if (!profile || termId == null) return;
    void api.get<{ entries: Entry[] }>(`/api/faculty/profiles/${profile.id}/availability?term_id=${termId}`)
      .then(d => { setEntries(d.entries); setRows(d.entries.filter(e => e.source === 'SUBMITTED').map(e => ({ day_name: e.day_name, start_time: e.start_time.slice(0, 5), end_time: e.end_time.slice(0, 5), status: e.status as 'AVAILABLE' | 'UNAVAILABLE' }))); })
      .catch(e => setMsg({ kind: 'error', text: messageOf(e) }));
  }, [profile, termId]);

  const save = async () => {
    if (!profile || termId == null) return;
    try {
      await api.put(`/api/faculty/profiles/${profile.id}/availability`, { term_id: termId, windows: rows });
      setMsg({ kind: 'ok', text: 'Your availability has been saved.' });
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const corrections = entries.filter(e => e.source === 'ADMIN_CORRECTED');

  if (!profile) return <div className="card"><p className="note">Your staff record is not linked to this login yet. Please ask the office.</p></div>;
  return (
    <>
      <div className="card">
        <h2>When I can teach</h2>
        <div className="row"><TermPicker terms={terms} termId={termId} onChange={setTermId} /></div>
        <p className="note">Add the times you are free. Anything you do not enter is treated as unknown, and the timetable will not use it.</p>
      </div>
      {msg && <div className={`msg ${msg.kind}`} role="alert">{msg.text}</div>}
      <div className="card">
        <table>
          <thead><tr><th>Day</th><th>From</th><th>To</th><th>Free or busy</th><th></th></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td><select aria-label={`Day for row ${i + 1}`} value={r.day_name} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, day_name: e.target.value } : x))}>
                  {DAYS.map(d => <option key={d} value={d}>{d}</option>)}</select></td>
                <td><input aria-label={`Start for row ${i + 1}`} value={r.start_time} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, start_time: e.target.value } : x))} placeholder="09:00" /></td>
                <td><input aria-label={`End for row ${i + 1}`} value={r.end_time} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, end_time: e.target.value } : x))} placeholder="13:00" /></td>
                <td><select aria-label={`Status for row ${i + 1}`} value={r.status} onChange={e => setRows(rows.map((x, j) => j === i ? { ...x, status: e.target.value as 'AVAILABLE' | 'UNAVAILABLE' } : x))}>
                  <option value="AVAILABLE">Free</option><option value="UNAVAILABLE">Busy</option></select></td>
                <td><button className="btn secondary" type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <button className="btn secondary" type="button" onClick={() => setRows([...rows, { day_name: 'MON', start_time: '09:00', end_time: '13:00', status: 'AVAILABLE' }])}>Add a time</button>
          <button className="btn" type="button" onClick={() => void save()}>Save</button>
        </div>
      </div>
      {corrections.length > 0 && (
        <div className="card">
          <h2>Changes made by the office</h2>
          <table>
            <thead><tr><th>Day</th><th>Time</th><th>Free or busy</th><th>Reason</th></tr></thead>
            <tbody>{corrections.map(c => (
              <tr key={c.id}><td>{c.day_name}</td><td>{c.start_time.slice(0, 5)}–{c.end_time.slice(0, 5)}</td>
                <td>{c.status === 'AVAILABLE' ? 'Free' : 'Busy'}</td><td>{c.reason}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>
  );
}
