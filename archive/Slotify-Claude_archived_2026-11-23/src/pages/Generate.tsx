import { useState } from 'react';
import { api, RequestFailed } from '../api/client';
import { messageOf } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';

interface Unplaced { key: string; subject_code: string; reasons: string[] }
interface Quality { q1_violations: number; q2_violations: number; q3_violations: number; q4_violations: number; penalty: number }
interface Result {
  saved: boolean; version_id?: number; version_no?: number; requested: number; placed: number;
  unplaced: Unplaced[]; budget_reached: boolean; quality: Quality;
}

const REASONS: Record<string, string> = {
  NO_TEACHER_ALLOCATED: 'No teacher has been allocated to this class.',
  TEACHER_AVAILABILITY_UNKNOWN: 'The teacher has not submitted their availability.',
  TEACHER_UNAVAILABLE: 'The teacher is not available at any suitable time.',
  AFTER_DIVISION_DAY_END: 'There is no time left before the division finishes for the day.',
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
};
export const explain = (code: string): string => REASONS[code] ?? code.replace(/_/g, ' ').toLowerCase();

export default function Generate() {
  const { terms, termId, setTermId } = useTerms();
  const [result, setResult] = useState<Result | null>(null);
  const [blockers, setBlockers] = useState<Array<{ rule: string; messages: string[] }>>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (save: boolean) => {
    if (termId == null) return;
    setBusy(true); setError(''); setBlockers([]); setResult(null);
    try {
      setResult(await api.post<Result>(`/api/timetable/terms/${termId}/generate`, { save }));
    } catch (e) {
      if (e instanceof RequestFailed && e.code === 'NOT_READY') {
        setBlockers((e.details as { blockers?: Array<{ rule: string; messages: string[] }> })?.blockers ?? []);
        setError('The timetable cannot be made yet. Fix the items below, then try again.');
      } else setError(messageOf(e));
    } finally { setBusy(false); }
  };

  return (
    <>
      <div className="card">
        <h2>Generate the timetable</h2>
        <div className="row">
          <TermPicker terms={terms} termId={termId} onChange={setTermId} />
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn secondary" type="button" disabled={busy} onClick={() => void run(false)}>Try it (nothing is saved)</button>
            <button className="btn" type="button" disabled={busy} onClick={() => void run(true)}>Generate and save a draft</button>
          </div>
        </div>
        {busy && <p className="note">Working. This can take up to a minute for a full term.</p>}
      </div>

      {error && <div className="msg error" role="alert">{error}</div>}
      {blockers.length > 0 && (
        <div className="card">
          <h2>To be fixed first</h2>
          <ul>{blockers.map((b, i) => <li key={i}><b>{b.rule}</b>: {b.messages.slice(0, 4).join('; ')}</li>)}</ul>
          <p className="note">The Readiness page lists all of these.</p>
        </div>
      )}

      {result && (
        <>
          <div className={`msg ${result.unplaced.length === 0 ? 'ok' : 'warn'}`}>
            {result.placed} of {result.requested} classes were placed
            {result.saved ? ` and saved as version ${result.version_no}.` : ' (nothing has been saved).'}
            {result.budget_reached && ' The search reached its limit, so a better timetable may be possible.'}
          </div>
          {result.unplaced.length > 0 && (
            <div className="card">
              <h2>Classes that could not be placed</h2>
              <table>
                <thead><tr><th>Subject</th><th>Why</th></tr></thead>
                <tbody>{result.unplaced.map((u, i) => (
                  <tr key={i}><td>{u.subject_code}</td><td><ul style={{ margin: 0, paddingLeft: 18 }}>{u.reasons.map((r, j) => <li key={j}>{explain(r)}</li>)}</ul></td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <div className="card">
            <h2>Quality</h2>
            <table>
              <tbody>
                <tr><td>Same subject twice in one day</td><td className="center">{result.quality.q1_violations}</td></tr>
                <tr><td>More than two of the same subject in a row</td><td className="center">{result.quality.q2_violations}</td></tr>
                <tr><td>Days carrying more than their share</td><td className="center">{result.quality.q3_violations}</td></tr>
                <tr><td>Single free periods between classes</td><td className="center">{result.quality.q4_violations}</td></tr>
              </tbody>
            </table>
            <p className="note">These do not stop a timetable. They show where it could be more comfortable.</p>
          </div>
        </>
      )}
    </>
  );
}
