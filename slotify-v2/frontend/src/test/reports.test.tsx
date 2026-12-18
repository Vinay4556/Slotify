import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../components/Session';
import Reports, { classTimetableUrl } from '../pages/Reports';
import { installFetch, meReply, Route } from './server';

let stop: (() => void) | null = null;
afterEach(() => { cleanup(); stop?.(); stop = null; vi.restoreAllMocks(); });
const serve = (routes: Route[]) => { const s = installFetch(routes); stop = s.restore; return s; };

const ROUTES: Route[] = [
  { method: 'GET', path: '/api/auth/me', reply: () => ({ data: meReply({ permissions: ['reports.generate', 'timetable.view_published'] }) }) },
  { method: 'GET', path: '/api/academic/terms', reply: () => ({ data: [{ id: 7, year_id: 1, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }] }) },
  { method: 'GET', path: '/api/academic/sections', reply: () => ({ data: [
    { id: 11, section_name: 'A', semester_id: 2, term_id: 7 }, { id: 12, section_name: 'A', semester_id: 1, term_id: 7 }] }) },
  { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 1, semester_no: 3 }, { id: 2, semester_no: 5 }] }) },
  { method: 'GET', path: '/api/academic/years', reply: () => ({ data: [{ id: 1, label: '2026-27' }] }) },
  { method: 'GET', path: /\/api\/timetable\/terms\/7\/versions/, reply: () => ({ data: [{ id: 41, version_no: 3, status: 'APPROVED' }] }) },
];

describe('reports: class timetable', () => {
  it('builds the published-on-date link, or the draft link for a chosen version', () => {
    expect(classTimetableUrl('11', '2026-09-07', '')).toBe('/api/reports/class-timetable?section_id=11&date=2026-09-07');
    expect(classTimetableUrl('11', '2026-09-07', '41')).toBe('/api/reports/class-timetable?section_id=11&version_id=41');
  });

  it('names each division with its semester and lets the coordinator open a saved version', async () => {
    serve(ROUTES);
    const opened = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<MemoryRouter><SessionProvider><Reports /></SessionProvider></MemoryRouter>);
    expect(await screen.findByRole('option', { name: 'Sem 3 – Division A' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'Sem 5 – Division A' })).toBeInTheDocument();
    const division = screen.getByRole('combobox', { name: 'Division' });
    const timetable = screen.getByRole('combobox', { name: 'Timetable' });
    await userEvent.selectOptions(division, '11');
    await waitFor(() => expect(screen.getByRole('option', { name: 'Version 3 (approved)' })).toBeInTheDocument());
    await userEvent.selectOptions(timetable, '41');
    await userEvent.click(screen.getByRole('button', { name: 'Open class timetable' }));
    expect(opened).toHaveBeenCalledWith('/api/reports/class-timetable?section_id=11&version_id=41', '_blank', 'noopener');
  });
});
