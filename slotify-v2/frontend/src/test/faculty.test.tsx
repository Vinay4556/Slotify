import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../components/Session';
import MyPreferences from '../pages/MyPreferences';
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
afterEach(() => { stop?.(); stop = null; vi.restoreAllMocks(); });
const serve = (routes: Route[]) => { const s = installFetch(routes); stop = s.restore; return s; };
const show = (ui: React.ReactElement) => render(<MemoryRouter><SessionProvider>{ui}</SessionProvider></MemoryRouter>);
const TERMS: Route = { method: 'GET', path: '/api/academic/terms', reply: () => ({ data: [{ id: 7, year_id: 1, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }] }) };
const ME = (perms: string[], role = 'FACULTY'): Route => ({ method: 'GET', path: '/api/auth/me', reply: () => ({ data: meReply({ permissions: perms, role }) }) });

const option = (id: number, sem: number, status = 'AVAILABLE') => ({
  subject_id: id, course_code: `S${id}`, course_name: `Subject ${id}`, semester_id: sem, semester_no: sem, status });
const PERIOD_OPEN: Route = { method: 'GET', path: /form-period/, reply: () => ({ data: { status: 'OPEN' } }) };

describe('the faculty subject information form', () => {
  it('lets a teacher select any number of subjects, grouped by semester, with no three-subject cap', async () => {
    serve([ME(['preferences.submit']), TERMS, PERIOD_OPEN,
      { method: 'GET', path: /options/, reply: () => ({ data: [option(1, 3), option(2, 3), option(3, 5), option(4, 7), option(5, 7)] }) },
      { method: 'GET', path: /mine-status/, reply: () => ({ data: null }) }]);
    show(<MyPreferences />);
    // One list per semester; each subject offers both choices on one row.
    expect((await screen.findAllByText('Semester 3', { selector: 'legend' })).length).toBe(1);
    expect(screen.getAllByText('Semester 7', { selector: 'legend' }).length).toBe(1);
    for (const id of [1, 2, 3, 4, 5]) await userEvent.click(screen.getByLabelText(new RegExp(`^I can teach S${id} `)));
    expect(screen.getByText('Subjects I can teach now (5 selected)')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/has opened this form/)).toBeInTheDocument();
  });

  it('keeps future interests separate: a subject is never in both lists', async () => {
    serve([ME(['preferences.submit']), TERMS, PERIOD_OPEN,
      { method: 'GET', path: /options/, reply: () => ({ data: [option(1, 3), option(2, 5)] }) },
      { method: 'GET', path: /mine-status/, reply: () => ({ data: null }) }]);
    show(<MyPreferences />);
    await userEvent.click(await screen.findByLabelText(/^I can teach S1 /));
    expect(screen.getByLabelText(/^Future interest in S1 /)).not.toBeChecked();
    // Choosing the other option moves the subject; it is never in both lists.
    await userEvent.click(screen.getByLabelText(/^Future interest in S1 /));
    expect(screen.getByLabelText(/^Future interest in S1 /)).toBeChecked();
    expect(screen.getByLabelText(/^I can teach S1 /)).not.toBeChecked();
    expect(screen.getByText(/can teach now \(0 selected\)/)).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText(/^Future interest in S2 /));
    expect(screen.getByText(/in the future \(2 selected\)/)).toBeInTheDocument();
  });

  it('needs the capability confirmation before submitting and sends both sections', async () => {
    let submission: unknown = null;
    const server = serve([ME(['preferences.submit']), TERMS, PERIOD_OPEN,
      { method: 'GET', path: /options/, reply: () => ({ data: [option(1, 3), option(2, 5), option(3, 7)] }) },
      { method: 'GET', path: /mine-status/, reply: () => ({ data: submission }) },
      { method: 'POST', path: /\/api\/preferences\/terms\/7\/submit$/, reply: body => {
        const b = body as { current_subjects: Array<{ subject_id: number; semester_id: number }> };
        submission = { id: 1, revision: 1, status: 'SUBMITTED', feedback: null, remarks: null, confirmed: true,
          picks: b.current_subjects, current_subjects: b.current_subjects.map(c => ({ ...c, eligibility_status: 'PENDING' })), future_subjects: [] };
        return { data: b.current_subjects.length };
      } },
    ]);
    show(<MyPreferences />);
    await userEvent.click(await screen.findByLabelText(/^I can teach S1 /));
    await userEvent.click(screen.getByLabelText('Prefer S1'));
    await userEvent.click(screen.getByLabelText(/^I can teach S3 /));
    await userEvent.click(screen.getByLabelText(/^Future interest in S2 /));
    const submitButton = screen.getByRole('button', { name: 'Send for approval' });
    expect(submitButton).toBeDisabled();
    await userEvent.click(screen.getByLabelText(/I confirm that the subjects selected under current teaching capability are subjects I can teach/));
    await userEvent.click(submitButton);
    expect(await screen.findByText('Waiting for coordinator approval')).toBeInTheDocument();
    const request = server.calls.find(call => call.method === 'POST');
    expect(request?.body).toEqual({ current_subjects: [{ subject_id: 1, semester_id: 3, preferred: true }, { subject_id: 3, semester_id: 7 }],
      future_subjects: [{ subject_id: 2, semester_id: 5 }], confirmed: true });
    expect(server.calls.filter(call => call.method === 'POST').length).toBe(1);
    expect(screen.getAllByText('Waiting for approval').length).toBe(2);
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull();
  });

  it('saves a draft without submitting it', async () => {
    let status: unknown = null;
    const server = serve([ME(['preferences.submit']), TERMS, PERIOD_OPEN,
      { method: 'GET', path: /options/, reply: () => ({ data: [option(1, 3)] }) },
      { method: 'GET', path: /mine-status/, reply: () => ({ data: status }) },
      { method: 'PUT', path: /\/api\/preferences\/terms\/7\/draft$/, reply: body => {
        const b = body as { current_subjects: Array<{ subject_id: number; semester_id: number }> };
        status = { id: 1, revision: 1, status: 'DRAFT', feedback: null, remarks: null, picks: b.current_subjects, current_subjects: b.current_subjects, future_subjects: [] };
        return { data: { status: 'DRAFT', revision: 1, count: 1 } };
      } },
    ]);
    show(<MyPreferences />);
    await userEvent.click(await screen.findByLabelText(/^I can teach S1 /));
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Draft saved')).toBeInTheDocument();
    expect(server.calls.some(c => c.method === 'PUT' && JSON.stringify(c.body) ===
      JSON.stringify({ current_subjects: [{ subject_id: 1, semester_id: 3 }], future_subjects: [], confirmed: false }))).toBe(true);
    expect(server.calls.some(c => c.method === 'POST')).toBe(false);
  });

  it('shows coordinator feedback and per-subject decisions, and allows resubmission when returned', async () => {
    serve([ME(['preferences.submit']), TERMS, PERIOD_OPEN,
      { method: 'GET', path: /options/, reply: () => ({ data: [option(1, 3), option(2, 5)] }) },
      { method: 'GET', path: /mine-status/, reply: () => ({ data: { id: 1, revision: 1, status: 'RETURNED', feedback: 'Add your lab subject', remarks: 'Add your lab subject',
        confirmed: true, picks: [{ subject_id: 1, semester_id: 3 }],
        current_subjects: [{ subject_id: 1, semester_id: 3, eligibility_status: 'REJECTED', eligibility_remarks: 'Not offered to you this cycle' }], future_subjects: [] } }) }]);
    show(<MyPreferences />);
    expect(await screen.findByText('Returned for correction')).toBeInTheDocument();
    expect(screen.getByText(/Coordinator feedback: Add your lab subject/)).toBeInTheDocument();
    expect(screen.getByText('Not approved')).toBeInTheDocument();
    expect(screen.getByText('Not offered to you this cycle')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send again for approval' })).toBeDisabled();
    await userEvent.click(screen.getByLabelText(/I confirm that/));
    expect(screen.getByRole('button', { name: 'Send again for approval' })).toBeEnabled();
  });
});

describe('faculty dashboard', () => {
  it('shows published multi-semester schedules, session-derived workload and finalized assignments', async () => {
    const formatDate = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const today = new Date();
    const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const session = (date: string, day_name: string, subject_code: string, subject_name: string, semester_no: number,
      section_id: number, division: string, component: string, session_type: 'LECTURE' | 'PRACTICAL', duration_minutes: number,
      start_time: string, end_time: string, changed = false) => ({
      date, day_name, subject_code, subject_name, semester_no, section_id, division, component, session_type, duration_minutes,
      start_time, end_time, room: 'CS-101', teacher: 'Dr. Ravi Kumar', changed,
    });
    const currentDay = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][today.getDay()];
    const dailySessions = [
      session(formatDate(today), currentDay, 'CS301', 'Systems', 3, 10, 'A', 'THEORY', 'LECTURE', 60, '09:00', '10:00', true),
      session(formatDate(today), currentDay, 'CS501', 'Networks', 5, 11, 'B', 'LAB', 'PRACTICAL', 120, '10:00', '12:00'),
    ];
    const weeklySessions = [
      session(formatDate(monday), 'MON', 'CS301', 'Systems', 3, 10, 'A', 'THEORY', 'LECTURE', 60, '09:00', '10:00', true),
      session(formatDate(monday), 'MON', 'CS501', 'Networks', 5, 11, 'B', 'LAB', 'PRACTICAL', 120, '10:00', '12:00'),
      session(formatDate(new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 2)), 'WED',
        'CS502', 'Security', 5, 11, 'B', 'THEORY', 'LECTURE', 60, '13:00', '14:00'),
    ];
    const server = serve([ME(['academic.read', 'preferences.submit']), TERMS,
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
        course_code: 'CS503', course_name: 'Draft Only Subject', semester_no: 5, division: 'A', batch: null,
      }, {
        assignment_id: 9, status: 'FINAL', role: 'LECTURER', component: 'LAB', weekly_hours: 4,
        course_code: 'CS502', course_name: 'Security', semester_no: 5, division: 'B', batch: null,
      }] }) },
      { method: 'GET', path: /\/api\/faculty\/me\/schedule/, reply: (_body, url) => ({
        data: { term_id: 7, from: new URL(url, window.location.origin).searchParams.get('from'), to: new URL(url, window.location.origin).searchParams.get('to'),
          version_ids: [4], updated_at: '2026-11-15T12:00:00Z',
          sessions: new URL(url, window.location.origin).searchParams.get('from') === new URL(url, window.location.origin).searchParams.get('to') ? dailySessions : weeklySessions },
      }) },
    ]);
    show(<FacultyDashboard />);
    expect(await screen.findByRole('heading', { name: 'Dr. Ravi Kumar' })).toBeInTheDocument();
    expect(screen.getByText('Associate Professor')).toBeInTheDocument();
    expect(await screen.findByText('Returned for correction')).toBeInTheDocument();
    expect(screen.getByText('Choose a different lab.')).toBeInTheDocument();
    expect((await screen.findAllByText('CS301 · Systems')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('CS501 · Networks').length).toBeGreaterThan(0);
    expect(screen.getByText('3 hrs')).toBeInTheDocument();
    expect(screen.getByText('4 hrs')).toBeInTheDocument();
    expect(screen.getByText(/Semester 3: 1 hr/)).toBeInTheDocument();
    expect(screen.getByText(/Semester 5: 3 hrs/)).toBeInTheDocument();
    expect(screen.queryByText(/Draft Only Subject/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/CS502 — Security/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Latest published update:/)).toBeInTheDocument();
    expect(screen.getByText('Updated session')).toBeInTheDocument();
    expect(screen.getByText('Please update your preference.')).toBeInTheDocument();
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    await userEvent.click(screen.getByRole('button', { name: 'Print daily timetable' }));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(1));
    expect(document.querySelector('.faculty-dashboard')).toHaveAttribute('data-print-view', 'daily');
    act(() => { window.dispatchEvent(new Event('afterprint')); });
    expect(document.querySelector('.faculty-dashboard')).toHaveAttribute('data-print-view', 'all');
    await userEvent.click(screen.getByRole('button', { name: 'Print weekly timetable' }));
    await waitFor(() => expect(printSpy).toHaveBeenCalledTimes(2));
    expect(document.querySelector('.faculty-dashboard')).toHaveAttribute('data-print-view', 'weekly');
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(server.calls.filter(call => call.url.includes('/api/faculty/me/schedule')).length).toBeGreaterThanOrEqual(4));
  });

  it('filters published daily and weekly workload by semester', async () => {
    const now = new Date();
    const day = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][now.getDay()];
    serve([ME(['academic.read']), TERMS,
      { method: 'GET', path: '/api/faculty/me', reply: () => ({ data: { id: 4, name: 'Dr. Ravi Kumar', short_name: null, staff_code: null, designation_id: null } }) },
      { method: 'GET', path: '/api/faculty/designations', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/notifications', reply: () => ({ data: [] }) },
      { method: 'GET', path: /mine-status/, reply: () => ({ data: null }) },
      { method: 'GET', path: /me\/assignments/, reply: () => ({ data: [] }) },
      { method: 'GET', path: /\/api\/faculty\/me\/schedule/, reply: (_body, url) => {
        const from = new URL(url, window.location.origin).searchParams.get('from')!;
        const sessions = [
          { date: from, day_name: day, start_time: '09:00', end_time: '10:00', subject_code: 'CS301', subject_name: 'Systems',
            component: 'THEORY', session_type: 'LECTURE', teacher: 'Ravi', room: 'CS-101', division: 'A', section_id: 10,
            semester_no: 3, duration_minutes: 60, changed: false },
          { date: from, day_name: day, start_time: '10:00', end_time: '12:00', subject_code: 'CS501', subject_name: 'Networks',
            component: 'LAB', session_type: 'PRACTICAL', teacher: 'Ravi', room: 'CS-102', division: 'B', section_id: 11,
            semester_no: 5, duration_minutes: 120, changed: false },
        ];
        return { data: { term_id: 7, from, to: new URL(url, window.location.origin).searchParams.get('to'), version_ids: [4], updated_at: null, sessions } };
      } },
    ]);
    show(<FacultyDashboard />);
    expect((await screen.findAllByText('3 hrs')).length).toBeGreaterThan(0);
    await userEvent.selectOptions(screen.getByLabelText('Filter by semester'), '5');
    expect((await screen.findAllByText('2 hrs')).length).toBeGreaterThan(0);
    expect(screen.queryByText('CS301 · Systems')).not.toBeInTheDocument();
    expect(screen.getAllByText('CS501 · Networks').length).toBeGreaterThan(0);
  });
});

describe('importing a sheet', () => {
  it('shows what the file will do and saves nothing until the person agrees', async () => {
    let applied = false;
    serve([ME(['users.manage'], 'ADMIN'),
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS', name: 'Computer Science' }] }) },
      TERMS,
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 2, semester_no: 5, scheme_id: 1 }] }) },
      { method: 'GET', path: '/api/academic/term-semesters', reply: () => ({ data: [] }) },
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
      { method: 'GET', path: '/api/academic/term-semesters', reply: () => ({ data: [] }) },
      { method: 'POST', path: /uploads$/, reply: () => ({ data: { id: 6, headers: ['a'], rows_count: 2, unrecognized_columns: ['a'],
        missing_required: ['room_code', 'room_type'], preview: { counts: {}, problems: [] } } }) },
    ]);
    show(<Imports />);
    await userEvent.upload(await screen.findByLabelText(/file/i), csvFile('x.csv', 'a\n1\n'));
    await userEvent.click(screen.getByRole('button', { name: /check the file/i }));
    expect(await screen.findByText(/columns are needed and were not found/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /save these changes/i })).toBeDisabled();
  });

  it('explains faculty credential setup and reports apply-time row failures', async () => {
    serve([ME(['users.manage'], 'ADMIN'),
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS', name: 'CS' }] }) },
      TERMS,
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/term-semesters', reply: () => ({ data: [] }) },
      { method: 'POST', path: '/api/import/faculty/uploads', reply: () => ({ data: {
        id: 8, headers: ['Staff Code', 'Faculty Name', 'Designation', 'College Email ID'], rows_count: 2,
        unrecognized_columns: [], missing_required: [],
        preview: { counts: { new: 1, problems: 0 }, problems: [], new: [], changed: [], not_in_file: [] },
      } }) },
      { method: 'POST', path: '/api/import/faculty/uploads/8/apply', reply: () => ({ data: {
        created: 0, updated: 0, logins_created: 0,
        row_errors: [{ row: 2, name: 'Example Faculty', message: 'Email is already used by another login account' }],
      } }) },
    ]);
    show(<Imports />);
    await userEvent.selectOptions(await screen.findByLabelText(/what are you importing/i), 'faculty');
    await userEvent.selectOptions(screen.getByLabelText(/department/i), '1');
    await userEvent.upload(screen.getByLabelText(/file/i), csvFile(
      'faculty.csv', 'Staff Code,Faculty Name,Designation,College Email ID\nE-1,Example Faculty,Professor,example@kletech.ac.in\n'));
    await userEvent.click(screen.getByRole('button', { name: /check the file/i }));
    expect(await screen.findByText(/a coordinator can issue a one-time password under users → faculty accounts/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save these changes/i }));
    expect(await screen.findByText('Rows not saved')).toBeInTheDocument();
    expect(screen.getByText('Email is already used by another login account')).toBeInTheDocument();
  });

  it('rejects unsupported files before uploading', async () => {
    const server = serve([ME(['users.manage'], 'ADMIN'),
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS', name: 'CS' }] }) },
      TERMS,
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/term-semesters', reply: () => ({ data: [] }) },
    ]);
    show(<Imports />);
    await userEvent.selectOptions(await screen.findByLabelText(/what are you importing/i), 'faculty');
    await userEvent.upload(screen.getByLabelText(/file/i), csvFile('faculty.txt', 'data'), { applyAccept: false });
    await userEvent.click(screen.getByRole('button', { name: /check the file/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/upload a \.csv or \.xlsx file/i);
    expect(server.calls.some(call => call.url.includes('/api/import/faculty/uploads'))).toBe(false);
    expect(screen.getByRole('button', { name: /download faculty csv template/i })).toBeInTheDocument();
  });
});
