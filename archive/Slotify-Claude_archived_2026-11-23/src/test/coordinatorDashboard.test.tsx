import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CoordinatorDashboard from '../pages/CoordinatorDashboard';
import { installFetch } from './server';

vi.mock('../components/Session', () => ({
  useSession: () => ({
    me: { user: { role: 'COORDINATOR', display_name: 'Casey Coordinator', department_id: 7 } },
    can: (permission: string) => ['assignments.manage', 'assignments.finalize', 'timetable.generate', 'timetable.view_drafts'].includes(permission),
  }),
}));
vi.mock('../components/AcademicContext', () => ({ useAcademicContext: () => ({ value: { options: { departments: [{ id: 7, code: 'CS', name: 'Computer Science' }] } } }) }));
vi.mock('../components/TermPicker', () => ({ useTerms: () => ({ terms: [{ id: 3, year_id: 1, parity: 'ODD', start_date: '2026-06-01', end_date: '2026-12-01' }], termId: 3, setTermId: vi.fn() }), default: () => <label>Term</label> }));

let restore: (() => void) | null = null;
afterEach(() => { cleanup(); restore?.(); restore = null; vi.clearAllMocks(); });

describe('coordinator dashboard', () => {
  it('uses department-authorized allocation endpoints and reflects returned statuses and blockers', async () => {
    const server = installFetch([
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 1, is_active: true }] }) },
      { method: 'GET', path: '/api/academic/sections', reply: () => ({ data: [{ id: 1, is_active: true }] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [{ id: 1, name: 'Faculty CS', is_active: true }] }) },
      { method: 'GET', path: '/api/curriculum/subjects', reply: () => ({ data: [{ id: 1, course_code: 'CS101' }] }) },
      { method: 'GET', path: '/api/allocation/terms/3/demand', reply: () => ({ data: { total_required_hours: 8, assigned_hours: 4, remaining_hours: 4, items: [{ assignments: [{ id: 1, status: 'DRAFT' }, { id: 2, status: 'FINAL' }], remaining_hours: 4, ready: false, warnings: ['Faculty requirement remains'] }], issues: [] } }) },
      { method: 'GET', path: '/api/allocation/terms/3/readiness', reply: () => ({ data: { ready: false, finalized: false, blockers: ['One assignment is missing'], warnings: [] } }) },
      { method: 'GET', path: '/api/timetable/terms/3/versions', reply: () => ({ data: [{ id: 1, status: 'DRAFT', placed_count: 5, unplaced_count: 1, quality: { q1_violations: 1, q2_violations: 0 } }] }) },
    ]);
    restore = server.restore;
    render(<MemoryRouter><CoordinatorDashboard /></MemoryRouter>);
    expect(await screen.findByText('Total demand')).toBeInTheDocument();
    expect(screen.getByText('One assignment is missing')).toBeInTheDocument();
    expect(screen.getAllByText('DRAFT', { exact: false }).length).toBeGreaterThan(0);
    expect(server.calls.some(c => c.url.endsWith('/api/allocation/terms/3/demand'))).toBe(true);
    expect(screen.getAllByRole('link', { name: /generate timetable/i }).some(link => link.getAttribute('href') === '/generate')).toBe(true);
  });
});
