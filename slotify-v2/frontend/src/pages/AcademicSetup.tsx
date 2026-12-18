import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useOptionalAcademicContext } from '../components/AcademicContext';
import { ActiveLabel, EmptyState, Notice, Msg, QuickForm, Table, Tabs, Picker, useConfirm, useInactiveFilter, useList, optionsOf } from '../components/kit';
import { messageOf } from '../components/Session';

interface Dept { id: number; code: string; name: string; is_active: boolean }
interface Year { id: number; label: string; start_date: string; end_date: string; is_active: boolean }
interface Term { id: number; year_id: number; parity: string; start_date: string; end_date: string; is_active: boolean }
interface Program { id: number; dept_id: number; program_code: string; program_name: string; max_semesters: number | null; is_active: boolean }
interface Scheme { id: number; program_id: number; scheme_code: string; effective_from: string; effective_to: string | null; notation: string | null; is_active: boolean }
interface Semester { id: number; scheme_id: number; semester_no: number; parity: string | null; is_active: boolean }
interface Link { id: number; term_id: number; semester_id: number; planned_division_count: number | null; is_active: boolean }
interface Section { id: number; term_id: number; semester_id: number; section_name: string; strength: number | null; is_active: boolean }
interface UnavailableWindow { day_name: string; start: string; end: string; label: string; kind: 'BREAK' | 'LUNCH' }
interface Policy { day_start: string; latest_end: string; period_minutes: number; working_days: string[]; unavailable_windows: UnavailableWindow[];
  morning_break_start: string | null; lunch_start: string | null }
const MORNING_BREAK_MIN = 30;
const LUNCH_MIN = 60;
const SATURDAY_SPAN_MIN = 270;
/** Display-only: the server calculates and enforces these; the screen just shows them as the admin types. */
const addMinutes = (hhmm: string, minutes: number) => { const [h, m] = hhmm.split(':').map(Number); const t = h * 60 + m + minutes; return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`; };
const hhmmOf = (value: string) => value.slice(0, 5);
interface Slot { day_name: string; start_time: string; end_time: string; slot_type: string; label?: string | null }

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const CURRENT_SEMESTER_NUMBERS = [3, 4, 5, 6, 7, 8];
const termLabel = (t: Term) => `${t.parity} ${t.start_date} to ${t.end_date}`;

export default function AcademicSetup() {
  const depts = useList<Dept>('/api/academic/departments');
  const years = useList<Year>('/api/academic/years');
  const terms = useList<Term>('/api/academic/terms');
  const programs = useList<Program>('/api/academic/programs');
  const schemes = useList<Scheme>('/api/academic/schemes');
  const semesters = useList<Semester>('/api/academic/semesters');
  const visibleSemesters = semesters.rows.filter(s => CURRENT_SEMESTER_NUMBERS.includes(s.semester_no));
  const links = useList<Link>('/api/academic/term-semesters');
  const sections = useList<Section>('/api/academic/sections');
  const [msg, setMsg] = useState<Msg | null>(null);
  const [editingDept, setEditingDept] = useState<Dept | null>(null);
  const [editingYear, setEditingYear] = useState<Year | null>(null);
  const [editingTerm, setEditingTerm] = useState<Term | null>(null);
  const [editingProgram, setEditingProgram] = useState<Program | null>(null);
  const [editingScheme, setEditingScheme] = useState<Scheme | null>(null);
  const [editingSemester, setEditingSemester] = useState<Semester | null>(null);
  const [editingLink, setEditingLink] = useState<Link | null>(null);
  const [editingSection, setEditingSection] = useState<Section | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const deptFilter = useInactiveFilter(depts.rows);
  const yearFilter = useInactiveFilter(years.rows);
  const termFilter = useInactiveFilter(terms.rows);
  const programFilter = useInactiveFilter(programs.rows);
  const schemeFilter = useInactiveFilter(schemes.rows);
  const semesterFilter = useInactiveFilter(visibleSemesters);
  const linkFilter = useInactiveFilter(links.rows);
  const sectionFilter = useInactiveFilter(sections.rows);
  const [configureTermId, setConfigureTermId] = useState<number | null>(null);
  useEffect(() => {
    if (configureTermId == null && terms.rows.some(t => t.is_active !== false)) setConfigureTermId(terms.rows.find(t => t.is_active !== false)!.id);
  }, [configureTermId, terms.rows]);

  const schemeOf = (id: number) => schemes.rows.find(s => s.id === id);
  const programOf = (id: number) => programs.rows.find(p => p.id === id);
  const semesterLabel = (s: Semester) => `Semester ${s.semester_no} · ${schemeOf(s.scheme_id)?.scheme_code ?? ''} · ${programOf(schemeOf(s.scheme_id)?.program_id ?? 0)?.program_code ?? ''}`;
  const semLabelById = (id: number) => { const s = semesters.rows.find(x => x.id === id); return s ? semesterLabel(s) : String(id); };
  const sectionLabel = (s: Section) => `Division ${s.section_name} · ${semLabelById(s.semester_id)}`;
  const toggle = async (path: string, name: string, active: boolean, reload: () => Promise<void>) => {
    if (active && !(await confirm({ title: 'Deactivate record?', body: `Deactivate ${name}? It will remain visible but will no longer be offered for new academic setup.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api.patch(path, { is_active: !active }); await reload(); setMsg({ kind: 'ok', text: `${name} ${active ? 'deactivated' : 'activated'}.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  return (
    <>
      <div className="card academic-intro"><h2>Academic setup</h2><p className="note">Configure academic years, terms, departments and teaching structures in sequence.</p></div>
      <Notice msg={msg} />
      {confirmDialog}
      <Tabs tabs={[
        { key: 'dept', label: 'Departments', body: () => (
          <>
            {editingDept ? <QuickForm key={`edit-dept-${editingDept.id}`} title={`Edit department ${editingDept.code}`} submitLabel="Save changes" fields={[
              { name: 'code', label: 'Code', type: 'text', required: true }, { name: 'name', label: 'Name', type: 'text', required: true },
            ]} initialValues={{ ...editingDept }} onCancel={() => setEditingDept(null)} onSubmit={async b => {
              await api.patch(`/api/academic/departments/${editingDept.id}`, b); await depts.reload(); setEditingDept(null);
              return `Department ${String(b.code)} updated.`;
            }} />
              : <QuickForm key="add-department" title="Add a department" submitLabel="Add" fields={[
                { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'CS' },
                { name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'Computer Science and Engineering' },
              ]} onSubmit={async b => { await api.post('/api/academic/departments', b); await depts.reload(); return 'Department added.'; }} />}
            <div className="card">{deptFilter.control}<Table rows={deptFilter.visibleRows} keyOf={r => r.id} empty="No departments yet." columns={[
              { label: 'Code', render: r => <>{r.code}{!r.is_active && <div><ActiveLabel isActive={false} /></div>}</> }, { label: 'Name', render: r => r.name },
              { label: 'Status', render: r => <ActiveLabel isActive={r.is_active} /> },
              { label: 'Actions', render: r => <span className="row-actions">
                <button className="btn ghost small" type="button" onClick={() => setEditingDept(r)}>Edit</button>
                <button className="btn ghost small" type="button" onClick={() => void toggle(`/api/academic/departments/${r.id}`, `Department ${r.code}`, r.is_active, depts.reload)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
              </span> },
            ]} /></div>
          </>
        ) },
        { key: 'years', label: 'Years and terms', body: () => (
          <>
            {editingYear ? <QuickForm key={`edit-year-${editingYear.id}`} title={`Edit academic year ${editingYear.label}`} submitLabel="Save changes" fields={[
              { name: 'label', label: 'Label', type: 'text', required: true }, { name: 'start_date', label: 'Starts', type: 'date', required: true },
              { name: 'end_date', label: 'Ends', type: 'date', required: true },
            ]} initialValues={{ ...editingYear }} onCancel={() => setEditingYear(null)} onSubmit={async b => {
              await api.patch(`/api/academic/years/${editingYear.id}`, b); await years.reload(); setEditingYear(null);
              return `Academic year ${String(b.label)} updated.`;
            }} />
              : <QuickForm key="add-year" title="Add an academic year" submitLabel="Add year" fields={[
                { name: 'label', label: 'Label', type: 'text', required: true, placeholder: '2026-27' },
                { name: 'start_date', label: 'Starts', type: 'date', required: true },
                { name: 'end_date', label: 'Ends', type: 'date', required: true },
              ]} onSubmit={async b => { await api.post('/api/academic/years', b); await years.reload(); return 'Year added.'; }} />}
            <div className="card">{yearFilter.control}<Table rows={yearFilter.visibleRows} keyOf={r => r.id} empty="No academic years yet." columns={[
              { label: 'Year', render: r => <>{r.label}{r.is_active === false && <div><ActiveLabel isActive={false} /></div>}</> },
              { label: 'Starts', render: r => r.start_date }, { label: 'Ends', render: r => r.end_date },
              { label: 'Status', render: r => <ActiveLabel isActive={r.is_active !== false} /> },
              { label: 'Actions', render: r => <span className="row-actions">
                <button className="btn ghost small" type="button" onClick={() => setEditingYear(r)}>Edit</button>
                <button className="btn ghost small" type="button" onClick={() => void toggle(`/api/academic/years/${r.id}`, `Academic year ${r.label}`, r.is_active !== false, years.reload)}>{r.is_active !== false ? 'Deactivate' : 'Activate'}</button>
              </span> },
            ]} /></div>
            {editingTerm ? <QuickForm key={`edit-term-${editingTerm.id}`} title={`Edit ${editingTerm.parity} term`} submitLabel="Save changes" fields={[
              { name: 'year_id', label: 'Year', type: 'select', required: true, options: optionsOf(years.rows.filter(y => y.is_active !== false || y.id === editingTerm.year_id), y => y.id, y => `${y.label}${y.is_active === false ? ' (Inactive)' : ''}`) },
              { name: 'parity', label: 'Odd or even', type: 'select', required: true, options: [{ value: 'ODD', label: 'Odd' }, { value: 'EVEN', label: 'Even' }] },
              { name: 'start_date', label: 'Starts', type: 'date', required: true }, { name: 'end_date', label: 'Ends', type: 'date', required: true },
            ]} initialValues={{ ...editingTerm }} onCancel={() => setEditingTerm(null)} onSubmit={async b => {
              await api.patch(`/api/academic/terms/${editingTerm.id}`, b); await terms.reload(); setEditingTerm(null);
              return `${String(b.parity)} term updated.`;
            }} />
              : <QuickForm key="add-term" title="Add a term" submitLabel="Add term" fields={[
                { name: 'year_id', label: 'Year', type: 'select', required: true, options: optionsOf(years.rows.filter(y => y.is_active !== false), y => y.id, y => y.label) },
                { name: 'parity', label: 'Odd or even', type: 'select', required: true, options: [{ value: 'ODD', label: 'Odd' }, { value: 'EVEN', label: 'Even' }] },
                { name: 'start_date', label: 'Starts', type: 'date', required: true },
                { name: 'end_date', label: 'Ends', type: 'date', required: true },
              ]} onSubmit={async b => { await api.post('/api/academic/terms', b); await terms.reload(); return 'Term added.'; }} />}
            <div className="card">{termFilter.control}<Table rows={termFilter.visibleRows} keyOf={r => r.id} empty="No terms yet." columns={[
              { label: 'Year', render: r => years.rows.find(y => y.id === r.year_id)?.label ?? '' },
              { label: 'Term', render: r => <>{r.parity}{r.is_active === false && <div><ActiveLabel isActive={false} /></div>}</> },
              { label: 'Starts', render: r => r.start_date }, { label: 'Ends', render: r => r.end_date },
              { label: 'Status', render: r => <ActiveLabel isActive={r.is_active !== false} /> },
              { label: 'Actions', render: r => <span className="row-actions">
                <button className="btn ghost small" type="button" onClick={() => setEditingTerm(r)}>Edit</button>
                <button className="btn ghost small" type="button" onClick={() => void toggle(`/api/academic/terms/${r.id}`, `${r.parity} term`, r.is_active !== false, terms.reload)}>{r.is_active !== false ? 'Deactivate' : 'Activate'}</button>
              </span> },
            ]} /></div>
          </>
        ) },
        { key: 'programs', label: 'Programmes and semesters', body: () => (
          <>
            {editingProgram ? <QuickForm key={`edit-program-${editingProgram.id}`} title={`Edit programme ${editingProgram.program_code}`} submitLabel="Save changes" fields={[
              { name: 'dept_id', label: 'Department', type: 'select', required: true, options: optionsOf(depts.rows.filter(d => d.is_active || d.id === editingProgram.dept_id), d => d.id, d => `${d.code}${d.is_active ? '' : ' (Inactive)'}`) },
              { name: 'program_code', label: 'Code', type: 'text', required: true }, { name: 'program_name', label: 'Name', type: 'text', required: true },
              { name: 'degree_label', label: 'Degree', type: 'text', nullable: true }, { name: 'course_level', label: 'Course level', type: 'text', nullable: true },
              { name: 'max_semesters', label: 'Largest semester', type: 'number', nullable: true, hint: 'Leave blank for no programme-specific limit.' },
            ]} initialValues={{ ...editingProgram }} onCancel={() => setEditingProgram(null)} onSubmit={async b => {
              await api.patch(`/api/academic/programs/${editingProgram.id}`, b); await programs.reload(); setEditingProgram(null);
              return `Programme ${String(b.program_code)} updated.`;
            }} />
              : <QuickForm key="add-program" title="Add a programme" submitLabel="Add programme" fields={[
                { name: 'dept_id', label: 'Department', type: 'select', required: true, options: optionsOf(depts.rows.filter(d => d.is_active), d => d.id, d => d.code) },
                { name: 'program_code', label: 'Code', type: 'text', required: true, placeholder: 'BE' },
                { name: 'program_name', label: 'Name', type: 'text', required: true, placeholder: 'B.E. Computer Science' },
                { name: 'degree_label', label: 'Degree', type: 'text', nullable: true, placeholder: 'B.E.' },
                { name: 'course_level', label: 'Course level', type: 'text', nullable: true },
                { name: 'max_semesters', label: 'Largest semester', type: 'number', nullable: true, hint: 'Leave blank for no programme-specific limit.' },
              ]} onSubmit={async b => { await api.post('/api/academic/programs', b); await programs.reload(); return `Programme ${String(b.program_code)} added.`; }} />}
            <div className="card">{programFilter.control}<Table rows={programFilter.visibleRows} keyOf={r => r.id} empty="No programmes yet." columns={[
              { label: 'Programme', render: r => <><b>{r.program_code}</b> · {r.program_name}{!r.is_active && <div><ActiveLabel isActive={false} /></div>}</> },
              { label: 'Department', render: r => depts.rows.find(d => d.id === r.dept_id)?.code ?? '' },
              { label: 'Status', render: r => <ActiveLabel isActive={r.is_active} /> },
              { label: 'Actions', render: r => <span className="row-actions">
                <button className="btn ghost small" type="button" onClick={() => setEditingProgram(r)}>Edit</button>
                <button className="btn ghost small" type="button" onClick={() => void toggle(`/api/academic/programs/${r.id}`, `Programme ${r.program_code}`, r.is_active, programs.reload)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
              </span> },
            ]} /></div>
            {editingScheme ? <QuickForm key={`edit-scheme-${editingScheme.id}`} title={`Edit scheme ${editingScheme.scheme_code}`} submitLabel="Save changes" fields={[
              { name: 'program_id', label: 'Programme', type: 'select', required: true, options: optionsOf(programs.rows.filter(p => p.is_active || p.id === editingScheme.program_id), p => p.id, p => `${p.program_code} · ${p.program_name}${p.is_active ? '' : ' (Inactive)'}`) },
              { name: 'scheme_code', label: 'Scheme', type: 'text', required: true }, { name: 'effective_from', label: 'In force from', type: 'date', required: true },
              { name: 'effective_to', label: 'Until', type: 'date', nullable: true },
              { name: 'notation', label: 'Printed L-T-P figures are', type: 'select', nullable: true, options: [{ value: 'CREDIT_UNITS', label: 'Credit units' }, { value: 'HOURS', label: 'Hours per week' }] },
            ]} initialValues={{ ...editingScheme }} onCancel={() => setEditingScheme(null)} onSubmit={async b => {
              await api.patch(`/api/academic/schemes/${editingScheme.id}`, b); await schemes.reload(); setEditingScheme(null);
              return `Scheme ${String(b.scheme_code)} updated.`;
            }} />
              : <QuickForm key="add-scheme" title="Add a curriculum scheme" submitLabel="Add scheme" fields={[
                { name: 'program_id', label: 'Programme', type: 'select', required: true, options: optionsOf(programs.rows.filter(p => p.is_active), p => p.id, p => `${p.program_code} · ${p.program_name}`) },
                { name: 'scheme_code', label: 'Scheme', type: 'text', required: true, placeholder: '2024-28' },
                { name: 'effective_from', label: 'In force from', type: 'date', required: true },
                { name: 'effective_to', label: 'Until', type: 'date', nullable: true },
                { name: 'notation', label: 'Printed L-T-P figures are', type: 'select', nullable: true, options: [{ value: 'CREDIT_UNITS', label: 'Credit units' }, { value: 'HOURS', label: 'Hours per week' }] },
              ]} onSubmit={async b => { await api.post('/api/academic/schemes', b); await schemes.reload(); return `Scheme ${String(b.scheme_code)} added.`; }} />}
            <div className="card">{schemeFilter.control}<Table rows={schemeFilter.visibleRows} keyOf={r => r.id} empty="No curriculum schemes yet." columns={[
              { label: 'Scheme', render: r => <>{r.scheme_code}{!r.is_active && <div><ActiveLabel isActive={false} /></div>}</> },
              { label: 'Programme', render: r => programs.rows.find(p => p.id === r.program_id)?.program_code ?? '' },
              { label: 'In force', render: r => `${r.effective_from} – ${r.effective_to ?? 'open'}` },
              { label: 'Notation', render: r => r.notation ?? 'not set' }, { label: 'Status', render: r => <ActiveLabel isActive={r.is_active} /> },
              { label: 'Actions', render: r => <span className="row-actions">
                <button className="btn ghost small" type="button" onClick={() => setEditingScheme(r)}>Edit</button>
                <button className="btn ghost small" type="button" onClick={() => void toggle(`/api/academic/schemes/${r.id}`, `Scheme ${r.scheme_code}`, r.is_active, schemes.reload)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
              </span> },
            ]} /></div>
            {editingSemester ? <QuickForm key={`edit-semester-${editingSemester.id}`} title={`Edit semester ${editingSemester.semester_no}`} submitLabel="Save changes" fields={[
              { name: 'scheme_id', label: 'Scheme', type: 'select', required: true, options: optionsOf(schemes.rows.filter(s => s.is_active || s.id === editingSemester.scheme_id), s => s.id, s => `${s.scheme_code}${s.is_active ? '' : ' (Inactive)'}`) },
              { name: 'semester_no', label: 'Semester number', type: 'number', required: true },
              { name: 'parity', label: 'Odd or even', type: 'select', nullable: true, options: [{ value: 'ODD', label: 'Odd' }, { value: 'EVEN', label: 'Even' }] },
            ]} initialValues={{ ...editingSemester }} onCancel={() => setEditingSemester(null)} onSubmit={async b => {
              await api.patch(`/api/academic/semesters/${editingSemester.id}`, b); await semesters.reload(); setEditingSemester(null);
              return `Semester ${String(b.semester_no)} updated.`;
            }} />
              : <QuickForm key="add-semester" title="Add a semester to a scheme" submitLabel="Add semester" fields={[
                { name: 'scheme_id', label: 'Scheme', type: 'select', required: true, options: optionsOf(schemes.rows.filter(s => s.is_active), s => s.id, s => `${s.scheme_code} · ${programOf(s.program_id)?.program_code ?? ''}`) },
                { name: 'semester_no', label: 'Semester number', type: 'number', required: true, placeholder: '5', hint: 'Supported semesters: 3 through 8.' },
                { name: 'parity', label: 'Odd or even', type: 'select', nullable: true, options: [{ value: 'ODD', label: 'Odd' }, { value: 'EVEN', label: 'Even' }] },
              ]} onSubmit={async b => { await api.post('/api/academic/semesters', b); await semesters.reload(); return `Semester ${String(b.semester_no)} added.`; }} />}
            <div className="card">{semesterFilter.control}<Table rows={semesterFilter.visibleRows} keyOf={r => r.id} empty="No semesters yet." columns={[
              { label: 'Semester', render: r => <>{semesterLabel(r)}{!r.is_active && <div><ActiveLabel isActive={false} /></div>}</> }, { label: 'Parity', render: r => r.parity ?? '—' },
              { label: 'Scheme notation', render: r => schemeOf(r.scheme_id)?.notation ?? 'not set' }, { label: 'Status', render: r => <ActiveLabel isActive={r.is_active} /> },
              { label: 'Actions', render: r => <span className="row-actions">
                <button className="btn ghost small" type="button" onClick={() => setEditingSemester(r)}>Edit</button>
                <button className="btn ghost small" type="button" onClick={() => void toggle(`/api/academic/semesters/${r.id}`, `Semester ${r.semester_no}`, r.is_active, semesters.reload)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
              </span> },
            ]} /></div>
          </>
        ) },
        { key: 'links', label: 'Semesters in a term', body: () => (
          <>
            <div className="card">
              <h2>Automatic semester selection</h2>
              <p className="note">Odd terms include Semesters 3, 5 and 7; even terms include Semesters 4, 6 and 8. Active curriculum schemes in effect for the term are linked automatically.</p>
              <div className="row">
                <label><span>Academic term</span><select required value={configureTermId ?? ''} onChange={e => setConfigureTermId(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">Select term</option>{terms.rows.filter(t => t.is_active !== false).map(t => <option key={t.id} value={t.id}>{termLabel(t)}</option>)}
                </select></label>
                <button className="btn" type="button" disabled={configureTermId == null} onClick={() => {
                  if (configureTermId == null) return;
                  void api.post<Link[]>(`/api/academic/terms/${configureTermId}/configure-semesters`, {})
                    .then(async configured => { await links.reload(); setMsg({ kind: 'ok', text: `Automatically included ${configured.length} applicable semester(s) in this term.` }); })
                    .catch(e => setMsg({ kind: 'error', text: messageOf(e) }));
                }}>Configure semesters automatically</button>
              </div>
              {configureTermId != null && <p role="status">Selected semesters: {links.rows
                .filter(link => link.term_id === configureTermId && link.is_active)
                .map(link => semLabelById(link.semester_id)).join(', ') || 'None configured yet'}</p>}
            </div>
            {editingLink && <QuickForm key={`edit-link-${editingLink.id}`} title={`Edit ${semLabelById(editingLink.semester_id)} term link`} submitLabel="Save changes" fields={[
              { name: 'planned_division_count', label: 'Planned divisions', type: 'number', nullable: true },
            ]} initialValues={{ ...editingLink }} onCancel={() => setEditingLink(null)} onSubmit={async b => {
              await api.patch(`/api/academic/term-semesters/${editingLink.id}`, b); await links.reload(); setEditingLink(null);
              return `${semLabelById(editingLink.semester_id)} term link updated.`;
            }} />}
            <div className="card">{linkFilter.control}<Table rows={linkFilter.visibleRows} keyOf={r => r.id} empty="No semester runs in any term yet." columns={[
              { label: 'Term', render: r => { const t = terms.rows.find(x => x.id === r.term_id); return t ? termLabel(t) : r.term_id; } },
              { label: 'Semester', render: r => semLabelById(r.semester_id) },
              { label: 'Planned divisions', render: r => r.planned_division_count ?? '—' },
              { label: 'Status', render: r => <ActiveLabel isActive={r.is_active} /> },
              { label: 'Actions', render: r => <span className="row-actions">
                <button className="btn ghost small" type="button" onClick={() => setEditingLink(r)}>Edit</button>
                <button className="btn ghost small" type="button" onClick={() => void toggle(`/api/academic/term-semesters/${r.id}`, `${semLabelById(r.semester_id)} term link`, r.is_active, links.reload)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
              </span> },
            ]} /></div>
          </>
        ) },
        { key: 'divisions', label: 'Divisions', body: () => (
          <>
            {editingSection ? <QuickForm key={`edit-division-${editingSection.id}`} title={`Edit ${sectionLabel(editingSection)}`} submitLabel="Save changes" fields={[
                { name: 'term_id', label: 'Term', type: 'select', required: true, options: optionsOf(terms.rows.filter(t => t.is_active || t.id === editingSection.term_id), t => t.id, t => `${termLabel(t)}${t.is_active ? '' : ' (Inactive)'}`) },
                { name: 'semester_id', label: 'Semester', type: 'select', required: true, options: optionsOf(visibleSemesters.filter(s => s.is_active || s.id === editingSection.semester_id), s => s.id, s => `${semesterLabel(s)}${s.is_active ? '' : ' (Inactive)'}`) },
                { name: 'section_name', label: 'Division', type: 'text', required: true },
                { name: 'strength', label: 'Students', type: 'number', nullable: true },
              ]} initialValues={{ ...editingSection }} onCancel={() => setEditingSection(null)} onSubmit={async b => {
                await api.patch(`/api/academic/sections/${editingSection.id}`, b); await sections.reload(); setEditingSection(null);
                return `${String(b.section_name)} updated.`;
              }} />
              : <QuickForm key="add-division" title="Add a division" submitLabel="Add division" fields={[
                { name: 'term_id', label: 'Term', type: 'select', required: true, options: optionsOf(terms.rows.filter(t => t.is_active), t => t.id, termLabel) },
                { name: 'semester_id', label: 'Semester', type: 'select', required: true, options: optionsOf(visibleSemesters.filter(s => s.is_active), s => s.id, semesterLabel) },
                { name: 'section_name', label: 'Division', type: 'text', required: true, placeholder: 'A' },
                { name: 'strength', label: 'Students', type: 'number', nullable: true },
              ]} onSubmit={async b => { await api.post('/api/academic/sections', b); await sections.reload(); return `${String(b.section_name)} added.`; }} />}
              <div className="card">{sectionFilter.control}<Table rows={sectionFilter.visibleRows} keyOf={r => r.id} empty="No divisions yet." columns={[
                { label: 'Division', render: r => <>{sectionLabel(r)}{!r.is_active && <div><ActiveLabel isActive={false} /></div>}</> },
                { label: 'Students', render: r => r.strength ?? 'not given' }, { label: 'Status', render: r => <ActiveLabel isActive={r.is_active} /> },
                { label: 'Actions', render: r => <span className="row-actions">
                  <button className="btn ghost small" type="button" onClick={() => setEditingSection(r)}>Edit</button>
                  <button className="btn ghost small" type="button" onClick={() => void toggle(`/api/academic/sections/${r.id}`, `Division ${r.section_name}`, r.is_active, sections.reload)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
                </span> },
              ]} /></div>
          </>
        ) },
        { key: 'time', label: 'Time rules', body: () => <TimeRules departments={depts.rows.filter(d => d.is_active)} /> },
      ]} />
    </>
  );
}

const DAY_NAMES: Record<string, string> = { MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday', FRI: 'Friday', SAT: 'Saturday', SUN: 'Sunday' };
const toMin = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const DEFAULT_POLICY: Policy = { day_start: '08:00', latest_end: '17:30', period_minutes: 60, working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], unavailable_windows: [], morning_break_start: null, lunch_start: null };

function TimeRules({ departments }: { departments: Dept[] }) {
  const academicContext = useOptionalAcademicContext();
  const [fallbackDeptId, setFallbackDeptId] = useState<number | null>(departments[0]?.id ?? null);
  const deptId = academicContext
    ? academicContext.value?.context.department_id ?? null
    : fallbackDeptId;
  const department = departments.find(d => d.id === deptId);
  const [policy, setPolicy] = useState<Policy>(DEFAULT_POLICY);
  const [savedJson, setSavedJson] = useState(JSON.stringify(DEFAULT_POLICY));
  const [hasPolicy, setHasPolicy] = useState(false);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [saving, setSaving] = useState(false);
  const [extra, setExtra] = useState({ day_name: '', start: '', end: '', label: '', kind: 'BREAK' as 'BREAK' | 'LUNCH' });

  useEffect(() => {
    if (deptId == null) return;
    setSlots([]);
    setWarnings([]);
    setMsg(null);
    void api.get<Policy | null>(`/api/academic/departments/${deptId}/time-policy`).then(p => {
      setHasPolicy(!!p);
      const next = p ? { ...p, day_start: p.day_start.slice(0, 5), latest_end: p.latest_end.slice(0, 5),
        morning_break_start: p.morning_break_start ? hhmmOf(p.morning_break_start) : null, lunch_start: p.lunch_start ? hhmmOf(p.lunch_start) : null,
        unavailable_windows: (p.unavailable_windows ?? []).map(w => ({ ...w, start: w.start.slice(0, 5), end: w.end.slice(0, 5) })) } : DEFAULT_POLICY;
      setPolicy(next); setSavedJson(JSON.stringify(next));
      if (p) void loadGrid(false);
    }).catch(e => setMsg({ kind: 'error', text: `Department times could not be loaded. ${messageOf(e)}` }));
  }, [deptId]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadGrid = async (announce: boolean) => {
    if (deptId == null) return;
    try {
      const result = await api.get<{ slots: Slot[]; warnings: string[] }>(`/api/academic/departments/${deptId}/time-grid`);
      setSlots(result.slots);
      setWarnings(result.warnings);
      if (announce) setMsg(result.warnings.length
        ? { kind: 'warn', text: 'Department times saved. Some time cannot be used for classes:', list: result.warnings }
        : { kind: 'ok', text: 'Department times saved. Every semester and division in the department uses this grid.' });
    } catch (e) { setMsg({ kind: 'error', text: `The period grid could not be shown. ${messageOf(e)}` }); }
  };
  const preview = () => loadGrid(false);

  // Inline checks that help before saving. The server still validates and calculates everything.
  const problems: Record<string, string> = {};
  if (policy.day_start && policy.latest_end && toMin(policy.latest_end) <= toMin(policy.day_start)) problems.latest_end = 'The latest finish must be after college starts.';
  if (!(policy.period_minutes >= 15 && policy.period_minutes <= 120)) problems.period_minutes = 'Enter a length between 15 and 120 minutes.';
  if (policy.working_days.length === 0) problems.working_days = 'Choose at least one working day.';
  const inDay = (t: string, length: number) => toMin(t) >= toMin(policy.day_start) && toMin(t) + length <= toMin(policy.latest_end);
  if (policy.morning_break_start && !inDay(policy.morning_break_start, MORNING_BREAK_MIN)) problems.morning = 'The morning break must fall within college hours.';
  if (policy.lunch_start && !inDay(policy.lunch_start, LUNCH_MIN)) problems.lunch = 'Lunch must fall within college hours.';
  if (policy.morning_break_start && policy.lunch_start && !problems.morning && !problems.lunch) {
    const mb = toMin(policy.morning_break_start); const l = toMin(policy.lunch_start);
    if (mb < l + LUNCH_MIN && l < mb + MORNING_BREAK_MIN) problems.lunch = 'Lunch overlaps the morning break.';
  }
  const hasProblems = Object.keys(problems).length > 0;
  const dirty = JSON.stringify(policy) !== savedJson;

  const savePolicy = async () => {
    if (deptId == null || saving) return;
    setSaving(true); setMsg(null);
    try {
      // Break end times are never sent: the server derives them (30 and 60 minutes) and rejects overlaps.
      const structured = policy.morning_break_start || policy.lunch_start;
      const body = { day_start: policy.day_start, latest_end: policy.latest_end, period_minutes: policy.period_minutes, working_days: policy.working_days,
        morning_break_start: policy.morning_break_start || null, lunch_start: policy.lunch_start || null,
        unavailable_windows: structured ? policy.unavailable_windows.filter(w => w.label !== 'Morning break' && w.label !== 'Lunch') : policy.unavailable_windows };
      await api.put(`/api/academic/departments/${deptId}/time-policy`, body);
      setHasPolicy(true);
      setSavedJson(JSON.stringify(policy));
      await loadGrid(true);
    } catch (e) { setMsg({ kind: 'error', text: `Department times were not saved. ${messageOf(e)}` }); }
    finally { setSaving(false); }
  };
  const setTime = (k: 'day_start' | 'latest_end', v: string) => setPolicy({ ...policy, [k]: v });
  const otherWindows = policy.unavailable_windows.filter(w => !(policy.morning_break_start || policy.lunch_start) || (w.label !== 'Morning break' && w.label !== 'Lunch'));
  const addWindow = () => {
    if (!extra.day_name || !extra.start || !extra.end || !extra.label.trim()) return;
    setPolicy({ ...policy, unavailable_windows: [...policy.unavailable_windows, { ...extra, label: extra.label.trim() }] });
    setExtra({ day_name: '', start: '', end: '', label: '', kind: 'BREAK' });
  };
  const extraInvalid = extra.start && extra.end && toMin(extra.end) <= toMin(extra.start);
  const gridDays = DAYS.filter(d => slots.some(s => s.day_name === d));

  return (
    <>
      {!academicContext && <div className="card">
        <Picker label="Department" rows={departments} value={fallbackDeptId} onChange={setFallbackDeptId} idOf={d => d.id} labelOf={d => `${d.code} · ${d.name}`} required />
      </div>}
      {deptId == null && academicContext && <EmptyState>Choose a department in the working context above to set its times.</EmptyState>}
      <Notice msg={msg} />
      {deptId != null && (
        <>
          <form className="card" aria-labelledby="times-heading" onSubmit={e => { e.preventDefault(); void savePolicy(); }}>
            <div className="section-head"><div>
              <h2 id="times-heading">Department times{department ? ` for ${department.code}` : ''}{hasPolicy ? '' : ' (not set yet)'}</h2>
              <p className="note">All semesters and divisions in this department share these timings. Divisions that have fewer classes on a day finish early automatically; no manual day-end setting is needed.</p>
            </div></div>

            <div className="form-section">
              <div><h3>Working days</h3><p>Days when classes can be scheduled.</p></div>
              <div>
                <div className="day-toggles" role="group" aria-label="Working days">{DAYS.map(d => (
                  <label key={d}><input type="checkbox" checked={policy.working_days.includes(d)} onChange={e => setPolicy({ ...policy, working_days: e.target.checked ? [...policy.working_days, d] : policy.working_days.filter(x => x !== d) })} />{DAY_NAMES[d]}</label>
                ))}</div>
                {problems.working_days && <span className="field-error" role="alert">{problems.working_days}</span>}
              </div>
            </div>

            <div className="form-section">
              <div><h3>College hours</h3><p>The teaching day is divided into periods of this length.</p></div>
              <div className="field-grid">
                <label><span>College starts</span><input type="time" required value={policy.day_start} onChange={e => setTime('day_start', e.target.value)} /></label>
                <label><span>Latest finish</span><input type="time" required value={policy.latest_end} aria-invalid={!!problems.latest_end} onChange={e => setTime('latest_end', e.target.value)} />
                  {problems.latest_end && <span className="field-error">{problems.latest_end}</span>}</label>
                <label><span>Period duration (minutes)</span><input type="number" min={15} max={120} step={15} required value={policy.period_minutes} aria-invalid={!!problems.period_minutes} onChange={e => setPolicy({ ...policy, period_minutes: Number(e.target.value) })} />
                  {problems.period_minutes ? <span className="field-error">{problems.period_minutes}</span> : <span className="field-hint note">Usually 60.</span>}</label>
              </div>
            </div>

            <div className="form-section" aria-label="Break times">
              <div><h3>Breaks</h3><p>Enter only the start times. The morning break lasts 30 minutes and lunch lasts 60 minutes. Nothing is taught during a break.</p></div>
              <div className="field-grid">
                <label><span>Morning break starts</span><input type="time" aria-label="Morning break starts" value={policy.morning_break_start ?? ''} aria-invalid={!!problems.morning}
                  onChange={e => setPolicy({ ...policy, morning_break_start: e.target.value || null })} />{problems.morning && <span className="field-error">{problems.morning}</span>}</label>
                <label><span>Morning break ends</span><input type="time" aria-label="Morning break ends" value={policy.morning_break_start ? addMinutes(policy.morning_break_start, MORNING_BREAK_MIN) : ''} readOnly disabled />
                  <span className="field-hint note">Calculated</span></label>
                <label><span>Lunch starts</span><input type="time" aria-label="Lunch starts" value={policy.lunch_start ?? ''} aria-invalid={!!problems.lunch}
                  onChange={e => setPolicy({ ...policy, lunch_start: e.target.value || null })} />{problems.lunch && <span className="field-error">{problems.lunch}</span>}</label>
                <label><span>Lunch ends</span><input type="time" aria-label="Lunch ends" value={policy.lunch_start ? addMinutes(policy.lunch_start, LUNCH_MIN) : ''} readOnly disabled />
                  <span className="field-hint note">Calculated</span></label>
              </div>
            </div>

            <div className="form-section">
              <div><h3>Saturday</h3><p>Saturday is a shorter day: classes end 4 hours 30 minutes after college starts.</p></div>
              <div>{policy.working_days.includes('SAT')
                ? <p className="msg info" role="status" style={{ margin: 0 }}>Saturday classes end at <b>{addMinutes(policy.day_start, SATURDAY_SPAN_MIN)}</b>. Weekday classes end by {policy.latest_end}.</p>
                : <p className="note">Saturday is not a working day. Tick Saturday above to schedule classes on it.</p>}</div>
            </div>

            <div className="form-section">
              <div><h3>Other blocked times</h3><p>Only for other times when no classes may be held, such as a weekly assembly. Breaks set above are added automatically.</p></div>
              <div>
                {otherWindows.length > 0 && <div className="scroll" style={{ marginBottom: 12 }}><table>
                  <thead><tr><th>Day</th><th>Time</th><th>Name</th><th>Type</th><th /></tr></thead>
                  <tbody>{otherWindows.map(w => <tr key={`${w.day_name}-${w.start}-${w.end}-${w.label}`}>
                    <td>{DAY_NAMES[w.day_name] ?? w.day_name}</td><td className="num">{w.start} to {w.end}</td><td>{w.label}</td><td>{w.kind === 'LUNCH' ? 'Lunch' : 'Break'}</td>
                    <td><button className="btn ghost small" type="button" onClick={() => setPolicy({ ...policy, unavailable_windows: policy.unavailable_windows.filter(x => x !== w) })}>Remove</button></td>
                  </tr>)}</tbody></table></div>}
                <div className="field-grid" role="group" aria-label="Add a blocked time">
                  <label><span>Day</span><select value={extra.day_name} onChange={e => setExtra({ ...extra, day_name: e.target.value })}>
                    <option value="">Choose…</option>{policy.working_days.map(d => <option key={d} value={d}>{DAY_NAMES[d]}</option>)}</select></label>
                  <label><span>Starts</span><input type="time" value={extra.start} onChange={e => setExtra({ ...extra, start: e.target.value })} /></label>
                  <label><span>Ends</span><input type="time" value={extra.end} aria-invalid={!!extraInvalid} onChange={e => setExtra({ ...extra, end: e.target.value })} />
                    {extraInvalid && <span className="field-error">Must end after it starts.</span>}</label>
                  <label><span>Name</span><input value={extra.label} placeholder="Weekly assembly" onChange={e => setExtra({ ...extra, label: e.target.value })} /></label>
                </div>
                <button className="btn secondary small" type="button" disabled={!extra.day_name || !extra.start || !extra.end || !extra.label.trim() || !!extraInvalid} onClick={addWindow}>Add blocked time</button>
              </div>
            </div>

            <div className="form-footer">
              <span className="note">{dirty ? 'You have unsaved changes.' : hasPolicy ? 'All changes saved.' : 'These times are not saved yet.'}</span>
              <button className="btn" type="submit" disabled={saving || hasProblems}>{saving ? 'Saving…' : 'Save department times'}</button>
            </div>
          </form>

          {hasPolicy && <section className="card" aria-labelledby="grid-heading">
            <div className="section-head"><div><h2 id="grid-heading">Period grid</h2><p className="note">The saved periods for each working day. Striped cells are breaks.</p></div>
              <div className="section-actions"><button className="btn secondary small" type="button" onClick={() => void preview()}>Preview department grid</button></div></div>
            {slots.length === 0 ? <EmptyState>Save the department times to see the period grid.</EmptyState> : <div className="grid-preview">
              {gridDays.map(day => <div className="grid-preview-row" key={day}><b>{DAY_NAMES[day].slice(0, 3)}</b>
                <div className="grid-preview-track">{slots.filter(s => s.day_name === day).sort((a, b) => a.start_time.localeCompare(b.start_time)).map(s =>
                  <span key={`${s.start_time}-${s.slot_type}`} className={s.slot_type === 'TEACHING' ? '' : 'brk'} title={s.label ?? undefined}>{s.start_time.slice(0, 5)}–{s.end_time.slice(0, 5)}</span>)}</div>
              </div>)}
            </div>}
            {warnings.length > 0 && <div className="msg warn" style={{ marginTop: 12, marginBottom: 0 }}>Some time cannot be used for classes:<ul>{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></div>}
          </section>}
        </>
      )}
    </>
  );
}
