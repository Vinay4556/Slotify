import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useSession } from '../components/Session';
import { useAcademicContext } from '../components/AcademicContext';
import TermPicker, { useTerms } from '../components/TermPicker';
import BrandIcon from '../components/BrandIcon';

interface Semester { id: number; semester_no: number; is_active: boolean }
interface Division { id: number; is_active: boolean }
interface Faculty { id: number; name: string; is_active: boolean }
interface Subject { id: number; course_code: string }
interface Assignment { id: number; status: string; is_locked?: boolean }
interface DemandRow { assignments: Assignment[]; remaining_hours: number; ready: boolean; warnings: string[] }
interface Demand { total_required_hours: number; assigned_hours: number; remaining_hours: number; items: DemandRow[]; issues: Array<{ message?: string }> }
interface Readiness { ready: boolean; finalized: boolean; blockers: string[]; warnings: string[] }
interface Version { id: number; status: string; placed_count: number; unplaced_count: number; quality?: { q1_violations?: number; q2_violations?: number } }

export default function CoordinatorDashboard() {
  const { me, can } = useSession();
  const { value: academic } = useAcademicContext();
  const { terms, termId, setTermId } = useTerms();
  const department = academic?.options.departments.find(d => d.id === me?.user.department_id);
  const [counts, setCounts] = useState<{ semesters: number; divisions: number; faculty: number; subjects: number } | null>(null);
  const [demand, setDemand] = useState<Demand | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [error, setError] = useState('');
  const [workflowError, setWorkflowError] = useState('');

  useEffect(() => {
    let live = true;
    void Promise.all([api.get<Semester[]>('/api/academic/semesters'), api.get<Division[]>('/api/academic/sections'), api.get<Faculty[]>('/api/faculty/profiles'), api.get<Subject[]>('/api/curriculum/subjects')])
      .then(([semesters, divisions, faculty, subjects]) => { if (live) setCounts({ semesters: semesters.filter(s => s.is_active).length, divisions: divisions.filter(s => s.is_active).length, faculty: faculty.filter(f => f.is_active).length, subjects: subjects.length }); })
      .catch(e => { if (live) setError(e instanceof Error ? e.message : 'Department overview could not be loaded.'); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    setDemand(null); setReadiness(null); setVersions([]); setWorkflowError('');
    if (termId == null) return () => { live = false; };
    void Promise.all([
      api.get<Demand>(`/api/allocation/terms/${termId}/demand`),
      api.get<Readiness>(`/api/allocation/terms/${termId}/readiness`),
      api.get<Version[]>(`/api/timetable/terms/${termId}/versions`),
    ]).then(([d, r, v]) => { if (live) { setDemand(d); setReadiness(r); setVersions(v); } })
      .catch(e => { if (live) setWorkflowError(e instanceof Error ? e.message : 'Allocation and timetable status could not be loaded.'); });
    return () => { live = false; };
  }, [termId]);

  const assignments = demand?.items.flatMap(i => i.assignments) ?? [];
  const draft = assignments.filter(a => a.status === 'DRAFT').length;
  const locked = assignments.filter(a => a.is_locked || a.status === 'LOCKED').length;
  const final = assignments.filter(a => a.status === 'FINAL').length;
  const latest = versions[0];
  const blockers = [...(readiness?.blockers ?? []), ...(demand?.issues ?? []).map(i => i.message).filter((m): m is string => !!m)];
  const alerts = [...new Set([...blockers, ...(demand?.items.flatMap(i => i.warnings) ?? [])])];
  const quickActions: Array<{ label: string; to: string; icon: 'allocation' | 'faculty' | 'approvals' | 'calendar' | 'readiness' }> = [
    ...(can('assignments.manage') ? [{ label: 'Allocation preview & history', to: '/allocation', icon: 'allocation' as const }, { label: 'Manual assignment corrections', to: '/allocation', icon: 'faculty' as const }, { label: 'Validation readiness', to: '/readiness', icon: 'readiness' as const }] : []),
    ...(can('assignments.finalize') ? [{ label: 'Lock and finalize assignments', to: '/allocation', icon: 'approvals' as const }] : []),
    ...(can('timetable.generate') ? [{ label: 'Generate timetable', to: '/generate', icon: 'calendar' as const }] : []),
    ...(can('timetable.view_drafts') ? [{ label: 'Timetable review', to: '/versions', icon: 'calendar' as const }] : []),
  ];

  return <>
    <section className="welcome-panel admin-welcome">
      <div className="welcome-eyebrow">DEPARTMENT OPERATIONS</div>
      <h2>Welcome, {me?.user.display_name}</h2>
      <p>{department?.name ?? 'Your department'} · Faculty allocation, workload and timetable progress.</p>
      <div className="coordinator-term"><TermPicker terms={terms} termId={termId} onChange={setTermId} /></div>
    </section>
    {error && <div className="msg error" role="alert">{error}</div>}
    {workflowError && <div className="msg error" role="alert">{workflowError}</div>}
    <section className="dashboard-grid admin-stats coordinator-stats" aria-label="Department overview">
      {[
        ['Active semesters', counts?.semesters ?? '—', '/academic', 'academic'], ['Divisions', counts?.divisions ?? '—', '/academic', 'dashboard'],
        ['Active faculty', counts?.faculty ?? '—', '/faculty', 'faculty'], ['Subjects', counts?.subjects ?? '—', '/curriculum', 'curriculum'],
      ].map(([label, count, to, icon]) => <Link className="admin-stat" key={label} to={String(to)}><span className="dashboard-icon"><BrandIcon name={icon as 'academic'} /></span><span className="admin-stat-label">{label}</span><strong>{count}</strong></Link>)}
      <Link className="admin-stat coordinator-readiness-stat" to="/readiness"><span className="dashboard-icon"><BrandIcon name="readiness" /></span><span className="admin-stat-label">Allocation readiness</span><strong>{readiness ? (readiness.ready ? 'Ready' : 'Needs attention') : '—'}</strong></Link>
      <Link className="admin-stat" to="/versions"><span className="dashboard-icon"><BrandIcon name="calendar" /></span><span className="admin-stat-label">Timetable status</span><strong>{latest?.status ?? 'No version'}</strong></Link>
    </section>
    <section className="card coordinator-allocation"><div className="section-heading"><div><h2>FAFA allocation status</h2><p className="note">Demand and assignment state for the selected term and your authorized department.</p></div><Link className="btn" to="/allocation">Open allocation</Link></div>
      {demand ? <><div className="allocation-metrics coordinator-metrics"><div className="card"><span>Total demand</span><strong>{demand.total_required_hours}</strong><small>weekly hours required</small></div><div className="card"><span>Draft</span><strong>{draft}</strong><small>assignments</small></div><div className="card"><span>Locked</span><strong>{locked}</strong><small>assignments</small></div><div className="card"><span>Final</span><strong>{final}</strong><small>assignments</small></div></div>
        <div className="coordinator-demand-summary"><span>Assigned hours <strong>{demand.assigned_hours}</strong></span><span>Remaining hours <strong>{demand.remaining_hours}</strong></span><span>Unresolved items <strong>{alerts.length}</strong></span></div></> : !workflowError && <p className="note" role="status">Loading allocation information…</p>}
      <div className="page-actions coordinator-actions"><Link className="btn secondary" to="/allocation">Review assignments &amp; corrections</Link><Link className="btn secondary" to="/readiness">Check readiness</Link></div>
    </section>
    <div className="admin-dashboard-columns">
      <section className="card"><div className="section-heading"><div><h2>Timetable progress</h2><p className="note">Generation, validation and publication status from the current version.</p></div><Link to="/versions">Timetable versions</Link></div>
        {latest ? <div className="coordinator-progress"><div><span className="status PASSED">Allocation</span><strong>{readiness?.ready ? 'Ready' : 'Review required'}</strong></div><div><span className={`status ${latest.placed_count > 0 ? 'WARNING' : 'NOT_CHECKED'}`}>Generated</span><strong>{latest.placed_count} placed · {latest.unplaced_count} unplaced</strong></div><div><span className={`status ${(latest.quality?.q1_violations ?? 0) === 0 ? 'PASSED' : 'BLOCKER'}`}>Validation</span><strong>{latest.quality ? `${latest.quality.q1_violations ?? 0} blockers · ${latest.quality.q2_violations ?? 0} warnings` : 'Not available'}</strong></div><div><span className={`status ${latest.status === 'PUBLISHED' ? 'PASSED' : 'NOT_CHECKED'}`}>Publication</span><strong>{latest.status === 'PUBLISHED' ? 'Published' : 'Not published'}</strong></div></div> : <div className="empty-state">No timetable version is available for this term.</div>}
      <div className="page-actions">{can('timetable.generate') && <Link className="btn secondary" to="/generate">Generate timetable</Link>}{(can('timetable.approve') || can('timetable.publish')) && <Link className="btn secondary" to="/approvals">Review / publish</Link>}</div>
      </section>
      <section className="card"><div className="section-heading"><div><h2>Pending actions</h2><p className="note">Verified blockers and allocation warnings.</p></div></div>
        {alerts.length === 0 ? <div className="empty-state">{readiness?.ready ? 'No unresolved allocation issues are reported.' : 'Pending items will appear after the selected term data loads.'}</div> : <ul className="allocation-exceptions">{alerts.slice(0, 8).map((a, i) => <li key={`${i}-${a}`}>{a}</li>)}</ul>}
        <Link to="/readiness">Review validation and readiness</Link>
      </section>
    </div>
    <section className="card"><div className="section-heading"><div><h2>Quick actions</h2><p className="note">Shortcuts to existing coordinator workflows.</p></div></div><div className="dashboard-grid admin-quick-actions">{quickActions.map(action=><Link className="dashboard-link" to={action.to} key={action.label}><span className="dashboard-icon"><BrandIcon name={action.icon} /></span><span className="dashboard-link-copy"><strong>{action.label}</strong><span>Open workflow</span></span><BrandIcon name="arrow" className="dashboard-arrow" /></Link>)}</div></section>
  </>;
}
