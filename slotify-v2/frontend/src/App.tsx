import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { SessionProvider, useSession } from './components/Session';
import Layout from './components/Layout';
import SignIn from './pages/SignIn';
import ChangePassword from './pages/ChangePassword';
import Home, { NoticesPage } from './pages/Home';
import MyTimetable from './pages/MyTimetable';
import Readiness from './pages/Readiness';
import Generate from './pages/Generate';
import Versions from './pages/Versions';
import Approvals from './pages/Approvals';
import MyPreferences from './pages/MyPreferences';
import Imports from './pages/Imports';
import Reports from './pages/Reports';
import AcademicSetup from './pages/AcademicSetup';
import RoomsSetup from './pages/RoomsSetup';
import FacultySetup from './pages/FacultySetup';
import CurriculumSetup from './pages/CurriculumSetup';
import Users from './pages/Users';
import Allocation from './pages/Allocation';
import PreferenceReview from './pages/PreferenceReview';
import AuditLog from './pages/AuditLog';
import FacultyDashboard from './pages/FacultyDashboard';
import ReferenceTimetables from './pages/ReferenceTimetables';

function Routed() {
  const { me, loading } = useSession();
  if (loading) return <div className="signin"><div className="card" role="status">Loading Slotify…</div></div>;
  if (!me) return <SignIn />;
  if (me.user.must_change_password) return <ChangePassword forced />;
  return (
    <Routes>
      <Route path="/" element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="faculty-dashboard" element={me.user.role === 'FACULTY' ? <FacultyDashboard /> : <Navigate to="/" replace />} />
        <Route path="notices" element={<NoticesPage />} />
        <Route path="timetable" element={<MyTimetable />} />
        <Route path="readiness" element={<Readiness />} />
        <Route path="generate" element={<Generate />} />
        <Route path="versions" element={<Versions />} />
        <Route path="reference-timetables" element={<ReferenceTimetables />} />
        <Route path="approvals" element={<Approvals />} />
        <Route path="preferences" element={<MyPreferences />} />
        <Route path="imports" element={<Imports />} />
        <Route path="reports" element={<Reports />} />
        <Route path="academic" element={<AcademicSetup />} />
        <Route path="rooms" element={<RoomsSetup />} />
        <Route path="faculty" element={<FacultySetup />} />
        <Route path="curriculum" element={<CurriculumSetup />} />
        <Route path="users" element={<Users />} />
        <Route path="audit" element={<AuditLog />} />
        <Route path="allocation" element={<Allocation />} />
        <Route path="preferences/review" element={<PreferenceReview />} />
        <Route path="password" element={<ChangePassword />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <SessionProvider><Routed /></SessionProvider>
    </BrowserRouter>
  );
}
