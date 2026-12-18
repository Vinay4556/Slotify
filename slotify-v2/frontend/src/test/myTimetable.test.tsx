import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import MyTimetable from '../pages/MyTimetable';
import { installFetch } from './server';

let restore: (() => void) | null = null;
afterEach(() => {
  cleanup();
  restore?.();
  restore = null;
});

describe('my timetable', () => {
  it('presents published sessions in a readable weekly schedule and reloads for the chosen date', async () => {
    const server = installFetch([
      {
        method: 'GET',
        path: '/api/academic/terms',
        reply: () => ({ data: [{ id: 21, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }] }),
      },
      {
        method: 'GET',
        path: /\/api\/timetable\/terms\/21\/published\?date=/,
        reply: (_body, url) => ({
          data: {
            date: new URL(url, 'http://localhost').searchParams.get('date'),
            version_id: 7,
            effective_from: '2026-09-01',
            sessions: [{
              day_name: 'MON',
              start_time: '08:00',
              end_time: '09:00',
              subject_code: 'CS501',
              subject_name: 'Compiler Design',
              component: 'THEORY',
              teacher: 'Dr. Faculty',
              room: 'MB204',
              division: 'B',
              batch: null,
            }],
          },
        }),
      },
    ]);
    restore = server.restore;
    render(<MemoryRouter><MyTimetable /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: 'Weekly schedule' })).toBeInTheDocument();
    expect(screen.getByRole('table', { name: /published weekly timetable/i })).toBeInTheDocument();
    expect(screen.getByText('CS501')).toBeInTheDocument();
    expect(screen.getByText('Compiler Design')).toBeInTheDocument();
    expect(screen.getByText('Dr. Faculty')).toBeInTheDocument();
    expect(screen.getByText('MB204 · Division B')).toBeInTheDocument();
    expect(screen.getByLabelText('1 class across 1 day')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('On this date'), { target: { value: '2026-09-08' } });
    await waitFor(() => {
      expect(server.calls.some(call => call.url.includes('published?date=2026-09-08'))).toBe(true);
    });
  });
});
