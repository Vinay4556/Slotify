import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CoordinatorDashboard from '../pages/CoordinatorDashboard';
import { installFetch } from './server';

vi.mock('../components/Session', () => ({
  useSession: () => ({
    me: { user: { role: 'COORDINATOR', display_name: 'Casey Coordinator', department_id: 7 }, permissions: ['preferences.review'] },
    can: (permission: string) => ['assignments.manage', 'assignments.finalize', 'timetable.generate', 'timetable.view_drafts', 'preferences.review'].includes(permission),
  }),
  messageOf: (e: Error) => e.message,
}));
vi.mock('../components/AcademicContext', () => ({ useAcademicContext: () => ({ value: { options: { departments: [{ id: 7, code: 'CS', name: 'Computer Science' }] } } }) }));
vi.mock('../components/TermPicker', () => ({ useTerms: () => ({ terms: [{ id: 3, year_id: 1, parity: 'ODD', start_date: '2026-06-01', end_date: '2026-12-01' }], termId: 3, setTermId: vi.fn() }), default: () => <label>Term</label> }));

let restore: (() => void) | null = null;
afterEach(() => { cleanup(); restore?.(); restore = null; vi.clearAllMocks(); });

describe('coordinator dashboard', () => {
  it('uses department-authorized endpoints and lists pending work and blockers from the server', async () => {
    const server = installFetch([
      { method: 'GET', path: '/api/allocation/terms/3/demand', reply: () => ({ data: { total_required_hours: 8, assigned_hours: 4, remaining_hours: 4, items: [{ subject_code: 'CS501', subject_name: 'Compilers', division: 'A', assignments: [{ id: 1, status: 'DRAFT' }, { id: 2, status: 'FINAL' }], remaining_hours: 4, ready: false, warnings: ['Faculty requirement remains'] }], issues: [] } }) },
      { method: 'GET', path: '/api/allocation/terms/3/readiness', reply: () => ({ data: { ready: false, finalized: false, blockers: ['One assignment is missing'], warnings: [] } }) },
      { method: 'GET', path: '/api/timetable/terms/3/versions', reply: () => ({ data: [{ id: 1, version_no: 1, status: 'DRAFT', placed_count: 5, unplaced_count: 1, quality: { q1_violations: 1, q2_violations: 0 } }] }) },
      { method: 'GET', path: '/api/preferences/terms/3/eligibility', reply: () => ({ data: { form_period: { status: 'OPEN' }, counts: { faculty: 4, not_submitted: 1, pending_review: 2, returned: 0, reviewed: 1, with_approved_eligibility: 1, subjects_without_approved_faculty: 0 } } }) },
      { method: 'GET', path: '/api/allocation/terms/3/workload-summary', reply: () => ({ data: { subject_limit: 3, faculty: [{ faculty_id: 1, name: 'Faculty CS', is_active: true, teaching_hours: 4, limit: 16, subject_count: 1, subject_limit: 3, verdict: 'OK' }] } }) },
    ]);
    restore = server.restore;
    render(<MemoryRouter><CoordinatorDashboard /></MemoryRouter>);
    expect(await screen.findByText('Total demand')).toBeInTheDocument();
    expect(screen.getByText('One assignment is missing')).toBeInTheDocument();
    expect(await screen.findByText('2 teachers are waiting for subject approval')).toBeInTheDocument();
    expect(screen.getByText('4 hrs per week have no teacher')).toBeInTheDocument();
    expect(screen.getByText('1 draft assignment is not final')).toBeInTheDocument();
    expect(screen.getByText('Version 1 has 1 class without a time slot')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Timetable preparation progress' })).toBeInTheDocument();
    expect(await screen.findByText('Faculty CS')).toBeInTheDocument();
    expect(server.calls.some(c => c.url.endsWith('/api/allocation/terms/3/demand'))).toBe(true);
    expect(screen.getAllByRole('link', { name: /generate timetable/i }).some(link => link.getAttribute('href') === '/generate')).toBe(true);
  });
});
