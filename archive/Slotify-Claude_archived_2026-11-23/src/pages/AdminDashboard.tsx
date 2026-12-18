import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useSession } from '../components/Session';
import { useAcademicContext } from '../components/AcademicContext';
import BrandIcon from '../components/BrandIcon';

interface Dept { id: number; code: string; name: string; is_active: boolean }
interface Year { id: number; label: string; start_date?: string; end_date?: string }
interface Term { id: number; year_id: number; parity: string; start_date?: string; end_date?: string }
interface Semester { id: number; is_active: boolean }
interface Section { id: number; is_active: boolean }
interface Profile { id: number; dept_id: number; is_active: boolean }
interface Subject { id: number; dept_id: number }
interface Room { id: number; room_code: string; is_active: boolean; room_type_id: number }
interface RoomType { id: number; type_code: string; type_name: string; supports_practical: boolean }
interface Version { id: number; status: string; created_at: string; version_no: number }
interface AuditEntry { id: number; created_at: string; actor: { display_name: string; username: string } | null; action: string; table_name: string; record_id: string }
interface AuditPage { entries: AuditEntry[] }
interface Data {
  departments: Dept[]; years: Year[]; terms: Term[]; semesters: Semester[]; sections: Section[];
  faculty: Profile[]; subjects: Subject[]; rooms: Room[]; roomTypes: RoomType[]; versions: Version[]; audit: AuditEntry[];
}

const links = [
  ['Academic years & terms', '/academic', 'academic'], ['Departments', '/academic', 'academic'],
  ['Faculty & users', '/faculty', 'faculty'], ['Classrooms & laboratories', '/rooms', 'rooms'],
  ['Reports', '/reports', 'reports'], ['Timetable overview', '/versions', 'calendar'],
] as const;
const activityName = (action: string) => action.toLowerCase().replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase());

export default function AdminDashboard() {
  const { me } = useSession();
  const { value: context } = useAcademicContext();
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
          api.get<RoomType[]>('/api/rooms/room-types'), api.get<AuditPage>('/api/admin/audit?limit=8'),
        ]);
        let versions: Version[] = [];
        if (context?.context.term_id != null) {
          try { versions = await api.get<Version[]>(`/api/timetable/terms/${context.context.term_id}/versions`); }
          catch { if (live) setVersionsError('Timetable status is unavailable for the selected term.'); }
        }
        if (live) setData({ departments, years, terms, semesters, sections, faculty, subjects, rooms, roomTypes, versions, audit: audit.entries });
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : 'Dashboard information could not be loaded.');
      } finally { if (live) setLoading(false); }
    };
    void load();
    return () => { live = false; };
  }, [context?.context.term_id]);

  const term = data?.terms.find(t => t.id === context?.context.term_id);
  const year = data?.years.find(y => y.id === (term?.year_id ?? context?.context.year_id));
  const activeDepts = data?.departments.filter(d => d.is_active) ?? [];
  const activeFaculty = data?.faculty.filter(f => f.is_active) ?? [];
  const activeSemesters = data?.semesters.filter(s => s.is_active) ?? [];
  const activeSections = data?.sections.filter(s => s.is_active) ?? [];
  const labs = useMemo(() => new Set((data?.roomTypes ?? []).filter(t => t.supports_practical || /lab/i.test(`${t.type_code} ${t.type_name}`)).map(t => t.id)), [data?.roomTypes]);
  const activeRooms = data?.rooms.filter(r => r.is_active) ?? [];
  const labsCount = activeRooms.filter(r => labs.has(r.room_type_id)).length;
  const classCount = activeRooms.length - labsCount;
  const stats = data ? [
    ['Departments', activeDepts.length, '/academic', 'academic'], ['Active faculty', activeFaculty.length, '/faculty', 'faculty'],
    ['Active semesters', activeSemesters.length, '/academic', 'academic'], ['Divisions', activeSections.length, '/academic', 'dashboard'],
    ['Subjects', data.subjects.length, '/curriculum', 'curriculum'], ['Classrooms', classCount, '/rooms', 'rooms'],
    ['Laboratories', labsCount, '/rooms', 'rooms'], ['Published timetables', data.versions.filter(v => v.status === 'PUBLISHED').length, '/versions', 'calendar'],
  ] as const : [];
  const statusCounts = data?.versions.reduce<Record<string, number>>((out, v) => { out[v.status] = (out[v.status] ?? 0) + 1; return out; }, {}) ?? {};

  return <>
    <section className="welcome-panel admin-welcome">
      <div className="welcome-eyebrow">UNIVERSITY CONTROL CENTER</div>
      <h2>Welcome, Administrator{me?.user.display_name ? ` · ${me.user.display_name}` : ''}</h2>
      <p>University-wide academic scheduling and resource management.</p>
      <div className="admin-context-summary"><span>Academic year <strong>{year?.label ?? 'Not selected'}</strong></span><span>Term <strong>{term?.parity ?? 'Not selected'}</strong></span></div>
    </section>
    {error && <div className="msg error" role="alert">{error}</div>}
    {loading && <div className="dashboard-grid" aria-label="Loading university overview">{Array.from({ length: 8 }, (_, i) => <div className="card admin-stat-skeleton" key={i} aria-hidden="true" />)}</div>}
    {data && <>
      <section className="dashboard-grid admin-stats" aria-label="University overview">
        {stats.map(([label, count, to, icon]) => <Link className="admin-stat" to={to} key={label}>
          <span className="dashboard-icon"><BrandIcon name={icon} /></span><span className="admin-stat-label">{label}</span><strong>{count}</strong>
        </Link>)}
      </section>
      <div className="admin-dashboard-columns">
        <section className="card"><div className="section-heading"><div><h2>Academic overview</h2><p className="note">Configured structure in the selected university context.</p></div></div>
          <div className="admin-academic-grid"><div><span>Academic year</span><strong>{year?.label ?? 'Not selected'}</strong></div><div><span>Active term</span><strong>{term?.parity ?? 'Not selected'}</strong></div><div><span>Active departments</span><strong>{activeDepts.length}</strong></div><div><span>Active semesters</span><strong>{activeSemesters.length}</strong></div><div><span>Divisions</span><strong>{activeSections.length}</strong></div></div>
          <p className="admin-config-status"><span className={`status ${activeDepts.length && activeSemesters.length && activeSections.length ? 'PASSED' : 'WARNING'}`}>{activeDepts.length && activeSemesters.length && activeSections.length ? 'Structure configured' : 'Configuration incomplete'}</span></p>
        </section>
        <section className="card"><div className="section-heading"><div><h2>Timetable status</h2><p className="note">Versions for the selected term. Each version has one current status.</p></div><Link to="/versions">View versions</Link></div>
          {versionsError && <p className="note" role="status">{versionsError}</p>}
          {context?.context.term_id == null ? <div className="empty-state">Select a term in the academic context to view timetable status.</div> : data.versions.length === 0 ? <div className="empty-state">No timetable versions are recorded for this term.</div> : <div className="status-list">{['DRAFT', 'SUBMITTED', 'APPROVED', 'PUBLISHED'].map(status => <div key={status}><span className={`status ${status === 'PUBLISHED' ? 'PASSED' : status === 'DRAFT' ? 'NOT_CHECKED' : 'WARNING'}`}>{status}</span><strong>{statusCounts[status] ?? 0}</strong></div>)}</div>}
        </section>
      </div>
      <div className="admin-dashboard-columns">
        <section className="card"><div className="section-heading"><div><h2>Faculty by department</h2><p className="note">Active faculty profiles, grouped by department.</p></div></div>
          <div className="department-bars">{activeDepts.map(dept => { const count = activeFaculty.filter(f => f.dept_id === dept.id).length; const max = Math.max(1, ...activeDepts.map(d => activeFaculty.filter(f => f.dept_id === d.id).length)); return <div className="department-bar" key={dept.id}><span>{dept.code}</span><div><i style={{ width: `${count / max * 100}%` }} /></div><strong>{count}</strong></div>; })}{activeDepts.length === 0 && <div className="empty-state">No active departments are configured.</div>}</div>
          <p className="note">Room utilization and individual workload are not summarized because the current APIs do not define a university-wide denominator or aggregate.</p>
        </section>
        <section className="card"><div className="section-heading"><div><h2>Recent administrative activity</h2><p className="note">Latest recorded audit events.</p></div><Link to="/audit">Audit log</Link></div>
          {data.audit.length === 0 ? <div className="empty-state">No administrative activity has been recorded.</div> : <ul className="admin-activity">{data.audit.map(entry => <li key={entry.id}><span className="activity-dot" /><div><strong>{activityName(entry.action)}</strong><span>{entry.table_name} · {entry.record_id}</span><small>{entry.actor?.display_name ?? 'System'} · {new Date(entry.created_at).toLocaleString()}</small></div></li>)}</ul>}
        </section>
      </div>
      <section className="card"><div className="section-heading"><div><h2>Quick actions</h2><p className="note">Open an existing administration workspace.</p></div></div><div className="dashboard-grid admin-quick-actions">{links.map(([label, to, icon]) => <Link className="dashboard-link" key={label} to={to}><span className="dashboard-icon"><BrandIcon name={icon} /></span><span className="dashboard-link-copy"><strong>{label}</strong><span>Open management workspace</span></span><BrandIcon name="arrow" className="dashboard-arrow" /></Link>)}</div></section>
    </>}
  </>;
}
