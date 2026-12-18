import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { messageOf, useSession } from '../components/Session';
import { Badge, EmptyState, Figures, Notice, Tone, componentClass, componentWord, clockLabel, dateLabel, dateTimeLabel, hoursLabel } from '../components/kit';
import TermPicker, { useTerms } from '../components/TermPicker';
import { useOptionalAcademicContext } from '../components/AcademicContext';

interface Profile { id: number; name: string; short_name: string | null; staff_code: string | null; designation_id: number | null }
interface Designation { id: number; name: string }
interface PreferenceStatus {
  status: 'DRAFT' | 'SUBMITTED' | 'ACCEPTED' | 'RETURNED';
  remarks: string | null;
  feedback?: string | null;
  picks: Array<{ rank: number; course_code: string; course_name: string; semester_no: number | null }>;
}
interface Assignment {
  assignment_id: number; status: 'DRAFT' | 'FINAL'; role: string; component: string; weekly_hours: number;
  course_code: string; course_name: string; semester_no: number | null; division: string;
}
interface Notification { id: number; kind: string; message: string; read: boolean; created_at: string }
interface PublishedSession {
  date: string; day_name: string; start_time: string; end_time: string; subject_code: string; subject_name: string;
  component: string; session_type: 'LECTURE' | 'PRACTICAL' | 'OTHER'; teacher: string; room: string; division: string;
  section_id: number; semester_no: number | null; duration_minutes: number; changed: boolean;
}
interface PublishedSchedule { term_id: number; from: string; to: string; version_ids: number[]; updated_at: string | null; sessions: PublishedSession[] }
type PrintView = 'all' | 'daily' | 'weekly';

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
const DAY_LABEL: Record<string, string> = { MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday', FRI: 'Friday', SAT: 'Saturday', SUN: 'Sunday' };
const localDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const mondayOf = (date: Date) => { const m = new Date(date.getFullYear(), date.getMonth(), date.getDate()); m.setDate(m.getDate() - ((m.getDay() + 6) % 7)); return m; };
const addDays = (date: Date, count: number) => { const n = new Date(date); n.setDate(n.getDate() + count); return n; };
const minutes = (time: string) => { const [h, m] = time.split(':').map(Number); return h * 60 + m; };
const hrs = (mins: number) => hoursLabel(mins / 60);
const sessionTitle = (s: { subject_code: string; subject_name: string }) => `${s.subject_code} · ${s.subject_name}`;
const byStart = (a: PublishedSession, b: PublishedSession) => a.start_time.localeCompare(b.start_time);

export const SUBJECT_FORM_WORDS: Record<PreferenceStatus['status'], { text: string; tone: Tone; detail: string }> = {
  DRAFT: { text: 'Draft, not sent', tone: 'neutral', detail: 'Your coordinator cannot see your subjects until you send them for approval.' },
  SUBMITTED: { text: 'Waiting for coordinator approval', tone: 'warn', detail: 'Your coordinator is reviewing the subjects you can teach.' },
  ACCEPTED: { text: 'Approved', tone: 'ok', detail: 'Your coordinator has reviewed your subjects. Approved subjects are used for allocation.' },
  RETURNED: { text: 'Returned for correction', tone: 'bad', detail: 'Your coordinator has asked you to change your subjects and send them again.' },
};

export default function FacultyDashboard() {
  const { me } = useSession();
  const academic = useOptionalAcademicContext()?.value;
  const { terms, termId, setTermId, error: termsError } = useTerms();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [designations, setDesignations] = useState<Designation[]>([]);
  const [preference, setPreference] = useState<PreferenceStatus | null>(null);
  const [formPending, setFormPending] = useState(false);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [todaySchedule, setTodaySchedule] = useState<PublishedSchedule | null>(null);
  const [weekSchedule, setWeekSchedule] = useState<PublishedSchedule | null>(null);
  const [weekStart, setWeekStart] = useState(() => mondayOf(new Date()));
  const [semesterFilter, setSemesterFilter] = useState('ALL');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [printView, setPrintView] = useState<PrintView>('all');
  const [now, setNow] = useState(() => new Date());

  // Keep "now" fresh so the current class and today's date stay correct while the page is open.
  useEffect(() => { const id = window.setInterval(() => setNow(new Date()), 60_000); return () => window.clearInterval(id); }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setErrors({});
    const requests: Array<[string, () => Promise<unknown>]> = [
      ['profile', async () => {
        const [p, d] = await Promise.all([api.get<Profile>('/api/faculty/me'), api.get<Designation[]>('/api/faculty/designations')]);
        setProfile(p); setDesignations(d);
      }],
      ['notifications', async () => setNotifications(await api.get<Notification[]>('/api/notifications'))],
    ];
    if (termId != null) {
      requests.push(['term', async () => {
        const [p, a, task] = await Promise.all([
          api.get<PreferenceStatus | null>(`/api/preferences/terms/${termId}/mine-status`),
          api.get<Assignment[]>(`/api/faculty/me/assignments?term_id=${termId}`),
          api.get<{ pending: boolean }>(`/api/preferences/terms/${termId}/my-task`).catch(() => ({ pending: false })),
        ]);
        setPreference(p); setAssignments(a); setFormPending(!!task?.pending);
      }]);
    } else { setPreference(null); setAssignments([]); setFormPending(false); }
    const results = await Promise.allSettled(requests.map(([, request]) => request()));
    const nextErrors: Record<string, string> = {};
    results.forEach((result, index) => { if (result.status === 'rejected') nextErrors[requests[index][0]] = messageOf(result.reason); });
    setErrors(nextErrors);
    setLoading(false);
  }, [termId]);
  useEffect(() => { void refresh(); }, [refresh]);

  const loadSchedule = useCallback(async (from: string, to: string, onLoad: (schedule: PublishedSchedule) => void, key: string) => {
    if (termId == null) return;
    try {
      onLoad(await api.get<PublishedSchedule>(`/api/faculty/me/schedule?term_id=${termId}&from=${from}&to=${to}`));
      setErrors(current => ({ ...current, [key]: '' }));
    } catch (error) {
      setErrors(current => ({ ...current, [key]: messageOf(error) }));
      onLoad({ term_id: termId, from, to, version_ids: [], updated_at: null, sessions: [] });
    }
  }, [termId]);

  const today = localDate(now);
  const weekEnd = localDate(addDays(weekStart, 5));
  useEffect(() => {
    if (termId == null) { setTodaySchedule(null); setWeekSchedule(null); return; }
    void loadSchedule(today, today, setTodaySchedule, 'todaySchedule');
  }, [termId, today, loadSchedule]);
  useEffect(() => {
    if (termId == null) { setWeekSchedule(null); return; }
    void loadSchedule(localDate(weekStart), weekEnd, setWeekSchedule, 'weekSchedule');
  }, [termId, weekStart, weekEnd, loadSchedule]);
  useEffect(() => {
    const clearPrintView = () => setPrintView('all');
    window.addEventListener('afterprint', clearPrintView);
    return () => window.removeEventListener('afterprint', clearPrintView);
  }, []);

  const designation = designations.find(d => d.id === profile?.designation_id)?.name;
  const selectedTerm = terms.find(t => t.id === termId);
  const department = academic?.options.departments.find(d => d.id === (academic.context.department_id ?? me?.user.department_id))?.name;
  const todayCode = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][now.getDay()];
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const todaySessions = todaySchedule?.sessions ?? [];
  const weekSessions = weekSchedule?.sessions ?? [];
  const semesterNumbers = useMemo(() => [...new Set([...todaySessions, ...weekSessions].map(s => s.semester_no)
    .concat(assignments.map(a => a.semester_no)).filter((v): v is number => v != null))].sort((a, b) => a - b), [todaySessions, weekSessions, assignments]);
  const inFilter = (semester: number | null) => semesterFilter === 'ALL' || String(semester) === semesterFilter;
  const filteredToday = todaySessions.filter(s => inFilter(s.semester_no)).sort(byStart);
  const filteredWeek = weekSessions.filter(s => inFilter(s.semester_no));
  const finalizedAssignments = assignments.filter(a => a.status === 'FINAL' && inFilter(a.semester_no));
  const todayMinutes = filteredToday.reduce((sum, s) => sum + s.duration_minutes, 0);
  const nextSession = filteredToday.find(s => minutes(s.end_time) > nowMinutes);
  const stateOf = (s: PublishedSession) => nowMinutes >= minutes(s.end_time) ? 'completed' : nowMinutes >= minutes(s.start_time) ? 'current' : 'upcoming';
  const weeklyMinutes = filteredWeek.reduce((sum, s) => sum + s.duration_minutes, 0);
  const lectureMinutes = filteredWeek.filter(s => s.session_type === 'LECTURE').reduce((sum, s) => sum + s.duration_minutes, 0);
  const practicalMinutes = filteredWeek.filter(s => s.session_type === 'PRACTICAL').reduce((sum, s) => sum + s.duration_minutes, 0);
  const subjectWorkload = [...filteredWeek.reduce((map, s) => map.set(`${s.subject_code} — ${s.subject_name}`, (map.get(`${s.subject_code} — ${s.subject_name}`) ?? 0) + s.duration_minutes), new Map<string, number>())];
  const semesterWorkload = [...filteredWeek.reduce((map, s) => {
    const key = s.semester_no == null ? 'Semester not recorded' : `Semester ${s.semester_no}`;
    return map.set(key, (map.get(key) ?? 0) + s.duration_minutes);
  }, new Map<string, number>())];
  const latestUpdated = [todaySchedule?.updated_at, weekSchedule?.updated_at].filter((v): v is string => !!v).sort().slice(-1)[0] ?? null;
  const changedCount = filteredWeek.filter(s => s.changed).length;
  const thisWeek = localDate(mondayOf(now)) === localDate(weekStart);
  const unreadNotes = notifications.filter(n => !n.read);
  const formWords = preference ? SUBJECT_FORM_WORDS[preference.status] : null;
  const feedback = preference?.feedback ?? preference?.remarks;

  const print = (view: Exclude<PrintView, 'all'>) => { setPrintView(view); window.setTimeout(() => window.print(), 0); };
  const refreshAll = () => {
    void refresh();
    if (termId != null) {
      void loadSchedule(today, today, setTodaySchedule, 'todaySchedule');
      void loadSchedule(localDate(weekStart), weekEnd, setWeekSchedule, 'weekSchedule');
    }
  };

  return (
    <div className="faculty-dashboard" data-print-view={printView}>
      <div className="page-intro no-print">
        <div className="dash-greeting" style={{ margin: 0 }}>
          <h2>{profile?.name ?? me?.user.display_name}</h2>
          <p>{[designation, department, selectedTerm ? (selectedTerm.parity === 'ODD' ? 'Odd term' : 'Even term') : null].filter(Boolean).join(', ')}</p>
        </div>
        <div className="toolbar">
          <TermPicker terms={terms} termId={termId} onChange={setTermId} />
          {semesterNumbers.length > 1 && <label><span>Semester</span>
            <select aria-label="Filter by semester" value={semesterFilter} onChange={e => setSemesterFilter(e.target.value)}>
              <option value="ALL">All semesters</option>
              {semesterNumbers.map(n => <option key={n} value={n}>Semester {n}</option>)}
            </select>
          </label>}
          <button type="button" className="btn secondary" style={{ marginBottom: 12 }} onClick={refreshAll} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
        </div>
      </div>
      {termsError && <Notice msg={{ kind: 'error', text: termsError }} />}
      {formPending && <div className="msg warn no-print" role="status">Your coordinator is waiting for your teaching subjects for this term. <Link to="/preferences">Choose your subjects</Link></div>}
      {errors.profile && <Notice msg={{ kind: 'error', text: `Your profile could not be loaded. ${errors.profile}` }} />}
      {errors.notifications && <Notice msg={{ kind: 'error', text: `Your notices could not be loaded. ${errors.notifications}` }} />}

      <div className="no-print">
        <Figures label="Today's teaching summary" items={[
          { label: 'Classes today', value: filteredToday.length },
          { label: 'Teaching today', value: hrs(todayMinutes) },
          { label: thisWeek ? 'Teaching this week' : 'Teaching in shown week', value: hrs(weeklyMinutes) },
          { label: 'Next class', value: nextSession ? clockLabel(nextSession.start_time) : 'None today', hint: nextSession ? `${nextSession.subject_code}, ${nextSession.room}` : undefined },
        ]} />
      </div>

      <section className="card faculty-daily-section" aria-labelledby="today-heading">
        <div className="section-head">
          <div><h2 id="today-heading">Today, {DAY_LABEL[todayCode]} {dateLabel(today)}</h2><p className="note">Your classes from the published timetable.</p></div>
          <div className="section-actions no-print"><button type="button" className="btn secondary small" onClick={() => print('daily')}>Print daily timetable</button></div>
        </div>
        {errors.todaySchedule ? <Notice msg={{ kind: 'error', text: `Today's classes could not be loaded. ${errors.todaySchedule}` }} /> :
          termId == null ? <EmptyState>Choose a term to see your classes.</EmptyState> :
          !todaySchedule ? <p className="note" role="status">Loading today's classes…</p> :
          filteredToday.length === 0 ? <EmptyState title="No classes today">{todayCode === 'SUN' ? 'Sunday is not a teaching day.' : `You have no published classes${semesterFilter !== 'ALL' ? ' in this semester' : ''} today.`}</EmptyState> :
          <ol className="agenda">{filteredToday.map((s, index) => {
            const state = stateOf(s);
            return <li key={`${s.section_id}-${s.start_time}-${s.subject_code}-${index}`} className={`${componentClass(s.component)} ${state}`}>
              <time dateTime={s.start_time}>{clockLabel(s.start_time)}<span>to {clockLabel(s.end_time)}</span></time>
              <span className="rule" aria-hidden="true" />
              <div>
                <div className="agenda-title">{sessionTitle(s)}</div>
                <div className="agenda-meta">Semester {s.semester_no ?? '—'}, Division {s.division} · {s.room}</div>
                {s.changed && <span className="badge warn">Updated session</span>}
              </div>
              <div className="agenda-side">
                <span className={`type-tag ${componentClass(s.component)}`}>{componentWord(s.component)}</span>
                {state === 'current' ? <Badge tone="brand">Now</Badge> : state === 'completed' ? <span className="note">Completed</span> : null}
              </div>
            </li>;
          })}</ol>}
      </section>

      <section className="card faculty-week-section" aria-labelledby="week-heading">
        <div className="section-head">
          <div><h2 id="week-heading">{thisWeek ? 'This week' : 'Week'}, {dateLabel(localDate(weekStart))} to {dateLabel(weekEnd)}</h2>
            {latestUpdated && <p className="note">Latest published update: {dateTimeLabel(latestUpdated)}</p>}</div>
          <div className="section-actions no-print">
            <button type="button" className="btn secondary small" aria-label="Previous week" onClick={() => setWeekStart(c => addDays(c, -7))}>Previous</button>
            {!thisWeek && <button type="button" className="btn secondary small" onClick={() => setWeekStart(mondayOf(new Date()))}>This week</button>}
            <button type="button" className="btn secondary small" aria-label="Next week" onClick={() => setWeekStart(c => addDays(c, 7))}>Next</button>
            <button type="button" className="btn secondary small" onClick={() => print('weekly')}>Print weekly timetable</button>
          </div>
        </div>
        {changedCount > 0 && <p className="msg warn" role="status">{changedCount === 1 ? '1 class was' : `${changedCount} classes were`} added or moved in the latest published timetable. They are marked “Updated”.</p>}
        {errors.weekSchedule ? <Notice msg={{ kind: 'error', text: `This week's classes could not be loaded. ${errors.weekSchedule}` }} /> :
          termId == null ? <EmptyState>Choose a term to see your week.</EmptyState> :
          !weekSchedule ? <p className="note" role="status">Loading your week…</p> :
          filteredWeek.length === 0 ? <EmptyState title="No classes this week">No published classes are scheduled for you in this week.</EmptyState> : <>
            <div className="week">{DAYS.map((day, i) => {
              const daySessions = filteredWeek.filter(s => s.day_name === day).sort(byStart);
              const date = localDate(addDays(weekStart, i));
              return <div className={`week-day${date === today ? ' today' : ''}`} key={day}>
                <h3>{DAY_LABEL[day].slice(0, 3)} <span>{dateLabel(date).replace(/ \d{4}$/, '')}</span></h3>
                <div className="week-day-body">
                  {daySessions.length === 0 ? <p className="week-empty">No classes</p> : daySessions.map((s, j) => (
                    <div className={`session-block ${componentClass(s.component)}`} key={`${s.section_id}-${s.start_time}-${j}`}>
                      <time>{clockLabel(s.start_time)} to {clockLabel(s.end_time)}</time>
                      <strong>{sessionTitle(s)}</strong>
                      <span>Sem {s.semester_no ?? '—'}, Div {s.division} · {s.room}</span>
                      <span>{componentWord(s.component)}</span>
                      {s.changed && <span className="changed">Updated</span>}
                    </div>
                  ))}
                </div>
              </div>;
            })}</div>
            <div className="day-list">{DAYS.map((day, i) => {
              const daySessions = filteredWeek.filter(s => s.day_name === day).sort(byStart);
              if (daySessions.length === 0) return null;
              return <section key={day}><h3>{DAY_LABEL[day]}, {dateLabel(localDate(addDays(weekStart, i)))}</h3>
                {daySessions.map((s, j) => <div className={`session-block ${componentClass(s.component)}`} key={j}>
                  <time>{clockLabel(s.start_time)} to {clockLabel(s.end_time)} · {componentWord(s.component)}</time>
                  <strong>{s.subject_code} {s.subject_name}</strong>
                  <span>Semester {s.semester_no ?? '—'}, Division {s.division} · {s.room}</span>
                  {s.changed && <span className="changed">Updated</span>}
                </div>)}
              </section>;
            })}</div>
            <div className="legend" style={{ marginTop: 10 }}><span><i />Lecture</span><span><i className="lab" />Lab</span></div>
          </>}
      </section>

      <div className="split no-print">
        <section className="card faculty-preferences-section" aria-labelledby="subjects-heading">
          <div className="section-head">
            <div><h2 id="subjects-heading">My teaching subjects</h2><p className="note">Only subjects your coordinator approves are used for allocation.</p></div>
            <div className="section-actions"><Link className="btn secondary small" to="/preferences">{preference ? 'View or change' : 'Choose subjects'}</Link></div>
          </div>
          {errors.term ? <Notice msg={{ kind: 'error', text: `Your subject status could not be loaded. ${errors.term}` }} /> :
            termId == null ? <p className="note">Choose a term to see your subject status.</p> :
            preference && formWords ? <>
              <p><Badge tone={formWords.tone}>{formWords.text}</Badge></p>
              <p className="note">{formWords.detail}</p>
              {feedback && <div className="feedback"><strong>Coordinator feedback</strong><p style={{ margin: 0 }}>{feedback}</p></div>}
              {preference.picks.length > 0 && <ul className="review-list" style={{ marginTop: 12 }}>{preference.picks.map(pick =>
                <li key={pick.rank}><b>{pick.course_code}</b> {pick.course_name} <span className="note">· Semester {pick.semester_no ?? '—'}</span></li>)}</ul>}
            </> : <EmptyState>You have not chosen your teaching subjects for this term yet.</EmptyState>}
        </section>

        <section className="card faculty-weekly-workload" id="my-workload" aria-labelledby="workload-heading">
          <div className="section-head"><div><h2 id="workload-heading">Weekly workload</h2><p className="note">Counted from your published classes in the shown week. Breaks are not included.</p></div></div>
          <dl className="details">
            <dt>Lecture hours</dt><dd>{hrs(lectureMinutes)}</dd>
            <dt>Lab hours</dt><dd>{hrs(practicalMinutes)}</dd>
            <dt>Classes</dt><dd>{filteredWeek.length}</dd>
          </dl>
          {filteredWeek.length > 0 && <div className="split" style={{ marginTop: 14 }}>
            <div><h3>By subject</h3><ul className="review-list">{subjectWorkload.map(([subject, mins]) => <li key={subject}>{subject}: {hrs(mins)}</li>)}</ul></div>
            <div><h3>By semester</h3><ul className="review-list">{semesterWorkload.map(([semester, mins]) => <li key={semester}>{semester}: {hrs(mins)}</li>)}</ul></div>
          </div>}
        </section>
      </div>

      <section className="card faculty-assignments-section no-print" aria-labelledby="assigned-heading">
        <div className="section-head"><div><h2 id="assigned-heading">Assigned teaching</h2><p className="note">Final assignments for this term. Draft assignments are not shown until your coordinator finalises them.</p></div></div>
        {errors.term ? <p className="note">Your assignments could not be loaded.</p> : finalizedAssignments.length === 0
          ? <EmptyState>{termId == null ? 'Choose a term to see your assignments.' : 'No final teaching assignments are recorded for you in this term yet.'}</EmptyState>
          : <div className="scroll"><table>
            <thead><tr><th>Subject</th><th>Semester and division</th><th>Type</th><th className="num">Hours per week</th></tr></thead>
            <tbody>{finalizedAssignments.map(a => <tr key={a.assignment_id}>
              <td>{a.course_code} — {a.course_name}</td>
              <td>Semester {a.semester_no ?? '—'}, Division {a.division}</td>
              <td><span className={`type-tag ${componentClass(a.component)}`}>{componentWord(a.component)}</span></td>
              <td className="num">{a.weekly_hours}</td>
            </tr>)}</tbody>
          </table></div>}
      </section>

      <div className="split no-print">
        <section className="card faculty-notices-section" aria-labelledby="notices-heading">
          <div className="section-head"><div><h2 id="notices-heading">Notices</h2>{unreadNotes.length > 0 && <p className="note">{unreadNotes.length} unread</p>}</div></div>
          {errors.notifications ? <p className="note">Your notices could not be loaded.</p> : notifications.length === 0
            ? <EmptyState>You have no notices.</EmptyState>
            : <ul className="notice-list">{notifications.slice(0, 5).map(n => <li key={n.id}>
              <span className={n.read ? 'read-dot' : 'unread-dot'} aria-label={n.read ? 'Read' : 'Unread'} />
              <div><div>{n.message}</div><time dateTime={n.created_at}>{dateTimeLabel(n.created_at)}</time></div>
            </li>)}</ul>}
          {notifications.length > 5 && <p style={{ marginTop: 10 }}><Link to="/notices">See all notices</Link></p>}
        </section>
        <section className="card faculty-profile-section" aria-labelledby="profile-heading">
          <h2 id="profile-heading" style={{ marginBottom: 12 }}>My profile</h2>
          {errors.profile ? <p className="note">Your profile could not be loaded.</p> : !profile ? <p className="note">Loading your profile…</p>
            : <dl className="details"><dt>Name</dt><dd>{profile.name}</dd>
              {profile.short_name && <><dt>Short name</dt><dd>{profile.short_name}</dd></>}
              {profile.staff_code && <><dt>Staff code</dt><dd>{profile.staff_code}</dd></>}
              {designation && <><dt>Designation</dt><dd>{designation}</dd></>}</dl>}
        </section>
      </div>
    </div>
  );
}
