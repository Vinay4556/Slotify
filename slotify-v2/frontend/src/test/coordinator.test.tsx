import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, waitFor, within, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../components/Session';
import Readiness from '../pages/Readiness';
import Generate, { explain } from '../pages/Generate';
import Versions from '../pages/Versions';
import Approvals from '../pages/Approvals';
import { installFetch, meReply, Route } from './server';
import { displayOfficialTime } from '../components/OfficialTimetable';

let stop: (() => void) | null = null;
afterEach(() => { cleanup(); stop?.(); stop = null; });
const serve = (routes: Route[]) => { const s = installFetch(routes); stop = s.restore; return s; };
const show = (ui: React.ReactElement) => render(<MemoryRouter><SessionProvider>{ui}</SessionProvider></MemoryRouter>);

const TERMS: Route = { method: 'GET', path: '/api/academic/terms', reply: () => ({ data: [{ id: 7, year_id: 1, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }] }) };
const ME = (perms: string[]): Route => ({ method: 'GET', path: '/api/auth/me', reply: () => ({ data: meReply({ permissions: perms }) }) });

describe('readiness', () => {
  it('puts what must be fixed first and explains each item in words', async () => {
    serve([ME(['assignments.manage']), TERMS, { method: 'GET', path: /\/api\/readiness\/terms\/7/, reply: () => ({ data: {
      term_id: 7, ready: false,
      summary: { counts: { passed: 1, warnings: 1, blockers: 1, not_checked: 1 } },
      rules: [
        { rule_id: 'ROOMS', title: 'Rooms', status: 'WARNING', messages: ['Room MB204 has no capacity recorded'] },
        { rule_id: 'ALLOCATION', title: 'Allocation: every division has its teacher', status: 'BLOCKER', messages: ['CS501 A: No lecturer assigned'] },
        { rule_id: 'H1', title: 'No teacher teaches two classes at once', status: 'NOT_CHECKED', messages: ['Not checked yet'] },
        { rule_id: 'CURRICULUM', title: 'Curriculum', status: 'PASSED', messages: [] },
      ] } }) }]);
    show(<Readiness />);
    const rows = await screen.findAllByRole('row', {}, { timeout: 10000 });
    expect(within(rows[1]).getByText('Must be fixed')).toBeInTheDocument();
    expect(within(rows[1]).getByText(/No lecturer assigned/)).toBeInTheDocument();
    expect(screen.getByText(/1 item must be fixed/)).toBeInTheDocument();
  });
});

describe('official timetable time labels', () => {
  it('uses a twelve-hour clock for afternoon, noon and midnight times', () => {
    expect(displayOfficialTime('13:15')).toBe('01.15');
    expect(displayOfficialTime('12:30')).toBe('12.30');
    expect(displayOfficialTime('00:00')).toBe('12.00');
    expect(displayOfficialTime('08:00:00')).toBe('08.00');
  });
});

describe('generating', () => {
  it('shows the blockers in plain words when the data is not ready', async () => {
    serve([ME(['timetable.generate']), TERMS, { method: 'POST', path: /generate/, reply: () => ({ status: 409,
      error: { code: 'NOT_READY', message: 'blocked', details: { blockers: [{ rule: 'ALLOCATION', messages: ['CS501 A: No lecturer assigned'] }] } } }) }]);
    show(<Generate />);
    await userEvent.click(await screen.findByRole('button', { name: /generate and save/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/cannot be made yet/i);
    expect(screen.getByText(/No lecturer assigned/)).toBeInTheDocument();
  });

  it('reports what was placed, what was not, and why, in plain words', async () => {
    serve([ME(['timetable.generate']), TERMS, { method: 'POST', path: /generate/, reply: () => ({ data: {
      saved: true, version_id: 3, version_no: 2, requested: 7, placed: 6, budget_reached: false,
      unplaced: [{ key: 'k', subject_code: 'CS501', reasons: ['TEACHER_OR_DIVISION_BUSY'] }],
      quality: { q1_violations: 1, q2_violations: 0, penalty: 14 } } }) }]);
    show(<Generate />);
    await userEvent.click(await screen.findByRole('button', { name: /generate and save/i }));
    expect(await screen.findByText(/6 of 7 classes were placed/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /review and print the saved timetable/i })).toHaveAttribute('href', '/versions');
    expect(screen.getByText(/teacher or the division is busy/i)).toBeInTheDocument();
    expect(screen.queryByText(/faculty availability/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Same subject twice in one day for a division/)).toBeInTheDocument();
  });

  it('turns every reason code into a sentence', () => {
    expect(explain('ROOM_CAPACITY')).toMatch(/large enough/);
    expect(explain('NO_TEACHER_ALLOCATED')).toMatch(/no teacher/i);
    expect(explain('SOMETHING_NEW')).toBe('something new');
  });
});

const NAME_ROUTES: Route[] = [
  { method: 'GET', path: '/api/curriculum/subjects', reply: () => ({ data: [{ id: 1, course_code: 'CS501', course_name: 'Compiler Design' }] }) },
  { method: 'GET', path: '/api/rooms/rooms', reply: () => ({ data: [{ id: 2, room_code: 'R101' }, { id: 3, room_code: 'LAB1' }] }) },
  { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [{ id: 4, name: 'Teacher One' }] }) },
  { method: 'GET', path: '/api/academic/sections', reply: () => ({ data: [{ id: 5, section_name: 'A', semester_id: 6, term_id: 7 }] }) },
  { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 6, semester_no: 5, scheme_id: 8 }] }) },
  { method: 'GET', path: '/api/academic/schemes', reply: () => ({ data: [{ id: 8, program_id: 9 }] }) },
  { method: 'GET', path: '/api/academic/programs', reply: () => ({ data: [{ id: 9, dept_id: 10, program_name: 'Computer Science', degree_label: 'B.E.' }] }) },
  { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 10, code: 'CSE', name: 'Computer Science and Engineering' }] }) },
  { method: 'GET', path: '/api/academic/years', reply: () => ({ data: [{ id: 1, label: '2026–27' }] }) },
  { method: 'GET', path: '/api/academic/departments/10/time-policy', reply: () => ({ data: {
    day_start: '08:00', latest_end: '17:00', period_minutes: 60, working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
    unavailable_windows: [{ day_name: 'MON', start: '12:30', end: '13:15', label: 'Lunch', kind: 'LUNCH' }],
  } }) },
  { method: 'GET', path: '/api/academic/departments/10/time-grid', reply: () => ({ data: { slots: [
    { day_name: 'MON', start_time: '08:00', end_time: '09:00', slot_type: 'TEACHING' },
    { day_name: 'MON', start_time: '09:00', end_time: '10:00', slot_type: 'TEACHING' },
    { day_name: 'MON', start_time: '10:00', end_time: '11:00', slot_type: 'TEACHING' },
    { day_name: 'MON', start_time: '11:00', end_time: '12:00', slot_type: 'TEACHING' },
    { day_name: 'MON', start_time: '12:30', end_time: '13:15', slot_type: 'LUNCH', label: 'Lunch' },
  ], warnings: [] } }) },
];
const SESSION = { id: 11, session_key: 'aud1:THEORY:s1', section_id: 5, batch_id: null, subject_id: 1, component: 'THEORY',
  faculty_id: 4, day_name: 'MON', start_time: '09:00', end_time: '10:00', room_id: 2 };

describe('changing a draft', () => {
  it('refuses a change that would break a rule, and says which rule', async () => {
    serve([ME(['timetable.generate', 'timetable.view_drafts']), TERMS, ...NAME_ROUTES,
      { method: 'GET', path: /\/api\/timetable\/terms\/7\/versions/, reply: () => ({ data: [{ id: 9, version_no: 1, status: 'DRAFT', placed_count: 7, unplaced_count: 0, quality: {}, budget_reached: false, created_at: '2026-08-01T10:00:00Z' }] }) },
      { method: 'GET', path: /\/api\/timetable\/versions\/9\/sessions/, reply: () => ({ data: [SESSION] }) },
      { method: 'POST', path: /\/api\/timetable\/versions\/9\/edits/, reply: () => ({ status: 422, error: { code: 'BREAKS_RULE', message: 'no', details: { violations: [{ rule: 'H1', message: 'A teacher is in two places at MON 09:00' }] } } }) },
    ]);
    show(<Versions />);
    await userEvent.click(await screen.findByRole('button', { name: /^change$/i }));
    const form = screen.getByLabelText('Change this class');
    await userEvent.type(within(form).getByLabelText(/reason for the change/i), 'Teacher request');
    await userEvent.click(within(form).getByRole('button', { name: /move the class/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/would break these rules/i);
    expect(screen.getByText(/two places at MON 09:00/)).toBeInTheDocument();
  });

  it('needs a reason before a change can be made', async () => {
    serve([ME(['timetable.generate', 'timetable.view_drafts']), TERMS, ...NAME_ROUTES,
      { method: 'GET', path: /\/terms\/7\/versions$/, reply: () => ({ data: [{ id: 9, version_no: 1, status: 'DRAFT', placed_count: 7, unplaced_count: 0, quality: {}, budget_reached: false, created_at: '2026-08-01T10:00:00Z' }] }) },
      { method: 'GET', path: /\/sessions/, reply: () => ({ data: [SESSION] }) },
    ]);
    show(<Versions />);
    await userEvent.click(await screen.findByRole('button', { name: /^change$/i }));
    const form = screen.getByLabelText('Change this class');
    expect(within(form).getByRole('button', { name: /move the class/i })).toBeDisabled();
    await userEvent.type(within(form).getByLabelText(/reason for the change/i), 'Why');
    expect(within(form).getByRole('button', { name: /move the class/i })).toBeEnabled();
  });

  it('a published version cannot be changed from this screen', async () => {
    serve([ME(['timetable.generate', 'timetable.view_drafts']), TERMS, ...NAME_ROUTES,
      { method: 'GET', path: /\/terms\/7\/versions$/, reply: () => ({ data: [{ id: 9, version_no: 1, status: 'PUBLISHED', placed_count: 7, unplaced_count: 0, quality: {}, budget_reached: false, created_at: '2026-08-01T10:00:00Z' }] }) },
      { method: 'GET', path: /\/sessions/, reply: () => ({ data: [SESSION] }) },
    ]);
    show(<Versions />);
    expect(await screen.findAllByText('CS501')).toHaveLength(2);
    // A published timetable is no longer tentative; its stamp says so.
    expect(screen.getByText('TIME-TABLE')).toBeInTheDocument();
    expect(screen.queryByText('TENTATIVE TIME-TABLE')).toBeNull();
    expect(screen.getByText('PUBLISHED')).toBeInTheDocument();
    expect(screen.getByText(/DEPARTMENT OF Computer Science and Engineering/i)).toBeInTheDocument();
    expect(screen.getAllByText(/09\.00 – 10\.00/)).toHaveLength(2);
    expect(screen.getByText('Lunch')).toBeInTheDocument();
    expect(screen.getAllByText('Compiler Design')).toHaveLength(2);
    expect(screen.getByLabelText('Monday, 08.00 to 09.00: no class')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /print \/ save pdf/i })).toBeEnabled();
    expect(screen.getByLabelText('Print timetable semester')).toHaveValue('6');
    expect(screen.getByLabelText('Print timetable division')).toHaveValue('5');
    expect(screen.queryByRole('button', { name: /^change$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /send for approval/i })).toBeNull();
  });

  it('merges consecutive sessions and displays labs at division level', async () => {
    const consecutive = [
      { ...SESSION, id: 11 },
      { ...SESSION, id: 12, start_time: '10:00', end_time: '11:00' },
    ];
    serve([ME(['timetable.generate', 'timetable.view_drafts']), TERMS, ...NAME_ROUTES,
      { method: 'GET', path: /\/terms\/7\/versions$/, reply: () => ({ data: [{ id: 9, version_no: 1, status: 'DRAFT', placed_count: 2, unplaced_count: 0, quality: {}, budget_reached: false, created_at: '2026-08-01T10:00:00Z' }] }) },
      { method: 'GET', path: /\/sessions/, reply: () => ({ data: consecutive }) },
    ]);
    show(<Versions />);
    const printableTime = await screen.findByText('09.00 – 11.00');
    expect(screen.getByText('TENTATIVE TIME-TABLE')).toBeInTheDocument();
    expect(screen.getByText('DRAFT')).toBeInTheDocument();
    expect(printableTime.closest('.official-session')).toHaveTextContent('Compiler Design');
    expect(document.querySelectorAll('.official-session')).toHaveLength(1);
    expect(printableTime.closest('td')).toHaveAttribute('colspan', '2');

    cleanup();
    stop?.();
    stop = null;
    const divisionLab = [
      { ...SESSION, id: 21, component: 'LAB', batch_id: null, end_time: '11:00' },
    ];
    serve([ME(['timetable.generate', 'timetable.view_drafts']), TERMS, ...NAME_ROUTES,
      { method: 'GET', path: /\/terms\/7\/versions$/, reply: () => ({ data: [{ id: 9, version_no: 1, status: 'DRAFT', placed_count: 2, unplaced_count: 0, quality: {}, budget_reached: false, created_at: '2026-08-01T10:00:00Z' }] }) },
      { method: 'GET', path: /\/sessions/, reply: () => ({ data: divisionLab }) },
    ]);
    show(<Versions />);
    await waitFor(() => expect(document.querySelector('.official-session strong')).toHaveTextContent('CS501'));
    expect(screen.queryByText(/Batch/)).not.toBeInTheDocument();
    expect(document.querySelectorAll('.official-session')).toHaveLength(1);
  });
});

describe('approving and publishing', () => {
  it('needs a reason to send a timetable back, and a date to publish', async () => {
    const published: string[] = [];
    serve([ME(['timetable.approve', 'timetable.publish']), TERMS,
      { method: 'GET', path: /\/terms\/7\/versions$/, reply: () => ({ data: [
        { id: 9, version_no: 1, status: 'SUBMITTED', placed_count: 7, unplaced_count: 0, quality: {}, created_at: '2026-08-01T10:00:00Z' },
        { id: 10, version_no: 2, status: 'APPROVED', placed_count: 7, unplaced_count: 0, quality: {}, created_at: '2026-08-02T10:00:00Z' },
      ] }) },
      { method: 'POST', path: /\/review/, reply: () => ({ data: { status: 'APPROVED' } }) },
      { method: 'POST', path: /\/publish/, reply: (body) => { published.push(String((body as { effective_from: string }).effective_from)); return { data: { notified: 12 } }; } },
    ]);
    show(<Approvals />);
    const rows = await screen.findAllByRole('row');
    const submitted = rows.find(r => within(r).queryByText(/waiting for approval/i))!;
    expect(within(submitted).getByRole('button', { name: /send back/i })).toBeDisabled();
    await userEvent.type(within(submitted).getByLabelText(/reason/i), 'Move the lab');
    expect(within(submitted).getByRole('button', { name: /send back/i })).toBeEnabled();

    const approved = rows.find(r => within(r).queryByText(/approved, not published/i))!;
    await userEvent.click(within(approved).getByRole('button', { name: /^publish timetable$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/choose the date/i);
    await userEvent.type(within(approved).getByLabelText(/in force from/i), '2026-09-01');
    await userEvent.click(within(approved).getByRole('button', { name: /^publish timetable$/i }));
    // Publishing asks first and names the start date.
    const dialog = await screen.findByRole('dialog', { name: 'Publish timetable?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Publish timetable' }));
    await waitFor(() => expect(published).toEqual(['2026-09-01']));
    expect(await screen.findByRole('alert')).toHaveTextContent(/12 people were notified/);
  });

  it('requires an explicit reason and confirmation for a demo scheduling-rule override', async () => {
    const requests: unknown[] = [];
    serve([ME(['timetable.approve', 'timetable.publish']), TERMS,
      { method: 'GET', path: /\/api\/timetable\/terms\/7\/versions$/, reply: () => ({ data: [
        { id: 10, version_no: 1, status: 'APPROVED', placed_count: 256, unplaced_count: 0, quality: {}, created_at: '2026-08-02T10:00:00Z' },
      ] }) },
      { method: 'POST', path: /\/api\/timetable\/versions\/10\/publish$/, reply: body => {
        requests.push(body);
        return { data: { notified: 12, demo_override: true, override_rules: ['H_HOME_ROOM', 'H5_ROOM_TYPE'], override_violation_count: 200 } };
      } },
    ]);
    show(<Approvals />);
    const row = (await screen.findAllByRole('row')).find(r => within(r).queryByText(/approved, not published/i))!;
    await userEvent.type(within(row).getByLabelText(/in force from/i), '2026-09-01');
    await userEvent.click(within(row).getByText(/demo publish with scheduling-rule override/i));
    const reason = 'One-time demonstration publication approved by administrator';
    await userEvent.type(within(row).getByLabelText(/reason for this demo override/i), reason);
    await userEvent.click(within(row).getByRole('button', { name: /publish with override/i }));

    const dialog = await screen.findByRole('dialog', { name: /publish with demo override/i });
    expect(within(dialog).getByText(/other hard scheduling rules still apply/i)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /publish with override/i }));
    await waitFor(() => expect(requests).toEqual([{ effective_from: '2026-09-01', demo_override_reason: reason }]));
    expect(await screen.findByRole('alert')).toHaveTextContent(/200 rule violations were recorded/);
  });
});
