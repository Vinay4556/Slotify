import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { messageOf, useSession } from '../components/Session';
import { Notice } from '../components/kit';
import TermPicker, { useTerms } from '../components/TermPicker';
import BrandIcon from '../components/BrandIcon';
import { useOptionalAcademicContext } from '../components/AcademicContext';

interface Profile {
  id: number;
  name: string;
  short_name: string | null;
  staff_code: string | null;
  designation_id: number | null;
}
interface Designation { id: number; name: string }
interface PreferenceStatus {
  status: 'SUBMITTED' | 'ACCEPTED' | 'RETURNED';
  remarks: string | null;
  picks: Array<{ rank: number; course_code: string; course_name: string; semester_no: number | null }>;
}
interface Workload {
  teaching_hours: number;
  teaching_assignments: number;
  duty_hours: number;
  weekly_hours_total: number;
  teaching_pending: string;
  result: { limit: number | null; tolerance: number; verdict: string; messages: string[] };
}
interface Assignment {
  assignment_id: number;
  status: 'DRAFT' | 'FINAL';
  role: string;
  component: string;
  weekly_hours: number;
  course_code: string;
  course_name: string;
  semester_no: number | null;
  division: string;
  batch: string | null;
}
interface Notification { id: number; kind: string; message: string; read: boolean; created_at: string }
interface PublishedSession { day_name: string; start_time: string; end_time: string; subject_code: string; subject_name: string; component: string; teacher: string; room: string; division: string; batch: string | null }
interface PublishedTimetable { date: string; version_id: number | null; sessions: PublishedSession[] }
const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const DAY_LABEL: Record<string, string> = { MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday', FRI: 'Friday', SAT: 'Saturday', SUN: 'Sunday' };
const localDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export default function FacultyDashboard() {
  const { me, can } = useSession();
  const academic = useOptionalAcademicContext()?.value;
  const { terms, termId, setTermId, error: termsError } = useTerms();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [preference, setPreference] = useState<PreferenceStatus | null>(null);
  const [workload, setWorkload] = useState<Workload | null>(null);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [published, setPublished] = useState<PublishedTimetable | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setErrors({});
    const requests: Array<[string, () => Promise<unknown>]> = [
      ['profile', async () => {
        const [p, d] = await Promise.all([
          api.get<Profile>('/api/faculty/me'),
          api.get<Designation[]>('/api/faculty/designations'),
        ]);
        setProfile(p);
        setDesignations(d);
      }],
      ['notifications', async () => setNotifications(await api.get<Notification[]>('/api/notifications'))],
    ];
    if (termId != null) {
      const term = terms.find(t => t.id === termId);
      requests.push(['term', async () => {
        const [p, a, w, t] = await Promise.all([
          api.get<PreferenceStatus | null>(`/api/preferences/terms/${termId}/mine-status`),
          api.get<Assignment[]>(`/api/faculty/me/assignments?term_id=${termId}`),
          term ? api.get<Workload>(`/api/faculty/me/workload?year_id=${term.year_id}`) : Promise.resolve(null),
          api.get<PublishedTimetable>(`/api/timetable/terms/${termId}/published?date=${localDate(new Date())}`),
        ]);
        setPreference(p);
        setAssignments(a);
        setWorkload(w);
        setPublished(t);
      }]);
    } else {
      setPreference(null);
      setAssignments([]);
      setWorkload(null);
      setPublished(null);
    }
    const results = await Promise.allSettled(requests.map(([, request]) => request()));
    const nextErrors: Record<string, string> = {};
    results.forEach((result, index) => {
      if (result.status === 'rejected') nextErrors[requests[index][0]] = messageOf(result.reason);
    });
    setErrors(nextErrors);
    setLoading(false);
  }, [termId, terms]);

  useEffect(() => { void refresh(); }, [refresh]);

  const designation = designations.find(d => d.id === profile?.designation_id)?.name;
  const selectedTerm = terms.find(t => t.id === termId);
  const now = new Date();
  const dayCode = DAYS[(now.getDay() + 6) % 7];
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const minutes = (time: string) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
  const sessions = published?.version_id == null ? [] : published.sessions;
  const todaySessions = sessions.filter(s => s.day_name === dayCode).sort((a, b) => a.start_time.localeCompare(b.start_time));
  const nextSession = todaySessions.find(s => minutes(s.end_time) > nowMinutes);
  const sessionStatus = (s: PublishedSession) => nowMinutes >= minutes(s.end_time) ? 'Completed' : nowMinutes >= minutes(s.start_time) ? 'Ongoing' : 'Upcoming';
  const finalizedAssignments = assignments.filter(a => a.status === 'FINAL');
  const selectedYear = academic?.options.years.find(y => y.id === selectedTerm?.year_id)?.label;
  const department = academic?.options.departments.find(d => d.id === academic.context.department_id)?.name;
  const daysWithClasses = useMemo(() => DAYS.filter(day => sessions.some(s => s.day_name === day)), [published]);
  return (
    <>
      <section className="welcome-panel faculty-welcome">
        <div className="welcome-eyebrow">MY ACADEMIC WORKSPACE</div>
        <h2>Welcome, {profile?.name ?? me?.user.display_name}</h2>
        <p>{department ?? 'Faculty'}{selectedYear ? ` · ${selectedYear}` : ''}{selectedTerm ? ` · ${selectedTerm.parity} term` : ''}</p>
      </section>
      <div className="dashboard-grid faculty-summary">
        <Link className="admin-stat" to="/timetable"><span className="dashboard-icon"><BrandIcon name="calendar" /></span><span className="admin-stat-label">Classes today</span><strong>{todaySessions.length}</strong></Link>
        <a className="admin-stat faculty-next-summary" href="#next-class"><span className="dashboard-icon"><BrandIcon name="availability" /></span><span className="admin-stat-label">Next class</span><strong>{nextSession?.start_time ?? (todaySessions.length ? 'In progress' : 'None today')}</strong></a>
        <a className="admin-stat" href="#my-assignments"><span className="dashboard-icon"><BrandIcon name="faculty" /></span><span className="admin-stat-label">Final assignments</span><strong>{finalizedAssignments.length}</strong></a>
        <a className="admin-stat" href="#my-workload"><span className="dashboard-icon"><BrandIcon name="reports" /></span><span className="admin-stat-label">Weekly workload</span><strong>{workload ? `${workload.weekly_hours_total} hrs` : '—'}</strong></a>
      </div>
      <section className="card faculty-next" id="next-class">
        <div className="section-heading"><div><div className="welcome-eyebrow">UP NEXT</div><h2>Next Class</h2></div>{nextSession && <span className={`status ${sessionStatus(nextSession) === 'Ongoing' ? 'WARNING' : 'NOT_CHECKED'}`}>{sessionStatus(nextSession)}</span>}</div>
        {!published && termId != null ? <p className="note">Loading your published timetable…</p> : published?.version_id == null ? <p className="note">No published timetable applies to today.</p> : nextSession ? <div className="faculty-next-details"><strong>{nextSession.subject_code} · {nextSession.subject_name}</strong><span>{nextSession.start_time}–{nextSession.end_time} · {nextSession.component}</span><span>Semester {finalizedAssignments.find(a => a.course_code === nextSession.subject_code)?.semester_no ?? '—'}, Division {nextSession.division}{nextSession.batch ? ` · ${nextSession.batch}` : ''}</span><span>{nextSession.room}</span></div> : <p className="note">No more classes remain today.</p>}
      </section>

      <div className="card">
        <div className="row">
          <div>
            <h2>Faculty dashboard</h2>
            <p className="note">Your profile, review updates, workload, and teaching assignments.</p>
          </div>
          <button type="button" className="btn secondary" onClick={() => void refresh()} disabled={loading}>
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
        <div className="row"><TermPicker terms={terms} termId={termId} onChange={setTermId} /></div>
        {termsError && <Notice msg={{ kind: 'error', text: termsError }} />}
        {termId == null && !termsError && <p className="note">Choose an academic term to view your preferences and assignments.</p>}
      </div>

      <section className="card">
        <div className="section-heading"><div><h2>Today's Classes</h2><p className="note">Your published schedule for {DAY_LABEL[dayCode]}.</p></div><Link to="/timetable">View full timetable</Link></div>
        {published?.version_id == null ? <div className="empty-state">No published timetable applies to today.</div> : todaySessions.length === 0 ? <div className="empty-state">You have no classes scheduled today.</div> : <div className="faculty-today-list">{todaySessions.map((s, i) => <article className="faculty-class" key={`${s.subject_code}-${s.start_time}-${i}`}><time>{s.start_time}<span>{s.end_time}</span></time><div><strong>{s.subject_code} · {s.subject_name}</strong><span>Semester {finalizedAssignments.find(a => a.course_code === s.subject_code)?.semester_no ?? '—'} · Division {s.division}{s.batch ? ` · ${s.batch}` : ''}</span><span>{s.component} · {s.room}</span></div><span className={`status ${sessionStatus(s) === 'Ongoing' ? 'WARNING' : sessionStatus(s) === 'Completed' ? 'PASSED' : 'NOT_CHECKED'}`}>{sessionStatus(s)}</span></article>)}</div>}
      </section>

      <section className="card"><div className="section-heading"><div><h2>Weekly timetable</h2><p className="note">Published classes by configured academic day.</p></div><Link to="/timetable">View full timetable</Link></div>
        {published?.version_id == null ? <div className="empty-state">No published weekly schedule is available.</div> : daysWithClasses.length === 0 ? <div className="empty-state">No classes are scheduled in this timetable.</div> : <div className="faculty-week-grid">{daysWithClasses.map(day => <div className="faculty-week-day" key={day}><h3>{DAY_LABEL[day]}</h3>{sessions.filter(s => s.day_name === day).sort((a,b) => a.start_time.localeCompare(b.start_time)).map((s,i)=><div className="faculty-week-session" key={`${s.subject_code}-${s.start_time}-${i}`}><span>{s.start_time}–{s.end_time}</span><strong>{s.subject_code}</strong><small>{s.division} · {s.room}</small></div>)}</div>)}</div>}
      </section>

      {errors.profile && <Notice msg={{ kind: 'error', text: `Profile could not be loaded: ${errors.profile}` }} />}
      <section className="card">
        <h2>My profile</h2>
        {errors.profile ? <p className="note">Profile details are unavailable.</p> : !profile
          ? <p className="note">Loading your profile…</p>
          : <dl>
            <dt>Name</dt><dd>{profile.name}</dd>
            {profile.short_name && <><dt>Short name</dt><dd>{profile.short_name}</dd></>}
            {profile.staff_code && <><dt>Staff code</dt><dd>{profile.staff_code}</dd></>}
            {designation && <><dt>Designation</dt><dd>{designation}</dd></>}
          </dl>}
      </section>

      <section className="card">
        <h2>Preference review {selectedTerm ? `· ${selectedTerm.parity}` : ''}</h2>
        {errors.term && <Notice msg={{ kind: 'error', text: `Term details could not be loaded: ${errors.term}` }} />}
        {termId == null ? <p className="note">Choose a term to see your submission status.</p> :
          errors.term ? <p className="note">Preference and assignment data are unavailable.</p> :
          preference ? <>
            <p><span className={`status ${preference.status === 'ACCEPTED' ? 'PASSED' : preference.status === 'RETURNED' ? 'BLOCKER' : 'WARNING'}`}>
              {preference.status}
            </span></p>
            {preference.remarks && <p><strong>Coordinator remarks:</strong> {preference.remarks}</p>}
            <ul>{preference.picks.map(p => <li key={p.rank}>Semester {p.semester_no ?? '—'}: {p.course_code} — {p.course_name}</li>)}</ul>
          </> : <p className="note">You have not submitted preferences for this term.</p>}
      </section>

      <section className="card" id="my-workload">
        <h2>My workload {selectedTerm ? `· academic year for ${selectedTerm.parity} term` : ''}</h2>
        {errors.term ? <p className="note">Workload is unavailable.</p> : workload ? <>
          <p><strong>{workload.weekly_hours_total}</strong> hours per week total
            {' · '}{workload.teaching_hours} teaching hours
            {' · '}{workload.duty_hours} duty hours
            {' · '}{workload.teaching_assignments} teaching assignments</p>
          <p>Load status: <span className="status">{workload.result.verdict}</span>
            {' · '}Limit: {workload.result.limit ?? 'not set'}
            {workload.result.limit != null ? ` (+ ${workload.result.tolerance} tolerance)` : ''}</p>
          <p className="note">{workload.teaching_pending}</p>
          {workload.result.messages.map(message => <p key={message} className="note">{message}</p>)}
        </> : termId == null ? <p className="note">Choose a term to see your academic-year workload.</p> : <p className="note">Loading workload…</p>}
      </section>

      <section className="card">
        <div className="section-heading"><div><h2 id="my-assignments">My finalized assignments</h2><p className="note">Draft allocations are not teaching responsibilities.</p></div>{can('availability.submit') && <Link to="/availability">Update availability</Link>}</div>
        {errors.term ? <p className="note">Assignments are unavailable.</p> : finalizedAssignments.length === 0
          ? <p className="note">{termId == null ? 'Choose a term to view assignments.' : 'No teaching assignments are recorded for this term.'}</p>
          : <div className="scroll"><table>
            <thead><tr><th>Subject</th><th>Component / role</th><th>Class</th><th>Hours / week</th><th>Status</th></tr></thead>
            <tbody>{finalizedAssignments.map(a => <tr key={a.assignment_id}>
              <td>{a.course_code} — {a.course_name}</td>
              <td>{a.component} / {a.role.replace(/_/g, ' ').toLowerCase()}</td>
              <td>Semester {a.semester_no ?? '—'}, {a.division}{a.batch ? ` · ${a.batch}` : ''}</td>
              <td>{a.weekly_hours}</td>
              <td><span className={`status ${a.status === 'FINAL' ? 'PASSED' : 'WARNING'}`}>{a.status}</span></td>
            </tr>)}</tbody>
          </table></div>}
      </section>

      {errors.notifications && <Notice msg={{ kind: 'error', text: `Updates could not be loaded: ${errors.notifications}` }} />}
      <section className="card">
        <h2>Updates and notices</h2>
        {errors.notifications ? <p className="note">Your notices are unavailable.</p> : notifications.length === 0
          ? <p className="note">You have no notices.</p>
          : <ul>{notifications.map(n => <li key={n.id}>
            {n.message} <span className="note">({new Date(n.created_at).toLocaleString()} · {n.read ? 'Read' : 'Unread'})</span>
          </li>)}</ul>}
      </section>
    </>
  );
}
