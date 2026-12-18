import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { messageOf } from '../components/Session';
import TermPicker from '../components/TermPicker';
import { useNarrow } from '../components/OfficialTimetable';
import { Badge, EmptyState, clockLabel, componentClass, componentWord, dateLabel } from '../components/kit';

export interface PublishedSession {
  day_name: string; start_time: string; end_time: string; subject_code: string; subject_name: string;
  component: string; teacher: string; room: string; division: string; batch: string | null;
}
interface Published {
  date: string; version_id: number | null; effective_from?: string | null; sessions: PublishedSession[];
  publication_override?: { kind: string; rules: string[]; reason: string; violation_count: number } | null;
}
interface Term { id: number; year_id: number; parity: string; start_date: string; end_date: string }

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const DAY_LABEL: Record<string, string> = { MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday', FRI: 'Friday', SAT: 'Saturday' };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** The times used by the person's own classes, in order. */
export function timesOf(sessions: PublishedSession[]): string[] {
  return [...new Set(sessions.map(s => `${s.start_time}-${s.end_time}`))].sort();
}

function SessionBlock({ s, showTime }: { s: PublishedSession; showTime?: boolean }) {
  return (
    <div className={`session-block ${componentClass(s.component)}`}>
      {showTime && <time>{clockLabel(s.start_time)} to {clockLabel(s.end_time)} · {componentWord(s.component)}</time>}
      {!showTime && <span className={`type-tag ${componentClass(s.component)}`} style={{ marginBottom: 3 }}>{componentWord(s.component)}</span>}
      <strong className="timetable-session-code">{s.subject_code}{s.batch ? ` · ${s.batch}` : ''}</strong>
      <span className="timetable-session-name">{s.subject_name}</span>
      <span className="timetable-session-meta">{s.teacher}</span>
      <span className="timetable-session-meta">{s.room} · Division {s.division}</span>
    </div>
  );
}

export default function MyTimetable() {
  const [terms, setTerms] = useState<Term[]>([]);
  const [termId, setTermId] = useState<number | null>(null);
  const [date, setDate] = useState(today);
  const [data, setData] = useState<Published | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const narrow = useNarrow();

  useEffect(() => {
    void api.get<Term[]>('/api/academic/terms').then(t => {
      setTerms(t);
      if (t.length) setTermId(t[t.length - 1].id);
    }).catch(e => setError(`The list of terms could not be loaded. ${messageOf(e)}`));
  }, []);

  useEffect(() => {
    if (termId == null) return;
    setError(''); setLoading(true);
    void api.get<Published>(`/api/timetable/terms/${termId}/published?date=${date}`)
      .then(setData).catch(e => { setData(null); setError(`Your timetable could not be loaded. ${messageOf(e)}`); })
      .finally(() => setLoading(false));
  }, [termId, date]);

  const times = data ? timesOf(data.sessions) : [];
  const activeDays = data ? new Set(data.sessions.map(s => s.day_name)).size : 0;
  const days = DAYS.filter(d => d !== 'SAT' || data?.sessions.some(s => s.day_name === 'SAT'));
  return (
    <>
      <section className="card timetable-controls" aria-label="Timetable filters">
        <div className="section-head">
          <div><h2>Timetable in use</h2><p className="note">Your classes from the published timetable on the date you choose.</p></div>
          {data?.version_id != null && <div className="section-actions"><Badge tone="ok">Published</Badge></div>}
        </div>
        <div className="toolbar">
          <TermPicker terms={terms} termId={termId} onChange={setTermId} always />
          <label><span>On this date</span>
            <input type="date" value={date} onChange={e => setDate(e.target.value)} />
          </label>
          {date !== today() && <button className="btn secondary" type="button" onClick={() => setDate(today())}>Today</button>}
        </div>
        {data?.effective_from && <p className="note timetable-effective-date">This timetable is in use from {dateLabel(data.effective_from)}.</p>}
        {data?.publication_override && (
          <p className="msg warn" role="status">
            DEMONSTRATION ONLY: This timetable was published with a scheduling-rule override ({data.publication_override.rules.join(', ')}, {data.publication_override.violation_count} violations). Reason: {data.publication_override.reason}
          </p>
        )}
      </section>
      {error && <div className="msg error" role="alert">{error}</div>}
      <section className="card timetable-card" aria-label="Weekly timetable">
        {loading && !data ? <p className="note" role="status">Loading your timetable…</p>
          : !data || data.version_id == null ? <EmptyState title="No timetable is published for this date">Your timetable appears here once your department publishes it. Choose a later date if a timetable starts in the future.</EmptyState>
          : data.sessions.length === 0 ? <EmptyState>You have no classes in the timetable for this date.</EmptyState>
          : (
          <>
            <div className="section-head">
              <div><h2>Weekly schedule</h2><p className="note">Arranged by day and period.</p></div>
              <div className="section-actions legend" aria-label={`${data.sessions.length} ${data.sessions.length === 1 ? 'class' : 'classes'} across ${activeDays} ${activeDays === 1 ? 'day' : 'days'}`}>
                <span><b>{data.sessions.length}</b>&nbsp;{data.sessions.length === 1 ? 'class' : 'classes'}</span>
                <span><b>{activeDays}</b>&nbsp;{activeDays === 1 ? 'day' : 'days'}</span>
                <span><i />Lecture</span><span><i className="lab" />Lab</span>
              </div>
            </div>
            {narrow ? <div className="day-list" style={{ display: 'block' }}>{days.map(day => {
              const list = data.sessions.filter(s => s.day_name === day).sort((a, b) => a.start_time.localeCompare(b.start_time));
              return <section key={day}><h3>{DAY_LABEL[day]}</h3>{list.length === 0 ? <p className="week-empty">No classes</p> : list.map((s, i) => <SessionBlock key={i} s={s} showTime />)}</section>;
            })}</div> : (
            <div className="tt-scroll">
              <table className="tt">
                <caption className="sr-only">Published weekly timetable for the selected date</caption>
                <thead><tr><th scope="col">Day</th>{times.map(t => <th key={t} scope="col">{clockLabel(t.split('-')[0])} – {clockLabel(t.split('-')[1])}</th>)}</tr></thead>
                <tbody>
                  {days.map(day => (
                    <tr key={day}>
                      <th scope="row">{DAY_LABEL[day]}</th>
                      {times.map(t => {
                        const [start] = t.split('-');
                        const here = data.sessions.filter(s => s.day_name === day && s.start_time === start);
                        return <td key={t} className={here.length ? '' : 'empty-cell'} aria-label={here.length ? undefined : `${DAY_LABEL[day]}, ${clockLabel(start)}: no class`}>
                          {here.map((s, i) => <SessionBlock key={`${s.subject_code}-${s.division}-${s.batch ?? ''}-${i}`} s={s} />)}
                        </td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>)}
          </>
        )}
      </section>
    </>
  );
}
