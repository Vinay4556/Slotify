import { afterEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AuditLog from '../pages/AuditLog';
import { AcademicContextBar, AcademicContextProvider } from '../components/AcademicContext';
import { installFetch, Route } from './server';

let restore: (() => void) | null = null;
afterEach(() => { restore?.(); restore = null; });

describe('admin audit log', () => {
  it('shows audit entries and searches through the paged endpoint', async () => {
    const calls: string[] = [];
    const serve = installFetch([{
      method: 'GET', path: /\/api\/admin\/audit/,
      reply: (_body, url) => {
        calls.push(url);
        const q = new URL(url, 'http://slotify.test').searchParams.get('q');
        return { data: { entries: q
          ? [{ id: 2, created_at: '2026-01-02T10:00:00.000Z', actor: { username: 'admin', display_name: 'Admin' },
            action: 'DEPARTMENT_CREATED', table_name: 'departments', record_id: '2', summary: { code: 'CS' } }]
          : [], next_before_id: null } };
      },
    }]);
    restore = serve.restore;
    render(<AuditLog />);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await userEvent.type(screen.getByLabelText(/search actor/i), 'department');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('DEPARTMENT_CREATED')).toBeInTheDocument();
    expect(calls[calls.length - 1]).toContain('q=department');
  });
});

describe('working academic context', () => {
  it('saves a selected year and updates the selector from the server response', async () => {
    let current = {
      context: { year_id: null, term_id: null, department_id: null, semester_id: null, section_id: null },
      department_locked: false,
      options: {
        years: [{ id: 1, label: '2026-27' }],
        terms: [],
        departments: [],
        semesters: [],
        sections: [],
      },
    };
    const routes: Route[] = [
      { method: 'GET', path: '/api/context', reply: () => ({ data: current }) },
      { method: 'PUT', path: '/api/context', reply: body => {
        current = { ...current, context: { ...current.context, ...(body as typeof current.context) } };
        return { data: current };
      } },
    ];
    const serve = installFetch(routes);
    restore = serve.restore;
    render(<AcademicContextProvider><AcademicContextBar /></AcademicContextProvider>);
    const year = await screen.findByLabelText('Working academic year');
    await userEvent.selectOptions(year, '1');
    await waitFor(() => expect(year).toHaveValue('1'));
    expect(serve.calls.some(call => call.method === 'PUT' && (call.body as Record<string, unknown> | undefined)?.year_id === 1)).toBe(true);
  });
});
