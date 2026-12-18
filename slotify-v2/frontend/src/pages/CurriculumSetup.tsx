import { useState } from 'react';
import { api } from '../api/client';
import { ActiveLabel, Notice, Msg, QuickForm, Table, Tabs, Picker, useConfirm, useInactiveFilter, useList, optionsOf } from '../components/kit';
import { messageOf, useSession } from '../components/Session';
import SuggestHours from './SuggestHours';

interface Dept { id: number; code: string; is_active?: boolean }
interface Subject { id: number; dept_id: number; course_code: string; course_name: string; short_name: string | null; category: string | null; credits: number | null; is_active: boolean }
interface Semester { id: number; semester_no: number; scheme_id: number; is_active?: boolean }
interface Term { id: number; parity: string; start_date: string; is_active?: boolean }
interface Line { id: number; subject_id: number; course_code: string; course_name: string; category: string | null; credits: number | null;
  serial_no: number | null; elective_group: string | null; printed_structure: string | null; verification: string; is_active: boolean }
interface Component { id: number; component_type: string; weekly_hours: number; session_minutes: number; batch_mode: string; batches_per_division: number; required_room_type_id: number | null; must_be_consecutive: boolean }
interface RoomType { id: number; type_name: string; is_active?: boolean }
interface Check { severity: string; code: string; message: string }
interface Offering { id: number; component_id: number; status: string }
interface Audience { id: number; section_id: number; batch_id?: number | null }
interface Section { id: number; term_id: number; semester_id: number; section_name: string; is_active?: boolean }
interface Elective { id: number; elective_group: string; subject_id: number; seats: number | null; is_active: boolean }

const KIND: Record<string, string> = { THEORY: 'Theory', TUTORIAL: 'Tutorial', LAB: 'Lab', PROJECT: 'Project', OTHER: 'Other' };
const sevWords = (s: string) => (s === 'ERROR' ? 'Must be fixed' : s === 'WARNING' ? 'Please check' : 'Note');
const sevClass = (s: string) => (s === 'ERROR' ? 'BLOCKER' : s === 'WARNING' ? 'WARNING' : 'NOT_CHECKED');

export default function CurriculumSetup() {
  const subjects = useList<Subject>('/api/curriculum/subjects');
  const depts = useList<Dept>('/api/academic/departments');
  const semesters = useList<Semester>('/api/academic/semesters');
  const terms = useList<Term>('/api/academic/terms');
  const roomTypes = useList<RoomType>('/api/rooms/room-types');
  const activeSemesters = semesters.rows.filter(s => s.is_active !== false);
  const activeTerms = terms.rows.filter(t => t.is_active !== false);
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const subjectFilter = useInactiveFilter(subjects.rows);
  const toggleSubject = async (subject: Subject) => {
    const active = subject.is_active !== false;
    if (active && !(await confirm({ title: 'Deactivate subject?', body: `Deactivate ${subject.course_code} · ${subject.course_name}? It will remain visible but will not be available for new curriculum or matching.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try {
      await api.patch(`/api/curriculum/subjects/${subject.id}`, { is_active: !active });
      await subjects.reload();
      setMsg({ kind: 'ok', text: `${subject.course_code} ${active ? 'deactivated' : 'activated'}.` });
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const removeSubject = async (subject: Subject) => {
    if (!(await confirm({ title: 'Delete subject?', body: `Delete ${subject.course_code} · ${subject.course_name}? This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.del(`/api/curriculum/subjects/${subject.id}`); await subjects.reload(); setMsg({ kind: 'ok', text: `${subject.course_code} deleted.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const [msg, setMsg] = useState<Msg | null>(null);
  return (
    <>
      {confirmDialog}
      <Notice msg={msg} />
      <div className="page-intro"><p className="page-intro-text">Subjects and the weekly hours of each part (lecture, tutorial, lab). Hours are entered directly, not worked out from the printed L-T-P. A semester's subjects are used by the timetable only after the coordinator verifies them.</p></div>
      <Tabs tabs={[
        { key: 'subjects', label: 'Subjects', body: () => (
          <>
            {editingSubject ? <QuickForm key={`edit-subject-${editingSubject.id}`} title={`Edit subject ${editingSubject.course_code}`} submitLabel="Save changes" fields={[
              { name: 'dept_id', label: 'Department', type: 'select', required: true, options: optionsOf(depts.rows, d => d.id, d => d.code) },
              { name: 'course_code', label: 'Code', type: 'text', required: true },
              { name: 'course_name', label: 'Name', type: 'text', required: true },
              { name: 'short_name', label: 'Short name', type: 'text', nullable: true },
              { name: 'category', label: 'Category', type: 'text', nullable: true },
              { name: 'credits', label: 'Credits', type: 'number', step: '0.5', nullable: true },
            ]} initialValues={{ ...editingSubject }} onCancel={() => setEditingSubject(null)} onSubmit={async b => {
              await api.patch(`/api/curriculum/subjects/${editingSubject.id}`, b); await subjects.reload(); setEditingSubject(null);
              return `Subject ${String(b.course_code)} updated.`;
            }} />
              : <QuickForm key="add-subject" title="Add a subject" submitLabel="Add subject" fields={[
              { name: 'dept_id', label: 'Department', type: 'select', required: true, options: optionsOf(depts.rows.filter(d => d.is_active !== false), d => d.id, d => d.code) },
              { name: 'course_code', label: 'Code', type: 'text', required: true, placeholder: '25ECSC304' },
              { name: 'course_name', label: 'Name', type: 'text', required: true },
              { name: 'short_name', label: 'Short name', type: 'text', placeholder: 'CNS' },
              { name: 'category', label: 'Category', type: 'text', placeholder: 'PC' },
              { name: 'credits', label: 'Credits', type: 'number', step: '0.5' },
            ]} onSubmit={async b => { await api.post('/api/curriculum/subjects', b); await subjects.reload(); return 'Subject added.'; }} />}
            <div className="card">{subjectFilter.control}<Table rows={subjectFilter.visibleRows} keyOf={r => r.id} empty="No subjects yet." columns={[
              { label: 'Code', render: r => <>{r.course_code}{r.is_active === false && <div><ActiveLabel isActive={false} /></div>}</> }, { label: 'Name', render: r => r.course_name },
              { label: 'Short', render: r => r.short_name ?? '' }, { label: 'Category', render: r => r.category ?? '' }, { label: 'Credits', render: r => r.credits ?? '' },
              { label: 'Status', render: r => <ActiveLabel isActive={r.is_active !== false} /> },
              { label: 'Actions', render: r => <span className="row-actions">
                <button className="btn ghost small" type="button" onClick={() => setEditingSubject(r)}>Edit</button>
                <button className="btn ghost small" type="button" onClick={() => void toggleSubject(r)}>{r.is_active === false ? 'Activate' : 'Deactivate'}</button>
                <button className="btn danger small" type="button" onClick={() => void removeSubject(r)}>Delete</button>
              </span> },
            ]} /></div>
          </>
        ) },
        { key: 'semester', label: 'A semester\u2019s curriculum', body: () => <SemesterTab semesters={activeSemesters} subjects={subjects.rows} roomTypes={roomTypes.rows} /> },
        { key: 'hours', label: 'Suggest hours from L-T-P', body: () => <SuggestHours semesters={activeSemesters} /> },
        { key: 'offerings', label: 'Offerings', body: () => <OfferingsTab terms={activeTerms} semesters={activeSemesters} subjects={subjects.rows} /> },
        { key: 'electives', label: 'Elective options', body: () => <ElectivesTab terms={activeTerms} semesters={activeSemesters} subjects={subjects.rows} /> },
      ]} />
    </>
  );
}

function SemesterTab({ semesters, subjects, roomTypes }: { semesters: Semester[]; subjects: Subject[]; roomTypes: RoomType[] }) {
  const { me } = useSession();
  const [semesterId, setSemesterId] = useState<number | null>(null);
  const [lineId, setLineId] = useState<number | null>(null);
  const [editingLine, setEditingLine] = useState<Line | null>(null);
  const [editingComponent, setEditingComponent] = useState<Component | null>(null);
  const lines = useList<Line>(semesterId ? `/api/curriculum/semesters/${semesterId}/lines` : null);
  const checks = useList<Check>(semesterId ? `/api/curriculum/semesters/${semesterId}/checks` : null);
  const comps = useList<Component>(lineId ? `/api/curriculum/lines/${lineId}/components` : null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const lineFilter = useInactiveFilter(lines.rows);
  const toggleLine = async (item: Line) => {
    const active = item.is_active !== false;
    if (active && !(await confirm({ title: 'Deactivate curriculum line?', body: `Deactivate ${item.course_code} · ${item.course_name}? It will remain visible but will no longer be used for allocation or timetable generation.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try {
      await api.patch(`/api/curriculum/lines/${item.id}`, { is_active: !active });
      await Promise.all([lines.reload(), checks.reload()]);
      setMsg({ kind: 'ok', text: `${item.course_code} ${active ? 'deactivated' : 'activated'}.` });
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const removeLine = async (item: Line) => {
    if (!(await confirm({ title: 'Delete curriculum line?', body: `Delete ${item.course_code} · ${item.course_name}? This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.del(`/api/curriculum/lines/${item.id}`); await Promise.all([lines.reload(), checks.reload()]); setMsg({ kind: 'ok', text: `${item.course_code} curriculum line deleted.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const verify = async (l: Line) => {
    try { await api.patch(`/api/curriculum/lines/${l.id}`, { verification: 'VERIFIED' }); await lines.reload(); await checks.reload(); setMsg({ kind: 'ok', text: `${l.course_code} is verified.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const removeComp = async (component: Component) => {
    if (!(await confirm({ title: 'Delete curriculum component?', body: `Delete the ${KIND[component.component_type] ?? component.component_type} component with ${component.weekly_hours} weekly hours?`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.del(`/api/curriculum/components/${component.id}`); await comps.reload(); await lines.reload(); setMsg({ kind: 'ok', text: `${KIND[component.component_type] ?? component.component_type} component deleted.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const line = lines.rows.find(l => l.id === lineId) ?? null;
  const activeRoomTypes = roomTypes.filter(type => type.is_active !== false);
  return (
    <>
      {confirmDialog}
      <div className="card"><div className="row"><Picker label="Semester" rows={semesters} value={semesterId} onChange={id => { setSemesterId(id); setLineId(null); }} idOf={s => s.id} labelOf={s => `Semester ${s.semester_no}`} required /></div>
        <p className="note">A whole semester's curriculum can also be imported from a sheet.</p></div>
      <Notice msg={msg} />
      {semesterId != null && (
        <>
          {editingLine && <QuickForm key={`edit-line-${editingLine.id}`} title={`Edit ${editingLine.course_code}`} submitLabel="Save changes" fields={[
            { name: 'subject_id', label: 'Subject', type: 'select', required: true,
              options: optionsOf(subjects.filter(subject => subject.is_active !== false || subject.id === editingLine.subject_id), subject => subject.id,
                subject => `${subject.course_code} · ${subject.course_name}${subject.is_active === false ? ' (Inactive)' : ''}`) },
            { name: 'course_code', label: 'Code', type: 'text', required: true },
            { name: 'course_name', label: 'Name', type: 'text', required: true },
            { name: 'category', label: 'Category', type: 'text', nullable: true },
            { name: 'serial_no', label: 'Serial', type: 'number', nullable: true },
            { name: 'printed_structure', label: 'L-T-P as printed', type: 'text', nullable: true },
            { name: 'credits', label: 'Credits', type: 'number', step: '0.5', nullable: true },
            { name: 'elective_group', label: 'Elective slot', type: 'text', nullable: true },
          ]} initialValues={{ ...editingLine }} onCancel={() => setEditingLine(null)} onSubmit={async b => {
            await api.patch(`/api/curriculum/lines/${editingLine.id}`, b); await lines.reload(); await checks.reload(); setEditingLine(null);
            return `Curriculum line ${String(b.course_code)} updated.`;
          }} />}
          <QuickForm title="Add a subject to this semester" submitLabel="Add" fields={[
            { name: 'subject_id', label: 'Subject', type: 'select', required: true, options: optionsOf(subjects.filter(s => s.is_active !== false), s => s.id, s => `${s.course_code} · ${s.course_name}`) },
            { name: 'serial_no', label: 'Serial', type: 'number' },
            { name: 'printed_structure', label: 'L-T-P as printed', type: 'text', placeholder: '3-0-1' },
            { name: 'credits', label: 'Credits', type: 'number', step: '0.5' },
            { name: 'elective_group', label: 'Elective slot', type: 'text', placeholder: 'PE1', hint: 'Only for an elective placeholder' },
          ]} onSubmit={async b => { await api.post('/api/curriculum/lines', { ...b, semester_id: semesterId }); await lines.reload(); await checks.reload(); return 'Added.'; }} />
          <div className="card">{lineFilter.control}<Table rows={lineFilter.visibleRows} keyOf={r => r.id} empty="No subjects in this semester yet." columns={[
            { label: 'No', render: r => r.serial_no ?? '' }, { label: 'Code', render: r => r.course_code }, { label: 'Course', render: r => r.course_name },
            { label: 'L-T-P', render: r => r.printed_structure ?? '' }, { label: 'Credits', render: r => r.credits ?? '' },
            { label: 'Elective slot', render: r => r.elective_group ?? '' },
            { label: 'Status', render: r => <ActiveLabel isActive={r.is_active !== false} /> },
            { label: 'Verified', render: r => (r.verification === 'VERIFIED' ? <span className="status PASSED">Yes</span>
              : me?.user.role === 'ADMIN' ? <button className="btn secondary" type="button" onClick={() => void verify(r)}>Verify</button> : <span className="status WARNING">Not yet</span>) },
            { label: 'Actions', render: r => <span className="row-actions">
              <button className="btn ghost small" type="button" onClick={() => setEditingLine(r)}>Edit</button>
              <button className="btn ghost small" type="button" onClick={() => void toggleLine(r)}>{r.is_active === false ? 'Activate' : 'Deactivate'}</button>
              <button className="btn secondary small" type="button" onClick={() => { setLineId(r.id); setEditingComponent(null); }}>Parts and hours</button>
              <button className="btn danger small" type="button" onClick={() => void removeLine(r)}>Delete</button>
            </span> },
          ]} /></div>
          {line && (
            <>
              {editingComponent && <QuickForm key={`edit-component-${editingComponent.id}`} title={`Edit ${KIND[editingComponent.component_type] ?? editingComponent.component_type} hours`} submitLabel="Save changes" fields={[
                { name: 'component_type', label: 'Part', type: 'select', required: true, options: Object.entries(KIND).map(([v, l]) => ({ value: v, label: l })) },
                { name: 'weekly_hours', label: 'Hours a week', type: 'number', required: true, step: '0.5' },
                { name: 'session_minutes', label: 'Minutes per session', type: 'number', required: true },
                { name: 'required_room_type_id', label: 'Room type needed', type: 'select', nullable: true,
                  options: optionsOf(roomTypes.filter(type => type.is_active !== false || type.id === editingComponent.required_room_type_id), t => t.id,
                    t => `${t.type_name}${t.is_active === false ? ' (Inactive)' : ''}`) },
                { name: 'must_be_consecutive', label: 'One block', type: 'checkbox' },
              ]} initialValues={{ ...editingComponent }} onCancel={() => setEditingComponent(null)} onSubmit={async b => {
                await api.patch(`/api/curriculum/components/${editingComponent.id}`, b); await comps.reload(); await lines.reload(); await checks.reload(); setEditingComponent(null);
                return `${String(b.component_type)} component updated.`;
              }} />}
              <QuickForm title={`Add a part to ${line.course_code}`} submitLabel="Add part" intro={<p className="note">Any change here returns the subject to "not verified".</p>} fields={[
                { name: 'component_type', label: 'Part', type: 'select', required: true, options: Object.entries(KIND).map(([v, l]) => ({ value: v, label: l })) },
                { name: 'weekly_hours', label: 'Hours a week', type: 'number', required: true, step: '0.5' },
                { name: 'session_minutes', label: 'Minutes per session', type: 'number', required: true, placeholder: '60' },
                { name: 'required_room_type_id', label: 'Room type needed', type: 'select', options: optionsOf(activeRoomTypes, t => t.id, t => t.type_name) },
                { name: 'must_be_consecutive', label: 'One block', type: 'checkbox' },
              ]} onSubmit={async b => { await api.post('/api/curriculum/components', { ...b, curriculum_line_id: line.id, batch_mode: 'NONE', batches_per_division: 1 }); await comps.reload(); await lines.reload(); await checks.reload(); return 'Part added.'; }} />
              <div className="card"><Table rows={comps.rows} keyOf={r => r.id} empty="No parts yet: the timetable cannot use this subject." columns={[
                { label: 'Part', render: r => KIND[r.component_type] ?? r.component_type }, { label: 'Hours a week', render: r => r.weekly_hours },
                { label: 'Minutes', render: r => r.session_minutes }, { label: 'Taken by', render: () => 'Whole division' },
                { label: 'Room type', render: r => roomTypes.find(t => t.id === r.required_room_type_id)?.type_name ?? '—' },
                { label: 'Actions', render: r => <span className="row-actions">
                  <button className="btn ghost small" type="button" onClick={() => setEditingComponent(r)}>Edit</button>
                  <button className="btn secondary small" type="button" onClick={() => void removeComp(r)}>Delete</button>
                </span> },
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

function OfferingsTab({ terms, semesters, subjects }: { terms: Term[]; semesters: Semester[]; subjects: Subject[] }) {
  const [termId, setTermId] = useState<number | null>(null);
  const [semesterId, setSemesterId] = useState<number | null>(null);
  const [offeringId, setOfferingId] = useState<number | null>(null);
  const lines = useList<Line>(semesterId ? `/api/curriculum/semesters/${semesterId}/lines` : null);
  const offerings = useList<Offering>(termId ? `/api/curriculum/offerings?term_id=${termId}` : null);
  const audiences = useList<Audience>(offeringId ? `/api/curriculum/offerings/${offeringId}/audiences` : null);
  const sections = useList<Section>(termId && semesterId ? `/api/academic/sections?term_id=${termId}&semester_id=${semesterId}` : null);
  const checks = useList<Check>(termId ? `/api/curriculum/terms/${termId}/offering-checks` : null);
  const [parts, setParts] = useState<Array<Component & { line: Line }>>([]);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  const loadParts = async () => {
    const out: Array<Component & { line: Line }> = [];
    const activeLines = lines.rows.filter(line => {
      const subject = subjects.find(item => item.id === line.subject_id);
      return line.is_active !== false && !!subject && subject.is_active !== false;
    });
    for (const l of activeLines) for (const c of await api.get<Component[]>(`/api/curriculum/lines/${l.id}/components`)) out.push({ ...c, line: l });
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
    const item = offerings.rows.find(o => o.id === id);
    if (!item || !(await confirm({ title: 'Deactivate offering?', body: `Deactivate ${partLabel(item.component_id)} for this term? Existing audience records will remain.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try { await api.patch(`/api/curriculum/offerings/${id}/status`, { status: 'CANCELLED' }); await offerings.reload(); await checks.reload(); setMsg({ kind: 'ok', text: `${partLabel(item.component_id)} deactivated for this term.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const reactivate = async (item: Offering) => {
    try { await api.patch(`/api/curriculum/offerings/${item.id}/status`, { status: 'ACTIVE' }); await offerings.reload(); await checks.reload(); setMsg({ kind: 'ok', text: `${partLabel(item.component_id)} activated for this term.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const partLabel = (componentId: number) => {
    const p = parts.find(x => x.id === componentId);
    return p ? `${p.line.course_code} · ${KIND[p.component_type] ?? p.component_type}` : `Part ${componentId}`;
  };
  const offered = (componentId: number) => offerings.rows.find(o => o.component_id === componentId && o.status === 'ACTIVE');
  const sectionName = (id: number) => sections.rows.find(s => s.id === id)?.section_name ?? String(id);

  return (
    <>
      {confirmDialog}
      <div className="card">
        <div className="row">
          <Picker label="Term" rows={terms} value={termId} onChange={setTermId} idOf={t => t.id} labelOf={t => `${t.parity} ${t.start_date}`} required />
          <Picker label="Semester" rows={semesters} value={semesterId} onChange={id => { setSemesterId(id); setParts([]); setOfferingId(null); }} idOf={s => s.id} labelOf={s => `Semester ${s.semester_no}`} required />
          <button className="btn secondary" type="button" disabled={!semesterId} onClick={() => void loadParts().catch(e => setMsg({ kind: 'error', text: messageOf(e) }))}>Show the subject parts</button>
        </div>
      </div>
      <Notice msg={msg} />
      {termId != null && parts.length > 0 && (
        <div className="card"><h2>Parts of the semester's subjects</h2>
        <label className="show-inactive"><input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} />Show inactive</label>
        <Table rows={parts.filter(part => showInactive || offerings.rows.find(o => o.component_id === part.id)?.status !== 'CANCELLED')} keyOf={r => r.id} empty="No active offerings. Select Show inactive to include cancelled records." columns={[
          { label: 'Part', render: r => partLabel(r.id) }, { label: 'Hours a week', render: r => r.weekly_hours },
          { label: 'In this term', render: r => {
            const o = offered(r.id);
            const existing = offerings.rows.find(item => item.component_id === r.id);
            return o ? <span><ActiveLabel isActive /><button className="btn secondary" type="button" onClick={() => setOfferingId(o.id)}>Divisions</button>{' '}
              <button className="btn secondary" type="button" onClick={() => void cancel(o.id)}>Deactivate</button></span>
              : existing ? <span><ActiveLabel isActive={false} /> <button className="btn secondary" type="button" onClick={() => void reactivate(existing)}>Activate</button></span>
              : <button className="btn" type="button" onClick={() => void offer(r.id)}>Offer</button>;
          } },
        ]} /></div>
      )}
      {offeringId != null && (
        <>
          <QuickForm title={`Who takes ${partLabel(offerings.rows.find(o => o.id === offeringId)?.component_id ?? 0)}`} submitLabel="Add" fields={[
            { name: 'section_id', label: 'Division', type: 'select', required: true, options: optionsOf(sections.rows.filter(s => s.is_active !== false), s => s.id, s => `Division ${s.section_name}`) },
          ]} onSubmit={async b => { await api.post('/api/curriculum/audiences', { ...b, offering_id: offeringId }); await audiences.reload(); await checks.reload(); return 'Added.'; }} />
          <div className="card"><Table rows={audiences.rows} keyOf={r => r.id} empty="No division takes this yet." columns={[
            { label: 'Division', render: r => sectionName(r.section_id) },
            { label: 'Teaching pattern', render: () => 'Whole division' },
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
  const [editing, setEditing] = useState<Elective | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const optionFilter = useInactiveFilter(options.rows);
  const saveSeats = async (o: Elective) => {
    try { await api.patch(`/api/curriculum/elective-options/${o.id}`, { seats: seats[o.id] === '' || seats[o.id] == null ? null : Number(seats[o.id]) }); await options.reload(); setMsg({ kind: 'ok', text: `Seats saved for ${o.elective_group} option.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const toggleOption = async (option: Elective) => {
    const active = option.is_active !== false;
    if (active && !(await confirm({ title: 'Deactivate elective option?', body: `Deactivate option ${option.elective_group}? It will remain visible but will no longer be offered to students.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try {
      await api.patch(`/api/curriculum/elective-options/${option.id}/details`, { is_active: !active });
      await options.reload();
      setMsg({ kind: 'ok', text: `Elective option ${option.elective_group} ${active ? 'deactivated' : 'activated'}.` });
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const removeOption = async (option: Elective) => {
    if (!(await confirm({ title: 'Delete elective option?', body: `Delete ${option.elective_group} option? This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
    try { await api.del(`/api/curriculum/elective-options/${option.id}`); await options.reload(); setMsg({ kind: 'ok', text: `${option.elective_group} elective option deleted.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const groups = [...new Set(optionFilter.visibleRows.map(o => o.elective_group))];
  return (
    <>
      {confirmDialog}
      <div className="card"><div className="row">
        <Picker label="Term" rows={terms} value={termId} onChange={setTermId} idOf={t => t.id} labelOf={t => `${t.parity} ${t.start_date}`} required />
        <Picker label="Semester" rows={semesters} value={semesterId} onChange={setSemesterId} idOf={s => s.id} labelOf={s => `Semester ${s.semester_no}`} required />
      </div><p className="note">Options fill the elective slots of the curriculum (for example PE1). Seats across a slot's options must cover every student.</p></div>
      <Notice msg={msg} />
      {termId != null && semesterId != null && (
        <>
          {editing && <QuickForm key={`edit-elective-${editing.id}`} title={`Edit elective option ${editing.elective_group}`} submitLabel="Save changes" fields={[
            { name: 'elective_group', label: 'Slot', type: 'text', required: true },
            { name: 'subject_id', label: 'Subject', type: 'select', required: true, options: optionsOf(subjects.filter(s => s.is_active !== false || s.id === editing.subject_id), s => s.id, s => `${s.course_code} · ${s.course_name}${s.is_active === false ? ' (Inactive)' : ''}`) },
            { name: 'seats', label: 'Seats', type: 'number', nullable: true },
          ]} initialValues={{ ...editing }} onCancel={() => setEditing(null)} onSubmit={async b => {
            await api.patch(`/api/curriculum/elective-options/${editing.id}/details`, b); await options.reload(); setEditing(null);
            return `Elective option ${String(b.elective_group)} updated.`;
          }} />}
          {!editing && <QuickForm key="add-elective-option" title="Add an option to an elective slot" submitLabel="Add option" fields={[
            { name: 'elective_group', label: 'Slot', type: 'text', required: true, placeholder: 'PE1' },
            { name: 'subject_id', label: 'Subject', type: 'select', required: true, options: optionsOf(subjects.filter(s => s.is_active !== false), s => s.id, s => `${s.course_code} · ${s.course_name}`) },
            { name: 'seats', label: 'Seats', type: 'number' },
          ]} onSubmit={async b => { await api.post('/api/curriculum/elective-options', { ...b, term_id: termId, semester_id: semesterId }); await options.reload(); return 'Option added.'; }} />}
          <div className="card">
            {optionFilter.control}
            {groups.map(g => {
              const list = optionFilter.visibleRows.filter(o => o.elective_group === g);
              const total = list.reduce((a, o) => a + (o.seats ?? 0), 0);
              return (
                <div key={g} style={{ marginBottom: 12 }}>
                  <h2>Slot {g} · {list.some(o => o.seats == null) ? 'seats not all entered' : `${total} seats in all`}</h2>
                  <Table rows={list} keyOf={r => r.id} empty="" columns={[
                    { label: 'Subject', render: r => { const s = subjects.find(x => x.id === r.subject_id); return <>{s ? `${s.course_code} · ${s.course_name}` : r.subject_id}{r.is_active === false && <div><ActiveLabel isActive={false} /></div>}</>; } },
                    { label: 'Seats', render: r => (
                      <span style={{ display: 'flex', gap: 6 }}>
                        <input aria-label={`Seats for option ${r.id}`} type="number" style={{ maxWidth: 110 }} value={seats[r.id] ?? (r.seats == null ? '' : String(r.seats))}
                          onChange={e => setSeats({ ...seats, [r.id]: e.target.value })} />
                        <button className="btn secondary" type="button" onClick={() => void saveSeats(r)}>Save</button>
                      </span>) },
                     { label: 'Status', render: r => <ActiveLabel isActive={r.is_active !== false} /> },
                     { label: 'Actions', render: r => <span className="row-actions">
                      <button className="btn ghost small" type="button" onClick={() => setEditing(r)}>Edit</button>
                      <button className="btn ghost small" type="button" onClick={() => void toggleOption(r)}>{r.is_active === false ? 'Activate' : 'Deactivate'}</button>
                      <button className="btn danger small" type="button" onClick={() => void removeOption(r)}>Delete</button>
                     </span> },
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
