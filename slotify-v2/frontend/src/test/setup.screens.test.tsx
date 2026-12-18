import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../components/Session';
import { toBody, FieldSpec } from '../components/kit';
import AcademicSetup from '../pages/AcademicSetup';
import Users from '../pages/Users';
import Allocation from '../pages/Allocation';
import PreferenceReview from '../pages/PreferenceReview';
import Versions from '../pages/Versions';
import RoomsSetup from '../pages/RoomsSetup';
import FacultySetup from '../pages/FacultySetup';
import CurriculumSetup from '../pages/CurriculumSetup';
import Layout from '../components/Layout';
import { installFetch, meReply, Route } from './server';

let stop: (() => void) | null = null;
afterEach(() => { stop?.(); stop = null; });
const serve = (routes: Route[]) => { const s = installFetch(routes); stop = s.restore; return s; };
const show = (ui: React.ReactElement) => render(<MemoryRouter><SessionProvider>{ui}</SessionProvider></MemoryRouter>);
const ME = (perms: string[], role = 'ADMIN'): Route => ({ method: 'GET', path: '/api/auth/me', reply: () => ({ data: meReply({ permissions: perms, role }) }) });
const TERMS: Route = { method: 'GET', path: '/api/academic/terms', reply: () => ({ data: [{ id: 7, year_id: 1, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }] }) };
const EMPTY = (path: string | RegExp): Route => ({ method: 'GET', path, reply: () => ({ data: [] }) });

describe('forms send only what was filled in', () => {
  it('leaves out empty optional fields, and turns numbers, choices and ticks into the right kind of value', () => {
    const fields: FieldSpec[] = [
      { name: 'code', label: 'Code', type: 'text', required: true },
      { name: 'capacity', label: 'Seats', type: 'number' },
      { name: 'owner_dept_id', label: 'Owner', type: 'select', options: [{ value: 3, label: 'CS' }] },
      { name: 'parity', label: 'Parity', type: 'select', options: [{ value: 'ODD', label: 'Odd' }] },
      { name: 'practical', label: 'Practical', type: 'checkbox' },
      { name: 'note', label: 'Note', type: 'text' },
    ];
    expect(toBody(fields, { code: ' R1 ', capacity: '60', owner_dept_id: '3', parity: 'ODD', practical: true, note: '' }))
      .toEqual({ code: 'R1', capacity: 60, owner_dept_id: 3, parity: 'ODD', practical: true });
    expect(toBody(fields, { code: 'R2', capacity: '', owner_dept_id: '', parity: '', practical: false, note: '  ' }))
      .toEqual({ code: 'R2', practical: false });
  });
});

describe('academic setup', () => {
  it('shows department working days without requiring a selected term', async () => {
    serve([ME(['academic.write']), TERMS, { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS', name: 'Computer Science', is_active: true }] }) }, EMPTY('/api/academic/years'), EMPTY('/api/academic/programs'),
      EMPTY('/api/academic/schemes'), EMPTY('/api/academic/semesters'), EMPTY('/api/academic/term-semesters'), EMPTY('/api/academic/sections'),
      EMPTY('/api/academic/batches'), EMPTY(/\/api\/academic\/slots\//), EMPTY(/\/api\/academic\/checks\//),
      { method: 'GET', path: '/api/academic/departments/1/time-policy', reply: () => ({ data: { day_start: '08:00', latest_end: '17:00', period_minutes: 60, working_days: ['MON', 'TUE', 'SAT'], unavailable_windows: [] } }) }]);
    show(<AcademicSetup />);
    await userEvent.click(await screen.findByRole('tab', { name: /time rules/i }));
    await waitFor(() => expect(screen.getByLabelText('Monday')).toBeChecked());
    expect(screen.queryByLabelText(/^term$/i)).toBeNull();
    expect(screen.getByLabelText('Saturday')).toBeChecked();
    expect(screen.getByLabelText('Sunday')).not.toBeChecked();
    expect(screen.getByRole('heading', { name: /department times/i })).toBeInTheDocument();
  });

  it('edits and deactivates departments, academic years and terms', async () => {
    let department: any = { id: 1, code: 'CS', name: 'Computer Science', is_active: true };
    let year: any = { id: 3, label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30', is_active: true };
    let term: any = { id: 7, year_id: 3, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31', is_active: true };
    const server = serve([ME(['academic.write']),
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [department] }) },
      { method: 'GET', path: '/api/academic/years', reply: () => ({ data: [year] }) },
      { method: 'GET', path: '/api/academic/terms', reply: () => ({ data: [term] }) },
      EMPTY('/api/academic/programs'), EMPTY('/api/academic/schemes'), EMPTY('/api/academic/semesters'),
      EMPTY('/api/academic/term-semesters'), EMPTY('/api/academic/sections'),
      { method: 'PATCH', path: '/api/academic/departments/1', reply: body => { department = { ...department, ...(body as object) }; return { data: department }; } },
      { method: 'PATCH', path: '/api/academic/years/3', reply: body => { year = { ...year, ...(body as object) }; return { data: year }; } },
      { method: 'PATCH', path: '/api/academic/terms/7', reply: body => { term = { ...term, ...(body as object) }; return { data: term }; } },
    ]);
    show(<AcademicSetup />);
    const deptRow = await screen.findByRole('row', { name: /CS Computer Science/ });
    await userEvent.click(within(deptRow).getByRole('button', { name: 'Edit' }));
    const deptForm = await screen.findByRole('form', { name: 'Edit department CS' });
    await userEvent.clear(within(deptForm).getByLabelText(/^Name/));
    await userEvent.type(within(deptForm).getByLabelText(/^Name/), 'Computer Science and Engineering');
    await userEvent.click(within(deptForm).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(department.name).toBe('Computer Science and Engineering'));
    await userEvent.click(within(await screen.findByRole('row', { name: /CS Computer Science and Engineering/ })).getByRole('button', { name: 'Deactivate' }));
    const deptDialog = await screen.findByRole('dialog', { name: 'Deactivate record?' });
    await userEvent.click(within(deptDialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(department.is_active).toBe(false));

    await userEvent.click(await screen.findByRole('tab', { name: 'Years and terms' }));
    const yearRow = (await screen.findAllByRole('row', { name: /2026-27/ }))[0];
    await userEvent.click(within(yearRow).getByRole('button', { name: 'Edit' }));
    const yearForm = await screen.findByRole('form', { name: 'Edit academic year 2026-27' });
    await userEvent.clear(within(yearForm).getByLabelText(/^Label/));
    await userEvent.type(within(yearForm).getByLabelText(/^Label/), '2027-28');
    await userEvent.click(within(yearForm).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(year.label).toBe('2027-28'));

    const termRow = await screen.findByRole('row', { name: /ODD/ });
    await userEvent.click(within(termRow).getByRole('button', { name: 'Edit' }));
    const termForm = await screen.findByRole('form', { name: 'Edit ODD term' });
    await userEvent.selectOptions(within(termForm).getByLabelText(/^Odd or even/), 'EVEN');
    await userEvent.click(within(termForm).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(term.parity).toBe('EVEN'));
    await userEvent.click(within(await screen.findByRole('row', { name: /EVEN/ })).getByRole('button', { name: 'Deactivate' }));
    const termDialog = await screen.findByRole('dialog', { name: 'Deactivate record?' });
    await userEvent.click(within(termDialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(term.is_active).toBe(false));
    expect(server.calls.filter(call => call.method === 'PATCH').length).toBe(5);
  });

  it('edits and toggles programmes, schemes, semesters, term links, and divisions', async () => {
    let program: any = { id: 4, dept_id: 1, program_code: 'BE', program_name: 'Engineering', degree_label: 'B.E.', course_level: null, max_semesters: 8, is_active: true };
    let scheme: any = { id: 5, program_id: 4, scheme_code: '2024-28', effective_from: '2024-07-01', effective_to: null, notation: 'HOURS', is_active: true };
    let semester: any = { id: 6, scheme_id: 5, semester_no: 3, parity: 'ODD', is_active: true };
    let link: any = { id: 8, term_id: 7, semester_id: 6, planned_division_count: 1, is_active: true };
    let division: any = { id: 9, term_id: 7, semester_id: 6, section_name: 'A', strength: 40, is_active: true };
    const server = serve([ME(['academic.write']),
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS', name: 'Computer Science', is_active: true }] }) },
      { method: 'GET', path: '/api/academic/years', reply: () => ({ data: [{ id: 3, label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30', is_active: true }] }) },
      { method: 'GET', path: '/api/academic/terms', reply: () => ({ data: [{ id: 7, year_id: 3, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31', is_active: true }] }) },
      { method: 'GET', path: '/api/academic/programs', reply: () => ({ data: [program] }) },
      { method: 'GET', path: '/api/academic/schemes', reply: () => ({ data: [scheme] }) },
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [semester] }) },
      { method: 'GET', path: '/api/academic/term-semesters', reply: () => ({ data: [link] }) },
      { method: 'GET', path: '/api/academic/sections', reply: () => ({ data: [division] }) },
      EMPTY('/api/academic/batches'), EMPTY(/\/api\/academic\/slots\//), EMPTY(/\/api\/academic\/checks\//),
      { method: 'PATCH', path: '/api/academic/programs/4', reply: body => { program = { ...program, ...(body as object) }; return { data: program }; } },
      { method: 'PATCH', path: '/api/academic/schemes/5', reply: body => { scheme = { ...scheme, ...(body as object) }; return { data: scheme }; } },
      { method: 'PATCH', path: '/api/academic/semesters/6', reply: body => { semester = { ...semester, ...(body as object) }; return { data: semester }; } },
      { method: 'PATCH', path: '/api/academic/term-semesters/8', reply: body => { link = { ...link, ...(body as object) }; return { data: link }; } },
      { method: 'PATCH', path: '/api/academic/sections/9', reply: body => { division = { ...division, ...(body as object) }; return { data: division }; } },
    ]);
    show(<AcademicSetup />);
    const editAndToggle = async (rowName: RegExp, formName: RegExp, label: RegExp, value: string, updatedRow: RegExp, togglePath: string, filterIndex = 0) => {
      await userEvent.click(within(await screen.findByRole('row', { name: rowName })).getByRole('button', { name: 'Edit' }));
      const form = await screen.findByRole('form', { name: formName });
      const input = within(form).getByLabelText(label);
      if (input.tagName === 'SELECT') await userEvent.selectOptions(input, value);
      else { await userEvent.clear(input); await userEvent.type(input, value); }
      await userEvent.click(within(form).getByRole('button', { name: 'Save changes' }));
      await screen.findByRole('row', { name: updatedRow });
      await userEvent.click(within(screen.getByRole('row', { name: updatedRow })).getByRole('button', { name: 'Deactivate' }));
      const dialog = await screen.findByRole('dialog', { name: 'Deactivate record?' });
      await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
      await userEvent.click(screen.getAllByLabelText('Show inactive')[filterIndex]);
      const inactiveRow = await screen.findByRole('row', { name: updatedRow });
      expect(within(inactiveRow).getAllByText('Inactive').length).toBeGreaterThan(0);
      await userEvent.click(within(inactiveRow).getByRole('button', { name: 'Activate' }));
      await waitFor(() => expect(server.calls.filter(call => call.method === 'PATCH' && call.url.endsWith(togglePath)).length).toBe(3));
    };

    await userEvent.click(await screen.findByRole('tab', { name: 'Programmes and semesters' }));
    await editAndToggle(/BE.*Engineering/, /Edit programme BE/, /^Name/, 'Engineering and Computing', /BE.*Engineering and Computing/, '/api/academic/programs/4', 0);
    await editAndToggle(/2024-28.*2024-07-01/, /Edit scheme 2024-28/, /^Scheme/, '2025-29', /2025-29.*2024-07-01/, '/api/academic/schemes/5', 1);
    await editAndToggle(/Semester 3/, /Edit semester 3/, /^Semester number/, '5', /Semester 5/, '/api/academic/semesters/6', 2);
    await userEvent.click(await screen.findByRole('tab', { name: 'Semesters in a term' }));
    await editAndToggle(/ODD.*Semester 5/, /Edit .*term link/, /^Planned divisions/, '2', /2/, '/api/academic/term-semesters/8');
    await userEvent.click(await screen.findByRole('tab', { name: 'Divisions' }));
    await editAndToggle(/Division A/, /Edit Division A/, /^Division/, 'B', /Division B/, '/api/academic/sections/9');
  });
});

describe('curriculum administration', () => {
  it('edits and deactivates a shared subject, while keeping it available under Show inactive', async () => {
    let subject = { id: 8, dept_id: 1, course_code: 'CS101', course_name: 'Programming', short_name: 'Prog', category: 'PC', credits: 4, is_active: true };
    const server = serve([ME(['academic.write']),
      { method: 'GET', path: '/api/curriculum/subjects', reply: () => ({ data: [subject] }) },
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS', is_active: true }] }) },
      EMPTY('/api/academic/semesters'), EMPTY('/api/academic/terms'), EMPTY('/api/rooms/room-types'),
      { method: 'PATCH', path: '/api/curriculum/subjects/8', reply: body => { subject = { ...subject, ...(body as object) }; return { data: subject }; } },
    ]);
    show(<CurriculumSetup />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const edit = await screen.findByRole('form', { name: 'Edit subject CS101' });
    await userEvent.clear(within(edit).getByLabelText(/^Name/));
    await userEvent.type(within(edit).getByLabelText(/^Name/), 'Programming I');
    await userEvent.click(within(edit).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Programming I')).toBeInTheDocument();
    expect(server.calls.some(call => call.method === 'PATCH' && call.url.endsWith('/api/curriculum/subjects/8') &&
      (call.body as any).course_name === 'Programming I')).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate subject?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(subject.is_active).toBe(false));
    await userEvent.click(screen.getByLabelText('Show inactive'));
    expect((await screen.findAllByText('Inactive')).length).toBeGreaterThan(0);
  });

  it('edits curriculum lines and component hours, and deactivates a line', async () => {
    let line: any = { id: 11, subject_id: 8, course_code: 'CS101', course_name: 'Programming', category: 'PC', credits: 4,
      serial_no: 1, elective_group: null, printed_structure: '3-0-1', verification: 'UNVERIFIED', is_active: true };
    let component: any = { id: 21, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE',
      batches_per_division: 1, required_room_type_id: null, must_be_consecutive: false };
    const server = serve([ME(['academic.write']),
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS', is_active: true }] }) },
      { method: 'GET', path: '/api/curriculum/subjects', reply: () => ({ data: [{ id: 8, dept_id: 1, course_code: 'CS101', course_name: 'Programming', is_active: true }] }) },
      EMPTY('/api/academic/terms'), EMPTY('/api/rooms/room-types'),
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 4, semester_no: 5, scheme_id: 3, is_active: true }] }) },
      { method: 'GET', path: '/api/curriculum/semesters/4/lines', reply: () => ({ data: [line] }) },
      { method: 'GET', path: '/api/curriculum/semesters/4/checks', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/curriculum/lines/11/components', reply: () => ({ data: [component] }) },
      { method: 'PATCH', path: '/api/curriculum/lines/11', reply: body => { line = { ...line, ...(body as object) }; return { data: line }; } },
      { method: 'PATCH', path: '/api/curriculum/components/21', reply: body => { component = { ...component, ...(body as object) }; return { data: component }; } },
    ]);
    show(<CurriculumSetup />);
    await userEvent.click(await screen.findByRole('tab', { name: /semester.s curriculum/i }));
    await userEvent.selectOptions(await screen.findByLabelText('Semester'), '4');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const editLine = await screen.findByRole('form', { name: 'Edit CS101' });
    await userEvent.clear(within(editLine).getByLabelText(/^Name/));
    await userEvent.type(within(editLine).getByLabelText(/^Name/), 'Programming I');
    await userEvent.click(within(editLine).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Programming I')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate curriculum line?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(line.is_active).toBe(false));
    await userEvent.click(screen.getByLabelText('Show inactive'));

    await userEvent.click(screen.getByRole('button', { name: 'Parts and hours' }));
    const componentEdit = screen.getAllByRole('button', { name: 'Edit' }).at(-1)!;
    await userEvent.click(componentEdit);
    const editComponent = await screen.findByRole('form', { name: 'Edit Theory hours' });
    await userEvent.clear(within(editComponent).getByLabelText(/^Hours a week/));
    await userEvent.type(within(editComponent).getByLabelText(/^Hours a week/), '4');
    await userEvent.click(within(editComponent).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(component.weekly_hours).toBe(4));
    expect(server.calls.some(call => call.method === 'PATCH' && call.url.endsWith('/api/curriculum/components/21') &&
      (call.body as any).weekly_hours === 4)).toBe(true);
  });

  it('edits, deactivates and reactivates an elective option', async () => {
    let option: any = { id: 31, term_id: 7, semester_id: 4, elective_group: 'PE1', subject_id: 8, seats: 60, is_active: true };
    const server = serve([ME(['academic.write']),
      EMPTY('/api/academic/departments'), EMPTY('/api/rooms/room-types'),
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 4, semester_no: 5, scheme_id: 3, is_active: true }] }) },
      { method: 'GET', path: '/api/academic/terms', reply: () => ({ data: [{ id: 7, parity: 'ODD', start_date: '2026-07-01', is_active: true }] }) },
      { method: 'GET', path: '/api/curriculum/subjects', reply: () => ({ data: [{ id: 8, dept_id: 1, course_code: 'CS801', course_name: 'AI', is_active: true }] }) },
      { method: 'GET', path: '/api/curriculum/elective-options?term_id=7&semester_id=4', reply: () => ({ data: [option] }) },
      { method: 'PATCH', path: '/api/curriculum/elective-options/31/details', reply: body => { option = { ...option, ...(body as object) }; return { data: option }; } },
    ]);
    show(<CurriculumSetup />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Elective options' }));
    await userEvent.selectOptions(await screen.findByLabelText('Term'), '7');
    await userEvent.selectOptions(await screen.findByLabelText('Semester'), '4');
    await screen.findByRole('row', { name: /CS801 · AI/ });
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const edit = await screen.findByRole('form', { name: 'Edit elective option PE1' });
    await userEvent.clear(within(edit).getByLabelText('Seats'));
    await userEvent.type(within(edit).getByLabelText('Seats'), '70');
    await userEvent.click(within(edit).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(option.seats).toBe(70));

    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate elective option?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(option.is_active).toBe(false));
    await userEvent.click(screen.getByLabelText('Show inactive'));
    expect((await screen.findAllByText('Inactive')).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'Activate' }));
    await waitFor(() => expect(option.is_active).toBe(true));
    expect(server.calls.some(call => call.method === 'PATCH' && call.url.endsWith('/api/curriculum/elective-options/31/details') &&
      (call.body as any).seats === 70)).toBe(true);
  });

  it('activates and deactivates a term offering with an explicit confirmation', async () => {
    let offering: any = { id: 41, component_id: 21, status: 'ACTIVE' };
    const line = { id: 11, subject_id: 8, course_code: 'CS801', course_name: 'AI', is_active: true };
    const server = serve([ME(['academic.write']),
      EMPTY('/api/academic/departments'), { method: 'GET', path: '/api/curriculum/subjects', reply: () => ({ data: [{ id: 8, dept_id: 1, course_code: 'CS801', course_name: 'AI', is_active: true }] }) }, EMPTY('/api/rooms/room-types'),
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 4, semester_no: 5, scheme_id: 3, is_active: true }] }) },
      { method: 'GET', path: '/api/academic/terms', reply: () => ({ data: [{ id: 7, parity: 'ODD', start_date: '2026-07-01', is_active: true }] }) },
      { method: 'GET', path: '/api/curriculum/semesters/4/lines', reply: () => ({ data: [line] }) },
      { method: 'GET', path: '/api/curriculum/semesters/4/checks', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/curriculum/lines/11/components', reply: () => ({ data: [{ id: 21, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE', batches_per_division: 1 }] }) },
      { method: 'GET', path: '/api/curriculum/offerings?term_id=7', reply: () => ({ data: [offering] }) },
      { method: 'GET', path: '/api/curriculum/terms/7/offering-checks', reply: () => ({ data: [] }) },
      { method: 'PATCH', path: '/api/curriculum/offerings/41/status', reply: body => { offering = { ...offering, ...(body as object) }; return { data: offering }; } },
    ]);
    show(<CurriculumSetup />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Offerings' }));
    await userEvent.selectOptions(await screen.findByLabelText('Term'), '7');
    await userEvent.selectOptions(await screen.findByLabelText('Semester'), '4');
    await userEvent.click(await screen.findByRole('button', { name: 'Show the subject parts' }));
    await screen.findByText('CS801 · Theory');
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate offering?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(offering.status).toBe('CANCELLED'));
    await userEvent.click(screen.getByLabelText('Show inactive'));
    expect(await screen.findByText('Inactive')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Activate' }));
    await waitFor(() => expect(offering.status).toBe('ACTIVE'));
    expect(server.calls.some(call => call.method === 'PATCH' && call.url.endsWith('/api/curriculum/offerings/41/status'))).toBe(true);
  });
});

describe('faculty setup editing and activation', () => {
  it('edits a faculty profile, deactivates it with confirmation, and shows inactive rows on request', async () => {
    let profile: any = { id: 7, dept_id: 1, name: 'Dr One', short_name: 'One', staff_code: 'F-1', email: 'one@kletech.ac.in',
      designation_id: 2, teaching_role: 'PRIMARY', user_id: null, is_active: true };
    const server = serve([ME(['faculty.manage', 'academic.write']), 
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS', is_active: true }] }) },
      { method: 'GET', path: '/api/faculty/designations', reply: () => ({ data: [{ id: 2, code: 'ASST', name: 'Assistant Professor', is_active: true }] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [profile] }) },
      EMPTY('/api/academic/years'), EMPTY('/api/academic/terms'), EMPTY('/api/faculty/duty-types'),
      { method: 'GET', path: '/api/admin/users', reply: () => ({ data: [] }) },
      { method: 'PATCH', path: '/api/faculty/profiles/7', reply: body => { profile = { ...profile, ...(body as object) }; return { data: profile }; } },
    ]);
    show(<FacultySetup />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const edit = await screen.findByRole('form', { name: 'Edit Dr One' });
    expect(within(edit).getByRole('textbox', { name: /Full name/ })).toHaveValue('Dr One');
    await userEvent.clear(within(edit).getByRole('textbox', { name: /Full name/ }));
    await userEvent.type(within(edit).getByRole('textbox', { name: /Full name/ }), 'Dr Updated');
    await userEvent.click(within(edit).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Dr Updated')).toBeInTheDocument();
    expect(server.calls.some(call => call.method === 'PATCH' && call.url.endsWith('/api/faculty/profiles/7') && (call.body as any).name === 'Dr Updated')).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate faculty member?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(profile.is_active).toBe(false));
    await userEvent.click(screen.getByLabelText('Show inactive'));
    expect(await screen.findByText('Inactive')).toBeInTheDocument();
  });

  it('edits and deactivates a designation and edits a workload limit', async () => {
    let designation: any = { id: 2, code: 'ASST', name: 'Assistant Professor', is_active: true };
    let rule: any = { id: 6, designation_id: 2, max_weekly_hours: 18, tolerance_hours: 2, status: 'VERIFIED' };
    const server = serve([ME(['faculty.manage', 'academic.write']),
      EMPTY('/api/academic/departments'),
      { method: 'GET', path: '/api/faculty/designations', reply: () => ({ data: [designation] }) },
      EMPTY('/api/faculty/profiles'), EMPTY('/api/academic/terms'), EMPTY('/api/faculty/duty-types'),
      { method: 'GET', path: '/api/academic/years', reply: () => ({ data: [{ id: 2026, label: '2026-27' }] }) },
      { method: 'GET', path: /\/api\/faculty\/workload-rules\?year_id=2026$/, reply: () => ({ data: [rule] }) },
      { method: 'PATCH', path: '/api/faculty/designations/2', reply: body => { designation = { ...designation, ...(body as object) }; return { data: designation }; } },
      { method: 'PATCH', path: '/api/faculty/workload-rules/6', reply: body => { rule = { ...rule, ...(body as object) }; return { data: rule }; } },
    ]);
    show(<FacultySetup />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Designations and limits' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const edit = await screen.findByRole('form', { name: 'Edit Assistant Professor' });
    await userEvent.clear(within(edit).getByRole('textbox', { name: /Name/ }));
    await userEvent.type(within(edit).getByRole('textbox', { name: /Name/ }), 'Assistant Professor II');
    await userEvent.click(within(edit).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Assistant Professor II')).toBeInTheDocument();
    expect(server.calls.some(call => call.method === 'PATCH' && call.url.endsWith('/api/faculty/designations/2'))).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate designation?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await userEvent.click(screen.getByLabelText('Show inactive'));
    expect(await screen.findByText('Inactive')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText('Academic year'), '2026');
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Edit' }).length).toBeGreaterThan(0));
    const ruleEdit = screen.getAllByRole('button', { name: 'Edit' }).at(-1)!;
    await userEvent.click(ruleEdit);
    const ruleForm = await screen.findByRole('form', { name: 'Edit weekly limit' });
    expect(within(ruleForm).getByLabelText('Hours a week')).toHaveValue(18);
    await userEvent.clear(within(ruleForm).getByLabelText('Hours a week'));
    await userEvent.type(within(ruleForm).getByLabelText('Hours a week'), '19');
    await userEvent.click(within(ruleForm).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(rule.max_weekly_hours).toBe(19));
    expect(server.calls.some(call => call.method === 'PATCH' && call.url.endsWith('/api/faculty/workload-rules/6') && (call.body as any).max_weekly_hours === 19)).toBe(true);
  });
});

describe('users', () => {
  it('edits a user name and role, confirms disable, and enables the account again', async () => {
    let user: any = { id: 17, username: 'coord.cs', display_name: 'CS Coordinator', role: 'COORDINATOR',
      department_id: 1, is_active: true, must_change_password: false };
    const server = serve([ME(['users.manage', 'roles.manage']),
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS' }] }) },
      { method: 'GET', path: '/api/admin/users', reply: () => ({ data: [user] }) },
      { method: 'GET', path: '/api/admin/faculty-accounts', reply: () => ({ data: [] }) },
      { method: 'PATCH', path: '/api/admin/users/17', reply: body => { user = { ...user, ...(body as object) }; return { data: user }; } },
    ]);
    show(<Users />);
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const edit = await screen.findByRole('form', { name: 'Edit user coord.cs' });
    await userEvent.clear(within(edit).getByLabelText(/Full name/));
    await userEvent.type(within(edit).getByLabelText(/Full name/), 'Updated Coordinator');
    await userEvent.selectOptions(within(edit).getByLabelText(/^Role/), 'ADMIN');
    await userEvent.click(within(edit).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(user.display_name).toBe('Updated Coordinator'));
    expect(user.role).toBe('ADMIN');

    await userEvent.click(screen.getByRole('button', { name: 'Disable' }));
    const dialog = await screen.findByRole('dialog', { name: 'Disable user?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Disable' }));
    await waitFor(() => expect(user.is_active).toBe(false));
    await userEvent.click(screen.getByLabelText('Show inactive'));
    await userEvent.click(screen.getByRole('button', { name: 'Enable' }));
    await waitFor(() => expect(user.is_active).toBe(true));
    expect(server.calls.filter(call => call.method === 'PATCH' && call.url.endsWith('/api/admin/users/17')).length).toBe(3);
  });

  it('shows a new user\u2019s temporary password once, until it is noted', async () => {
    serve([ME(['users.manage', 'roles.manage']), { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS' }] }) },
      { method: 'GET', path: '/api/admin/users', reply: () => ({ data: [] }) },
      { method: 'POST', path: '/api/admin/users', reply: () => ({ status: 201, data: { user: { id: 9, username: 'coord.cs' }, temporaryPassword: 'Tmp9xYz2026' } }) }]);
    show(<Users />);
    const form = await screen.findByRole('form', { name: /add a user/i });
    await userEvent.type(within(form).getByLabelText(/username/i), 'coord.cs');
    await userEvent.type(within(form).getByLabelText(/full name/i), 'CS Coordinator');
    await userEvent.selectOptions(within(form).getByLabelText(/role/i), 'COORDINATOR');
    await userEvent.click(within(form).getByRole('button', { name: /add user/i }));
    expect(await screen.findByText('Tmp9xYz2026')).toBeInTheDocument();
    expect(screen.getByText(/shown once only/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /i have noted it/i }));
    expect(screen.queryByText('Tmp9xYz2026')).toBeNull();
  });

  it('lets Admin provision and securely reset an imported faculty account', async () => {
    let account: any = {
      faculty_id: 14, name: 'Imported Faculty', short_name: 'IF', staff_code: 'F-14',
      email: 'faculty@kletech.ac.in', is_active: true, department_id: 1, department_code: 'CS',
      designation: 'Associate Professor', user_id: null, username: null, account_active: null,
      must_change_password: null, account_status: 'NOT_PROVISIONED',
    };
    const server = serve([ME(['users.manage', 'roles.manage'], 'ADMIN'),
      { method: 'GET', path: '/api/academic/departments', reply: () => ({ data: [{ id: 1, code: 'CS' }] }) },
      { method: 'GET', path: '/api/admin/users', reply: () => ({ data: [] }) },
      { method: 'GET', path: '/api/admin/faculty-accounts', reply: () => ({ data: [account] }) },
      { method: 'POST', path: '/api/admin/faculty-accounts/14/provision', reply: () => {
        account = { ...account, user_id: 19, username: account.email, account_active: true, must_change_password: true, account_status: 'PASSWORD_SETUP_REQUIRED' };
        return { data: { faculty_id: 14, user_id: 19, username: account.email, account_status: account.account_status } };
      } },
      { method: 'POST', path: '/api/admin/faculty-accounts/14/reset-password', reply: () => ({ data: { temporary_password: 'OneTime9Pass' } }) },
    ]);
    show(<Users />);
    await userEvent.click(await screen.findByRole('tab', { name: /faculty accounts/i }));
    expect(await screen.findByText('Not provisioned')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /provision account/i }));
    await waitFor(() => expect(server.calls.some(call => call.url.endsWith('/api/admin/faculty-accounts/14/provision'))).toBe(true));
    await userEvent.click(await screen.findByRole('button', { name: /issue one-time password/i }));
    expect(await screen.findByText('OneTime9Pass')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/choose a new password when they sign in/i);
  });
});

const PLAN_ROW = { audience_id: 1, subject_code: 'CS501', subject_name: 'Compilers', component: 'THEORY', division: 'A', batch: null,
  required_role: 'LECTURER', assigned: [], blockers: ['No lecturer assigned'] };
const ALLOCATION_SCOPE: Route[] = [
  { method: 'GET', path: /\/api\/academic\/term-semesters\?term_id=7/, reply: () => ({ data: [{ id: 2, term_id: 7, semester_id: 3, is_active: true }] }) },
  { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 3, semester_no: 5, scheme_id: 4, is_active: true }] }) },
  { method: 'GET', path: '/api/academic/schemes', reply: () => ({ data: [{ id: 4, program_id: 5, is_active: true }] }) },
  { method: 'GET', path: '/api/academic/programs', reply: () => ({ data: [{ id: 5, dept_id: 1, is_active: true }] }) },
];

describe('allocation', () => {
  it('explains why a teacher who did not choose the subject cannot be assigned by the coordinator', async () => {
    serve([ME(['assignments.manage', 'assignments.finalize'], 'COORDINATOR'), TERMS, ...ALLOCATION_SCOPE,
      { method: 'GET', path: /\/plan$/, reply: () => ({ data: [PLAN_ROW] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [{ id: 4, name: 'Teacher One', is_active: true }] }) },
      { method: 'POST', path: '/api/allocation/assignments', reply: () => ({ status: 422, error: { code: 'NO_APPROVED_ELIGIBILITY', message: 'This faculty member is not approved for CS501: Subject information form not submitted (pending)' } }) }]);
    show(<Allocation />);
    await userEvent.click(await screen.findByRole('tab', { name: /adjust and finalize/i }));
    await userEvent.selectOptions(await screen.findByLabelText(/teacher for CS501/i), '4');
    await userEvent.click(screen.getByRole('button', { name: /^assign$/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not approved for CS501.*Only the coordinator/i);
  });

  it('lists the classes still without a teacher when the allocation cannot be made final', async () => {
    serve([ME(['assignments.manage', 'assignments.finalize'], 'COORDINATOR'), TERMS, ...ALLOCATION_SCOPE,
      { method: 'GET', path: /\/plan$/, reply: () => ({ data: [PLAN_ROW] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [] }) },
      { method: 'POST', path: /finalize/, reply: () => ({ status: 409, error: { code: 'UNFILLED', message: '1 audience(s) still have no teacher', details: { open: ['CS501 A'] } } }) }]);
    show(<Allocation />);
    await userEvent.click(await screen.findByRole('tab', { name: /adjust and finalize/i }));
    await userEvent.click(await screen.findByRole('button', { name: /^finalize allocation$/i }));
    // Finalizing asks first; nothing is sent until the coordinator confirms.
    const dialog = await screen.findByRole('dialog', { name: 'Finalize allocation?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Finalize allocation' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/CS501 A/);
  });

  it('reviews and applies an automatic preview as draft assignments', async () => {
    let saved: any = null;
    const result = { status: 'OPTIMAL', optimal: true, nodes_visited: 12, exceptions: [], assignments: [
      { requirement_id: 1, audience_id: 1, semester_id: 3, subject_id: 8, role: 'LECTURER', faculty_id: 4, weekly_hours: 3, status: 'PROPOSED', source: 'PREFERENCE' },
    ] };
    const makePreview = () => ({ id: 21, term_id: 7, department_id: 1, semester_ids: [3], status: 'PREVIEW', optimizer_status: 'OPTIMAL', optimal: true,
      created_at: '2026-08-01T10:00:00Z', result, settings: { search_budget: 100000, override_reason: null } });
    const s = serve([ME(['assignments.manage', 'assignments.finalize'], 'COORDINATOR'), TERMS,
      { method: 'GET', path: /\/plan$/, reply: () => ({ data: [PLAN_ROW] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [{ id: 4, name: 'Teacher One', is_active: true }] }) },
      { method: 'GET', path: /\/api\/academic\/term-semesters\?term_id=7/, reply: () => ({ data: [{ id: 2, term_id: 7, semester_id: 3, is_active: true }] }) },
      { method: 'GET', path: '/api/academic/semesters', reply: () => ({ data: [{ id: 3, semester_no: 5, scheme_id: 4, is_active: true }] }) },
      { method: 'GET', path: '/api/academic/schemes', reply: () => ({ data: [{ id: 4, program_id: 5, is_active: true }] }) },
      { method: 'GET', path: '/api/academic/programs', reply: () => ({ data: [{ id: 5, dept_id: 1, is_active: true }] }) },
      { method: 'GET', path: /\/api\/allocation\/terms\/7\/demand/, reply: () => ({ data: { semester_ids: [3], total_required_hours: 3, assigned_hours: 0, remaining_hours: 3,
        items: [{ audience_id: 1, semester_id: 3, subject_code: 'CS501', subject_name: 'Compilers', component: 'THEORY', division: 'A', batch: null, required_role: 'LECTURER', required_weekly_hours: 3, assigned_hours: 0, remaining_hours: 3, assignments: [], ready: true, warnings: [] }], issues: [], warnings: [] } }) },
      { method: 'GET', path: /\/api\/allocation\/terms\/7\/readiness/, reply: () => ({ data: { semester_ids: [3], total_required_hours: 3, assigned_hours: 0, remaining_hours: 3, items: [], issues: [], warnings: [], allocation_complete: false, finalized: false, ready: false, blockers: ['One class needs a teacher'] } }) },
      { method: 'GET', path: /\/api\/allocation\/terms\/7\/previews$/, reply: () => ({ data: saved ? [saved] : [] }) },
      { method: 'POST', path: /\/api\/allocation\/terms\/7\/previews$/, reply: () => { saved = makePreview(); return { data: saved }; } },
      { method: 'GET', path: /\/api\/allocation\/previews\/21$/, reply: () => ({ data: saved ?? makePreview() }) },
      { method: 'GET', path: /\/api\/allocation\/previews\/21\/validation$/, reply: () => ({ data: { current: true, optimizer_status: 'OPTIMAL', optimal: true, exceptions: [], apply_requires_accept_suboptimal: false } }) },
      { method: 'POST', path: /\/api\/allocation\/previews\/21\/apply$/, reply: () => ({ data: { preview_id: 21, status: 'APPLIED', assignment_ids: [55], optimizer_status: 'OPTIMAL', optimal: true } }) },
    ]);
    show(<Allocation />);
    await userEvent.click(await screen.findByRole('tab', { name: /suggested allocation/i }));
    await userEvent.click(await screen.findByLabelText(/regenerate selected requirements only/i));
    await userEvent.click(await screen.findByLabelText(/regenerate CS501 A/i));
    await userEvent.click(await screen.findByRole('button', { name: /generate preview/i }));
    expect(await screen.findByText(/preview generated/i)).toBeInTheDocument();
    expect(await screen.findByText('Teacher One')).toBeInTheDocument();
    const apply = await screen.findByRole('button', { name: /apply as draft assignments/i });
    expect(apply).toBeEnabled();
    expect(s.calls.some(c => c.method === 'POST' && c.url.endsWith('/previews') && JSON.stringify((c.body as any).audience_ids) === '[1]')).toBe(true);
    await userEvent.click(apply);
    await waitFor(() => expect(s.calls.some(c => c.method === 'POST' && c.url.endsWith('/apply') && (c.body as any).replace_drafts === false)).toBe(true));
    expect(await screen.findByText(/saved as drafts/i)).toBeInTheDocument();
  });

  it('requires a reason when locking a draft assignment', async () => {
    const s = serve([ME(['assignments.manage'], 'COORDINATOR'), TERMS, ...ALLOCATION_SCOPE,
      { method: 'GET', path: /\/plan$/, reply: () => ({ data: [{ ...PLAN_ROW, assigned: [{ assignment_id: 12, faculty: 'Teacher One', role: 'LECTURER', status: 'DRAFT', source: 'PREFERENCE', weekly_hours: 3, is_locked: false }] }] }) },
      { method: 'GET', path: '/api/faculty/profiles', reply: () => ({ data: [{ id: 4, name: 'Teacher One', is_active: true }] }) },
      { method: 'POST', path: /\/assignments\/12\/lock$/, reply: () => ({ data: { id: 12, is_locked: true } }) },
    ]);
    show(<Allocation />);
    await userEvent.click(await screen.findByRole('tab', { name: /adjust and finalize/i }));
    await userEvent.click(await screen.findByRole('button', { name: /^lock$/i }));
    const submit = await screen.findByRole('button', { name: /lock assignment/i });
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/lock change reason/i), 'Protect this allocation');
    expect(submit).toBeEnabled();
    await userEvent.click(submit);
    await waitFor(() => expect(s.calls.some(c => c.method === 'POST' && c.url.endsWith('/lock') && (c.body as any).locked === true && (c.body as any).reason === 'Protect this allocation')).toBe(true));
  });
});

describe('faculty subject eligibility review', () => {
  const overview = {
    department_id: 1, form_period: { status: 'OPEN' },
    counts: { faculty: 2, not_submitted: 1, pending_review: 1, returned: 0, reviewed: 0, with_approved_eligibility: 0, subjects_without_approved_faculty: 1 },
    faculty: [
      { faculty_id: 4, name: 'Teacher One', staff_code: null, is_active: true, has_login: true, form_state: 'SUBMITTED', revision: 1, submitted_at: '2026-07-02', feedback: null,
        current: [{ subject_id: 9, semester_id: 2, semester_no: 5, course_code: 'CS501', course_name: 'Compilers', status: 'PENDING', preferred: true }],
        future: [{ subject_id: 10, semester_id: 2, semester_no: 5, course_code: 'CS502', course_name: 'Networks', approved_as_current: false }],
        approved_count: 0, pending_count: 1 },
      { faculty_id: 5, name: 'Teacher Two', staff_code: null, is_active: true, has_login: true, form_state: 'NOT_SUBMITTED', revision: null, submitted_at: null, feedback: null,
        current: [], future: [], approved_count: 0, pending_count: 0 },
    ],
    subjects: [{ subject_id: 9, semester_id: 2, semester_no: 5, course_code: 'CS501', course_name: 'Compilers', approved_faculty: [], approved_count: 0, pending_count: 1, status: 'PENDING_ONLY' },
      { subject_id: 10, semester_id: 2, semester_no: 5, course_code: 'CS502', course_name: 'Networks', approved_faculty: [], approved_count: 0, pending_count: 0, status: 'NONE' }],
  };
  it('shows pending faculty, separates future interests, and needs reasons to return or remove', async () => {
    const s = serve([ME(['preferences.review'], 'COORDINATOR'), TERMS,
      { method: 'GET', path: /\/eligibility$/, reply: () => ({ data: overview }) },
      { method: 'POST', path: /\/eligibility\/decisions$/, reply: () => ({ data: { form_status: 'ACCEPTED' } }) },
      { method: 'GET', path: /rules/, reply: () => ({ data: { max_faculty_per_subject: 3, set: false } }) }]);
    show(<PreferenceReview />);
    expect(await screen.findByText('Teacher One')).toBeInTheDocument();
    expect(screen.getAllByText('Not submitted').length).toBeGreaterThan(0);
    expect(screen.getByText('No approved teacher')).toBeInTheDocument();
    const back = screen.getByRole('button', { name: /^return for correction$/i });
    expect(back).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/feedback for teacher one/i), 'Choose a lab subject');
    expect(back).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Approve as current' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(s.calls.some(c => c.method === 'POST' && c.url.endsWith('/eligibility/decisions') &&
      JSON.stringify((c.body as any).decisions) === JSON.stringify([{ subject_id: 9, semester_id: 2, decision: 'APPROVE', remarks: null }]))).toBe(true));
  });
});

describe('comparing versions', () => {
  it('lists what moved, was added and was removed', async () => {
    serve([ME(['timetable.generate', 'timetable.view_drafts'], 'COORDINATOR'), TERMS,
      EMPTY('/api/curriculum/subjects'), EMPTY('/api/rooms/rooms'), EMPTY('/api/faculty/profiles'), EMPTY('/api/academic/sections'), EMPTY('/api/academic/batches'),
      EMPTY('/api/academic/semesters'), EMPTY('/api/academic/schemes'), EMPTY('/api/academic/programs'), EMPTY('/api/academic/departments'), EMPTY('/api/academic/years'),
      { method: 'GET', path: /\/terms\/7\/versions$/, reply: () => ({ data: [
        { id: 1, version_no: 1, status: 'DRAFT', placed_count: 7, unplaced_count: 0, quality: {}, budget_reached: false, created_at: '2026-08-01T10:00:00Z' },
        { id: 2, version_no: 2, status: 'DRAFT', placed_count: 6, unplaced_count: 1, quality: {}, budget_reached: false, created_at: '2026-08-02T10:00:00Z' }] }) },
      EMPTY(/\/sessions$/),
      { method: 'GET', path: /\/compare/, reply: () => ({ data: { moved: [{ key: 'k1', subject: 'CS501', from: 'MON 09:00', to: 'TUE 10:00' }], added: [],
        removed: [{ key: 'k2', subject: 'CS502', at: 'WED 11:00' }], unchanged: 5 } }) }]);
    show(<Versions />);
    await userEvent.selectOptions(await screen.findByLabelText(/earlier version/i), '1');
    await userEvent.click(screen.getByRole('button', { name: /^compare$/i }));
    const box = await screen.findByLabelText('Comparison');
    expect(box).toHaveTextContent(/5 classes unchanged · 1 moved · 0 added · 1 removed/);
    expect(box).toHaveTextContent(/CS501: MON 09:00 to TUE 10:00/);
    expect(box).toHaveTextContent(/CS502 at WED 11:00/);
  });
});

describe('rooms', () => {
  it('edits a room, confirms deactivation, keeps it visible when requested, and names blockers to deletion', async () => {
    let room: any = { id: 1, room_code: 'MB204', room_name: 'Block B', room_type_id: 1, capacity: 60, batch_capacity: null,
      equipment: ['Projector'], location: 'Main', owner_dept_id: null, practical_approved: false, is_active: true };
    const server = serve([ME(['rooms.manage']), EMPTY('/api/academic/departments'), TERMS, EMPTY('/api/academic/sections'),
      { method: 'GET', path: '/api/rooms/room-types', reply: () => ({ data: [{ id: 1, type_code: 'CLASSROOM', type_name: 'Classroom', supports_practical: false, is_active: true }] }) },
      { method: 'GET', path: '/api/rooms/rooms', reply: () => ({ data: [room] }) },
      { method: 'PATCH', path: '/api/rooms/rooms/1', reply: body => { room = { ...room, ...(body as object) }; return { data: room }; } },
      { method: 'DELETE', path: '/api/rooms/rooms/1', reply: () => ({ status: 409, error: { code: 'IN_USE', message: 'Cannot delete MB205; used by timetable sessions (2). Deactivate it instead.' } }) },
    ]);
    show(<RoomsSetup />);
    const row = (await screen.findByText('MB204')).closest('tr')!;
    await userEvent.click(within(row).getByRole('button', { name: 'Edit' }));
    const edit = await screen.findByRole('form', { name: 'Edit room MB204' });
    expect(within(edit).getByRole('textbox', { name: /Room code/ })).toHaveValue('MB204');
    await userEvent.clear(within(edit).getByRole('textbox', { name: /Room code/ }));
    await userEvent.type(within(edit).getByRole('textbox', { name: /Room code/ }), 'MB205');
    await userEvent.click(within(edit).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('MB205')).toBeInTheDocument();
    expect(server.calls.some(call => call.method === 'PATCH' && call.url === '/api/rooms/rooms/1' &&
      (call.body as any).room_code === 'MB205' && (call.body as any).equipment[0] === 'Projector')).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    const confirmDeactivate = await screen.findByRole('dialog', { name: 'Deactivate room?' });
    await userEvent.click(within(confirmDeactivate).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(room.is_active).toBe(false));
    await userEvent.click(screen.getByLabelText('Show inactive'));
    expect(await screen.findAllByText('Inactive')).not.toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const confirmDelete = await screen.findByRole('dialog', { name: 'Delete room?' });
    await userEvent.click(within(confirmDelete).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/MB205.*timetable sessions/);
  });

  it('edits room types and deactivates them with a confirmation', async () => {
    let type: any = { id: 1, type_code: 'CLASSROOM', type_name: 'Classroom', supports_practical: false, is_active: true };
    serve([ME(['rooms.manage']), EMPTY('/api/academic/departments'), TERMS, EMPTY('/api/academic/sections'), EMPTY('/api/rooms/rooms'),
      { method: 'GET', path: '/api/rooms/room-types', reply: () => ({ data: [type] }) },
      { method: 'PATCH', path: '/api/rooms/room-types/1', reply: body => { type = { ...type, ...(body as object) }; return { data: type }; } },
    ]);
    show(<RoomsSetup />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Room types' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const edit = await screen.findByRole('form', { name: 'Edit room type Classroom' });
    await userEvent.clear(within(edit).getByRole('textbox', { name: /Name/ }));
    await userEvent.type(within(edit).getByRole('textbox', { name: /Name/ }), 'Lecture classroom');
    await userEvent.click(within(edit).getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Lecture classroom')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    const dialog = await screen.findByRole('dialog', { name: 'Deactivate room type?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(type.is_active).toBe(false));
    await userEvent.click(screen.getByLabelText('Show inactive'));
    expect(await screen.findAllByText('Inactive')).not.toHaveLength(0);
  });

  it('edits a dated home-room assignment through PATCH', async () => {
    let assignment: any = { id: 9, section_id: 3, room_id: 1, purpose: 'HOME_ROOM', effective_from: '2026-07-01', effective_to: null, reason: null };
    const server = serve([ME(['rooms.manage']), EMPTY('/api/academic/departments'), TERMS,
      { method: 'GET', path: '/api/academic/sections', reply: () => ({ data: [{ id: 3, term_id: 7, semester_id: 4, section_name: 'A' }] }) },
      { method: 'GET', path: '/api/rooms/room-types', reply: () => ({ data: [{ id: 1, type_code: 'CLASSROOM', type_name: 'Classroom', supports_practical: false, is_active: true }] }) },
      { method: 'GET', path: '/api/rooms/rooms', reply: () => ({ data: [{ id: 1, room_code: 'MB204', room_type_id: 1, is_active: true }] }) },
      { method: 'GET', path: '/api/rooms/division-rooms?section_id=3', reply: () => ({ data: [assignment] }) },
      { method: 'PATCH', path: '/api/rooms/division-rooms/9', reply: body => { assignment = { ...assignment, ...(body as object) }; return { data: assignment }; } },
    ]);
    show(<RoomsSetup />);
    await userEvent.click(await screen.findByRole('tab', { name: 'Division rooms' }));
    await userEvent.selectOptions(await screen.findByLabelText('Division'), '3');
    await userEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const edit = await screen.findByRole('form', { name: 'Edit division room' });
    expect(within(edit).getByLabelText('From')).toHaveValue('2026-07-01');
    await userEvent.clear(within(edit).getByLabelText('From'));
    await userEvent.type(within(edit).getByLabelText('From'), '2026-08-01');
    await userEvent.click(within(edit).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(assignment.effective_from).toBe('2026-08-01'));
    expect(server.calls.some(call => call.method === 'PATCH' && call.url === '/api/rooms/division-rooms/9' &&
      (call.body as any).effective_from === '2026-08-01')).toBe(true);
  });

  it('offers practical approval only for room types that host practicals', async () => {
    serve([ME(['rooms.manage']), EMPTY('/api/academic/departments'), TERMS, EMPTY('/api/academic/sections'),
      { method: 'GET', path: '/api/rooms/room-types', reply: () => ({ data: [{ id: 1, type_code: 'CLASSROOM', type_name: 'Classroom', supports_practical: false }, { id: 2, type_code: 'LAB', type_name: 'Laboratory', supports_practical: true }] }) },
      { method: 'GET', path: '/api/rooms/rooms', reply: () => ({ data: [
        { id: 1, room_code: 'MB204', room_type_id: 1, capacity: null, batch_capacity: null, owner_dept_id: null, practical_approved: false, is_active: true },
        { id: 2, room_code: 'LAB 1', room_type_id: 2, capacity: 64, batch_capacity: 2, owner_dept_id: null, practical_approved: false, is_active: true }] }) }]);
    show(<RoomsSetup />);
    const lab = (await screen.findByText('LAB 1')).closest('tr')!;
    const classroom = screen.getByText('MB204').closest('tr')!;
    expect(within(lab).getByRole('button', { name: /approve/i })).toBeInTheDocument();
    expect(within(classroom).getByText(/not a lab/i)).toBeInTheDocument();
    expect(within(classroom).getByText(/not given/i)).toBeInTheDocument();
  });
});

describe('small screens', () => {
  it('folds the menu behind a button and closes it after choosing a page', async () => {
    serve([ME(['academic.write', 'rooms.manage']), EMPTY('/api/notifications')]);
    show(<Layout />);
    const toggle = await screen.findByRole('button', { name: /menu/i });
    const nav = screen.getByRole('navigation', { name: /main menu/i });
    expect(nav).not.toHaveClass('open');
    await userEvent.click(toggle);
    expect(nav).toHaveClass('open');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(within(nav).getByRole('link', { name: /rooms/i }));
    expect(nav).not.toHaveClass('open');
  });
});
