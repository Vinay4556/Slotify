import { useEffect, useState } from 'react';
import { api, RequestFailed } from '../api/client';
import { messageOf } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';
import { useSession } from '../components/Session';

interface Version {
  id: number; version_no: number; status: string; placed_count: number; unplaced_count: number;
  quality: { q1_violations?: number; q2_violations?: number }; budget_reached: boolean; created_at: string;
}
interface Session {
  id: number; session_key: string; section_id: number; batch_id: number | null; subject_id: number; component: string;
  faculty_id: number; day_name: string; start_time: string; end_time: string; room_id: number;
}
interface Named { id: number; name?: string; course_code?: string; room_code?: string; section_name?: string; batch_name?: string }

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
interface Comparison { moved: Array<{ key: string; subject: string; from: string; to: string }>; added: Array<{ key: string; subject: string; at: string }>;
  removed: Array<{ key: string; subject: string; at: string }>; unchanged: number }
const STATUS_WORDS: Record<string, string> = { DRAFT: 'Draft', SUBMITTED: 'Sent for approval', APPROVED: 'Approved', PUBLISHED: 'Published' };

export default function Versions() {
  const { can } = useSession();
  const { terms, termId, setTermId } = useTerms();
  const [versions, setVersions] = useState<Version[]>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [names, setNames] = useState<{ subjects: Named[]; rooms: Named[]; faculty: Named[]; sections: Named[]; batches: Named[] }>(
    { subjects: [], rooms: [], faculty: [], sections: [], batches: [] });
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string; list?: string[] } | null>(null);
  const [editing, setEditing] = useState<Session | null>(null);
  const [form, setForm] = useState({ day_name: 'MON', start_time: '', end_time: '', room_id: '', reason: '' });
  const [other, setOther] = useState<number | null>(null);
  const [cmp, setCmp] = useState<Comparison | null>(null);
  const compare = async () => {
    if (chosen == null || other == null) return;
    try { setCmp(await api.get<Comparison>(`/api/timetable/compare?a=${other}&b=${chosen}`)); } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  const loadVersions = async (id: number) => {
    const list = await api.get<Version[]>(`/api/timetable/terms/${id}/versions`);
    setVersions(list);
    setChosen(list.length ? list[list.length - 1].id : null);
  };
  useEffect(() => { if (termId != null) void loadVersions(termId).catch(e => setMsg({ kind: 'error', text: messageOf(e) })); }, [termId]);
  useEffect(() => {
    void Promise.all([
      api.get<Named[]>('/api/curriculum/subjects'), api.get<Named[]>('/api/rooms/rooms'),
      api.get<Named[]>('/api/faculty/profiles'), api.get<Named[]>('/api/academic/sections'), api.get<Named[]>('/api/academic/batches'),
    ]).then(([subjects, rooms, faculty, sections, batches]) => setNames({ subjects, rooms, faculty, sections, batches })).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (chosen == null) { setSessions([]); return; }
    void api.get<Session[]>(`/api/timetable/versions/${chosen}/sessions`).then(setSessions).catch(e => setMsg({ kind: 'error', text: messageOf(e) }));
  }, [chosen]);

  const nameOf = (list: Named[], id: number, key: keyof Named) => String(list.find(x => x.id === id)?.[key] ?? '');
  const times = [...new Set(sessions.map(s => `${s.start_time}-${s.end_time}`))].sort();
  const version = versions.find(v => v.id === chosen) ?? null;
  const editable = version?.status === 'DRAFT' && can('timetable.generate');

  const startEdit = (s: Session) => {
    setEditing(s);
    setForm({ day_name: s.day_name, start_time: s.start_time, end_time: s.end_time, room_id: String(s.room_id), reason: '' });
    setMsg(null);
  };
  const apply = async (op: 'MOVE' | 'REMOVE') => {
    if (!editing || chosen == null) return;
    try {
      const body = op === 'REMOVE'
        ? { op, session_key: editing.session_key, reason: form.reason }
        : { op, session_key: editing.session_key, day_name: form.day_name, start_time: form.start_time, end_time: form.end_time, room_id: Number(form.room_id), reason: form.reason };
      const out = await api.post<{ version_no: number; version_id: number }>(`/api/timetable/versions/${chosen}/edits`, body);
      setEditing(null);
      setMsg({ kind: 'ok', text: `The change was made and saved as version ${out.version_no}. The earlier version is unchanged.` });
      if (termId != null) await loadVersions(termId);
      setChosen(out.version_id);
    } catch (e) {
      if (e instanceof RequestFailed && e.code === 'BREAKS_RULE') {
        const list = ((e.details as { violations?: Array<{ message: string }> })?.violations ?? []).map(v => v.message);
        setMsg({ kind: 'error', text: 'This change was not made, because it would break these rules:', list });
      } else setMsg({ kind: 'error', text: messageOf(e) });
    }
  };
  const submit = async () => {
    if (chosen == null) return;
    try {
      await api.post(`/api/timetable/versions/${chosen}/submit`);
      setMsg({ kind: 'ok', text: 'The timetable has been sent to the administrator for approval.' });
      if (termId != null) await loadVersions(termId);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  return (
    <>
      <div className="card">
        <h2>Timetable versions</h2>
        <div className="row">
          <TermPicker terms={terms} termId={termId} onChange={setTermId} />
          <label><span>Version</span>
            <select value={chosen ?? ''} onChange={e => setChosen(Number(e.target.value))}>
              {versions.map(v => <option key={v.id} value={v.id}>Version {v.version_no} · {STATUS_WORDS[v.status] ?? v.status} · {v.placed_count} classes</option>)}
            </select>
          </label>
          {version?.status === 'DRAFT' && can('timetable.generate') && (
            <button className="btn" type="button" onClick={() => void submit()}>Send for approval</button>
          )}
        </div>
        {version && version.unplaced_count > 0 && (
          <p className="msg warn">{version.unplaced_count} class(es) are not placed in this version.</p>
        )}
      </div>

      {versions.length > 1 && (
        <div className="card">
          <h2>Compare with another version</h2>
          <div className="row">
            <label><span>Earlier version</span>
              <select value={other ?? ''} onChange={e => { setOther(e.target.value === '' ? null : Number(e.target.value)); setCmp(null); }}>
                <option value="">Choose</option>
                {versions.filter(v => v.id !== chosen).map(v => <option key={v.id} value={v.id}>Version {v.version_no}</option>)}
              </select></label>
            <button className="btn secondary" type="button" disabled={other == null} onClick={() => void compare()}>Compare</button>
          </div>
          {cmp && (
            <div aria-label="Comparison">
              <p className="note">{cmp.unchanged} class(es) unchanged · {cmp.moved.length} moved · {cmp.added.length} added · {cmp.removed.length} removed</p>
              {cmp.moved.length > 0 && <><b>Moved</b><ul>{cmp.moved.map(m => <li key={m.key}>{m.subject}: {m.from} → {m.to}</li>)}</ul></>}
              {cmp.added.length > 0 && <><b>Added</b><ul>{cmp.added.map(m => <li key={m.key}>{m.subject} at {m.at}</li>)}</ul></>}
              {cmp.removed.length > 0 && <><b>Removed</b><ul>{cmp.removed.map(m => <li key={m.key}>{m.subject} at {m.at}</li>)}</ul></>}
            </div>
          )}
        </div>
      )}

      {msg && (
        <div className={`msg ${msg.kind}`} role="alert">
          {msg.text}
          {msg.list && <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{msg.list.map((m, i) => <li key={i}>{m}</li>)}</ul>}
        </div>
      )}

      {editing && (
        <div className="card" aria-label="Change this class">
          <h2>Change this class</h2>
          <p className="note">
            {nameOf(names.subjects, editing.subject_id, 'course_code')} · division {nameOf(names.sections, editing.section_id, 'section_name')}
            {editing.batch_id ? ` · batch ${nameOf(names.batches, editing.batch_id, 'batch_name')}` : ''} · now on {editing.day_name} at {editing.start_time}
          </p>
          <div className="row">
            <label><span>Day</span>
              <select value={form.day_name} onChange={e => setForm({ ...form, day_name: e.target.value })}>
                {DAYS.map(d => <option key={d} value={d}>{d}</option>)}
              </select></label>
            <label><span>Starts</span><input value={form.start_time} onChange={e => setForm({ ...form, start_time: e.target.value })} placeholder="09:00" /></label>
            <label><span>Ends</span><input value={form.end_time} onChange={e => setForm({ ...form, end_time: e.target.value })} placeholder="10:00" /></label>
            <label><span>Room</span>
              <select value={form.room_id} onChange={e => setForm({ ...form, room_id: e.target.value })}>
                {names.rooms.map(r => <option key={r.id} value={r.id}>{r.room_code}</option>)}
              </select></label>
          </div>
          <label><span>Reason for the change</span>
            <input value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} placeholder="For example: the teacher is on leave" /></label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" type="button" disabled={form.reason.trim().length < 3} onClick={() => void apply('MOVE')}>Move the class</button>
            <button className="btn secondary" type="button" disabled={form.reason.trim().length < 3} onClick={() => void apply('REMOVE')}>Delete this class from the timetable</button>
            <button className="btn secondary" type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      )}

      <div className="card">
        {sessions.length === 0 ? <p className="note">This version has no classes to show.</p> : (
          <table className="grid">
            <thead><tr><th>Day</th>{times.map(t => <th key={t} className="center">{t.replace('-', ' – ')}</th>)}</tr></thead>
            <tbody>
              {DAYS.map(day => (
                <tr key={day}>
                  <th>{day}</th>
                  {times.map(t => {
                    const [start] = t.split('-');
                    const here = sessions.filter(s => s.day_name === day && s.start_time === start);
                    return (
                      <td key={t} className="center">
                        {here.map(s => (
                          <div key={s.id}>
                            <b>{nameOf(names.subjects, s.subject_id, 'course_code')}</b>
                            {s.batch_id ? ` (${nameOf(names.batches, s.batch_id, 'batch_name')})` : ''}<br />
                            <span className="note">{nameOf(names.sections, s.section_id, 'section_name')} · {nameOf(names.rooms, s.room_id, 'room_code')}</span><br />
                            <span className="note">{nameOf(names.faculty, s.faculty_id, 'name')}</span>
                            {editable && <><br /><button className="btn secondary" style={{ padding: '2px 8px', fontSize: 12 }} type="button" onClick={() => startEdit(s)}>Change</button></>}
                          </div>
                        ))}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
