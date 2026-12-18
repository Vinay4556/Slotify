/**
 * Frontend tests verifying that:
 *  1. The Time Rules UI uses department-level policy endpoints (not day-ends).
 *  2. The correct note is shown: divisions finish early naturally.
 *  3. The Generate page explains AFTER_DIVISION_DAY_END as a department boundary,
 *     not as a per-division manual override.
 *  4. The coordinator dashboard wires through the full FAFA → timetable workflow:
 *     demand, readiness, generate, versions — all hit the correct routes.
 *  5. No call is made to /api/academic/day-ends anywhere in the UI.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../components/Session';
import AcademicSetup from '../pages/AcademicSetup';
import Generate, { explain } from '../pages/Generate';
import CoordinatorDashboard from '../pages/CoordinatorDashboard';
import { installFetch, meReply, Route } from './server';

let stop: (() => void) | null = null;
afterEach(() => { cleanup(); stop?.(); stop = null; vi.clearAllMocks(); });
const serve = (routes: Route[]) => { const s = installFetch(routes); stop = s.restore; return s.calls; };
const show = (ui: React.ReactElement) =>
  render(<MemoryRouter><SessionProvider>{ui}</SessionProvider></MemoryRouter>);

// ── shared stubs ────────────────────────────────────────────────────────────────
const TERMS: Route = { method: 'GET', path: '/api/academic/terms',
  reply: () => ({ data: [{ id: 7, year_id: 1, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }] }) };

const ME_ADMIN = (extra: string[] = []): Route => ({
  method: 'GET', path: '/api/auth/me',
  reply: () => ({ data: meReply({ role: 'ADMIN', permissions: ['academic.read', 'academic.write', ...extra] }) }),
});

const DEPT_ROUTE: Route = { method: 'GET', path: '/api/academic/departments',
  reply: () => ({ data: [{ id: 1, code: 'CS', name: 'Computer Science', is_active: true }] }) };

// ── 1. Time Rules UI: policy is fetched from dept endpoint, no day-ends ─────────
describe('time rules UI', () => {
  it('saves department timing once and previews its grid without a term selection', async () => {
    const policyGets: string[] = [];
    const gridGets: string[] = [];
    const policySaved: Array<{ period_minutes: number }> = [];

    const calls = serve([
      ME_ADMIN(), TERMS, DEPT_ROUTE,
      { method: 'GET', path: '/api/academic/years', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/programs', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/schemes', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/term-semesters', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/sections', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/batches', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/categories', reply: () => ({ data: [] }) },
      {
        method: 'GET', path: /\/api\/academic\/departments\/1\/time-policy/,
        reply: (_, url) => { policyGets.push(url); return { data: { day_start: '08:00', latest_end: '17:00', period_minutes: 60, working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], unavailable_windows: [] } }; },
      },
      {
        method: 'PUT', path: /\/api\/academic\/departments\/1\/time-policy/,
        reply: body => { policySaved.push(body as { period_minutes: number }); return { data: body }; },
      },
      {
        method: 'GET', path: /\/api\/academic\/departments\/1\/time-grid/,
        reply: (_, url) => { gridGets.push(url); return { data: { slots: [], warnings: [] } }; },
      },
    ]);

    show(<AcademicSetup />);

    // Click the Time rules tab.
    await userEvent.click(await screen.findByRole('tab', { name: /time rules/i }));

    // Department policy should be fetched.
    await waitFor(() => expect(policyGets.length).toBeGreaterThan(0));

    // The department policy can change period length and save without selecting a term.
    const saveBtn = await screen.findByRole('button', { name: /save department times/i });
    expect(saveBtn).toBeInTheDocument();
    expect(screen.queryByLabelText('Term')).toBeNull();
    const duration = screen.getByLabelText(/period duration/i);
    await userEvent.clear(duration);
    await userEvent.type(duration, '30');
    await userEvent.click(saveBtn);
    await waitFor(() => expect(policySaved.length).toBeGreaterThan(0));
    expect(policySaved[0].period_minutes).toBe(30);
    await waitFor(() => expect(gridGets.length).toBeGreaterThan(0));
    await userEvent.click(screen.getByRole('button', { name: /preview department grid/i }));
    await waitFor(() => expect(gridGets.length).toBeGreaterThan(1));
    expect(calls.some(c => /\/terms\/\d+\/slots/.test(c.url))).toBe(false);

    // No call to day-ends at any point.
    expect(calls.some(c => c.url.includes('day-ends'))).toBe(false);
  });

  it('displays the natural-finish note — divisions finish automatically without manual overrides', async () => {
    serve([
      ME_ADMIN(), TERMS, DEPT_ROUTE,
      { method: 'GET', path: '/api/academic/years', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/programs', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/schemes', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/term-semesters', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/sections', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/batches', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/categories', reply: () => ({ data: [] }) },
      { method: 'GET', path: /\/departments\/1\/time-policy/, reply: () => ({ data: null }) },
    ]);

    show(<AcademicSetup />);
    await userEvent.click(await screen.findByRole('tab', { name: /time rules/i }));

    // The note must say divisions finish automatically.
    const note = await screen.findByText(/divisions that have fewer classes.*finish early automatically/i);
    expect(note).toBeInTheDocument();

    // Must NOT contain a "configure early finish" action or manual-override UI.
    expect(screen.queryByRole('button', { name: /configure.*finish/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /set.*day.*end/i })).toBeNull();
    expect(screen.queryByText(/add a division.*end time/i)).toBeNull();
  });
});

// ── 2. Generate page: AFTER_DIVISION_DAY_END explains as department boundary ───
describe('generate page reason codes', () => {
  it('explains AFTER_DIVISION_DAY_END as a department boundary — not a per-division override', () => {
    const msg = explain('AFTER_DIVISION_DAY_END');
    expect(msg).toMatch(/department/i);
  });

  it('explains all other reason codes without crashing', () => {
    const codes = [
      'NO_TEACHER_ALLOCATED',
      'NO_CONSECUTIVE_SLOTS', 'SESSION_LENGTH_NOT_ON_SLOT_GRID', 'NO_FREE_SLOT_IN_TIMETABLE',
      'ALL_SUITABLE_LAB_TIMES_TAKEN', 'TEACHER_OR_DIVISION_BUSY', 'NO_PLACEMENT_FITS',
      'ROOM_CAPACITY', 'ROOM_CAPACITY_UNKNOWN', 'ROOM_AVAILABILITY_UNKNOWN',
      'ROOM_UNAVAILABLE_SLOT', 'ROOM_PRACTICAL_APPROVED', 'ROOM_PRACTICAL_TYPE',
      'ROOM_OUT_OF_SERVICE', 'AFTER_GUEST_MORNING_WINDOW',
    ];
    for (const code of codes) {
      const result = explain(code);
      expect(typeof result).toBe('string');
      expect(result.length).toBeGreaterThan(0);
    }
  });
});

// ── 3. FAFA-to-timetable workflow: coordinator dashboard wires all routes ──────
// These tests use vi.mock (same pattern as coordinatorDashboard.test.tsx) to avoid
// needing AcademicContextProvider, which is provided by the app shell in production.
vi.mock('../components/AcademicContext', () => ({
  useAcademicContext: () => ({ value: { options: { departments: [{ id: 1, code: 'CS', name: 'Computer Science' }] } } }),
  useOptionalAcademicContext: () => null,
}));
vi.mock('../components/TermPicker', () => ({
  useTerms: () => ({ terms: [{ id: 7, year_id: 1, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }], termId: 7, setTermId: vi.fn() }),
  default: () => <label>Term</label>,
}));
vi.mock('../components/Session', () => ({
  useSession: () => ({
    me: { user: { role: 'COORDINATOR', display_name: 'Test Coordinator', department_id: 1 } },
    can: (p: string) => ['assignments.manage', 'assignments.finalize', 'timetable.generate', 'timetable.view_drafts'].includes(p),
  }),
  SessionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  messageOf: (e: unknown) => String(e),
}));

describe('FAFA → timetable workflow route wiring', () => {
  it('coordinator dashboard calls demand, readiness, and timetable versions for the selected term', async () => {
    const hits: string[] = [];
    const track = (path: RegExp, data: unknown): Route => ({
      method: 'GET', path,
      reply: (_, url) => { hits.push(url); return { data }; },
    });

    const { restore } = installFetch([
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/sections', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/curriculum/subjects', reply: () => ({ data: [] }) },
      track(/\/api\/allocation\/terms\/7\/demand/, { total_required_hours: 10, assigned_hours: 5, remaining_hours: 5, items: [], issues: [] }),
      track(/\/api\/allocation\/terms\/7\/readiness/, { ready: false, finalized: false, blockers: ['CS501 A: no teacher'], warnings: [] }),
      track(/\/api\/timetable\/terms\/7\/versions/, [{ id: 3, version_no: 1, status: 'DRAFT', placed_count: 6, unplaced_count: 1, quality: { q1_violations: 0, q2_violations: 0 }, budget_reached: false, created_at: '2026-08-01T00:00:00Z' }]),
    ]);
    stop = restore;

    render(<MemoryRouter><CoordinatorDashboard /></MemoryRouter>);

    await waitFor(() => expect(hits.some(h => h.includes('demand'))).toBe(true), { timeout: 4000 });
    expect(hits.some(h => h.includes('readiness'))).toBe(true);
    expect(hits.some(h => h.includes('timetable'))).toBe(true);
  });

  it('generate page posts to /api/timetable/terms/:id/generate and shows result', async () => {
    const { restore } = installFetch([
      {
        method: 'POST', path: /\/api\/timetable\/terms\/7\/generate/,
        reply: () => ({ data: { saved: true, version_id: 5, version_no: 1, requested: 7, placed: 7, unplaced: [], budget_reached: false, quality: { q1_violations: 0, q2_violations: 0, penalty: 0 } } }),
      },
    ]);
    stop = restore;

    render(<MemoryRouter><Generate /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('button', { name: /generate and save/i }));
    expect(await screen.findByText(/7 of 7 classes were placed/i)).toBeInTheDocument();
    expect(screen.getByText(/saved as version 1/i)).toBeInTheDocument();
  });

  it('no request is ever made to /api/academic/day-ends during the full workflow', async () => {
    const { calls, restore } = installFetch([
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/academic/sections', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/curriculum/subjects', reply: () => ({ data: [] }) },
      { method: 'GET', path: /allocation\/terms\/7\/demand/, reply: () => ({ data: { total_required_hours: 0, assigned_hours: 0, remaining_hours: 0, items: [], issues: [] } }) },
      { method: 'GET', path: /allocation\/terms\/7\/readiness/, reply: () => ({ data: { ready: true, finalized: true, blockers: [], warnings: [] } }) },
      { method: 'GET', path: /timetable\/terms\/7\/versions/, reply: () => ({ data: [] }) },
    ]);
    stop = restore;

    render(<MemoryRouter><CoordinatorDashboard /></MemoryRouter>);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await new Promise(r => setTimeout(r, 100));

    expect(calls.every(c => !c.url.includes('day-ends'))).toBe(true);
  });
});
