import { useState } from 'react';
import { api } from '../api/client';
import { Notice, Msg, QuickForm, Table, Tabs, Picker, useList, optionsOf } from '../components/kit';
import { messageOf, useSession } from '../components/Session';
import SuggestHours from './SuggestHours';

interface Dept { id: number; code: string }
interface Subject { id: number; dept_id: number; course_code: string; course_name: string; short_name: string | null; category: string | null; credits: number | null }
interface Semester { id: number; semester_no: number; scheme_id: number }
interface Term { id: number; parity: string; start_date: string }
interface Line { id: number; subject_id: number; course_code: string; course_name: string; category: string | null; credits: number | null;
  serial_no: number | null; elective_group: string | null; printed_structure: string | null; verification: string }
interface Component { id: number; component_type: string; weekly_hours: number; session_minutes: number; batch_mode: string; batches_per_division: number; required_room_type_id: number | null }
interface RoomType { id: number; type_name: string }
interface Check { severity: string; code: string; message: string }
interface Offering { id: number; component_id: number; status: string }
interface Audience { id: number; section_id: number; batch_id: number | null }
interface Section { id: number; term_id: number; semester_id: number; section_name: string }
interface Batch { id: number; section_id: number; batch_name: string }
interface Elective { id: number; elective_group: string; subject_id: number; seats: number | null }

const KIND: Record<string, string> = { THEORY: 'Theory', TUTORIAL: 'Tutorial', LAB: 'Lab', PROJECT: 'Project', OTHER: 'Other' };
const BATCH: Record<string, string> = { NONE: 'Whole division', FULL_HOURS_EACH: 'Batches, each gets the full hours', HOURS_SPLIT: 'Batches share the hours' };
const sevWords = (s: string) => (s === 'ERROR' ? 'Must be fixed' : s === 'WARNING' ? 'Please check' : 'Note');
const sevClass = (s: string) => (s === 'ERROR' ? 'BLOCKER' : s === 'WARNING' ? 'WARNING' : 'NOT_CHECKED');

export default function CurriculumSetup() {
  const subjects = useList<Subject>('/api/curriculum/subjects');
  const depts = useList<Dept>('/api/academic/departments');
  const semesters = useList<Semester>('/api/academic/semesters');
  const terms = useList<Term>('/api/academic/terms');
  const roomTypes = useList<RoomType>('/api/rooms/room-types');
  return (
    <>
      <div className="card"><h2>Curriculum</h2><p className="note">Hours are entered on each part of a subject. They are never worked out from the printed L-T-P. A semester's subjects are used by the timetable only after the administrator verifies them.</p></div>
      <Tabs tabs={[
        { key: 'subjects', label: 'Subjects', body: () => (
          <>
            <QuickForm title="Add a subject" submitLabel="Add subject" fields={[
              { name: 'dept_id', label: 'Department', type: 'select', required: true, options: optionsOf(depts.rows, d => d.id, d => d.code) },
              { name: 'course_code', label: 'Code', type: 'text', required: true, placeholder: '25ECSC304' },
              { name: 'course_name', label: 'Name', type: 'text', required: true },
              { name: 'short_name', label: 'Short name', type: 'text', placeholder: 'CNS' },
              { name: 'category', label: 'Category', type: 'text', placeholder: 'PC' },
              { name: 'credits', label: 'Credits', type: 'number', step: '0.5' },
            ]} onSubmit={async b => { await api.post('/api/curriculum/subjects', b); await subjects.reload(); return 'Subject added.'; }} />
            <div className="card"><Table rows={subjects.rows} keyOf={r => r.id} empty="No subjects yet." columns={[
              { label: 'Code', render: r => r.course_code }, { label: 'Name', render: r => r.course_name },
              { label: 'Short', render: r => r.short_name ?? '' }, { label: 'Category', render: r => r.category ?? '' }, { label: 'Credits', render: r => r.credits ?? '' },
            ]} /></div>
          </>
        ) },
        { key: 'semester', label: 'A semester\u2019s curriculum', body: () => <SemesterTab semesters={semesters.rows} subjects={subjects.rows} roomTypes={roomTypes.rows} /> },
        { key: 'hours', label: 'Suggest hours from L-T-P', body: () => <SuggestHours semesters={semesters.rows} /> },
        { key: 'offerings', label: 'Offerings', body: () => <OfferingsTab terms={terms.rows} semesters={semesters.rows} /> },
        { key: 'electives', label: 'Elective options', body: () => <ElectivesTab terms={terms.rows} semesters={semesters.rows} subjects={subjects.rows} /> },
      ]} />
    </>
  );
}

function SemesterTab({ semesters, subjects, roomTypes }: { semesters: Semester[]; subjects: Subject[]; roomTypes: RoomType[] }) {
  const { me } = useSession();
  const [semesterId, setSemesterId] = useState<number | null>(null);
  const [lineId, setLineId] = useState<number | null>(null);
  const lines = useList<Line>(semesterId ? `/api/curriculum/semesters/${semesterId}/lines` : null);
  const checks = useList<Check>(semesterId ? `/api/curriculum/semesters/${semesterId}/checks` : null);
  const comps = useList<Component>(lineId ? `/api/curriculum/lines/${lineId}/components` : null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const verify = async (l: Line) => {
    try { await api.patch(`/api/curriculum/lines/${l.id}`, { verification: 'VERIFIED' }); await lines.reload(); await checks.reload(); setMsg({ kind: 'ok', text: `${l.course_code} is verified.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const removeComp = async (id: number) => {
    try { await api.del(`/api/curriculum/components/${id}`); await comps.reload(); await lines.reload(); } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const line = lines.rows.find(l => l.id === lineId) ?? null;
  return (
    <>
      <div className="card"><div className="row"><Picker label="Semester" rows={semesters} value={semesterId} onChange={id => { setSemesterId(id); setLineId(null); }} idOf={s => s.id} labelOf={s => `Semester ${s.semester_no}`} required /></div>
        <p className="note">A whole semester's curriculum can also be imported from a sheet.</p></div>
      <Notice msg={msg} />
      {semesterId != null && (
        <>
          <QuickForm title="Add a subject to this semester" submitLabel="Add" fields={[
            { name: 'subject_id', label: 'Subject', type: 'select', required: true, options: optionsOf(subjects, s => s.id, s => `${s.course_code} · ${s.course_name}`) },
            { name: 'serial_no', label: 'Serial', type: 'number' },
            { name: 'printed_structure', label: 'L-T-P as printed', type: 'text', placeholder: '3-0-1' },
            { name: 'credits', label: 'Credits', type: 'number', step: '0.5' },
            { name: 'elective_group', label: 'Elective slot', type: 'text', placeholder: 'PE1', hint: 'Only for an elective placeholder' },
          ]} onSubmit={async b => { await api.post('/api/curriculum/lines', { ...b, semester_id: semesterId }); await lines.reload(); await checks.reload(); return 'Added.'; }} />
          <div className="card"><Table rows={lines.rows} keyOf={r => r.id} empty="No subjects in this semester yet." columns={[
            { label: 'No', render: r => r.serial_no ?? '' }, { label: 'Code', render: r => r.course_code }, { label: 'Course', render: r => r.course_name },
            { label: 'L-T-P', render: r => r.printed_structure ?? '' }, { label: 'Credits', render: r => r.credits ?? '' },
            { label: 'Elective slot', render: r => r.elective_group ?? '' },
            { label: 'Verified', render: r => (r.verification === 'VERIFIED' ? <span className="status PASSED">Yes</span>
              : me?.user.role === 'ADMIN' ? <button className="btn secondary" type="button" onClick={() => void verify(r)}>Verify</button> : <span className="status WARNING">Not yet</span>) },
            { label: '', render: r => <button className="btn secondary" type="button" onClick={() => setLineId(r.id)}>Parts and hours</button> },
          ]} /></div>
          {line && (
            <>
              <QuickForm title={`Add a part to ${line.course_code}`} submitLabel="Add part" intro={<p className="note">Any change here returns the subject to "not verified".</p>} fields={[
                { name: 'component_type', label: 'Part', type: 'select', required: true, options: Object.entries(KIND).map(([v, l]) => ({ value: v, label: l })) },
                { name: 'weekly_hours', label: 'Hours a week', type: 'number', required: true, step: '0.5' },
                { name: 'session_minutes', label: 'Minutes per session', type: 'number', required: true, placeholder: '60' },
                { name: 'batch_mode', label: 'Taken by', type: 'select', required: true, options: Object.entries(BATCH).map(([v, l]) => ({ value: v, label: l })) },
                { name: 'batches_per_division', label: 'Batches', type: 'number' },
                { name: 'required_room_type_id', label: 'Room type needed', type: 'select', options: optionsOf(roomTypes, t => t.id, t => t.type_name) },
                { name: 'must_be_consecutive', label: 'One block', type: 'checkbox' },
              ]} onSubmit={async b => { await api.post('/api/curriculum/components', { ...b, curriculum_line_id: line.id }); await comps.reload(); await lines.reload(); await checks.reload(); return 'Part added.'; }} />
              <div className="card"><Table rows={comps.rows} keyOf={r => r.id} empty="No parts yet: the timetable cannot use this subject." columns={[
                { label: 'Part', render: r => KIND[r.component_type] ?? r.component_type }, { label: 'Hours a week', render: r => r.weekly_hours },
                { label: 'Minutes', render: r => r.session_minutes }, { label: 'Taken by', render: r => `${BATCH[r.batch_mode] ?? r.batch_mode}${r.batch_mode === 'NONE' ? '' : ` (${r.batches_per_division})`}` },
                { label: 'Room type', render: r => roomTypes.find(t => t.id === r.required_room_type_id)?.type_name ?? '—' },
                { label: '', width: 100, render: r => <button className="btn secondary" type="button" onClick={() => void removeComp(r.id)}>Remove</button> },
              ]} /></div>
            </>
          )}
          <div className="card"><h2>Checks</h2><Table rows={checks.rows} keyOf={r => `${r.code}${r.message}`} empty="Nothing to report." columns={[
            { label: 'Status', width: 130, render: r => <span className={`status ${sevClass(r.severity)}`}>{sevWords(r.severity)}</span> }, { label: 'Message', render: r => r.message },
          ]} /></div>
        </>
      )}
    </>
  );
}

function OfferingsTab({ terms, semesters }: { terms: Term[]; semesters: Semester[] }) {
  const [termId, setTermId] = useState<number | null>(null);
  const [semesterId, setSemesterId] = useState<number | null>(null);
  const [offeringId, setOfferingId] = useState<number | null>(null);
  const lines = useList<Line>(semesterId ? `/api/curriculum/semesters/${semesterId}/lines` : null);
  const offerings = useList<Offering>(termId ? `/api/curriculum/offerings?term_id=${termId}` : null);
  const audiences = useList<Audience>(offeringId ? `/api/curriculum/offerings/${offeringId}/audiences` : null);
  const sections = useList<Section>(termId && semesterId ? `/api/academic/sections?term_id=${termId}&semester_id=${semesterId}` : null);
  const batches = useList<Batch>('/api/academic/batches');
  const checks = useList<Check>(termId ? `/api/curriculum/terms/${termId}/offering-checks` : null);
  const [parts, setParts] = useState<Array<Component & { line: Line }>>([]);
  const [msg, setMsg] = useState<Msg | null>(null);

  const loadParts = async () => {
    const out: Array<Component & { line: Line }> = [];
    for (const l of lines.rows) for (const c of await api.get<Component[]>(`/api/curriculum/lines/${l.id}/components`)) out.push({ ...c, line: l });
    setParts(out);
  };
  const offer = async (componentId: number) => {
    try { await api.post('/api/curriculum/offerings', { term_id: termId, component_id: componentId }); await offerings.reload(); await checks.reload(); setMsg({ kind: 'ok', text: 'Offered in this term.' }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const removeAudience = async (id: number) => {
    try { await api.del(`/api/curriculum/audiences/${id}`); await audiences.reload(); await checks.reload(); } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const cancel = async (id: number) => {
    try { await api.patch(`/api/curriculum/offerings/${id}/cancel`); await offerings.reload(); await checks.reload(); } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const partLabel = (componentId: number) => {
    const p = parts.find(x => x.id === componentId);
    return p ? `${p.line.course_code} · ${KIND[p.component_type] ?? p.component_type}` : `Part ${componentId}`;
  };
  const offered = (componentId: number) => offerings.rows.find(o => o.component_id === componentId && o.status === 'ACTIVE');
  const sectionName = (id: number) => sections.rows.find(s => s.id === id)?.section_name ?? String(id);

  return (
    <>
      <div className="card">
        <div className="row">
          <Picker label="Term" rows={terms} value={termId} onChange={setTermId} idOf={t => t.id} labelOf={t => `${t.parity} ${t.start_date}`} required />
          <Picker label="Semester" rows={semesters} value={semesterId} onChange={id => { setSemesterId(id); setParts([]); setOfferingId(null); }} idOf={s => s.id} labelOf={s => `Semester ${s.semester_no}`} required />
          <button className="btn secondary" type="button" disabled={!semesterId} onClick={() => void loadParts().catch(e => setMsg({ kind: 'error', text: messageOf(e) }))}>Show the subject parts</button>
        </div>
      </div>
      <Notice msg={msg} />
      {termId != null && parts.length > 0 && (
        <div className="card"><h2>Parts of the semester's subjects</h2><Table rows={parts} keyOf={r => r.id} empty="" columns={[
          { label: 'Part', render: r => partLabel(r.id) }, { label: 'Hours a week', render: r => r.weekly_hours },
          { label: 'In this term', render: r => {
            const o = offered(r.id);
            return o ? <span>Offered <button className="btn secondary" type="button" onClick={() => setOfferingId(o.id)}>Divisions</button>{' '}
              <button className="btn secondary" type="button" onClick={() => void cancel(o.id)}>Cancel</button></span>
              : <button className="btn" type="button" onClick={() => void offer(r.id)}>Offer</button>;
          } },
        ]} /></div>
      )}
      {offeringId != null && (
        <>
          <QuickForm title={`Who takes ${partLabel(offerings.rows.find(o => o.id === offeringId)?.component_id ?? 0)}`} submitLabel="Add" fields={[
            { name: 'section_id', label: 'Division', type: 'select', required: true, options: optionsOf(sections.rows, s => s.id, s => `Division ${s.section_name}`) },
            { name: 'batch_id', label: 'Batch (labs only)', type: 'select', options: optionsOf(batches.rows.filter(b => sections.rows.some(s => s.id === b.section_id)), b => b.id, b => `${sectionName(b.section_id)} · ${b.batch_name}`) },
          ]} onSubmit={async b => { await api.post('/api/curriculum/audiences', { ...b, offering_id: offeringId }); await audiences.reload(); await checks.reload(); return 'Added.'; }} />
          <div className="card"><Table rows={audiences.rows} keyOf={r => r.id} empty="No division takes this yet." columns={[
            { label: 'Division', render: r => sectionName(r.section_id) },
            { label: 'Batch', render: r => batches.rows.find(b => b.id === r.batch_id)?.batch_name ?? 'Whole division' },
            { label: '', width: 100, render: r => <button className="btn secondary" type="button" onClick={() => void removeAudience(r.id)}>Remove</button> },
          ]} /></div>
        </>
      )}
      {termId != null && (
        <div className="card"><h2>Checks for this term</h2><Table rows={checks.rows} keyOf={r => `${r.code}${r.message}`} empty="Nothing to report." columns={[
          { label: 'Status', width: 130, render: r => <span className={`status ${sevClass(r.severity)}`}>{sevWords(r.severity)}</span> }, { label: 'Message', render: r => r.message },
        ]} /></div>
      )}
    </>
  );
}

function ElectivesTab({ terms, semesters, subjects }: { terms: Term[]; semesters: Semester[]; subjects: Subject[] }) {
  const [termId, setTermId] = useState<number | null>(null);
  const [semesterId, setSemesterId] = useState<number | null>(null);
  const options = useList<Elective>(termId && semesterId ? `/api/curriculum/elective-options?term_id=${termId}&semester_id=${semesterId}` : null);
  const [seats, setSeats] = useState<Record<number, string>>({});
  const [msg, setMsg] = useState<Msg | null>(null);
  const saveSeats = async (o: Elective) => {
    try { await api.patch(`/api/curriculum/elective-options/${o.id}`, { seats: seats[o.id] === '' || seats[o.id] == null ? null : Number(seats[o.id]) }); await options.reload(); setMsg({ kind: 'ok', text: 'Seats saved.' }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const groups = [...new Set(options.rows.map(o => o.elective_group))];
  return (
    <>
      <div className="card"><div className="row">
        <Picker label="Term" rows={terms} value={termId} onChange={setTermId} idOf={t => t.id} labelOf={t => `${t.parity} ${t.start_date}`} required />
        <Picker label="Semester" rows={semesters} value={semesterId} onChange={setSemesterId} idOf={s => s.id} labelOf={s => `Semester ${s.semester_no}`} required />
      </div><p className="note">Options fill the elective slots of the curriculum (for example PE1). Seats across a slot's options must cover every student.</p></div>
      <Notice msg={msg} />
      {termId != null && semesterId != null && (
        <>
          <QuickForm title="Add an option to an elective slot" submitLabel="Add option" fields={[
            { name: 'elective_group', label: 'Slot', type: 'text', required: true, placeholder: 'PE1' },
            { name: 'subject_id', label: 'Subject', type: 'select', required: true, options: optionsOf(subjects, s => s.id, s => `${s.course_code} · ${s.course_name}`) },
            { name: 'seats', label: 'Seats', type: 'number' },
          ]} onSubmit={async b => { await api.post('/api/curriculum/elective-options', { ...b, term_id: termId, semester_id: semesterId }); await options.reload(); return 'Option added.'; }} />
          <div className="card">
            {groups.map(g => {
              const list = options.rows.filter(o => o.elective_group === g);
              const total = list.reduce((a, o) => a + (o.seats ?? 0), 0);
              return (
                <div key={g} style={{ marginBottom: 12 }}>
                  <h2>Slot {g} · {list.some(o => o.seats == null) ? 'seats not all entered' : `${total} seats in all`}</h2>
                  <Table rows={list} keyOf={r => r.id} empty="" columns={[
                    { label: 'Subject', render: r => { const s = subjects.find(x => x.id === r.subject_id); return s ? `${s.course_code} · ${s.course_name}` : r.subject_id; } },
                    { label: 'Seats', render: r => (
                      <span style={{ display: 'flex', gap: 6 }}>
                        <input aria-label={`Seats for option ${r.id}`} type="number" style={{ maxWidth: 110 }} value={seats[r.id] ?? (r.seats == null ? '' : String(r.seats))}
                          onChange={e => setSeats({ ...seats, [r.id]: e.target.value })} />
                        <button className="btn secondary" type="button" onClick={() => void saveSeats(r)}>Save</button>
                      </span>) },
                  ]} />
                </div>
              );
            })}
            {groups.length === 0 && <p className="note">No elective options for this semester and term yet.</p>}
          </div>
        </>
      )}
    </>
  );
}
