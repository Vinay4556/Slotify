import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { api, roleLabel } from '../api/client';
import { useSession } from './Session';
import { AcademicContextBar, AcademicContextProvider } from './AcademicContext';
import BrandIcon from './BrandIcon';

type IconName = Parameters<typeof BrandIcon>[0]['name'];
export interface MenuItem { to: string; label: string; show: boolean; group: string; icon: IconName }

/**
 * The menu for one person. Each item is shown only when the role and permissions allow the page,
 * so nobody sees a link they cannot use.
 */
export function menuFor(role: string, can: (p: string) => boolean): MenuItem[] {
  const staff = role === 'ADMIN' || role === 'COORDINATOR';
  return [
    { to: '/', label: 'Home', show: true, group: 'Overview', icon: 'home' },
    { to: '/timetable', label: 'My timetable', show: role === 'FACULTY' || role === 'STUDENT', group: 'Overview', icon: 'calendar' },
    { to: '/preferences', label: 'My teaching subjects', show: can('preferences.submit'), group: 'Overview', icon: 'preferences' },
    { to: '/academic', label: 'Academic setup', show: can('academic.write'), group: 'Setup', icon: 'academic' },
    { to: '/curriculum', label: 'Curriculum', show: can('academic.read') && staff, group: 'Setup', icon: 'curriculum' },
    { to: '/faculty', label: 'Faculty', show: can('faculty.manage'), group: 'Setup', icon: 'faculty' },
    { to: '/rooms', label: 'Rooms', show: can('rooms.manage'), group: 'Setup', icon: 'rooms' },
    { to: '/imports', label: 'Import sheets', show: role === 'ADMIN', group: 'Setup', icon: 'import' },
    { to: '/preferences/review', label: 'Subject approvals', show: can('preferences.review'), group: 'Planning', icon: 'approvals' },
    { to: '/allocation', label: 'Allocation', show: can('assignments.manage'), group: 'Planning', icon: 'allocation' },
    { to: '/readiness', label: 'Readiness', show: can('assignments.manage'), group: 'Planning', icon: 'readiness' },
    { to: '/generate', label: 'Generate timetable', show: can('timetable.generate'), group: 'Timetable', icon: 'timetable' },
    { to: '/versions', label: 'Timetable versions', show: can('timetable.view_drafts'), group: 'Timetable', icon: 'calendar' },
    { to: '/reference-timetables', label: 'Reference schedules', show: can('timetable.generate') && can('timetable.view_drafts'), group: 'Timetable', icon: 'calendar' },
    { to: '/approvals', label: 'Approve and publish', show: can('timetable.approve') || can('timetable.publish'), group: 'Timetable', icon: 'shield' },
    { to: '/reports', label: 'Reports', show: can('reports.generate'), group: 'Administration', icon: 'reports' },
    { to: '/users', label: 'Users and roles', show: can('users.manage'), group: 'Administration', icon: 'users' },
    { to: '/audit', label: 'Audit log', show: can('audit.view'), group: 'Administration', icon: 'audit' },
  ].filter(i => i.show) as MenuItem[];
}

const GROUPS = ['Overview', 'Setup', 'Planning', 'Timetable', 'Administration'];

const routeTitles: Record<string, string> = {
  '/': 'Home', '/faculty-dashboard': 'Home', '/timetable': 'My timetable', '/academic': 'Academic setup',
  '/rooms': 'Rooms and laboratories', '/faculty': 'Faculty', '/curriculum': 'Curriculum', '/imports': 'Import sheets',
  '/preferences': 'My teaching subjects', '/preferences/review': 'Subject approvals',
  '/allocation': 'Faculty allocation', '/readiness': 'Readiness', '/generate': 'Generate timetable', '/versions': 'Timetable versions',
  '/reference-timetables': 'Reference schedules', '/approvals': 'Approve and publish', '/reports': 'Reports', '/users': 'Users and roles', '/audit': 'Audit log',
  '/password': 'Change password', '/notices': 'Notices',
};
const sectionOf = (pathname: string, items: MenuItem[]) => items.find(i => i.to === pathname)?.group;

interface Notice { id: number; read: boolean }

export default function Layout() {
  const { me } = useSession();
  const showBar = me?.user.role === 'ADMIN' || me?.user.role === 'COORDINATOR';
  return <AcademicContextProvider showBar={showBar}><LayoutContent showBar={showBar} /></AcademicContextProvider>;
}

function LayoutContent({ showBar }: { showBar: boolean }) {
  const { me, signOut, can } = useSession();
  const { pathname } = useLocation();
  const items = menuFor(me?.user.role ?? '', can);
  const title = routeTitles[pathname] ?? 'Slotify';
  const section = sectionOf(pathname, items);
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const groups = useMemo(() => GROUPS
    .map(label => ({ label, items: items.filter(item => item.group === label) })).filter(group => group.items.length > 0), [items]);

  useEffect(() => {
    let mounted = true;
    void api.get<Notice[]>('/api/notifications').then(notes => { if (mounted) setUnread(notes.filter(n => !n.read).length); }).catch(() => undefined);
    return () => { mounted = false; };
  }, [pathname]);
  useEffect(() => { document.title = `${title} · Slotify`; }, [title]);

  const initials = (me?.user.display_name ?? 'U').replace(/^(dr|prof|mr|ms|mrs)\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  const roleWord = me ? roleLabel(me.user.role) : '';
  return (
    <div className="app" data-collapsed={collapsed} data-menu-open={menuOpen}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      {menuOpen && <button type="button" className="sidebar-scrim" aria-label="Close navigation" onClick={() => setMenuOpen(false)} />}
      <aside className="sidebar" aria-label="Application navigation">
        <Link className="sidebar-brand" to="/" aria-label="Slotify home" onClick={() => setMenuOpen(false)}>
          <img src="/assets/kle-tech-emblem.png" alt="" />
          <span className="sidebar-brand-copy"><strong>Slotify</strong><span>KLE Technological University</span></span>
        </Link>
        <nav className={`nav-scroll${menuOpen ? ' open' : ''}`} aria-label="Main menu">
          {groups.map(group => <div className="nav-group" key={group.label}>
            {groups.length > 1 && <p className="nav-group-title">{group.label}</p>}
            {group.items.map(item => <NavLink key={item.to} to={item.to} end title={collapsed ? item.label : undefined}
              onClick={() => setMenuOpen(false)} className={({ isActive }) => `nav-link${isActive || (item.to === '/' && pathname === '/faculty-dashboard') ? ' active' : ''}`}>
              <BrandIcon name={item.icon} className="nav-icon" /><span className="nav-link-label">{item.label}</span>
            </NavLink>)}
          </div>)}
        </nav>
        <div className="sidebar-footer">
          <Link to="/password" onClick={() => setMenuOpen(false)}>Change password</Link>
          <button className="btn secondary small sidebar-signout" type="button" onClick={() => void signOut()}>Sign out</button>
        </div>
      </aside>
      <div className="app-main">
        <header className="topbar">
          <button type="button" className="topbar-menu" aria-label="Open menu" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}><BrandIcon name="menu" /></button>
          <button type="button" className="sidebar-collapse" aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} onClick={() => setCollapsed(!collapsed)}>
            <BrandIcon name="collapse" />
          </button>
          <div className="topbar-title">
            {pathname !== '/' && <div className="breadcrumb"><Link to="/">Home</Link>{section && section !== 'Overview' && <><span aria-hidden="true">/</span><span>{section}</span></>}</div>}
            <h1>{title}</h1>
          </div>
          <span className="topbar-spacer" />
          <NavLink className="topbar-notices" to="/notices" aria-label={`Notices${unread ? `, ${unread} unread` : ''}`}>
            <BrandIcon name="bell" className="nav-icon" /><span className="topbar-notices-label">Notices</span>{unread > 0 && <span className="notice-count">{unread > 9 ? '9+' : unread}</span>}
          </NavLink>
          <div className="profile-chip" aria-label={`${me?.user.display_name ?? ''}, ${roleWord.toLowerCase()}`}>
            <span className="profile-avatar" aria-hidden="true">{initials}</span>
            <span className="profile-copy"><strong>{me?.user.display_name}</strong><span>{roleWord}</span></span>
          </div>
          <button className="signout" type="button" onClick={() => void signOut()}>Sign out</button>
        </header>
        <main className="main" id="main-content" tabIndex={-1}>
          {showBar && <AcademicContextBar departmentOnly={pathname === '/academic'} />}
          <div className="page-content"><Outlet /></div>
        </main>
      </div>
    </div>
  );
}
