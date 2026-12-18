import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AdminDashboard from '../pages/AdminDashboard';
import { installFetch } from './server';

vi.mock('../components/Session', () => ({ useSession: () => ({ me: { user: { role: 'ADMIN', display_name: 'A. Admin' } } }), messageOf: (e: Error) => e.message }));
vi.mock('../components/AcademicContext', () => ({
  useAcademicContext: () => ({ value: { context: { year_id: 1, term_id: 2 }, options: { years: [{ id: 1, label: '2026–27' }], terms: [{ id: 2, year_id: 1, parity: 'ODD' }] } } }),
  useOptionalAcademicContext: () => null,
}));

let restore: (() => void) | null = null;
afterEach(() => { cleanup(); restore?.(); restore = null; vi.clearAllMocks(); });

describe('admin dashboard', () => {
  it('shows real counts, a setup checklist from existing records, timetable status and recent changes', async () => {
    const datasets: Record<string, unknown> = {
      '/api/academic/departments': [{ id: 1, code: 'CS', name: 'Computing', is_active: true }, { id: 2, code: 'EC', name: 'Electronics', is_active: true }],
      '/api/academic/years': [{ id: 1, label: '2026–27' }],
      '/api/academic/terms': [{ id: 2, year_id: 1, parity: 'ODD' }],
      '/api/academic/semesters': [{ id: 1, is_active: true }], '/api/academic/sections': [{ id: 1, is_active: true, term_id: 2 }],
      '/api/faculty/profiles': [{ id: 1, dept_id: 1, is_active: true }], '/api/curriculum/subjects': [{ id: 1, dept_id: 1 }],
      '/api/rooms/rooms': [{ id: 1, room_code: 'A1', is_active: true, room_type_id: 1 }, { id: 2, room_code: 'L1', is_active: true, room_type_id: 2 }],
      '/api/rooms/room-types': [{ id: 1, type_code: 'CLASS', type_name: 'Classroom', supports_practical: false }, { id: 2, type_code: 'LAB', type_name: 'Lab', supports_practical: true }],
      '/api/admin/audit?limit=30': { entries: [
        { id: 2, created_at: '2026-01-01T00:00:00Z', actor: { display_name: 'A. Admin', username: 'admin' }, action: 'LOGIN_SUCCESS', table_name: 'users', record_id: '1' },
        { id: 1, created_at: '2026-01-01T00:00:00Z', actor: { display_name: 'A. Admin', username: 'admin' }, action: 'DEPARTMENT_CREATED', table_name: 'departments', record_id: '1' }] },
      '/api/timetable/terms/2/versions': [{ id: 1, status: 'PUBLISHED', version_no: 1, created_at: '2026-01-01T00:00:00Z' }],
      '/api/academic/term-semesters?term_id=2': [{ id: 1, term_id: 2, is_active: true }],
      '/api/academic/departments/1/time-policy': { day_start: '08:00' },
      '/api/academic/departments/2/time-policy': null,
    };
    const server = installFetch(Object.entries(datasets).map(([path, data]) => ({ method: 'GET', path, reply: () => ({ data }) })));
    restore = server.restore;
    render(<MemoryRouter><AdminDashboard /></MemoryRouter>);
    expect(await screen.findByRole('heading', { name: 'Welcome, A. Admin' })).toBeInTheDocument();
    const figures = await screen.findByRole('group', { name: 'University overview' });
    expect(within(figures).getByText('Active faculty')).toBeInTheDocument();
    expect(within(figures).getByRole('link', { name: /rooms/i })).toHaveAttribute('href', '/rooms');
    // The checklist is computed from records: timings are missing only for EC.
    expect(await screen.findByText('Not set for EC')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set timings' })).toHaveAttribute('href', '/academic');
    expect(await screen.findByText('Published timetables')).toBeInTheDocument();
    expect(screen.getByText('Department created')).toBeInTheDocument();
    expect(screen.queryByText('Login success')).toBeNull();
    expect(server.calls.some(c => c.url.includes('/api/admin/audit'))).toBe(true);
  });
});
