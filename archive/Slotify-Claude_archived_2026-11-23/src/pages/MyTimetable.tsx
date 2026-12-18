import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { messageOf } from '../components/Session';

export interface PublishedSession {
  day_name: string; start_time: string; end_time: string; subject_code: string; subject_name: string;
  component: string; teacher: string; room: string; division: string; batch: string | null;
}
interface Published { date: string; version_id: number | null; effective_from?: string | null; sessions: PublishedSession[] }
interface Term { id: number; parity: string; start_date: string; end_date: string }

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DAY_LABEL: Record<string, string> = { MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday', FRI: 'Friday', SAT: 'Saturday' };

/** The times used by the person's own classes, in order. */
export function timesOf(sessions: PublishedSession[]): string[] {
  return [...new Set(sessions.map(s => `${s.start_time}-${s.end_time}`))].sort();
}

export default function MyTimetable() {
  const [terms, setTerms] = useState<Term[]>([]);
  const [termId, setTermId] = useState<number | null>(null);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [data, setData] = useState<Published | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    void api.get<Term[]>('/api/academic/terms').then(t => {
      setTerms(t);
      if (t.length) setTermId(t[t.length - 1].id);
    }).catch(e => setError(messageOf(e)));
  }, []);

  useEffect(() => {
    if (termId == null) return;
    setError('');
    void api.get<Published>(`/api/timetable/terms/${termId}/published?date=${date}`)
      .then(setData).catch(e => { setData(null); setError(messageOf(e)); });
  }, [termId, date]);

  const times = data ? timesOf(data.sessions) : [];
  return (
    <>
      <div className="card">
        <div className="section-heading"><div><h2>My timetable</h2><p className="note">Published sessions for your account and selected date.</p></div>{data?.version_id != null && <span className="status PASSED">Published</span>}</div>
        <div className="row">
          <label><span>Term</span>
            <select value={termId ?? ''} onChange={e => setTermId(Number(e.target.value))}>
              {terms.map(t => <option key={t.id} value={t.id}>{t.parity} · {t.start_date} to {t.end_date}</option>)}
            </select>
          </label>
          <label><span>On this date</span>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} />
          </label>
        </div>
        {data?.effective_from && <p className="note">In force from {data.effective_from}.</p>}
      </div>
      {error && <div className="msg error" role="alert">{error}</div>}
      <div className="card">
        {!data || data.version_id == null ? (
          <p className="note">No timetable is published for this date yet.</p>
        ) : data.sessions.length === 0 ? (
          <p className="note">You have no classes in this timetable.</p>
        ) : (
          <div className="scroll timetable-scroll"><table className="grid timetable-grid">
            <thead><tr><th>Day</th>{times.map(t => <th key={t} className="center">{t.replace('-', ' – ')}</th>)}</tr></thead>
            <tbody>
              {DAYS.map(day => (
                <tr key={day}>
                  <th>{DAY_LABEL[day]}</th>
                  {times.map(t => {
                    const [start] = t.split('-');
                    const here = data.sessions.filter(s => s.day_name === day && s.start_time === start);
                    return (
                      <td key={t} className="center">
                        {here.map((s, i) => (
                          <div className="timetable-session" key={`${s.subject_code}-${s.division}-${s.batch ?? ''}-${i}`}>
                            <span className={`component-tag ${s.component.toLowerCase()}`}>{s.component}</span>
                            <strong>{s.subject_code}{s.batch ? ` · ${s.batch}` : ''}</strong>
                            <span className="note">{s.subject_name}</span>
                            <span className="note">{s.teacher} · {s.room}</span>
                            <span className="note">Division {s.division}</span>
                          </div>
                        ))}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </div>
    </>
  );
}
