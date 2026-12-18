import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../components/Session';
import { toBody, FieldSpec } from '../components/kit';
import AcademicSetup from '../pages/AcademicSetup';
import Users from '../pages/Users';
import Allocation from '../pages/Allocation';
import PreferenceReview from '../pages/PreferenceReview';
import Versions from '../pages/Versions';
import RoomsSetup from '../pages/RoomsSetup';
import Layout from '../components/Layout';
import { installFetch, meReply, Route } from './server';

let stop: (() => void) | null = null;
afterEach(() => { stop?.(); stop = null; });
const serve = (routes: Route[]) => { const s = installFetch(routes); stop = s.restore; return s; };
const show = (ui: React.ReactElement) => render(<MemoryRouter><SessionProvider>{ui}</SessionProvider></MemoryRouter>);
const ME = (perms: string[], role = 'ADMIN'): Route => ({ method: 'GET', path: '/api/auth/me', reply: () => ({ data: meReply({ permissions: perms, role }) }) });
const TERMS: Route = { method: 'GET', path: '/api/academic/terms', reply: () => ({ data: [{ id: 7, year_id: 1, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }] }) };
const EMPTY = (path: string | RegExp): Route => ({ method: 'GET', path, reply: () => ({ data: [] }) });

describe('forms send only what was filled in', () => {
  it('leaves out empty optional fields, and turns numbers, choices and ticks into the right kind of value', () => {
    const fields: FieldSpec[] = [
      { name: 'code', label: 'Code', type: 'text', required: true },
      { name: 'capacity', label: 'Seats', type: 'number' },
      { name: 'owner_dept_id', label: 'Owner', type: 'select', options: [{ value: 3, label: 'CS' }] },
      { name: 'parity', label: 'Parity', type: 'select', options: [{ value: 'ODD', label: 'Odd' }] },
      { name: 'practical', label: 'Practical', type: 'checkbox' },
      { name: 'note', label: 'Note', type: 'text' },
    ];
    expect(toBody(fields, { code: ' R1 ', capacity: '60', owner_dept_id: '3', parity: 'ODD', practical: true, note: '' }))
      .toEqual({ code: 'R1', capacity: 60, owner_dept_id: 3, parity: 'ODD', practical: true });
    expect(toBody(fields, { code: 'R2', capacity: '', owner_dept_id: '', parity: '', practical: false, note: '  ' }))
      .toEqual({ code: 'R2', practical: false });
  });
});

describe('academic setup', () => {
  it('shows the term’s teaching days ticked, from the list of day names the server sends', async () => {
    serve([ME(['academic.write']), TERMS, EMPTY('/api/academic/departments'), EMPTY('/api/academic/years'), EMPTY('/api/academic/programs'),
      EMPTY('/api/academic/schemes'), EMPTY('/api/academic/semesters'), EMPTY('/api/academic/term-semesters'), EMPTY('/api/academic/sections'),
      EMPTY('/api/academic/batches'), EMPTY(/\/api\/academic\/slots\//), EMPTY(/\/api\/academic\/checks\//),
      { method: 'GET', path: /term-policy/, reply: () => ({ data: null }) },
      { method: 'GET', path: /teaching-days/, reply: () => ({ data: ['MON', 'TUE', 'SAT'] }) }]);
    show(<AcademicSetup />);
    await userEvent.click(await screen.findByRole('tab', { name: /time rules/i }));
    await userEvent.selectOptions(screen.getByLabelText(/^term$/i), '7');
    await waitFor(() => expect(screen.getByLabelText('MON')).toBeChecked());
    expect(screen.getByLabelText('SAT')).toBeChecked();
    expect(screen.getByLabelText('SUN')).not.toBeChecked();
    expect(screen.getByText(/not set yet/i)).toBeInTheDocument();
  });
});

describe('users', () => {
  it('shows a new user\u2019s temporary password once, until it is noted', async () => {
    serve([ME(['users.manage', 'roles.manage']), { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS' }] }) },
      { method: 'GET', path: '/api/admin/users', reply: () => ({ data: [] }) },
      { method: 'POST', path: '/api/admin/users', reply: () => ({ status: 201, data: { user: { id: 9, username: 'coord.cs' }, temporaryPassword: 'Tmp9xYz2026' } }) }]);
    show(<Users />);
    const form = await screen.findByRole('form', { name: /add a user/i });
    await userEvent.type(within(form).getByLabelText(/username/i), 'coord.cs');
    await userEvent.type(within(form).getByLabelText(/full name/i), 'CS Coordinator');
    await userEvent.selectOptions(within(form).getByLabelText(/role/i), 'COORDINATOR');
    await userEvent.click(within(form).getByRole('button', { name: /add user/i }));
    expect(await screen.findByText('Tmp9xYz2026')).toBeInTheDocument();
    expect(screen.getByText(/shown once only/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /i have noted it/i }));
    expect(screen.queryByText('Tmp9xYz2026')).toBeNull();
  });
});

const PLAN_ROW = { audience_id: 1, subject_code: 'CS501', subject_name: 'Compilers', component: 'THEORY', division: 'A', batch: null,
  required_role: 'LECTURER', assigned: [], blockers: ['No lecturer assigned'] };
const ALLOCATION_SCOPE: Route[] = [
  { method: 'GET', path: /\/api\/academic\/term-semesters\?term_id=7/, reply: () => ({ data: [{ id: 2, term_id: 7, semester_id: 3, is_active: true }] }) },
  { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 3, semester_no: 5, scheme_id: 4, is_active: true }] }) },
  { method: 'GET', path: '/api/academic/schemes', reply: () => ({ data: [{ id: 4, program_id: 5, is_active: true }] }) },
  { method: 'GET', path: '/api/academic/programs', reply: () => ({ data: [{ id: 5, dept_id: 1, is_active: true }] }) },
];

describe('allocation', () => {
  it('explains why a teacher who did not choose the subject cannot be assigned by the coordinator', async () => {
    serve([ME(['assignments.manage', 'assignments.finalize'], 'COORDINATOR'), TERMS, ...ALLOCATION_SCOPE,
      { method: 'GET', path: /\/plan$/, reply: () => ({ data: [PLAN_ROW] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [{ id: 4, name: 'Teacher One', is_active: true }] }) },
      { method: 'POST', path: '/api/allocation/assignments', reply: () => ({ status: 422, error: { code: 'NO_ACCEPTED_PREFERENCE', message: 'x' } }) }]);
    show(<Allocation />);
    await userEvent.click(await screen.findByRole('tab', { name: /manual corrections/i }));
    await userEvent.selectOptions(await screen.findByLabelText(/teacher for CS501/i), '4');
    await userEvent.click(screen.getByRole('button', { name: /^assign$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/did not choose this subject/i);
  });

  it('lists the classes still without a teacher when the allocation cannot be made final', async () => {
    serve([ME(['assignments.manage', 'assignments.finalize'], 'COORDINATOR'), TERMS, ...ALLOCATION_SCOPE,
      { method: 'GET', path: /\/plan$/, reply: () => ({ data: [PLAN_ROW] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [] }) },
      { method: 'POST', path: /finalize/, reply: () => ({ status: 409, error: { code: 'UNFILLED', message: '1 audience(s) still have no teacher', details: { open: ['CS501 A'] } } }) }]);
    show(<Allocation />);
    await userEvent.click(await screen.findByRole('tab', { name: /manual corrections/i }));
    await userEvent.click(await screen.findByRole('button', { name: /make the allocation final/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/CS501 A/);
  });

  it('reviews and applies an automatic preview as draft assignments', async () => {
    let saved: any = null;
    const result = { status: 'OPTIMAL', optimal: true, nodes_visited: 12, exceptions: [], assignments: [
      { requirement_id: 1, audience_id: 1, semester_id: 3, subject_id: 8, role: 'LECTURER', faculty_id: 4, weekly_hours: 3, status: 'PROPOSED', source: 'PREFERENCE' },
    ] };
    const makePreview = () => ({ id: 21, term_id: 7, department_id: 1, semester_ids: [3], status: 'PREVIEW', optimizer_status: 'OPTIMAL', optimal: true,
      created_at: '2026-08-01T10:00:00Z', result, settings: { search_budget: 100000, override_reason: null } });
    const s = serve([ME(['assignments.manage', 'assignments.finalize'], 'COORDINATOR'), TERMS,
      { method: 'GET', path: /\/plan$/, reply: () => ({ data: [PLAN_ROW] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [{ id: 4, name: 'Teacher One', is_active: true }] }) },
      { method: 'GET', path: /\/api\/academic\/term-semesters\?term_id=7/, reply: () => ({ data: [{ id: 2, term_id: 7, semester_id: 3, is_active: true }] }) },
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 3, semester_no: 5, scheme_id: 4, is_active: true }] }) },
      { method: 'GET', path: '/api/academic/schemes', reply: () => ({ data: [{ id: 4, program_id: 5, is_active: true }] }) },
      { method: 'GET', path: '/api/academic/programs', reply: () => ({ data: [{ id: 5, dept_id: 1, is_active: true }] }) },
      { method: 'GET', path: /\/api\/allocation\/terms\/7\/demand/, reply: () => ({ data: { semester_ids: [3], total_required_hours: 3, assigned_hours: 0, remaining_hours: 3,
        items: [{ audience_id: 1, semester_id: 3, subject_code: 'CS501', subject_name: 'Compilers', component: 'THEORY', division: 'A', batch: null, required_role: 'LECTURER', required_weekly_hours: 3, assigned_hours: 0, remaining_hours: 3, assignments: [], ready: true, warnings: [] }], issues: [], warnings: [] } }) },
      { method: 'GET', path: /\/api\/allocation\/terms\/7\/readiness/, reply: () => ({ data: { semester_ids: [3], total_required_hours: 3, assigned_hours: 0, remaining_hours: 3, items: [], issues: [], warnings: [], allocation_complete: false, finalized: false, ready: false, blockers: ['One class needs a teacher'] } }) },
      { method: 'GET', path: /\/api\/allocation\/terms\/7\/previews$/, reply: () => ({ data: saved ? [saved] : [] }) },
      { method: 'POST', path: /\/api\/allocation\/terms\/7\/previews$/, reply: () => { saved = makePreview(); return { data: saved }; } },
      { method: 'GET', path: /\/api\/allocation\/previews\/21$/, reply: () => ({ data: saved ?? makePreview() }) },
      { method: 'GET', path: /\/api\/allocation\/previews\/21\/validation$/, reply: () => ({ data: { current: true, optimizer_status: 'OPTIMAL', optimal: true, exceptions: [], apply_requires_accept_suboptimal: false } }) },
      { method: 'POST', path: /\/api\/allocation\/previews\/21\/apply$/, reply: () => ({ data: { preview_id: 21, status: 'APPLIED', assignment_ids: [55], optimizer_status: 'OPTIMAL', optimal: true } }) },
    ]);
    show(<Allocation />);
    await userEvent.click(await screen.findByLabelText(/regenerate selected requirements only/i));
    await userEvent.click(await screen.findByLabelText(/regenerate CS501 A/i));
    await userEvent.click(await screen.findByRole('button', { name: /generate preview/i }));
    expect(await screen.findByText(/preview generated/i)).toBeInTheDocument();
    expect(await screen.findByText('Teacher One')).toBeInTheDocument();
    const apply = await screen.findByRole('button', { name: /apply as draft assignments/i });
    expect(apply).toBeEnabled();
    expect(s.calls.some(c => c.method === 'POST' && c.url.endsWith('/previews') && JSON.stringify((c.body as any).audience_ids) === '[1]')).toBe(true);
    await userEvent.click(apply);
    await waitFor(() => expect(s.calls.some(c => c.method === 'POST' && c.url.endsWith('/apply') && (c.body as any).replace_drafts === false)).toBe(true));
    expect(await screen.findByText(/saved as drafts/i)).toBeInTheDocument();
  });

  it('requires a reason when locking a draft assignment', async () => {
    const s = serve([ME(['assignments.manage'], 'COORDINATOR'), TERMS, ...ALLOCATION_SCOPE,
      { method: 'GET', path: /\/plan$/, reply: () => ({ data: [{ ...PLAN_ROW, assigned: [{ assignment_id: 12, faculty: 'Teacher One', role: 'LECTURER', status: 'DRAFT', source: 'PREFERENCE', weekly_hours: 3, is_locked: false }] }] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [{ id: 4, name: 'Teacher One', is_active: true }] }) },
      { method: 'POST', path: /\/assignments\/12\/lock$/, reply: () => ({ data: { id: 12, is_locked: true } }) },
    ]);
    show(<Allocation />);
    await userEvent.click(await screen.findByRole('tab', { name: /manual corrections/i }));
    await userEvent.click(await screen.findByRole('button', { name: /^lock$/i }));
    const submit = await screen.findByRole('button', { name: /lock assignment/i });
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/lock change reason/i), 'Protect this allocation');
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    await waitFor(() => expect(s.calls.some(c => c.method === 'POST' && c.url.endsWith('/lock') && (c.body as any).locked === true && (c.body as any).reason === 'Protect this allocation')).toBe(true));
  });
});

describe('preference review', () => {
  it('needs a reason before a teacher\u2019s choices can be sent back', async () => {
    serve([ME(['preferences.review'], 'COORDINATOR'), TERMS,
      { method: 'GET', path: /submissions/, reply: () => ({ data: [{ faculty_id: 4, name: 'Teacher One', status: 'SUBMITTED', remarks: null, picks: [{ rank: 1, course_code: 'CS501', semester_id: 2 }] }] }) },
      { method: 'GET', path: /rules/, reply: () => ({ data: { max_faculty_per_subject: 3, max_picks_per_faculty: 3, set: false } }) }]);
    show(<PreferenceReview />);
    const back = await screen.findByRole('button', { name: /send back/i });
    expect(back).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/reason for teacher one/i), 'Choose a lab subject');
    expect(back).toBeEnabled();
    expect(screen.queryByText(/limits for this term/i)).toBeNull();
  });
});

describe('comparing versions', () => {
  it('lists what moved, was added and was removed', async () => {
    serve([ME(['timetable.generate', 'timetable.view_drafts'], 'COORDINATOR'), TERMS,
      EMPTY('/api/curriculum/subjects'), EMPTY('/api/rooms/rooms'), EMPTY('/api/faculty/profiles'), EMPTY('/api/academic/sections'), EMPTY('/api/academic/batches'),
      { method: 'GET', path: /\/terms\/7\/versions$/, reply: () => ({ data: [
        { id: 1, version_no: 1, status: 'DRAFT', placed_count: 7, unplaced_count: 0, quality: {}, budget_reached: false, created_at: '2026-08-01T10:00:00Z' },
        { id: 2, version_no: 2, status: 'DRAFT', placed_count: 6, unplaced_count: 1, quality: {}, budget_reached: false, created_at: '2026-08-02T10:00:00Z' }] }) },
      EMPTY(/\/sessions$/),
      { method: 'GET', path: /\/compare/, reply: () => ({ data: { moved: [{ key: 'k1', subject: 'CS501', from: 'MON 09:00', to: 'TUE 10:00' }], added: [],
        removed: [{ key: 'k2', subject: 'CS502', at: 'WED 11:00' }], unchanged: 5 } }) }]);
    show(<Versions />);
    await userEvent.selectOptions(await screen.findByLabelText(/earlier version/i), '1');
    await userEvent.click(screen.getByRole('button', { name: /^compare$/i }));
    const box = await screen.findByLabelText('Comparison');
    expect(box).toHaveTextContent(/5 class\(es\) unchanged · 1 moved · 0 added · 1 removed/);
    expect(box).toHaveTextContent(/CS501: MON 09:00 → TUE 10:00/);
    expect(box).toHaveTextContent(/CS502 at WED 11:00/);
  });
});

describe('rooms', () => {
  it('offers practical approval only for room types that host practicals', async () => {
    serve([ME(['rooms.manage']), EMPTY('/api/academic/departments'), TERMS, EMPTY('/api/academic/sections'),
      { method: 'GET', path: '/api/rooms/room-types', reply: () => ({ data: [{ id: 1, type_code: 'CLASSROOM', type_name: 'Classroom', supports_practical: false }, { id: 2, type_code: 'LAB', type_name: 'Laboratory', supports_practical: true }] }) },
      { method: 'GET', path: '/api/rooms/rooms', reply: () => ({ data: [
        { id: 1, room_code: 'MB204', room_type_id: 1, capacity: null, batch_capacity: null, owner_dept_id: null, practical_approved: false, is_active: true },
        { id: 2, room_code: 'LAB 1', room_type_id: 2, capacity: 64, batch_capacity: 2, owner_dept_id: null, practical_approved: false, is_active: true }] }) }]);
    show(<RoomsSetup />);
    const lab = (await screen.findByText('LAB 1')).closest('tr')!;
    const classroom = screen.getByText('MB204').closest('tr')!;
    expect(within(lab).getByRole('button', { name: /approve/i })).toBeInTheDocument();
    expect(within(classroom).getByText(/not a lab/i)).toBeInTheDocument();
    expect(within(classroom).getByText(/not given/i)).toBeInTheDocument();
  });
});

describe('small screens', () => {
  it('folds the menu behind a button and closes it after choosing a page', async () => {
    serve([ME(['academic.write', 'rooms.manage']), EMPTY('/api/notifications')]);
    show(<Layout />);
    const toggle = await screen.findByRole('button', { name: /menu/i });
    const nav = screen.getByRole('navigation', { name: /main menu/i });
    expect(nav).not.toHaveClass('open');
    await userEvent.click(toggle);
    expect(nav).toHaveClass('open');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(within(nav).getByRole('link', { name: /rooms/i }));
    expect(nav).not.toHaveClass('open');
  });
});
