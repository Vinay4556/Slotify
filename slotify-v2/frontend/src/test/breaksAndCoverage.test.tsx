/**
 * New screens: break times with calculated ends and the Saturday cutoff; the teacher workload card; the coverage
 * report with the partial-apply confirmation; and the explanation of the new reason codes.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../components/Session';
import AcademicSetup from '../pages/AcademicSetup';
import Allocation from '../pages/Allocation';
import { explain } from '../pages/Generate';
import { installFetch, meReply, Route } from './server';

let stop: (() => void) | null = null;
afterEach(() => { cleanup(); stop?.(); stop = null; });
const serve = (routes: Route[]) => { const s = installFetch(routes); stop = s.restore; return s.calls; };
const show = (ui: React.ReactElement) => render(<MemoryRouter><SessionProvider>{ui}</SessionProvider></MemoryRouter>);
const ME = (perms: string[], role = 'ADMIN'): Route => ({ method: 'GET', path: '/api/auth/me', reply: () => ({ data: meReply({ permissions: perms, role }) }) });
const TERMS: Route = { method: 'GET', path: '/api/academic/terms', reply: () => ({ data: [{ id: 7, year_id: 1, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }] }) };
const EMPTY = (path: string | RegExp): Route => ({ method: 'GET', path, reply: () => ({ data: [] }) });
const DEPT: Route = { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS', name: 'CS', is_active: true }] }) };

describe('department breaks and Saturday cutoff', () => {
  it('asks only for break start times, shows the calculated ends and the Saturday cutoff', async () => {
    const saves: Array<Record<string, unknown>> = [];
    serve([ME(['academic.read', 'academic.write']), TERMS, DEPT,
      ...['years', 'programs', 'schemes', 'semesters', 'term-semesters', 'sections', 'batches', 'categories'].map(p => EMPTY(`/api/academic/${p}`)),
      { method: 'GET', path: /time-policy/, reply: () => ({ data: { day_start: '08:00:00', latest_end: '16:00:00', period_minutes: 60,
        working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'], unavailable_windows: [], morning_break_start: '10:00:00', lunch_start: '12:30:00' } }) },
      { method: 'PUT', path: /time-policy/, reply: body => { saves.push(body as Record<string, unknown>); return { data: body }; } },
      { method: 'GET', path: /time-grid/, reply: () => ({ data: { slots: [], warnings: [] } }) },
    ]);
    show(<AcademicSetup />);
    await userEvent.click(await screen.findByRole('tab', { name: /time rules/i }));
    expect((await screen.findByLabelText('Morning break ends')) as HTMLInputElement).toHaveValue('10:30');
    expect(screen.getByLabelText('Lunch ends')).toHaveValue('13:30');
    expect(screen.getByLabelText('Morning break ends')).toBeDisabled();
    expect(screen.getByText(/Saturday classes end at/)).toHaveTextContent('12:30');
    await userEvent.clear(screen.getByLabelText('Lunch starts'));
    await userEvent.type(screen.getByLabelText('Lunch starts'), '13:00');
    expect(screen.getByLabelText('Lunch ends')).toHaveValue('14:00');
    await userEvent.click(screen.getByRole('button', { name: /save department times/i }));
    await vi_wait(() => saves.length > 0);
    expect(saves[0].lunch_start).toBe('13:00');
    expect(saves[0].morning_break_start).toBe('10:00');
    expect(saves[0]).not.toHaveProperty('lunch_end');
  });
});

describe('teacher workload and coverage', () => {
  const preview = {
    id: 21, term_id: 7, department_id: 1, semester_ids: [3], status: 'PREVIEW', optimizer_status: 'PARTIAL', optimal: true, created_at: '2026-08-01T10:00:00Z',
    settings: { search_budget: 100000, override_reason: null, audience_ids: null },
    result: { status: 'PARTIAL', optimal: true, coverage_complete: false, nodes_visited: 40, assignments: [{ requirement_id: 2, audience_id: 2, semester_id: 3, subject_id: 9, role: 'LECTURER', faculty_id: 4, weekly_hours: 6, status: 'PROPOSED', source: 'ELIGIBILITY' }], exceptions: [
      { code: 'UNCOVERED_DEMAND', audience_id: 1, semester_id: 3, subject_id: 8, message: 'x', reasons: ['Faculty 4: maximum 3-subject limit reached'], reason_codes: ['SUBJECT_LIMIT'] }],
      report: { max_subjects_per_faculty: 3, required_hours: 9, allocated_hours: 6, uncovered_hours: 3,
        unassigned: [{ audience_id: 1, code: 'UNCOVERED_DEMAND', subject_code: 'CS501', subject_name: 'Compilers', division: 'A', batch: null, component: 'THEORY',
          weekly_hours: 3, reasons: ['Faculty 4: maximum 3-subject limit reached'], reason_codes: ['SUBJECT_LIMIT'] }],
        faculty_total: 2, faculty_available: 2, faculty_with_approved_eligibility: 2, faculty_assigned: 1, faculty_not_assigned: 1, faculty_at_subject_limit: 1,
        faculty: [{ faculty_id: 4, name: 'Teacher One', form_state: 'REVIEWED', approved_subjects: 4, base_hours: 0, proposed_hours: 6, total_hours: 6, hours_in_scope: 6,
          target_hours: 6, ceiling: 20, subject_count: 3, subjects: ['CS301', 'CS501', 'CS701'], at_subject_limit: true, at_workload_limit: false, not_assigned_reasons: [] },
        { faculty_id: 5, name: 'Teacher Two', form_state: 'NOT_SUBMITTED', approved_subjects: 0, base_hours: 0, proposed_hours: 0, total_hours: 0, hours_in_scope: 0,
          target_hours: 0, ceiling: 20, subject_count: 0, subjects: [], at_subject_limit: false, at_workload_limit: false,
          not_assigned_reasons: ['Form not submitted or waiting for approval'] }] } },
  };
  const scope: Route[] = [
    { method: 'GET', path: /term-semesters\?term_id=7/, reply: () => ({ data: [{ id: 2, term_id: 7, semester_id: 3, is_active: true }] }) },
    { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 3, semester_no: 5, scheme_id: 4, is_active: true }] }) },
    { method: 'GET', path: '/api/academic/schemes', reply: () => ({ data: [{ id: 4, program_id: 5, is_active: true }] }) },
    { method: 'GET', path: '/api/academic/programs', reply: () => ({ data: [{ id: 5, dept_id: 1, is_active: true, program_name: 'BE CS' }] }) },
  ];

  it('shows each teacher’s hours and subject count against the three-subject limit', async () => {
    serve([ME(['assignments.manage', 'assignments.finalize'], 'COORDINATOR'), TERMS, ...scope,
      { method: 'GET', path: /\/plan$/, reply: () => ({ data: [] }) },
      { method: 'GET', path: /\/workload-summary/, reply: () => ({ data: { subject_limit: 3, faculty: [
        { faculty_id: 4, name: 'Teacher One', is_active: true, teaching_hours: 12, duty_hours: 2, total_hours: 14, limit: 20, verdict: 'WITHIN', subject_count: 3,
          subject_limit: 3, at_subject_limit: true, over_subject_limit: false, subjects: ['CS301', 'CS501', 'CS701'], form_state: 'REVIEWED', approved_subjects: 3 }] } }) },
      { method: 'GET', path: /\/demand/, reply: () => ({ data: { semester_ids: [3], total_required_hours: 3, assigned_hours: 3, remaining_hours: 0, items: [], issues: [], warnings: [] } }) },
      { method: 'GET', path: /\/readiness/, reply: () => ({ data: { ready: true, finalized: true, blockers: [], warnings: [], allocation_complete: true, items: [], issues: [], remaining_hours: 0 } }) },
      { method: 'GET', path: /\/previews$/, reply: () => ({ data: [] }) },
    ]);
    show(<Allocation />);
    const card = await screen.findByLabelText('Workload and subjects');
    expect(card).toHaveTextContent('Teacher One');
    expect(card).toHaveTextContent('3 of 3');
    expect(card).toHaveTextContent('plus 2 h duties');
    expect(card).toHaveTextContent('At the subject limit');
  });

  it('shows the coverage report and needs confirmation before a partial preview is applied', async () => {
    serve([ME(['assignments.manage', 'assignments.finalize'], 'COORDINATOR'), TERMS, ...scope,
      { method: 'GET', path: /\/plan$/, reply: () => ({ data: [] }) },
      { method: 'GET', path: /\/workload-summary/, reply: () => ({ data: { subject_limit: 3, faculty: [] } }) },
      { method: 'GET', path: /\/demand/, reply: () => ({ data: { semester_ids: [3], total_required_hours: 9, assigned_hours: 6, remaining_hours: 3, items: [], issues: [], warnings: [] } }) },
      { method: 'GET', path: /\/readiness/, reply: () => ({ data: { ready: false, finalized: false, blockers: [], warnings: [], allocation_complete: false, items: [], issues: [], remaining_hours: 3 } }) },
      { method: 'GET', path: /\/previews$/, reply: () => ({ data: [preview] }) },
      { method: 'GET', path: /\/previews\/21\/validation$/, reply: () => ({ data: { current: true, optimizer_status: 'PARTIAL', optimal: true, exceptions: preview.result.exceptions, apply_requires_accept_suboptimal: false, apply_requires_accept_partial: true } }) },
      { method: 'GET', path: /\/previews\/21$/, reply: () => ({ data: preview }) },
    ]);
    show(<Allocation />);
    await userEvent.click(await screen.findByRole('tab', { name: /suggested allocation/i }));
    await userEvent.click(await screen.findByRole('button', { name: /^review$/i }));
    const report = await screen.findByLabelText('Allocation shortage report');
    expect(report).toHaveTextContent('3 h');
    expect(report).toHaveTextContent('CS501');
    expect(report).toHaveTextContent('Maximum of three distinct subjects reached');
    expect(report).toHaveTextContent('Teacher Two');
    expect(screen.getByRole('button', { name: 'Apply as draft assignments' })).toBeDisabled();
    await userEvent.click(screen.getByLabelText('Accept partial allocation'));
    expect(screen.getByRole('button', { name: 'Apply as draft assignments' })).toBeEnabled();
  });
});

describe('reason codes for the new rules', () => {
  it('explains the subject limit, the Saturday cutoff and the break overlap in plain words', () => {
    expect(explain('AFTER_SATURDAY_CUTOFF')).toMatch(/Saturday cutoff/);
    expect(explain('OVERLAPS_BREAK')).toMatch(/break/i);
    expect(explain('ROOM_TAKEN_BY_OTHER_DEPARTMENT')).toMatch(/another department/);
  });
});

// Small helper so tests wait for asynchronous saves without a fixed sleep.
async function vi_wait(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 10));
}
