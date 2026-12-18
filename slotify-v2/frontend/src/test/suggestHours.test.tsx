import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../components/Session';
import SuggestHours, { describe as describeSuggestion } from '../pages/SuggestHours';
import { installFetch, meReply, Route } from './server';

let stop: (() => void) | null = null;
afterEach(() => { stop?.(); stop = null; });
const serve = (routes: Route[]) => { const s = installFetch(routes); stop = s.restore; return s; };
const show = (ui: React.ReactElement) => render(<MemoryRouter><SessionProvider>{ui}</SessionProvider></MemoryRouter>);
const ME: Route = { method: 'GET', path: '/api/auth/me', reply: () => ({ data: meReply({ permissions: ['academic.read', 'academic.write'] }) }) };
const SEMS = [{ id: 2, semester_no: 5 }];

// The real Semester V rows, as the server sends them.
const ROWS = [
  { curriculum_line_id: 11, course_code: '25ECSC304', course_name: 'Cryptography and Network Security', printed_structure: '3-0-1',
    has_components: false, existing: [], notes: [],
    suggested: [{ component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, sessions_per_week: 3, from: 'L=3' },
      { component_type: 'LAB', weekly_hours: 2, session_minutes: 120, sessions_per_week: 1, from: 'P=1' }] },
  { curriculum_line_id: 12, course_code: '26ECP309', course_name: 'Deep Learning Lab', printed_structure: '0-0-1.5',
    has_components: true, existing: [{ component_type: 'LAB', weekly_hours: 2, session_minutes: 120 }], notes: [],
    suggested: [{ component_type: 'LAB', weekly_hours: 3, session_minutes: 180, sessions_per_week: 1, from: 'P=1.5' }] },
  { curriculum_line_id: 13, course_code: '23EHSA303', course_name: 'Arithmetical Thinking', printed_structure: '0-0-0',
    has_components: false, existing: [], suggested: [], notes: ['The printed figure is 0-0-0, yet the subject may still have a class.'] },
];

describe('reading a suggestion as a sentence', () => {
  it('says how many classes and how long, or one block', () => {
    expect(describeSuggestion({ component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, sessions_per_week: 3, from: 'L=3' })).toBe('3 classes of 1 hour a week');
    expect(describeSuggestion({ component_type: 'LAB', weekly_hours: 3, session_minutes: 180, sessions_per_week: 1, from: 'P=1.5' })).toBe('one block of 3 hours a week');
  });
});

describe('suggesting hours from the printed L-T-P', () => {
  it('shows the suggestions, ticks only the subjects with no hours yet, and lists the unreadable ones separately', async () => {
    serve([ME, { method: 'GET', path: /suggested-components$/, reply: () => ({ data: ROWS }) }]);
    show(<SuggestHours semesters={SEMS} />);
    await userEvent.selectOptions(await screen.findByLabelText(/semester/i), '2');
    await screen.findByText('25ECSC304');
    expect(screen.getByText(/3 classes of 1 hour a week/)).toBeInTheDocument();
    expect(screen.getByText(/one block of 2 hours a week/)).toBeInTheDocument();
    expect(screen.getByLabelText(/use the suggestion for 25ECSC304/i)).toBeChecked();
    expect(screen.getByLabelText(/use the suggestion for 26ECP309/i)).not.toBeChecked();
    // ATAR cannot be read, so it is listed for hand entry and has no tick box.
    const byHand = screen.getByRole('heading', { name: /enter these by hand/i }).closest('.card') as HTMLElement;
    expect(within(byHand).getByText('23EHSA303')).toBeInTheDocument();
    expect(screen.queryByLabelText(/use the suggestion for 23EHSA303/i)).toBeNull();
  });

  it('saves only the ticked subjects, and says what still needs doing', async () => {
    const sent: unknown[] = [];
    serve([ME, { method: 'GET', path: /suggested-components$/, reply: () => ({ data: ROWS }) },
      { method: 'POST', path: /suggested-components\/apply/, reply: body => { sent.push(body); return { data: { subjects: 1, parts_created: 2, parts_replaced: 0, note: 'Labs have no room type and no batches yet.' } }; } }]);
    show(<SuggestHours semesters={SEMS} />);
    await userEvent.selectOptions(await screen.findByLabelText(/semester/i), '2');
    await screen.findByText('25ECSC304');
    await userEvent.click(screen.getByRole('button', { name: /save the hours for 1 subject/i }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ semester_id: 2, curriculum_line_ids: [11], replace: false });
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/2 part\(s\) saved/);
    expect(alert).toHaveTextContent(/verified again/);
    expect(alert).toHaveTextContent(/no room type/);
  });

  it('replaces existing hours only when that is chosen', async () => {
    const sent: Array<{ replace?: boolean; curriculum_line_ids: number[] }> = [];
    serve([ME, { method: 'GET', path: /suggested-components$/, reply: () => ({ data: ROWS }) },
      { method: 'POST', path: /apply/, reply: body => { sent.push(body as never); return { data: { subjects: 1, parts_created: 1, parts_replaced: 1, note: '' } }; } }]);
    show(<SuggestHours semesters={SEMS} />);
    await userEvent.selectOptions(await screen.findByLabelText(/semester/i), '2');
    await screen.findByText('26ECP309');
    await userEvent.click(screen.getByLabelText(/use the suggestion for 26ECP309/i));
    await userEvent.click(screen.getByLabelText(/replace hours that are already entered/i));
    await userEvent.click(screen.getByRole('button', { name: /save the hours for 2 subject/i }));
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0].replace).toBe(true);
    expect(sent[0].curriculum_line_ids).toContain(12);
  });

  it('shows the server\u2019s refusal when a subject already has hours', async () => {
    serve([ME, { method: 'GET', path: /suggested-components$/, reply: () => ({ data: ROWS }) },
      { method: 'POST', path: /apply/, reply: () => ({ status: 409, error: { code: 'ALREADY_HAS_PARTS', message: '26ECP309 already has parts. Choose to replace them if that is intended.' } }) }]);
    show(<SuggestHours semesters={SEMS} />);
    await userEvent.selectOptions(await screen.findByLabelText(/semester/i), '2');
    await screen.findByText('25ECSC304');
    await userEvent.click(screen.getByRole('button', { name: /save the hours/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/already has parts/);
  });
});
