import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../components/Session';
import MyPreferences from '../pages/MyPreferences';
import MyAvailability from '../pages/MyAvailability';
import FacultyDashboard from '../pages/FacultyDashboard';
import Imports from '../pages/Imports';
import { installFetch, meReply, Route } from './server';

/** jsdom's File has no arrayBuffer, so the screen's reader needs one. */
function csvFile(name: string, text: string): File {
  const f = new File([text], name, { type: 'text/csv' });
  Object.defineProperty(f, 'arrayBuffer', { value: async () => new TextEncoder().encode(text).buffer });
  return f;
}

let stop: (() => void) | null = null;
afterEach(() => { stop?.(); stop = null; });
const serve = (routes: Route[]) => { const s = installFetch(routes); stop = s.restore; return s; };
const show = (ui: React.ReactElement) => render(<MemoryRouter><SessionProvider>{ui}</SessionProvider></MemoryRouter>);
const TERMS: Route = { method: 'GET', path: '/api/academic/terms', reply: () => ({ data: [{ id: 7, year_id: 1, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }] }) };
const ME = (perms: string[], role = 'FACULTY'): Route => ({ method: 'GET', path: '/api/auth/me', reply: () => ({ data: meReply({ permissions: perms, role }) }) });

const option = (id: number, sem: number, status = 'AVAILABLE', taken = 0) => ({
  subject_id: id, course_code: `S${id}`, course_name: `Subject ${id}`, semester_id: sem, semester_no: sem,
  faculty_taken: taken, faculty_limit: 3, status });

describe('a teacher choosing subjects', () => {
  it('allows up to three, each from a different semester, and refuses a fourth', async () => {
    serve([ME(['preferences.submit']), TERMS,
      { method: 'GET', path: /options/, reply: () => ({ data: [option(1, 3), option(2, 5), option(3, 7), option(4, 8)] }) },
      { method: 'GET', path: /rules/, reply: () => ({ data: { max_faculty_per_subject: 3, max_picks_per_faculty: 3 } }) }]);
    show(<MyPreferences />);
    await screen.findByText('S1');
    const choose = (code: string) => {
      const cell = screen.getByText(code).closest('tr')!;
      return within(cell).getByRole('button', { name: /^choose$/i });
    };
    await userEvent.click(choose('S1'));
    await userEvent.click(choose('S2'));
    await userEvent.click(choose('S3'));
    expect(screen.getByText(/Chosen: 3 of 3/)).toBeInTheDocument();
    await userEvent.click(choose('S4'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/at most 3 subjects/i);
  });

  it('refuses two subjects from the same semester', async () => {
    serve([ME(['preferences.submit']), TERMS,
      { method: 'GET', path: /options/, reply: () => ({ data: [option(1, 5), option(2, 5)] }) },
      { method: 'GET', path: /rules/, reply: () => ({ data: { max_faculty_per_subject: 3, max_picks_per_faculty: 3 } }) }]);
    show(<MyPreferences />);
    await screen.findByText('S1');
    const choose = (code: string) => within(screen.getByText(code).closest('tr')!).getByRole('button', { name: /^choose$/i });
    await userEvent.click(choose('S1'));
    await userEvent.click(choose('S2'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/different semester/i);
  });

  it('shows a fully taken subject as booked, with no way to choose it', async () => {
    serve([ME(['preferences.submit']), TERMS,
      { method: 'GET', path: /options/, reply: () => ({ data: [option(1, 5, 'BOOKED', 3)] }) },
      { method: 'GET', path: /rules/, reply: () => ({ data: { max_faculty_per_subject: 3, max_picks_per_faculty: 3 } }) }]);
    show(<MyPreferences />);
    expect(await screen.findByText('Booked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^choose$/i })).toBeNull();
  });
});

describe('a teacher entering when they can teach', () => {
  it('saves the times, and shows the office\'s corrections with their reasons', async () => {
    const saved: unknown[] = [];
    serve([ME(['availability.submit']), TERMS,
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [{ id: 4, name: 'Teacher One', user_id: 1 }] }) },
      { method: 'GET', path: /availability/, reply: () => ({ data: { entries: [
        { id: 1, day_name: 'MON', start_time: '09:00', end_time: '13:00', status: 'AVAILABLE', source: 'SUBMITTED', reason: null },
        { id: 2, day_name: 'MON', start_time: '10:00', end_time: '11:00', status: 'UNAVAILABLE', source: 'ADMIN_CORRECTED', reason: 'Department meeting' },
      ], effective: [] } }) },
      { method: 'PUT', path: /availability/, reply: (body) => { saved.push(body); return { data: [] }; } }]);
    show(<MyAvailability />);
    expect(await screen.findByText('Department meeting')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /add a time/i }));
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(await screen.findByRole('alert')).toHaveTextContent(/saved/i);
  });
});

describe('faculty dashboard', () => {
  it('shows the signed-in faculty member profile, review remarks, workload, assignments and notices', async () => {
    serve([ME(['academic.read', 'preferences.submit']), TERMS,
      { method: 'GET', path: '/api/faculty/me', reply: () => ({ data: {
        id: 4, name: 'Dr. Ravi Kumar', short_name: 'Ravi', staff_code: 'CS-001', designation_id: 2,
      } }) },
      { method: 'GET', path: '/api/faculty/designations', reply: () => ({ data: [{ id: 2, name: 'Associate Professor' }] }) },
      { method: 'GET', path: '/api/notifications', reply: () => ({ data: [
        { id: 1, kind: 'PREFERENCE_RETURNED', message: 'Please update your preference.', read: false, created_at: '2026-07-01T10:00:00Z' },
      ] }) },
      { method: 'GET', path: /mine-status/, reply: () => ({ data: {
        status: 'RETURNED', remarks: 'Choose a different lab.', picks: [{ rank: 1, course_code: 'CS501', course_name: 'Distributed Systems', semester_no: 5 }],
      } }) },
      { method: 'GET', path: /me\/assignments/, reply: () => ({ data: [{
        assignment_id: 8, status: 'DRAFT', role: 'LECTURER', component: 'THEORY', weekly_hours: 2,
        course_code: 'CS502', course_name: 'Draft Only Subject', semester_no: 5, division: 'A', batch: null,
      }, {
        assignment_id: 9, status: 'FINAL', role: 'LECTURER', component: 'THEORY', weekly_hours: 2,
        course_code: 'CS501', course_name: 'Distributed Systems', semester_no: 5, division: 'A', batch: null,
      }] }) },
      { method: 'GET', path: /me\/workload/, reply: () => ({ data: {
        teaching_hours: 2, teaching_assignments: 1, duty_hours: 3, weekly_hours_total: 5, teaching_pending: 'Includes draft assignments.',
        result: { limit: 20, tolerance: 2, verdict: 'WITHIN', messages: [] },
      } }) },
      { method: 'GET', path: /\/api\/timetable\/terms\/7\/published/, reply: () => ({ data: { date: '2026-07-01', version_id: null, sessions: [] } }) },
    ]);
    show(<FacultyDashboard />);
    expect(await screen.findByText('Dr. Ravi Kumar')).toBeInTheDocument();
    expect(screen.getByText('Associate Professor')).toBeInTheDocument();
    expect(await screen.findByText('RETURNED')).toBeInTheDocument();
    expect(screen.getByText('Choose a different lab.')).toBeInTheDocument();
    expect(screen.getByText(/hours per week total/)).toBeInTheDocument();
    expect(screen.getAllByText(/CS501 — Distributed Systems/)).toHaveLength(2);
    expect(screen.queryByText(/CS502 — Draft Only Subject/)).not.toBeInTheDocument();
    expect(screen.getByText('Please update your preference.')).toBeInTheDocument();
  });
});

describe('importing a sheet', () => {
  it('shows what the file will do and saves nothing until the person agrees', async () => {
    let applied = false;
    serve([ME(['users.manage'], 'ADMIN'),
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS', name: 'Computer Science' }] }) },
      TERMS,
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 2, semester_no: 5, scheme_id: 1 }] }) },
      { method: 'POST', path: /\/api\/import\/rooms\/uploads$/, reply: () => ({ data: {
        id: 5, headers: ['room_code'], rows_count: 10, unrecognized_columns: ['notes'], missing_required: [],
        preview: { counts: { new: 9, changed: 1, problems: 1 }, problems: [{ row: 4, message: 'Room type "Gym" is not set up' }],
          changed: [{ existing_id: 3, code: 'MB107', changes: [{ field: 'capacity', from: 60, to: 63 }] }], not_in_file: [] } } }) },
      { method: 'POST', path: /\/api\/import\/rooms\/uploads\/5\/apply/, reply: () => { applied = true; return { data: { created: 9, updated: 1 } }; } },
    ]);
    show(<Imports />);
    await userEvent.selectOptions(await screen.findByLabelText(/department/i), '1');
    await userEvent.upload(screen.getByLabelText(/file/i), csvFile('rooms.csv', 'room_code\nMB104\n'));
    await userEvent.click(screen.getByRole('button', { name: /check the file/i }));
    expect(await screen.findByText(/Room type "Gym" is not set up/)).toBeInTheDocument();
    expect(screen.getByText(/capacity: 60 →/)).toBeInTheDocument();
    expect(applied).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: /save these changes/i }));
    await waitFor(() => expect(applied).toBe(true));
    expect(await screen.findByRole('alert')).toHaveTextContent(/created: 9/);
  });

  it('will not save when a needed column is missing', async () => {
    serve([ME(['users.manage'], 'ADMIN'),
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS', name: 'CS' }] }) },
      TERMS,
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [] }) },
      { method: 'POST', path: /uploads$/, reply: () => ({ data: { id: 6, headers: ['a'], rows_count: 2, unrecognized_columns: ['a'],
        missing_required: ['room_code', 'room_type'], preview: { counts: {}, problems: [] } } }) },
    ]);
    show(<Imports />);
    await userEvent.upload(await screen.findByLabelText(/file/i), csvFile('x.csv', 'a\n1\n'));
    await userEvent.click(screen.getByRole('button', { name: /check the file/i }));
    expect(await screen.findByText(/columns are needed and were not found/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save these changes/i })).toBeDisabled();
  });
});
