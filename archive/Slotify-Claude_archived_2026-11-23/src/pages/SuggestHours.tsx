import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Notice, Msg, Picker } from '../components/kit';
import { messageOf } from '../components/Session';

interface Semester { id: number; semester_no: number }
interface Suggested { component_type: string; weekly_hours: number; session_minutes: number; sessions_per_week: number; from: string }
export interface SuggestRow {
  curriculum_line_id: number; course_code: string; course_name: string; printed_structure: string | null;
  has_components: boolean; existing: Array<{ component_type: string; weekly_hours: number; session_minutes: number }>;
  suggested: Suggested[]; notes: string[];
}

const KIND: Record<string, string> = { THEORY: 'Theory', TUTORIAL: 'Tutorial', LAB: 'Lab', PROJECT: 'Project', OTHER: 'Other' };

/** Reads one suggestion as a sentence, e.g. "3 classes of 1 hour a week". */
export function describe(c: Suggested): string {
  const hours = c.session_minutes % 60 === 0 ? `${c.session_minutes / 60} hour${c.session_minutes === 60 ? '' : 's'}` : `${c.session_minutes} minutes`;
  return c.sessions_per_week === 1
    ? `one block of ${hours} a week`
    : `${c.sessions_per_week} classes of ${hours} a week`;
}

export default function SuggestHours({ semesters }: { semesters: Semester[] }) {
  const [semesterId, setSemesterId] = useState<number | null>(null);
  const [rows, setRows] = useState<SuggestRow[]>([]);
  const [chosen, setChosen] = useState<number[]>([]);
  const [replace, setReplace] = useState(false);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (semesterId == null) { setRows([]); return; }
    try {
      const list = await api.get<SuggestRow[]>(`/api/curriculum/semesters/${semesterId}/suggested-components`);
      setRows(list);
      setChosen(list.filter(r => r.suggested.length > 0 && !r.has_components).map(r => r.curriculum_line_id));
    } catch (e) { setRows([]); setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  useEffect(() => { void load(); }, [semesterId]); // eslint-disable-line react-hooks/exhaustive-deps

  const apply = async () => {
    if (semesterId == null || chosen.length === 0) return;
    setBusy(true); setMsg(null);
    try {
      const out = await api.post<{ subjects: number; parts_created: number; parts_replaced: number; note: string }>(
        '/api/curriculum/suggested-components/apply', { semester_id: semesterId, curriculum_line_ids: chosen, replace });
      setMsg({ kind: 'ok', text: `${out.parts_created} part(s) saved for ${out.subjects} subject(s)${out.parts_replaced ? `, replacing ${out.parts_replaced}` : ''}.`,
        list: [out.note, 'Each subject must be verified again before the timetable can use it.'] });
      await load();
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
    finally { setBusy(false); }
  };

  const toggle = (id: number) => setChosen(chosen.includes(id) ? chosen.filter(x => x !== id) : [...chosen, id]);
  const readable = rows.filter(r => r.suggested.length > 0);
  const unreadable = rows.filter(r => r.suggested.length === 0);

  return (
    <>
      <div className="card">
        <h2>Suggest hours from the printed L-T-P</h2>
        <p className="note">
          Lecture and tutorial credits become one class an hour a week each. A practical credit becomes two hours,
          taken as one block. Nothing is saved until you choose to save it, and every subject must be verified again afterwards.
        </p>
        <div className="row">
          <Picker label="Semester" rows={semesters} value={semesterId} onChange={setSemesterId} idOf={s => s.id} labelOf={s => `Semester ${s.semester_no}`} required />
        </div>
      </div>
      <Notice msg={msg} />
      {semesterId != null && (
        <>
          <div className="card">
            {readable.length === 0 ? <p className="note">No subject in this semester has a readable L-T-P figure.</p> : (
              <>
                <div className="scroll"><table>
                  <thead><tr><th style={{ width: 40 }}></th><th>Code</th><th>Course</th><th>L-T-P</th><th>Suggested parts</th><th>Already entered</th></tr></thead>
                  <tbody>
                    {readable.map(r => (
                      <tr key={r.curriculum_line_id}>
                        <td><input type="checkbox" aria-label={`Use the suggestion for ${r.course_code}`} style={{ width: 'auto' }}
                          checked={chosen.includes(r.curriculum_line_id)} onChange={() => toggle(r.curriculum_line_id)} /></td>
                        <td>{r.course_code}</td>
                        <td>{r.course_name}</td>
                        <td>{r.printed_structure}</td>
                        <td>{r.suggested.map((c, i) => <div key={i}>{KIND[c.component_type] ?? c.component_type}: {describe(c)} <span className="note">({c.from})</span></div>)}</td>
                        <td>{r.has_components
                          ? <span className="status WARNING">{r.existing.map(c => `${KIND[c.component_type] ?? c.component_type} ${c.weekly_hours}h`).join(', ')}</span>
                          : <span className="note">nothing yet</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table></div>
                <label style={{ marginTop: 10 }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={replace} onChange={e => setReplace(e.target.checked)} />
                  {' '}Replace hours that are already entered
                </label>
                <button className="btn" type="button" disabled={busy || chosen.length === 0} onClick={() => void apply()}>
                  {busy ? 'Saving…' : `Save the hours for ${chosen.length} subject(s)`}
                </button>
                <p className="note">Labs are saved without a room type or batches. Set those on the semester tab before generating a timetable.</p>
              </>
            )}
          </div>
          {unreadable.length > 0 && (
            <div className="card">
              <h2>Enter these by hand</h2>
              <div className="scroll"><table>
                <thead><tr><th>Code</th><th>Course</th><th>L-T-P</th><th>Why</th></tr></thead>
                <tbody>{unreadable.map(r => (
                  <tr key={r.curriculum_line_id}><td>{r.course_code}</td><td>{r.course_name}</td><td>{r.printed_structure ?? '—'}</td><td>{r.notes.join(' ')}</td></tr>
                ))}</tbody>
              </table></div>
            </div>
          )}
        </>
      )}
    </>
  );
}
