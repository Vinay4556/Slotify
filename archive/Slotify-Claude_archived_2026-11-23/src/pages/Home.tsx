import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useSession } from '../components/Session';
import BrandIcon from '../components/BrandIcon';
import { menuFor } from '../components/Layout';
import { useAcademicContext } from '../components/AcademicContext';
import AdminDashboard from './AdminDashboard';
import CoordinatorDashboard from './CoordinatorDashboard';

interface Note { id: number; kind: string; message: string; read: boolean; created_at: string }
const summaries: Record<string, string> = {
  '/faculty-dashboard': 'Review your teaching schedule and workload.', '/timetable': 'View published classes for your selected term.',
  '/academic': 'Configure academic years, terms, departments and divisions.', '/rooms': 'Maintain teaching rooms and laboratories.',
  '/faculty': 'Manage faculty records and workload limits.', '/curriculum': 'Review subjects and curriculum structures.',
  '/imports': 'Import supported academic and faculty sheets.', '/preferences': 'Submit preferences for upcoming assignments.',
  '/availability': 'Set the times when you are available to teach.', '/preferences/review': 'Review submitted faculty preferences.',
  '/allocation': 'Review and manage faculty assignments.', '/readiness': 'Check demand, eligibility and allocation readiness.',
  '/generate': 'Generate and validate timetable drafts.', '/versions': 'Review timetable versions and their status.',
  '/approvals': 'Review timetable approvals and publication.', '/reports': 'Open reports available to your account.',
  '/users': 'Manage user accounts and role access.', '/audit': 'Review recorded administrative activity.',
};

export default function Home() {
  const { me, can } = useSession();
  const { value } = useAcademicContext();
  if (me?.user.role === 'ADMIN') return <AdminDashboard />;
  if (me?.user.role === 'COORDINATOR') return <CoordinatorDashboard />;
  const [notes, setNotes] = useState<Note[]>([]);
  useEffect(() => { void api.get<Note[]>('/api/notifications').then(setNotes).catch(() => setNotes([])); }, []);
  const items = menuFor(me?.user.role ?? '', can).filter(item => item.to !== '/');
  const selectedYear = value?.options.years.find(year => year.id === value.context.year_id)?.label;
  const selectedTerm = value?.options.terms.find(term => term.id === value.context.term_id)?.parity;
  const selectedDepartment = value?.options.departments.find(department => department.id === value.context.department_id)?.code;
  const context = [selectedYear, selectedTerm, selectedDepartment].filter(Boolean).join(' · ');

  return (
    <>
      <section className="welcome-panel">
        <div className="welcome-eyebrow">ACADEMIC SCHEDULING WORKSPACE</div>
        <h2>Welcome, {me?.user.display_name}</h2>
        <p>Signed in as {me?.user.role.toLowerCase()}{context ? ` · ${context}` : ''}. Your available tools reflect your account permissions.</p>
      </section>
      <section className="card dashboard-section" aria-labelledby="workspace-shortcuts">
        <div className="section-heading"><div><h2 id="workspace-shortcuts">Your workspace</h2><p className="note">Continue with a task available to your account.</p></div></div>
        <div className="dashboard-grid">
          {items.map(item => <Link className="dashboard-link" key={item.to} to={item.to}>
            <span className="dashboard-icon"><BrandIcon name={iconFor(item.to)} /></span>
            <span className="dashboard-link-copy"><strong>{item.label}</strong><span>{summaries[item.to] ?? 'Open this workspace.'}</span></span>
            <BrandIcon name="arrow" className="dashboard-arrow" />
          </Link>)}
        </div>
      </section>
      <section className="card" aria-labelledby="notices-heading">
        <div className="section-heading"><div><h2 id="notices-heading">Notices</h2><p className="note">Updates delivered to your account.</p></div><span className="notice-total">{notes.length} {notes.length === 1 ? 'notice' : 'notices'}</span></div>
        {notes.length === 0 ? <div className="empty-state"><strong>You’re all caught up</strong>No notices are available right now.</div> : (
          <div className="scroll"><table>
            <thead><tr><th>Notice</th><th>Received</th><th>Status</th></tr></thead>
            <tbody>{notes.map(n => (
              <tr key={n.id}><td>{n.message}</td><td>{new Date(n.created_at).toLocaleString()}</td><td><span className={`notice-status ${n.read ? '' : 'unread'}`}>{n.read ? 'Read' : 'Unread'}</span></td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}

function iconFor(to: string): 'dashboard' | 'academic' | 'rooms' | 'faculty' | 'curriculum' | 'import' | 'preferences' | 'availability' | 'allocation' | 'readiness' | 'calendar' | 'approvals' | 'reports' | 'users' | 'audit' {
  if (to === '/faculty-dashboard') return 'dashboard';
  if (to === '/academic') return 'academic';
  if (to === '/rooms') return 'rooms';
  if (to === '/faculty') return 'faculty';
  if (to === '/curriculum') return 'curriculum';
  if (to === '/imports') return 'import';
  if (to === '/preferences' || to === '/preferences/review') return 'preferences';
  if (to === '/availability') return 'availability';
  if (to === '/allocation') return 'allocation';
  if (to === '/readiness') return 'readiness';
  if (to === '/generate' || to === '/versions' || to === '/timetable') return 'calendar';
  if (to === '/approvals') return 'approvals';
  if (to === '/reports') return 'reports';
  if (to === '/users') return 'users';
  return 'audit';
}
