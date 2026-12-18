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
    const rows = await screen.findAllByRole('row');
    expect(within(rows[1]).getByText('Must be fixed')).toBeInTheDocument();
    expect(within(rows[1]).getByText(/No lecturer assigned/)).toBeInTheDocument();
    expect(screen.getByText(/1 item\(s\) must be fixed/)).toBeInTheDocument();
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
      unplaced: [{ key: 'k', subject_code: 'CS501', reasons: ['TEACHER_AVAILABILITY_UNKNOWN'] }],
      quality: { q1_violations: 1, q2_violations: 0, q3_violations: 0, q4_violations: 2, penalty: 14 } } }) }]);
    show(<Generate />);
    await userEvent.click(await screen.findByRole('button', { name: /generate and save/i }));
    expect(await screen.findByText(/6 of 7 classes were placed/)).toBeInTheDocument();
    expect(screen.getByText(/has not submitted their availability/i)).toBeInTheDocument();
    expect(screen.getByText(/Single free periods between classes/)).toBeInTheDocument();
  });

  it('turns every reason code into a sentence', () => {
    expect(explain('ROOM_CAPACITY')).toMatch(/large enough/);
    expect(explain('NO_TEACHER_ALLOCATED')).toMatch(/no teacher/i);
    expect(explain('SOMETHING_NEW')).toBe('something new');
  });
});

const NAME_ROUTES: Route[] = [
  { method: 'GET', path: '/api/curriculum/subjects', reply: () => ({ data: [{ id: 1, course_code: 'CS501' }] }) },
  { method: 'GET', path: '/api/rooms/rooms', reply: () => ({ data: [{ id: 2, room_code: 'R101' }, { id: 3, room_code: 'LAB1' }] }) },
  { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [{ id: 4, name: 'Teacher One' }] }) },
  { method: 'GET', path: '/api/academic/sections', reply: () => ({ data: [{ id: 5, section_name: 'A' }] }) },
  { method: 'GET', path: '/api/academic/batches', reply: () => ({ data: [] }) },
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
    await screen.findByText('CS501');
    expect(screen.queryByRole('button', { name: /^change$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /send for approval/i })).toBeNull();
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
    await userEvent.click(within(approved).getByRole('button', { name: /publish/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/choose the date/i);
    await userEvent.type(within(approved).getByLabelText(/in force from/i), '2026-09-01');
    await userEvent.click(within(approved).getByRole('button', { name: /publish/i }));
    await waitFor(() => expect(published).toEqual(['2026-09-01']));
    expect(await screen.findByRole('alert')).toHaveTextContent(/12 people were told/);
  });
});
