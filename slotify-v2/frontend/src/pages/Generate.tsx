import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, RequestFailed } from '../api/client';
import { messageOf, useSession } from '../components/Session';
import { EmptyState, Figures } from '../components/kit';
import TermPicker, { useTerms } from '../components/TermPicker';

interface Unplaced { key: string; division: string; subject_code: string; reasons: string[] }
interface Quality { q1_violations: number; q2_violations: number; penalty: number }
interface Result {
  saved: boolean; version_id?: number; version_no?: number; requested: number; placed: number;
  unplaced: Unplaced[]; budget_reached: boolean; quality: Quality;
}

const REASONS: Record<string, string> = {
  NO_TEACHER_ALLOCATED: 'No teacher has been allocated to this class.',
  AFTER_DIVISION_DAY_END: 'There is no time left before the department day ends.',
  AFTER_SATURDAY_CUTOFF: 'The class would run past the Saturday cutoff (department start plus 4 hours 30 minutes).',
  OVERLAPS_BREAK: 'The class would overlap the morning break or lunch, which are never teaching time.',
  ROOM_TAKEN_BY_OTHER_DEPARTMENT: 'The shared room is already booked by another department at that time.',
  AFTER_GUEST_MORNING_WINDOW: 'The class would run past the guest lecturer\u2019s morning window.',
  NO_CONSECUTIVE_SLOTS: 'The class needs consecutive periods, and none are free.',
  SESSION_LENGTH_NOT_ON_SLOT_GRID: 'The session length does not fit the period length.',
  NO_FREE_SLOT_IN_TIMETABLE: 'Every suitable time is already taken.',
  ALL_SUITABLE_LAB_TIMES_TAKEN: 'Every time when a suitable lab is free is already used. Add lab time or lab rooms, or reduce the lab sessions.',
  TEACHER_OR_DIVISION_BUSY: 'The teacher or the division is busy at every time when a suitable room is free.',
  NO_PLACEMENT_FITS: 'No room and time together suit this class.',
  ROOM_CAPACITY: 'No room is large enough.',
  ROOM_CAPACITY_UNKNOWN: 'A room has no capacity recorded.',
  ROOM_AVAILABILITY_UNKNOWN: 'A room has no availability recorded for this term.',
  ROOM_UNAVAILABLE_SLOT: 'The rooms are marked unavailable at those times.',
  ROOM_PRACTICAL_APPROVED: 'No lab room is approved for practicals.',
  ROOM_PRACTICAL_TYPE: 'No room of the right type is available.',
  ROOM_OUT_OF_SERVICE: 'The rooms are out of service on that date.',
  HOME_ROOM_CAPACITY: 'The assigned home classroom is too small for the division.',
  HOME_ROOM_CAPACITY_UNKNOWN: 'The assigned home classroom has no capacity recorded.',
  HOME_ROOM_AVAILABILITY_UNKNOWN: 'The assigned home classroom has no availability recorded for this term.',
  HOME_ROOM_UNAVAILABLE_SLOT: 'The assigned home classroom is marked unavailable at that time.',
  HOME_ROOM_OUT_OF_SERVICE: 'The assigned home classroom is out of service on that date.',
  HOME_ROOM_NOT_ASSIGNED: 'No home classroom could be assigned to this division.',
  HOME_ROOM_NOT_AVAILABLE: 'The saved home classroom is not active or available to this department.',
};
export const explain = (code: string): string => REASONS[code] ?? code.replace(/_/g, ' ').toLowerCase();

export default function Generate() {
  const { can } = useSession();
  const { terms, termId, setTermId } = useTerms();
  const [result, setResult] = useState<Result | null>(null);
  const [blockers, setBlockers] = useState<Array<{ rule: string; messages: string[] }>>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'test' | 'save' | null>(null);

  const run = async (save: boolean) => {
    if (termId == null) return;
    setBusy(save ? 'save' : 'test'); setError(''); setBlockers([]); setResult(null);
    try {
      setResult(await api.post<Result>(`/api/timetable/terms/${termId}/generate`, { save }));
    } catch (e) {
      if (e instanceof RequestFailed && e.code === 'NOT_READY') {
        setBlockers((e.details as { blockers?: Array<{ rule: string; messages: string[] }> })?.blockers ?? []);
        setError('The timetable cannot be made yet. Fix the items below, then generate again.');
      } else setError(`The timetable was not generated. ${messageOf(e)}`);
    } finally { setBusy(null); }
  };
  const unplacedRows = result ? [...result.unplaced.reduce((map, u) => {
    for (const reason of u.reasons) {
      const key = `${u.division}|${u.subject_code}|${reason}`;
      const row = map.get(key) ?? { division: u.division, subject_code: u.subject_code, reason, count: 0 };
      row.count++;
      map.set(key, row);
    }
    return map;
  }, new Map<string, { division: string; subject_code: string; reason: string; count: number }>()).values()] : [];

  return (
    <>
      <section className="card" aria-labelledby="gen-heading">
        <div className="section-head">
          <div><h2 id="gen-heading">Generate the timetable</h2>
            <p className="note">Slotify places every class with a final teacher into the department's period grid, avoiding clashes for teachers, divisions and rooms. Each saved run becomes a new draft version; earlier versions are kept.</p></div>
          <div className="section-actions"><TermPicker terms={terms} termId={termId} onChange={setTermId} /></div>
        </div>
        <div className="section-actions">
          <button className="btn" type="button" disabled={!!busy || termId == null} onClick={() => void run(true)}>{busy === 'save' ? 'Generating…' : 'Generate and save as draft'}</button>
          <button className="btn secondary" type="button" disabled={!!busy || termId == null} onClick={() => void run(false)}>{busy === 'test' ? 'Testing…' : 'Test run (nothing is saved)'}</button>
        </div>
        {busy && <p className="note" role="status" style={{ marginTop: 10 }}>Generating. A full term can take a couple of minutes.</p>}
      </section>

      {error && <div className="msg error" role="alert">{error}</div>}
      {blockers.length > 0 && (
        <section className="card" aria-labelledby="fix-heading">
          <div className="section-head"><div><h2 id="fix-heading">Fix these first</h2><p className="note">The Readiness page lists every check with full details.</p></div>
            <div className="section-actions"><Link className="btn secondary small" to="/readiness">Open readiness</Link></div></div>
          <ul className="allocation-exceptions">{blockers.map((b, i) => <li key={i}><b>{b.rule}</b>: {b.messages.slice(0, 4).join('; ')}{b.messages.length > 4 ? ` and ${b.messages.length - 4} more` : ''}</li>)}</ul>
        </section>
      )}

      {result && (
        <>
          <div className={`msg ${result.unplaced.length === 0 ? 'ok' : 'warn'}`} role="status">
            {result.placed} of {result.requested} classes were placed
            {result.saved ? ` and saved as version ${result.version_no} (draft).` : '. This was a test run; nothing was saved.'}
            {result.budget_reached && ' The search stopped at its limit, so a better timetable may be possible.'}
          </div>
          {result.saved && result.version_id != null && <div className="page-actions" style={{ marginTop: 0, marginBottom: 16 }}>
            <Link className="btn" to="/versions">Review and print the saved timetable</Link>
          </div>}
          <Figures label="Generation result" items={[
            { label: 'Classes placed', value: `${result.placed} of ${result.requested}` },
            { label: 'Not placed', value: result.unplaced.length, attention: result.unplaced.length > 0 },
            { label: 'Same subject twice a day', value: result.quality.q1_violations },
            { label: 'Same subject 3+ in a row', value: result.quality.q2_violations },
          ]} />
          {result.unplaced.length > 0 && (
            <section className="card" aria-labelledby="unplaced-heading">
              <h2 id="unplaced-heading">Classes that could not be placed</h2>
              <p className="note" style={{ marginBottom: 12 }}>Each row identifies the division, subject, and reason a session could not be placed.</p>
              <div className="scroll"><table>
                <thead><tr><th>Division</th><th>Subject</th><th>Reason</th><th>Sessions</th></tr></thead>
                <tbody>{unplacedRows.map(row => (
                  <tr key={`${row.division}|${row.subject_code}|${row.reason}`}>
                    <td>{row.division}</td><td>{row.subject_code}</td><td>{explain(row.reason)}</td><td>{row.count}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </section>
          )}
          <section className="card" aria-labelledby="quality-heading">
            <h2 id="quality-heading">Quality</h2>
            <div className="scroll" style={{ marginTop: 10 }}><table><tbody>
              <tr><td>Same subject twice in one day for a division</td><td className="num">{result.quality.q1_violations}</td></tr>
              <tr><td>More than two of the same subject in a row for a division</td><td className="num">{result.quality.q2_violations}</td></tr>
            </tbody></table></div>
            <p className="note" style={{ marginTop: 10 }}>These do not stop a timetable from being used. Free periods at the end of a day are expected: a division finishes once its weekly hours are met.</p>
          </section>
        </>
      )}
      {!result && !error && !busy && can('timetable.view_drafts') && <EmptyState>Generate a timetable to see the result here. You can review, change and print saved versions on Timetable versions.</EmptyState>}
    </>
  );
}
