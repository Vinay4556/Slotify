import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AdminDashboard from '../pages/AdminDashboard';
import { installFetch } from './server';

vi.mock('../components/Session', () => ({ useSession: () => ({ me: { user: { role: 'ADMIN', display_name: 'A. Admin' } } }) }));
vi.mock('../components/AcademicContext', () => ({ useAcademicContext: () => ({ value: {
  context: { year_id: 1, term_id: 2 }, options: { years: [{ id: 1, label: '2026–27' }], terms: [{ id: 2, year_id: 1, parity: 'ODD' }] },
} }) }));

let restore: (() => void) | null = null;
afterEach(() => { cleanup(); restore?.(); restore = null; vi.clearAllMocks(); });

describe('admin dashboard', () => {
  it('renders overview counts and events from existing APIs, and links to existing pages', async () => {
    const datasets: Record<string, unknown> = {
      '/api/academic/departments': [{ id: 1, code: 'CS', name: 'Computing', is_active: true }],
      '/api/academic/years': [{ id: 1, label: '2026–27' }],
      '/api/academic/terms': [{ id: 2, year_id: 1, parity: 'ODD' }],
      '/api/academic/semesters': [{ id: 1, is_active: true }], '/api/academic/sections': [{ id: 1, is_active: true }],
      '/api/faculty/profiles': [{ id: 1, dept_id: 1, is_active: true }], '/api/curriculum/subjects': [{ id: 1, dept_id: 1 }],
      '/api/rooms/rooms': [{ id: 1, room_code: 'A1', is_active: true, room_type_id: 1 }, { id: 2, room_code: 'L1', is_active: true, room_type_id: 2 }],
      '/api/rooms/room-types': [{ id: 1, type_code: 'CLASS', type_name: 'Classroom', supports_practical: false }, { id: 2, type_code: 'LAB', type_name: 'Lab', supports_practical: true }],
      '/api/admin/audit?limit=8': { entries: [{ id: 1, created_at: '2026-01-01T00:00:00Z', actor: { display_name: 'A. Admin', username: 'admin' }, action: 'DEPARTMENT_CREATED', table_name: 'departments', record_id: '1' }] },
      '/api/timetable/terms/2/versions': [{ id: 1, status: 'PUBLISHED', version_no: 1, created_at: '2026-01-01T00:00:00Z' }],
    };
    const server = installFetch(Object.entries(datasets).map(([path, data]) => ({ method: 'GET', path, reply: () => ({ data }) })));
    restore = server.restore;
    render(<MemoryRouter><AdminDashboard /></MemoryRouter>);
    expect(await screen.findByText('Active faculty')).toBeInTheDocument();
    expect(screen.getByText('DEPARTMENT_CREATED'.replaceAll('_', ' '), { exact: false })).toBeInTheDocument();
    expect(screen.getAllByText('Published timetables').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: /classrooms & laboratories/i })).toHaveAttribute('href', '/rooms');
    expect(server.calls.some(c => c.url.includes('/api/admin/audit'))).toBe(true);
  });
});
