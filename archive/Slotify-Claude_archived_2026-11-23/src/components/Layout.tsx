import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { api } from '../api/client';
import { useSession } from './Session';
import { AcademicContextBar, AcademicContextProvider } from './AcademicContext';
import BrandIcon from './BrandIcon';

export interface MenuItem { to: string; label: string; show: boolean }

export function menuFor(role: string, can: (p: string) => boolean): MenuItem[] {
  return [
    { to: '/', label: 'Home', show: true },
    { to: '/faculty-dashboard', label: 'Faculty dashboard', show: role === 'FACULTY' },
    { to: '/timetable', label: 'My timetable', show: role === 'FACULTY' || role === 'STUDENT' },
    { to: '/academic', label: 'Academic setup', show: can('academic.write') },
    { to: '/rooms', label: 'Rooms', show: can('rooms.manage') },
    { to: '/faculty', label: 'Faculty', show: can('faculty.manage') },
    { to: '/curriculum', label: 'Curriculum', show: can('academic.read') && role !== 'STUDENT' && role !== 'FACULTY' },
    { to: '/imports', label: 'Import sheets', show: role === 'ADMIN' },
    { to: '/preferences', label: 'My preferences', show: can('preferences.submit') },
    { to: '/availability', label: 'When I can teach', show: can('availability.submit') },
    { to: '/preferences/review', label: 'Review preferences', show: can('preferences.review') },
    { to: '/allocation', label: 'Allocation', show: can('assignments.manage') },
    { to: '/readiness', label: 'Readiness', show: can('assignments.manage') },
    { to: '/generate', label: 'Generate timetable', show: can('timetable.generate') },
    { to: '/versions', label: 'Timetable versions', show: can('timetable.view_drafts') },
    { to: '/approvals', label: 'Approvals', show: can('timetable.approve') || can('timetable.publish') },
    { to: '/reports', label: 'Reports', show: can('reports.generate') },
    { to: '/users', label: 'Users and roles', show: can('users.manage') },
    { to: '/audit', label: 'Audit log', show: can('audit.view') },
  ].filter(i => i.show);
}

const iconFor = (to: string): 'home' | 'dashboard' | 'academic' | 'rooms' | 'faculty' | 'curriculum' | 'import' | 'preferences' | 'availability' | 'allocation' | 'readiness' | 'calendar' | 'approvals' | 'reports' | 'users' | 'audit' => {
  if (to === '/') return 'home';
  if (to === '/faculty-dashboard') return 'dashboard';
  if (to === '/academic') return 'academic';
  if (to === '/rooms') return 'rooms';
  if (to === '/faculty') return 'faculty';
  if (to === '/curriculum') return 'curriculum';
  if (to === '/imports') return 'import';
  if (to === '/availability') return 'availability';
  if (to === '/preferences' || to === '/preferences/review') return 'preferences';
  if (to === '/allocation') return 'allocation';
  if (to === '/readiness') return 'readiness';
  if (to === '/generate' || to === '/versions' || to === '/timetable') return 'calendar';
  if (to === '/approvals') return 'approvals';
  if (to === '/reports') return 'reports';
  if (to === '/users') return 'users';
  return 'audit';
};

const groupFor = (to: string) => {
  if (['/', '/faculty-dashboard', '/timetable'].includes(to)) return 'Workspace';
  if (['/academic', '/curriculum', '/imports'].includes(to)) return 'Academic';
  if (['/rooms', '/faculty', '/preferences', '/availability', '/preferences/review'].includes(to)) return 'People & resources';
  if (['/allocation', '/readiness', '/generate', '/versions', '/approvals'].includes(to)) return 'Scheduling';
  return 'Administration';
};

const routeTitles: Record<string, string> = {
  '/': 'Home', '/faculty-dashboard': 'Faculty dashboard', '/timetable': 'My timetable', '/academic': 'Academic setup',
  '/rooms': 'Rooms & laboratories', '/faculty': 'Faculty & workload', '/curriculum': 'Curriculum', '/imports': 'Import sheets',
  '/preferences': 'My preferences', '/availability': 'Teaching availability', '/preferences/review': 'Preference review',
  '/allocation': 'Faculty allocation', '/readiness': 'Readiness', '/generate': 'Generate timetable', '/versions': 'Timetable versions',
  '/approvals': 'Approvals & publication', '/reports': 'Reports', '/users': 'Users & roles', '/audit': 'Audit log', '/password': 'Change password',
};

interface Notice { id: number; read: boolean }

export default function Layout() {
  return <AcademicContextProvider><LayoutContent /></AcademicContextProvider>;
}

function LayoutContent() {
  const { me, signOut, can } = useSession();
  const { pathname } = useLocation();
  const items = menuFor(me?.user.role ?? '', can);
  const title = routeTitles[pathname] ?? 'Workspace';
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const groups = useMemo(() => ['Workspace', 'Academic', 'People & resources', 'Scheduling', 'Administration']
    .map(label => ({ label, items: items.filter(item => groupFor(item.to) === label) })).filter(group => group.items.length > 0), [items]);

  useEffect(() => {
    let mounted = true;
    void api.get<Notice[]>('/api/notifications').then(notes => { if (mounted) setUnread(notes.filter(n => !n.read).length); }).catch(() => undefined);
    return () => { mounted = false; };
  }, []);

  const initials = (me?.user.display_name ?? 'U').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return (
    <div className="app" data-collapsed={collapsed} data-menu-open={menuOpen}>
      {menuOpen && <button type="button" className="sidebar-scrim" aria-label="Close navigation" onClick={() => setMenuOpen(false)} />}
      <aside className="sidebar" aria-label="Application navigation">
        <Link className="sidebar-brand" to="/" aria-label="Slotify home" onClick={() => setMenuOpen(false)}>
          <img src="/assets/kle-tech-emblem.png" alt="KLE Technological University emblem" />
          <span className="sidebar-brand-copy"><strong>Slotify</strong><span>Academic scheduling</span></span>
        </Link>
        <nav className={`nav-scroll${menuOpen ? ' open' : ''}`} aria-label="Main menu">
          {groups.map(group => <div className="nav-group" key={group.label}>
            <p className="nav-group-title">{group.label}</p>
            {group.items.map(item => <NavLink key={item.to} to={item.to} end={item.to === '/'} title={collapsed ? item.label : undefined}
              onClick={() => setMenuOpen(false)} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              <BrandIcon name={iconFor(item.to)} className="nav-icon" /><span className="nav-link-label">{item.label}</span>
            </NavLink>)}
          </div>)}
        </nav>
        <div className="sidebar-footer">KLE Technological University<br />Academic scheduling workspace</div>
      </aside>
      <div className="app-main">
        <header className="topbar">
          <button type="button" className="topbar-menu" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}><BrandIcon name="menu" /></button>
          <button type="button" className="sidebar-collapse" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed(!collapsed)}>
            <BrandIcon name="collapse" />
          </button>
          <div className="topbar-title">
            <div className="breadcrumb"><span>Slotify</span><span aria-hidden="true">/</span><strong>{title}</strong></div>
            <h1>{title}</h1>
          </div>
          <span className="topbar-spacer" />
          <NavLink className="topbar-notices" to="/" aria-label={`Notices${unread ? `, ${unread} unread` : ''}`}>
            <BrandIcon name="bell" className="nav-icon" /><span className="topbar-notices-label">Notices</span>{unread > 0 && <span className="notice-count">{unread > 9 ? '9+' : unread}</span>}
          </NavLink>
          <div className="profile-chip" aria-label={`${me?.user.display_name ?? ''}, ${me?.user.role.toLowerCase() ?? ''}`}>
            <span className="profile-avatar" aria-hidden="true">{initials}</span>
            <span className="profile-copy"><strong>{me?.user.display_name}</strong><span>{me?.user.role.toLowerCase()}</span></span>
          </div>
          <button className="signout" type="button" onClick={() => void signOut()}>Sign out</button>
        </header>
        <main className="main">
          <AcademicContextBar />
          <div className="page-content"><Outlet /></div>
        </main>
      </div>
    </div>
  );
}
