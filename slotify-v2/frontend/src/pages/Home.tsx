import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useSession } from '../components/Session';
import { EmptyState, dateTimeLabel } from '../components/kit';
import AdminDashboard from './AdminDashboard';
import CoordinatorDashboard from './CoordinatorDashboard';
import FacultyDashboard from './FacultyDashboard';

/** Each role lands on the dashboard for its own work. */
export default function Home() {
  const { me } = useSession();
  if (me?.user.role === 'ADMIN') return <AdminDashboard />;
  if (me?.user.role === 'COORDINATOR') return <CoordinatorDashboard />;
  if (me?.user.role === 'FACULTY') return <FacultyDashboard />;
  return <StudentHome />;
}

function StudentHome() {
  const { me } = useSession();
  return <>
    <div className="dash-greeting"><h2>Welcome, {me?.user.display_name}</h2><p>Your class timetable and notices.</p></div>
    <div className="page-actions" style={{ marginTop: 0, marginBottom: 16 }}><Link className="btn" to="/timetable">Open my timetable</Link></div>
    <NoticeList />
  </>;
}

interface Note { id: number; kind: string; message: string; read: boolean; created_at: string }

export function NoticeList() {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { void api.get<Note[]>('/api/notifications').then(setNotes).catch(() => { setNotes([]); setError('Your notices could not be loaded. Refresh the page to try again.'); }); }, []);
  const unread = notes?.filter(n => !n.read).length ?? 0;
  return <section className="card" aria-labelledby="notices-heading">
    <div className="section-head"><div><h2 id="notices-heading">Notices</h2><p className="note">{notes == null ? 'Loading…' : unread ? `${unread} unread` : 'Updates sent to your account.'}</p></div></div>
    {error ? <p className="msg error" role="alert">{error}</p> : notes == null ? null : notes.length === 0 ? <EmptyState>You have no notices. Timetable changes and requests from your administrator will appear here.</EmptyState> : (
      <ul className="notice-list">{notes.map(n => <li key={n.id}>
        <span className={n.read ? 'read-dot' : 'unread-dot'} aria-label={n.read ? 'Read' : 'Unread'} />
        <div><div>{n.message}</div><time dateTime={n.created_at}>{dateTimeLabel(n.created_at)}</time></div>
      </li>)}</ul>
    )}
  </section>;
}

export function NoticesPage() { return <NoticeList />; }
