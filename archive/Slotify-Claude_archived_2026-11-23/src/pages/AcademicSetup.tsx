import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Notice, Msg, QuickForm, Table, Tabs, Picker, useList, optionsOf, yesNo } from '../components/kit';
import { messageOf } from '../components/Session';

interface Dept { id: number; code: string; name: string; is_active: boolean }
interface Year { id: number; label: string; start_date: string; end_date: string }
interface Term { id: number; year_id: number; parity: string; start_date: string; end_date: string }
interface Program { id: number; dept_id: number; program_code: string; program_name: string; max_semesters: number | null; is_active: boolean }
interface Scheme { id: number; program_id: number; scheme_code: string; effective_from: string; effective_to: string | null; notation: string | null }
interface Semester { id: number; scheme_id: number; semester_no: number; parity: string | null; is_active: boolean }
interface Link { id: number; term_id: number; semester_id: number; planned_division_count: number | null; is_active: boolean }
interface Section { id: number; term_id: number; semester_id: number; section_name: string; strength: number | null; is_active: boolean }
interface Batch { id: number; section_id: number; batch_name: string; strength: number | null }
interface Policy { day_start: string; weekday_latest_end: string; saturday_latest_end: string; period_minutes: number; lunch_start: string; lunch_end: string }
interface Slot { id: number; start_time: string; end_time: string; slot_type: string }
interface Check { severity: string; code: string; message: string }

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const termLabel = (t: Term) => `${t.parity} ${t.start_date} to ${t.end_date}`;

export default function AcademicSetup() {
  const depts = useList<Dept>('/api/academic/departments');
  const years = useList<Year>('/api/academic/years');
  const terms = useList<Term>('/api/academic/terms');
  const programs = useList<Program>('/api/academic/programs');
  const schemes = useList<Scheme>('/api/academic/schemes');
  const semesters = useList<Semester>('/api/academic/semesters');
  const links = useList<Link>('/api/academic/term-semesters');
  const sections = useList<Section>('/api/academic/sections');
  const batches = useList<Batch>('/api/academic/batches');
  const [msg, setMsg] = useState<Msg | null>(null);

  const schemeOf = (id: number) => schemes.rows.find(s => s.id === id);
  const programOf = (id: number) => programs.rows.find(p => p.id === id);
  const semesterLabel = (s: Semester) => `Semester ${s.semester_no} · ${schemeOf(s.scheme_id)?.scheme_code ?? ''} · ${programOf(schemeOf(s.scheme_id)?.program_id ?? 0)?.program_code ?? ''}`;
  const semLabelById = (id: number) => { const s = semesters.rows.find(x => x.id === id); return s ? semesterLabel(s) : String(id); };
  const sectionLabel = (s: Section) => `Division ${s.section_name} · ${semLabelById(s.semester_id)}`;
  const toggle = async (path: string, active: boolean, reload: () => Promise<void>) => {
    try { await api.patch(path, { is_active: !active }); await reload(); setMsg(null); } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  return (
    <>
      <div className="card academic-intro"><h2>Academic setup</h2><p className="note">Configure academic years, terms, departments and teaching structures in sequence.</p></div>
      <Notice msg={msg} />
      <Tabs tabs={[
        { key: 'dept', label: 'Departments', body: () => (
          <>
            <QuickForm title="Add a department" submitLabel="Add" fields={[
              { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'CS' },
              { name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'Computer Science and Engineering' },
            ]} onSubmit={async b => { await api.post('/api/academic/departments', b); await depts.reload(); return 'Department added.'; }} />
            <div className="card"><Table rows={depts.rows} keyOf={r => r.id} empty="No departments yet." columns={[
              { label: 'Code', render: r => r.code }, { label: 'Name', render: r => r.name }, { label: 'In use', render: r => yesNo(r.is_active) },
              { label: '', width: 130, render: r => <button className="btn secondary" type="button" onClick={() => void toggle(`/api/academic/departments/${r.id}`, r.is_active, depts.reload)}>{r.is_active ? 'Stop using' : 'Use again'}</button> },
            ]} /></div>
          </>
        ) },
        { key: 'years', label: 'Years and terms', body: () => (
          <>
            <QuickForm title="Add an academic year" submitLabel="Add year" fields={[
              { name: 'label', label: 'Label', type: 'text', required: true, placeholder: '2026-27' },
              { name: 'start_date', label: 'Starts', type: 'date', required: true },
              { name: 'end_date', label: 'Ends', type: 'date', required: true },
            ]} onSubmit={async b => { await api.post('/api/academic/years', b); await years.reload(); return 'Year added.'; }} />
            <QuickForm title="Add a term" submitLabel="Add term" fields={[
              { name: 'year_id', label: 'Year', type: 'select', required: true, options: optionsOf(years.rows, y => y.id, y => y.label) },
              { name: 'parity', label: 'Odd or even', type: 'select', required: true, options: [{ value: 'ODD', label: 'Odd' }, { value: 'EVEN', label: 'Even' }] },
              { name: 'start_date', label: 'Starts', type: 'date', required: true },
              { name: 'end_date', label: 'Ends', type: 'date', required: true },
            ]} onSubmit={async b => { await api.post('/api/academic/terms', b); await terms.reload(); return 'Term added.'; }} />
            <div className="card"><Table rows={terms.rows} keyOf={r => r.id} empty="No terms yet." columns={[
              { label: 'Year', render: r => years.rows.find(y => y.id === r.year_id)?.label ?? '' },
              { label: 'Term', render: r => r.parity }, { label: 'Starts', render: r => r.start_date }, { label: 'Ends', render: r => r.end_date },
            ]} /></div>
          </>
        ) },
        { key: 'programs', label: 'Programmes and semesters', body: () => (
          <>
            <QuickForm title="Add a programme" submitLabel="Add programme" fields={[
              { name: 'dept_id', label: 'Department', type: 'select', required: true, options: optionsOf(depts.rows, d => d.id, d => d.code) },
              { name: 'program_code', label: 'Code', type: 'text', required: true, placeholder: 'BE' },
              { name: 'program_name', label: 'Name', type: 'text', required: true, placeholder: 'B.E. Computer Science' },
              { name: 'degree_label', label: 'Degree', type: 'text', placeholder: 'B.E.' },
            ]} onSubmit={async b => { await api.post('/api/academic/programs', b); await programs.reload(); return 'Programme added.'; }} />
            <QuickForm title="Add a curriculum scheme" submitLabel="Add scheme" fields={[
              { name: 'program_id', label: 'Programme', type: 'select', required: true, options: optionsOf(programs.rows, p => p.id, p => `${p.program_code} · ${p.program_name}`) },
              { name: 'scheme_code', label: 'Scheme', type: 'text', required: true, placeholder: '2024-28' },
              { name: 'effective_from', label: 'In force from', type: 'date', required: true },
              { name: 'effective_to', label: 'Until', type: 'date' },
              { name: 'notation', label: 'Printed L-T-P figures are', type: 'select', options: [{ value: 'CREDIT_UNITS', label: 'Credit units' }, { value: 'HOURS', label: 'Hours per week' }] },
            ]} onSubmit={async b => { await api.post('/api/academic/schemes', b); await schemes.reload(); return 'Scheme added.'; }} />
            <QuickForm title="Add a semester to a scheme" submitLabel="Add semester" fields={[
              { name: 'scheme_id', label: 'Scheme', type: 'select', required: true, options: optionsOf(schemes.rows, s => s.id, s => `${s.scheme_code} · ${programOf(s.program_id)?.program_code ?? ''}`) },
              { name: 'semester_no', label: 'Semester number', type: 'number', required: true, placeholder: '5' },
              { name: 'parity', label: 'Odd or even', type: 'select', options: [{ value: 'ODD', label: 'Odd' }, { value: 'EVEN', label: 'Even' }] },
            ]} onSubmit={async b => { await api.post('/api/academic/semesters', b); await semesters.reload(); return 'Semester added.'; }} />
            <div className="card"><Table rows={semesters.rows} keyOf={r => r.id} empty="No semesters yet." columns={[
              { label: 'Semester', render: r => semesterLabel(r) }, { label: 'Parity', render: r => r.parity ?? '—' },
              { label: 'Scheme notation', render: r => schemeOf(r.scheme_id)?.notation ?? 'not set' },
            ]} /></div>
          </>
        ) },
        { key: 'links', label: 'Semesters in a term', body: () => (
          <>
            <QuickForm title="Run a semester in a term" submitLabel="Add" fields={[
              { name: 'term_id', label: 'Term', type: 'select', required: true, options: optionsOf(terms.rows, t => t.id, termLabel) },
              { name: 'semester_id', label: 'Semester', type: 'select', required: true, options: optionsOf(semesters.rows, s => s.id, semesterLabel) },
              { name: 'planned_division_count', label: 'Planned divisions', type: 'number' },
            ]} onSubmit={async b => { await api.post('/api/academic/term-semesters', b); await links.reload(); return 'Semester added to the term.'; }} />
            <div className="card"><Table rows={links.rows} keyOf={r => r.id} empty="No semester runs in any term yet." columns={[
              { label: 'Term', render: r => { const t = terms.rows.find(x => x.id === r.term_id); return t ? termLabel(t) : r.term_id; } },
              { label: 'Semester', render: r => semLabelById(r.semester_id) },
              { label: 'Planned divisions', render: r => r.planned_division_count ?? '—' },
              { label: 'In use', render: r => yesNo(r.is_active) },
              { label: '', width: 130, render: r => <button className="btn secondary" type="button" onClick={() => void toggle(`/api/academic/term-semesters/${r.id}`, r.is_active, links.reload)}>{r.is_active ? 'Switch off' : 'Switch on'}</button> },
            ]} /></div>
          </>
        ) },
        { key: 'divisions', label: 'Divisions and batches', body: () => (
          <>
            <QuickForm title="Add a division" submitLabel="Add division" fields={[
              { name: 'term_id', label: 'Term', type: 'select', required: true, options: optionsOf(terms.rows, t => t.id, termLabel) },
              { name: 'semester_id', label: 'Semester', type: 'select', required: true, options: optionsOf(semesters.rows, s => s.id, semesterLabel) },
              { name: 'section_name', label: 'Division', type: 'text', required: true, placeholder: 'A' },
              { name: 'strength', label: 'Students', type: 'number' },
            ]} onSubmit={async b => { await api.post('/api/academic/sections', b); await sections.reload(); return 'Division added.'; }} />
            <QuickForm title="Add a batch to a division" submitLabel="Add batch" fields={[
              { name: 'section_id', label: 'Division', type: 'select', required: true, options: optionsOf(sections.rows, s => s.id, sectionLabel) },
              { name: 'batch_name', label: 'Batch', type: 'text', required: true, placeholder: 'A1' },
              { name: 'strength', label: 'Students', type: 'number' },
            ]} onSubmit={async b => { await api.post('/api/academic/batches', b); await batches.reload(); return 'Batch added.'; }} />
            <div className="card"><Table rows={sections.rows} keyOf={r => r.id} empty="No divisions yet." columns={[
              { label: 'Division', render: r => sectionLabel(r) }, { label: 'Students', render: r => r.strength ?? 'not given' },
              { label: 'Batches', render: r => batches.rows.filter(b => b.section_id === r.id).map(b => `${b.batch_name}${b.strength ? ` (${b.strength})` : ''}`).join(', ') || '—' },
            ]} /></div>
          </>
        ) },
        { key: 'time', label: 'Time rules', body: () => <TimeRules terms={terms.rows} sections={sections.rows} sectionLabel={sectionLabel} /> },
      ]} />
    </>
  );
}

function TimeRules({ terms, sections, sectionLabel }: { terms: Term[]; sections: Section[]; sectionLabel: (s: Section) => string }) {
  const [termId, setTermId] = useState<number | null>(null);
  const [policy, setPolicy] = useState<Policy>({ day_start: '08:00', weekday_latest_end: '16:30', saturday_latest_end: '12:30', period_minutes: 60, lunch_start: '12:30', lunch_end: '13:30' });
  const [hasPolicy, setHasPolicy] = useState(false);
  const [days, setDays] = useState<string[]>([]);
  const slots = useList<Slot>(termId ? `/api/academic/slots/${termId}` : null);
  const checks = useList<Check>(termId ? `/api/academic/checks/${termId}` : null);
  const [msg, setMsg] = useState<Msg | null>(null);

  useEffect(() => {
    if (termId == null) return;
    void api.get<Policy | null>(`/api/academic/term-policy/${termId}`).then(p => {
      setHasPolicy(!!p);
      if (p) setPolicy({ ...p, day_start: p.day_start.slice(0, 5), weekday_latest_end: p.weekday_latest_end.slice(0, 5), saturday_latest_end: p.saturday_latest_end.slice(0, 5), lunch_start: p.lunch_start.slice(0, 5), lunch_end: p.lunch_end.slice(0, 5) });
    }).catch(e => setMsg({ kind: 'error', text: messageOf(e) }));
    // The server returns the teaching days as a list of day names, e.g. ["MON", "TUE"].
    void api.get<string[]>(`/api/academic/teaching-days/${termId}`).then(d => setDays(d ?? [])).catch(() => setDays([]));
  }, [termId]);

  const run = async (what: () => Promise<unknown>, ok: string) => {
    try { await what(); setMsg({ kind: 'ok', text: ok }); await slots.reload(); await checks.reload(); } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const set = (k: keyof Policy, v: string) => setPolicy({ ...policy, [k]: k === 'period_minutes' ? Number(v) : v });

  return (
    <>
      <div className="card">
        <div className="row"><Picker label="Term" rows={terms} value={termId} onChange={setTermId} idOf={t => t.id} labelOf={termLabel} required /></div>
      </div>
      <Notice msg={msg} />
      {termId != null && (
        <>
          <div className="card">
            <h2>Daily times {hasPolicy ? '' : '(not set yet)'}</h2>
            <div className="row">
              {([['day_start', 'Day starts'], ['weekday_latest_end', 'Latest end, Monday to Friday'], ['saturday_latest_end', 'Latest end, Saturday'],
                ['lunch_start', 'Lunch starts'], ['lunch_end', 'Lunch ends']] as Array<[keyof Policy, string]>).map(([k, l]) => (
                <label key={k}><span>{l}</span><input type="time" value={String(policy[k])} onChange={e => set(k, e.target.value)} /></label>
              ))}
              <label><span>Period (minutes)</span><input type="number" value={policy.period_minutes} onChange={e => set('period_minutes', e.target.value)} /></label>
            </div>
            <button className="btn" type="button" onClick={() => void run(() => api.put(`/api/academic/term-policy/${termId}`, policy), 'Daily times saved. Generate the periods again if they changed.')}>Save daily times</button>
          </div>
          <div className="card">
            <h2>Teaching days</h2>
            <div className="row">{DAYS.map(d => (
              <label key={d} style={{ flex: '0 0 auto', minWidth: 0 }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={days.includes(d)} onChange={e => setDays(e.target.checked ? [...days, d] : days.filter(x => x !== d))} /> {d}
              </label>
            ))}</div>
            <button className="btn" type="button" onClick={() => void run(() => api.put(`/api/academic/teaching-days/${termId}`, { days }), 'Teaching days saved.')}>Save teaching days</button>
          </div>
          <div className="card">
            <h2>Periods</h2>
            <button className="btn" type="button" onClick={() => void run(() => api.post(`/api/academic/slots/${termId}/generate`), 'Periods generated from the daily times.')}>Generate periods</button>
            <Table rows={slots.rows} keyOf={r => r.id} empty="No periods yet." columns={[
              { label: 'From', render: r => r.start_time.slice(0, 5) }, { label: 'To', render: r => r.end_time.slice(0, 5) },
              { label: 'Kind', render: r => (r.slot_type === 'TEACHING' ? 'Teaching' : r.slot_type === 'LUNCH' ? 'Lunch' : 'Break') },
            ]} />
          </div>
          <QuickForm title="A division finishes early on a day" submitLabel="Save" fields={[
            { name: 'section_id', label: 'Division', type: 'select', required: true, options: optionsOf(sections.filter(s => s.term_id === termId), s => s.id, sectionLabel) },
            { name: 'day_name', label: 'Day', type: 'select', required: true, options: DAYS.map(d => ({ value: d, label: d })) },
            { name: 'end_time', label: 'Finishes at', type: 'time', required: true },
            { name: 'effective_from', label: 'From date', type: 'date' },
            { name: 'effective_to', label: 'Until date', type: 'date' },
            { name: 'reason', label: 'Reason', type: 'text' },
          ]} onSubmit={async b => { await api.post('/api/academic/day-ends', b); await checks.reload(); return 'Saved.'; }} />
          <div className="card">
            <h2>Checks for this term</h2>
            <Table rows={checks.rows} keyOf={r => `${r.code}${r.message}`} empty="Nothing to report." columns={[
              { label: 'Status', width: 120, render: r => <span className={`status ${r.severity === 'ERROR' ? 'BLOCKER' : r.severity === 'WARNING' ? 'WARNING' : 'PASSED'}`}>{r.severity === 'ERROR' ? 'Must be fixed' : r.severity === 'WARNING' ? 'Please check' : 'Note'}</span> },
              { label: 'Message', render: r => r.message },
            ]} />
          </div>
        </>
      )}
    </>
  );
}
