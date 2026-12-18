import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useSession, messageOf } from '../components/Session';
import { useAcademicContext } from '../components/AcademicContext';
import { useTerms } from '../components/TermPicker';
import { Badge, EmptyState, Figures, Notice, VERSION_WORDS, dateLabel, dateTimeLabel } from '../components/kit';

interface Dept { id: number; code: string; name: string; is_active: boolean }
interface Year { id: number; label: string }
interface Term { id: number; year_id: number; parity: string; start_date?: string; end_date?: string }
interface Semester { id: number; is_active: boolean }
interface Section { id: number; is_active: boolean; term_id?: number }
interface Profile { id: number; dept_id: number; is_active: boolean }
interface Subject { id: number; dept_id: number }
interface Room { id: number; room_code: string; is_active: boolean; room_type_id: number }
interface RoomType { id: number; type_code: string; type_name: string; supports_practical: boolean }
interface Version { id: number; status: string; created_at: string; version_no: number; placed_count?: number; unplaced_count?: number }
interface TermSemester { id: number; term_id: number; is_active: boolean }
interface AuditEntry { id: number; created_at: string; actor: { display_name: string; username: string } | null; action: string; table_name: string; record_id: string }
interface AuditPage { entries: AuditEntry[] }
interface Data {
  departments: Dept[]; years: Year[]; terms: Term[]; semesters: Semester[]; sections: Section[];
  faculty: Profile[]; subjects: Subject[]; rooms: Room[]; roomTypes: RoomType[]; versions: Version[]; audit: AuditEntry[];
  termSemesters: TermSemester[]; timedDepartments: number[];
}

/** "DEPARTMENT_CREATED" → "Department created". */
export const activityName = (action: string) => { const t = action.toLowerCase().replaceAll('_', ' '); return t.charAt(0).toUpperCase() + t.slice(1); };
/** Routine events stay in the audit log; the dashboard shows changes to records. */
const ROUTINE = /^(LOGIN|LOGOUT|CONTEXT|SESSION|PASSWORD_CHANGED|ACCOUNT_ACTIVATED)/;
const TABLE_WORDS: Record<string, string> = {
  departments: 'Department', academic_years: 'Academic year', terms: 'Term', semesters: 'Semester', sections: 'Division', users: 'User account',
  faculty_profiles: 'Faculty member', subjects: 'Subject', rooms: 'Room', timetable_versions: 'Timetable', faculty_assignments: 'Teaching assignment',
  faculty_preferences: 'Teaching subjects form', allocation_previews: 'Allocation preview', preference_form_periods: 'Subject form period', time_slots: 'Period grid', curriculum_lines: 'Curriculum', department_term_scheduling_policies: 'Department timing',
};

export default function AdminDashboard() {
  const { me } = useSession();
  const { value: context } = useAcademicContext();
  const { termId } = useTerms();
  const [data, setData] = useState<Data | null>(null);
  const [versionsError, setVersionsError] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const [departments, years, terms, semesters, sections, faculty, subjects, rooms, roomTypes, audit] = await Promise.all([
          api.get<Dept[]>('/api/academic/departments'), api.get<Year[]>('/api/academic/years'),
          api.get<Term[]>('/api/academic/terms'), api.get<Semester[]>('/api/academic/semesters'),
          api.get<Section[]>('/api/academic/sections'), api.get<Profile[]>('/api/faculty/profiles'),
          api.get<Subject[]>('/api/curriculum/subjects'), api.get<Room[]>('/api/rooms/rooms'),
          api.get<RoomType[]>('/api/rooms/room-types'), api.get<AuditPage>('/api/admin/audit?limit=30'),
        ]);
        let versions: Version[] = [];
        let termSemesters: TermSemester[] = [];
        if (termId != null) {
          try { versions = await api.get<Version[]>(`/api/timetable/terms/${termId}/versions`); setVersionsError(''); }
          catch (e) { if (live) setVersionsError(`Timetable status could not be loaded. ${messageOf(e)}`); }
          termSemesters = await api.get<TermSemester[]>(`/api/academic/term-semesters?term_id=${termId}`).catch(() => []);
        }
        const active = (departments ?? []).filter(d => d.is_active);
        const policies = await Promise.all(active.map(d => api.get<unknown>(`/api/academic/departments/${d.id}/time-policy`).then(p => (p ? d.id : null)).catch(() => null)));
        if (live) setData({ departments, years, terms, semesters, sections, faculty, subjects, rooms, roomTypes, versions, audit: (audit?.entries ?? []).filter(e => !ROUTINE.test(e.action)).slice(0, 8),
          termSemesters: termSemesters ?? [], timedDepartments: policies.filter((x): x is number => x != null) });
      } catch (e) {
        if (live) setError(`The overview could not be loaded. ${messageOf(e)}`);
      } finally { if (live) setLoading(false); }
    };
    void load();
    return () => { live = false; };
  }, [termId]);

  const term = data?.terms.find(t => t.id === termId);
  const year = data?.years.find(y => y.id === (term?.year_id ?? context?.context.year_id));
  const activeDepts = data?.departments.filter(d => d.is_active) ?? [];
  const activeFaculty = data?.faculty.filter(f => f.is_active) ?? [];
  const activeSections = (data?.sections ?? []).filter(s => s.is_active && (termId == null || s.term_id == null || s.term_id === termId));
  const labTypes = new Set((data?.roomTypes ?? []).filter(t => t.supports_practical || /lab/i.test(`${t.type_code} ${t.type_name}`)).map(t => t.id));
  const activeRooms = data?.rooms.filter(r => r.is_active) ?? [];
  const labsCount = activeRooms.filter(r => labTypes.has(r.room_type_id)).length;
  const versions = [...(data?.versions ?? [])].sort((a, b) => b.version_no - a.version_no);
  const published = versions.find(v => v.status === 'PUBLISHED');
  const awaiting = versions.filter(v => v.status === 'SUBMITTED' || v.status === 'APPROVED');
  const untimed = activeDepts.filter(d => !data?.timedDepartments.includes(d.id));

  const checks = data ? [
    { ok: activeDepts.length > 0, label: 'Departments', detail: activeDepts.length ? `${activeDepts.length} in use` : 'None added yet', to: '/academic', action: 'Add departments' },
    { ok: !!term, label: 'Academic year and term', detail: term ? `${year?.label ?? ''} ${term.parity === 'ODD' ? 'odd' : 'even'} term` : 'Choose a term in the working context', to: '/academic', action: 'Set up terms' },
    { ok: data.termSemesters.some(l => l.is_active), label: 'Semesters in this term', detail: data.termSemesters.filter(l => l.is_active).length ? `${data.termSemesters.filter(l => l.is_active).length} linked` : 'No semester is linked to this term', to: '/academic', action: 'Link semesters' },
    { ok: activeSections.length > 0, label: 'Divisions', detail: activeSections.length ? `${activeSections.length} divisions` : 'No divisions yet', to: '/academic', action: 'Add divisions' },
    { ok: untimed.length === 0 && activeDepts.length > 0, label: 'Department timings', detail: untimed.length ? `Not set for ${untimed.map(d => d.code).join(', ')}` : 'Set for every department', to: '/academic', action: 'Set timings' },
    { ok: activeFaculty.length > 0, label: 'Faculty', detail: activeFaculty.length ? `${activeFaculty.length} active` : 'No faculty yet. Import a faculty list to get started.', to: '/imports', action: 'Import faculty' },
    { ok: data.subjects.length > 0, label: 'Subjects and curriculum', detail: data.subjects.length ? `${data.subjects.length} subjects` : 'No subjects yet', to: '/curriculum', action: 'Add subjects' },
    { ok: activeRooms.length > 0, label: 'Rooms and laboratories', detail: activeRooms.length ? `${activeRooms.length - labsCount} classrooms, ${labsCount} labs` : 'No rooms yet', to: '/rooms', action: 'Add rooms' },
  ] : [];
  const openChecks = checks.filter(c => !c.ok).length;
  const facultyByDept = activeDepts.map(d => ({ dept: d, count: activeFaculty.filter(f => f.dept_id === d.id).length }));
  const maxFaculty = Math.max(1, ...facultyByDept.map(x => x.count));

  return <>
    <div className="dash-greeting">
      <h2>Welcome, {me?.user.display_name || 'Coordinator'}</h2>
      <p>University setup and timetable status{year ? ` for ${year.label}` : ''}{term ? `, ${term.parity === 'ODD' ? 'odd' : 'even'} term` : ''}.</p>
    </div>
    {error && <Notice msg={{ kind: 'error', text: error }} />}
    {loading && <div className="skeleton" style={{ height: 76, marginBottom: 16 }} aria-label="Loading the overview" />}
    {data && <>
      <Figures label="University overview" items={[
        { label: 'Departments', value: activeDepts.length, to: '/academic' },
        { label: 'Active faculty', value: activeFaculty.length, to: '/faculty' },
        { label: 'Subjects', value: data.subjects.length, to: '/curriculum' },
        { label: 'Divisions', value: activeSections.length, hint: termId != null ? 'in this term' : undefined, to: '/academic' },
        { label: 'Rooms', value: activeRooms.length, hint: `${labsCount} labs`, to: '/rooms' },
      ]} />
      <div className="dash-grid">
        <div>
          <section className="card" aria-labelledby="setup-heading">
            <div className="section-head"><div><h2 id="setup-heading">Setup checklist</h2>
              <p className="note">{openChecks === 0 ? 'Everything needed to plan this term is in place.' : `${openChecks} ${openChecks === 1 ? 'item needs' : 'items need'} attention before departments can plan this term.`}</p></div></div>
            <ul className="task-list">{checks.map(c => <li key={c.label}>
              <span className={`task-marker ${c.ok ? 'ok' : 'warn'}`} aria-hidden="true" />
              <div className="task-copy"><strong>{c.label}</strong><span>{c.detail}</span></div>
              {c.ok ? <Badge tone="ok">Done</Badge> : <Link className="btn secondary small" to={c.to}>{c.action}</Link>}
            </li>)}</ul>
          </section>
          <section className="card" aria-labelledby="activity-heading">
            <div className="section-head"><div><h2 id="activity-heading">Recent activity</h2></div><div className="section-actions"><Link className="btn ghost small" to="/audit">Audit log</Link></div></div>
            {data.audit.length === 0 ? <EmptyState>No activity has been recorded yet.</EmptyState> : <ul className="activity">{data.audit.map(entry => <li key={entry.id}>
              <strong>{activityName(entry.action)}</strong>
              <span>{TABLE_WORDS[entry.table_name] ?? entry.table_name} {entry.record_id} · {entry.actor?.display_name ?? 'System'} · {dateTimeLabel(entry.created_at)}</span>
            </li>)}</ul>}
          </section>
        </div>
        <div>
          <section className="card" aria-labelledby="tt-heading">
            <div className="section-head"><div><h2 id="tt-heading">Timetables this term</h2></div>
              <div className="section-actions"><Link className="btn secondary small" to="/approvals">Approve and publish</Link></div></div>
            {versionsError && <Notice msg={{ kind: 'error', text: versionsError }} />}
            {termId == null ? <EmptyState>Choose a term in the working context to see its timetables.</EmptyState>
              : versions.length === 0 ? <EmptyState>No department has generated a timetable for this term yet.</EmptyState>
              : <ul className="progress-list">
                <li><span>Published timetables</span><b className="num">{versions.filter(v => v.status === 'PUBLISHED').length}</b>
                  {published && <span className="note">Latest: version {published.version_no}, generated {dateLabel(published.created_at)}.</span>}</li>
                <li><span>Waiting for you</span>{awaiting.length ? <Badge tone="warn">{awaiting.length} {awaiting.length === 1 ? 'version' : 'versions'}</Badge> : <Badge tone="neutral">None</Badge>}</li>
                {versions.slice(0, 4).map(v => <li key={v.id}><span>Version {v.version_no}</span><Badge tone={VERSION_WORDS[v.status]?.tone ?? 'neutral'}>{VERSION_WORDS[v.status]?.text ?? v.status}</Badge></li>)}
              </ul>}
          </section>
          <section className="card" aria-labelledby="dept-heading">
            <div className="section-head"><div><h2 id="dept-heading">Faculty by department</h2><p className="note">Active faculty profiles.</p></div></div>
            {facultyByDept.length === 0 ? <EmptyState>No departments are in use yet.</EmptyState> : <ul className="bar-list">{facultyByDept.map(({ dept, count }) => <li key={dept.id} title={dept.name}>
              <span>{dept.code}</span><div className="meter"><i style={{ width: `${count / maxFaculty * 100}%` }} /></div><b>{count}</b>
            </li>)}</ul>}
          </section>
        </div>
      </div>
    </>}
  </>;
}
