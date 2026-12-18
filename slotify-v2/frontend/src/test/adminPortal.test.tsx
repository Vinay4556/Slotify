import { afterEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AuditLog from '../pages/AuditLog';
import AcademicSetup from '../pages/AcademicSetup';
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

  it('can show only department selection without changing the default context bar', async () => {
    let current = {
      context: { year_id: 1, term_id: 2, department_id: 3, semester_id: 4, section_id: 5 },
      department_locked: false,
      options: {
        years: [{ id: 1, label: '2026-27' }],
        terms: [{ id: 2, year_id: 1, parity: 'ODD' }],
        departments: [
          { id: 3, code: 'CS', name: 'Computer Science' },
          { id: 6, code: 'EC', name: 'Electronics' },
        ],
        semesters: [{ id: 4, semester_no: 5 }],
        sections: [{ id: 5, semester_id: 4, section_name: 'A' }],
      },
    };
    const updates: unknown[] = [];
    const routes: Route[] = [
      { method: 'GET', path: '/api/context', reply: () => ({ data: current }) },
      { method: 'PUT', path: '/api/context', reply: body => {
        updates.push(body);
        current = { ...current, context: { ...current.context, ...(body as typeof current.context) } };
        return { data: current };
      } },
    ];
    const serve = installFetch(routes);
    restore = serve.restore;
    render(<AcademicContextProvider><AcademicContextBar departmentOnly /></AcademicContextProvider>);

    expect(await screen.findByLabelText('Working department')).toBeInTheDocument();
    expect(screen.queryByLabelText('Working academic year')).toBeNull();
    expect(screen.queryByLabelText('Working term')).toBeNull();
    expect(screen.queryByLabelText('Working semester')).toBeNull();
    expect(screen.queryByLabelText('Working division')).toBeNull();

    await userEvent.selectOptions(screen.getByLabelText('Working department'), '6');
    await waitFor(() => expect(updates).toContainEqual({ department_id: 6 }));
  });

  it('uses the top department selection as the only scope for Time Rules saves', async () => {
    let current = {
      context: { year_id: 1, term_id: 2, department_id: 3, semester_id: 4, section_id: 5 },
      department_locked: false,
      options: {
        years: [{ id: 1, label: '2026-27' }],
        terms: [{ id: 2, year_id: 1, parity: 'ODD' }],
        departments: [
          { id: 3, code: 'CS', name: 'Computer Science' },
          { id: 6, code: 'EC', name: 'Electronics' },
        ],
        semesters: [{ id: 4, semester_no: 5 }],
        sections: [{ id: 5, semester_id: 4, section_name: 'A' }],
      },
    };
    const policySaves: Array<{ url: string; body: Record<string, unknown> }> = [];
    const routes: Route[] = [
      { method: 'GET', path: '/api/context', reply: () => ({ data: current }) },
      { method: 'PUT', path: '/api/context', reply: body => {
        current = { ...current, context: { ...current.context, ...(body as typeof current.context) } };
        return { data: current };
      } },
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: current.options.departments.map(d => ({ ...d, is_active: true })) }) },
      ...['years', 'terms', 'programs', 'schemes', 'semesters', 'term-semesters', 'sections', 'batches', 'categories']
        .map(path => ({ method: 'GET' as const, path: `/api/academic/${path}`, reply: () => ({ data: [] }) })),
      {
        method: 'GET',
        path: /\/api\/academic\/departments\/6\/time-policy/,
        reply: () => ({ data: { day_start: '08:00', latest_end: '17:00', period_minutes: 60, working_days: ['MON'], unavailable_windows: [] } }),
      },
      {
        method: 'PUT',
        path: /\/api\/academic\/departments\/6\/time-policy/,
        reply: (body, url) => { policySaves.push({ url, body: body as Record<string, unknown> }); return { data: body }; },
      },
      {
        method: 'GET',
        path: /\/api\/academic\/departments\/6\/time-grid/,
        reply: () => ({ data: { slots: [], warnings: [] } }),
      },
    ];
    const serve = installFetch(routes);
    restore = serve.restore;
    render(
      <AcademicContextProvider>
        <AcademicContextBar departmentOnly />
        <AcademicSetup />
      </AcademicContextProvider>,
    );

    await userEvent.selectOptions(await screen.findByLabelText('Working department'), '6');
    await userEvent.click(await screen.findByRole('tab', { name: /time rules/i }));
    await screen.findByRole('button', { name: /save department times/i });
    expect(screen.getAllByLabelText('Working department')).toHaveLength(1);
    expect(screen.getAllByLabelText('Department', { selector: 'select' })).toHaveLength(1);
    expect(screen.queryByLabelText('Working academic year')).toBeNull();
    expect(screen.queryByLabelText('Working term')).toBeNull();
    expect(screen.queryByLabelText('Working semester')).toBeNull();
    expect(screen.queryByLabelText('Working division')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: /save department times/i }));
    await waitFor(() => expect(policySaves).toHaveLength(1));
    expect(policySaves[0].url).toBe('/api/academic/departments/6/time-policy');
    expect(Object.keys(policySaves[0].body).sort()).toEqual(['day_start', 'latest_end', 'lunch_start', 'morning_break_start', 'period_minutes', 'unavailable_windows', 'working_days']);
    expect(policySaves[0].body).not.toHaveProperty('morning_break_end');
    expect(policySaves[0].body).not.toHaveProperty('lunch_end');
  });
});
