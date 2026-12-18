import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Notice, Msg, QuickForm, Table, Tabs, Picker, useList, optionsOf } from '../components/kit';
import { messageOf, useSession } from '../components/Session';

interface Dept { id: number; code: string }
interface Designation { id: number; code: string; name: string }
interface Profile { id: number; dept_id: number; name: string; short_name: string | null; staff_code: string | null; designation_id: number | null; teaching_role: 'PRIMARY' | 'TEACHING_ASSISTANT' | null; user_id: number | null; is_active: boolean }
interface User { id: number; username: string; display_name: string; role: string; department_id: number | null }
interface Year { id: number; label: string }
interface Term { id: number; parity: string; start_date: string }
interface Rule { id: number; designation_id: number; max_weekly_hours: number | null; tolerance_hours: number | null; status: string }
interface DutyType { id: number; code: string; name: string }
interface Duty { id: number; duty_type_id: number; weekly_hours: number; note: string | null }
interface Service { id: number; status: string; effective_from: string; effective_to: string | null; reason: string | null }
interface Engagement { id: number; min_weekly_hours: number | null; max_weekly_hours: number | null; max_teaching_days: number | null; morning_until: string | null }
interface Entry { id: number; day_name: string; start_time: string; end_time: string; status: string; source: string; reason: string | null }
interface Workload { duty_hours: number; teaching_pending: string; result: { verdict: string; limit: number | null; tolerance: number; messages: string[] } }

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const VERDICT: Record<string, string> = { WITHIN: 'Within the limit', WARNING: 'Over the limit, within tolerance', BLOCKED: 'Over the limit', NO_LIMIT: 'No limit recorded' };

export default function FacultySetup() {
  const { me } = useSession();
  const isAdmin = me?.user.role === 'ADMIN';
  const depts = useList<Dept>('/api/academic/departments');
  const designations = useList<Designation>('/api/faculty/designations');
  const profiles = useList<Profile>('/api/faculty/profiles');
  const years = useList<Year>('/api/academic/years');
  const terms = useList<Term>('/api/academic/terms');
  const dutyTypes = useList<DutyType>('/api/faculty/duty-types');
  const users = useList<User>(isAdmin ? '/api/admin/users' : null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const designationOf = (id: number | null) => designations.rows.find(d => d.id === id)?.name ?? 'not recorded';

  const link = async (p: Profile, userId: string) => {
    try { await api.put(`/api/faculty/profiles/${p.id}/login`, { user_id: userId === '' ? null : Number(userId) }); await profiles.reload(); setMsg({ kind: 'ok', text: `Login updated for ${p.name}.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const setTeachingRole = async (p: Profile, value: string) => {
    try { await api.patch(`/api/faculty/profiles/${p.id}`, { teaching_role: value || null }); await profiles.reload(); setMsg({ kind: 'ok', text: `Teaching role updated for ${p.name}.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  return (
    <>
      <div className="card"><h2>Faculty</h2></div>
      <Notice msg={msg} />
      <Tabs tabs={[
        { key: 'people', label: 'Faculty members', body: () => (
          <>
            <QuickForm title="Add a faculty member" submitLabel="Add" fields={[
              { name: 'dept_id', label: 'Department', type: 'select', required: true, options: optionsOf(depts.rows, d => d.id, d => d.code) },
              { name: 'name', label: 'Full name', type: 'text', required: true },
              { name: 'short_name', label: 'Short name', type: 'text', placeholder: 'Neha N' },
              { name: 'staff_code', label: 'Staff code', type: 'text' },
              { name: 'designation_id', label: 'Designation', type: 'select', options: optionsOf(designations.rows, d => d.id, d => d.name) },
              { name: 'teaching_role', label: 'Teaching role', type: 'select', options: [{ value: 'PRIMARY', label: 'Primary faculty' }, { value: 'TEACHING_ASSISTANT', label: 'Teaching assistant' }] },
            ]} onSubmit={async b => { await api.post('/api/faculty/profiles', b); await profiles.reload(); return 'Faculty member added.'; }} />
            <div className="card"><Table rows={profiles.rows} keyOf={r => r.id} empty="No faculty members yet. The list can also be imported from a sheet." columns={[
              { label: 'Name', render: r => <><b>{r.name}</b>{r.short_name ? <div className="note">{r.short_name}</div> : null}</> },
              { label: 'Staff code', render: r => r.staff_code ?? '—' },
              { label: 'Designation', render: r => designationOf(r.designation_id) },
              { label: 'Teaching role', render: r => (
                <select aria-label={`Teaching role for ${r.name}`} value={r.teaching_role ?? ''} onChange={e => void setTeachingRole(r, e.target.value)}>
                  <option value="">Unclassified</option><option value="PRIMARY">Primary faculty</option><option value="TEACHING_ASSISTANT">Teaching assistant</option>
                </select>
              ) },
              { label: 'Login', render: r => isAdmin ? (
                <select aria-label={`Login for ${r.name}`} value={r.user_id ?? ''} onChange={e => void link(r, e.target.value)}>
                  <option value="">Not linked</option>
                  {users.rows.filter(u => u.role === 'FACULTY' && u.department_id === r.dept_id).map(u => <option key={u.id} value={u.id}>{u.username}</option>)}
                </select>
              ) : (r.user_id ? 'Linked' : 'Not linked') },
            ]} /></div>
          </>
        ) },
        { key: 'limits', label: 'Designations and limits', body: () => <Limits designations={designations} years={years.rows} isAdmin={isAdmin} /> },
        { key: 'duties', label: 'Duties', body: () => <Duties profiles={profiles.rows} years={years.rows} dutyTypes={dutyTypes} isAdmin={isAdmin} /> },
        { key: 'service', label: 'Service and guest terms', body: () => <ServiceTab profiles={profiles.rows} /> },
        { key: 'availability', label: 'Availability and workload', body: () => <AvailabilityTab profiles={profiles.rows} terms={terms.rows} years={years.rows} isAdmin={isAdmin} /> },
      ]} />
    </>
  );
}

function Limits({ designations, years, isAdmin }: { designations: { rows: Designation[]; reload: () => Promise<void> }; years: Year[]; isAdmin: boolean }) {
  const [yearId, setYearId] = useState<number | null>(null);
  const rules = useList<Rule>(yearId ? `/api/faculty/workload-rules?year_id=${yearId}` : null);
  return (
    <>
      {isAdmin && <QuickForm title="Add a designation" submitLabel="Add" fields={[
        { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'ASST_PROF' },
        { name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'Assistant Professor' },
      ]} onSubmit={async b => { await api.post('/api/faculty/designations', b); await designations.reload(); return 'Designation added.'; }} />}
      <div className="card"><div className="row"><Picker label="Academic year" rows={years} value={yearId} onChange={setYearId} idOf={y => y.id} labelOf={y => y.label} required /></div></div>
      {yearId != null && (
        <>
          {isAdmin && <QuickForm title="Weekly limit for a designation" submitLabel="Save limit" intro={<p className="note">A missing tolerance counts as zero. Guest lecturers have their own terms, set per person.</p>} fields={[
            { name: 'designation_id', label: 'Designation', type: 'select', required: true, options: optionsOf(designations.rows, d => d.id, d => d.name) },
            { name: 'max_weekly_hours', label: 'Hours a week', type: 'number', step: '0.5' },
            { name: 'tolerance_hours', label: 'Tolerance (hours)', type: 'number', step: '0.5' },
            { name: 'status', label: 'Status', type: 'select', required: true, options: [{ value: 'VERIFIED', label: 'Confirmed' }, { value: 'UNCONFIRMED', label: 'Not yet confirmed' }] },
          ]} onSubmit={async b => {
            await api.put('/api/faculty/workload-rules', { max_weekly_hours: null, tolerance_hours: null, ...b, year_id: yearId });
            await rules.reload(); return 'Limit saved.';
          }} />}
          <div className="card"><Table rows={rules.rows} keyOf={r => r.id} empty="No limits recorded for this year." columns={[
            { label: 'Designation', render: r => designations.rows.find(d => d.id === r.designation_id)?.name ?? '' },
            { label: 'Hours a week', render: r => r.max_weekly_hours ?? 'no limit' },
            { label: 'Tolerance', render: r => r.tolerance_hours ?? 0 },
            { label: 'Status', render: r => (r.status === 'VERIFIED' ? 'Confirmed' : 'Not yet confirmed') },
          ]} /></div>
        </>
      )}
    </>
  );
}

function Duties({ profiles, years, dutyTypes, isAdmin }: { profiles: Profile[]; years: Year[]; dutyTypes: { rows: DutyType[]; reload: () => Promise<void> }; isAdmin: boolean }) {
  const [facultyId, setFacultyId] = useState<number | null>(null);
  const [yearId, setYearId] = useState<number | null>(null);
  const duties = useList<Duty>(facultyId && yearId ? `/api/faculty/profiles/${facultyId}/duties?year_id=${yearId}` : null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const remove = async (id: number) => {
    try { await api.del(`/api/faculty/duties/${id}`); await duties.reload(); } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  return (
    <>
      {isAdmin && <QuickForm title="Add a kind of duty" submitLabel="Add" intro={<p className="note">For example: lab coordinator, mini-project evaluator, first-year teaching. Every duty counts towards weekly hours.</p>} fields={[
        { name: 'code', label: 'Code', type: 'text', required: true, placeholder: 'LAB_COORD' },
        { name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'Lab coordinator' },
      ]} onSubmit={async b => { await api.post('/api/faculty/duty-types', b); await dutyTypes.reload(); return 'Duty added.'; }} />}
      <div className="card"><div className="row">
        <Picker label="Faculty member" rows={profiles} value={facultyId} onChange={setFacultyId} idOf={p => p.id} labelOf={p => p.name} required />
        <Picker label="Academic year" rows={years} value={yearId} onChange={setYearId} idOf={y => y.id} labelOf={y => y.label} required />
      </div></div>
      <Notice msg={msg} />
      {facultyId != null && yearId != null && (
        <>
          <QuickForm title="Give a duty" submitLabel="Add duty" fields={[
            { name: 'duty_type_id', label: 'Duty', type: 'select', required: true, options: optionsOf(dutyTypes.rows, d => d.id, d => d.name) },
            { name: 'weekly_hours', label: 'Hours a week', type: 'number', required: true, step: '0.5' },
            { name: 'note', label: 'Note', type: 'text' },
          ]} onSubmit={async b => { await api.post('/api/faculty/duties', { ...b, faculty_id: facultyId, year_id: yearId }); await duties.reload(); return 'Duty added.'; }} />
          <div className="card"><Table rows={duties.rows} keyOf={r => r.id} empty="No duties this year." columns={[
            { label: 'Duty', render: r => dutyTypes.rows.find(d => d.id === r.duty_type_id)?.name ?? '' },
            { label: 'Hours a week', render: r => r.weekly_hours }, { label: 'Note', render: r => r.note ?? '' },
            { label: '', width: 100, render: r => <button className="btn secondary" type="button" onClick={() => void remove(r.id)}>Remove</button> },
          ]} /></div>
        </>
      )}
    </>
  );
}

function ServiceTab({ profiles }: { profiles: Profile[] }) {
  const [facultyId, setFacultyId] = useState<number | null>(null);
  const service = useList<Service>(facultyId ? `/api/faculty/profiles/${facultyId}/service` : null);
  const engagements = useList<Engagement>(facultyId ? `/api/faculty/profiles/${facultyId}/engagements` : null);
  return (
    <>
      <div className="card"><div className="row"><Picker label="Faculty member" rows={profiles} value={facultyId} onChange={setFacultyId} idOf={p => p.id} labelOf={p => p.name} required /></div></div>
      {facultyId != null && (
        <>
          <QuickForm title="Joining, leave or relieving" submitLabel="Save" fields={[
            { name: 'status', label: 'What', type: 'select', required: true, options: [
              { value: 'IN_SERVICE', label: 'In service (joining)' }, { value: 'ON_LEAVE', label: 'On leave' }, { value: 'RELIEVED', label: 'Relieved' }] },
            { name: 'effective_from', label: 'From', type: 'date', required: true },
            { name: 'effective_to', label: 'Until', type: 'date' },
            { name: 'reason', label: 'Reason', type: 'text' },
          ]} onSubmit={async b => { await api.post('/api/faculty/service', { ...b, faculty_id: facultyId }); await service.reload(); return 'Saved.'; }} />
          <div className="card"><Table rows={service.rows} keyOf={r => r.id} empty="No dates recorded. Without them, the person is treated as in service." columns={[
            { label: 'What', render: r => r.status.replace(/_/g, ' ').toLowerCase() }, { label: 'From', render: r => r.effective_from },
            { label: 'Until', render: r => r.effective_to ?? 'open' }, { label: 'Reason', render: r => r.reason ?? '' },
          ]} /></div>
          <QuickForm title="Guest lecturer terms" submitLabel="Save terms" intro={<p className="note">Each guest lecturer's limits are their own. A maximum entered here is strict.</p>} fields={[
            { name: 'min_weekly_hours', label: 'At least (hours a week)', type: 'number', step: '0.5' },
            { name: 'max_weekly_hours', label: 'At most (hours a week)', type: 'number', step: '0.5' },
            { name: 'max_teaching_days', label: 'Teaching days at most', type: 'number' },
            { name: 'morning_until', label: 'Classes must end by', type: 'time', placeholder: '12:30' },
          ]} onSubmit={async b => { await api.post('/api/faculty/engagements', { ...b, faculty_id: facultyId }); await engagements.reload(); return 'Saved.'; }} />
          <div className="card"><Table rows={engagements.rows} keyOf={r => r.id} empty="No guest terms recorded." columns={[
            { label: 'Hours a week', render: r => `${r.min_weekly_hours ?? '—'} to ${r.max_weekly_hours ?? '—'}` },
            { label: 'Days at most', render: r => r.max_teaching_days ?? '—' },
            { label: 'Classes end by', render: r => r.morning_until?.slice(0, 5) ?? '—' },
          ]} /></div>
        </>
      )}
    </>
  );
}

function AvailabilityTab({ profiles, terms, years, isAdmin }: { profiles: Profile[]; terms: Term[]; years: Year[]; isAdmin: boolean }) {
  const [facultyId, setFacultyId] = useState<number | null>(null);
  const [termId, setTermId] = useState<number | null>(null);
  const [yearId, setYearId] = useState<number | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [workload, setWorkload] = useState<Workload | null>(null);
  const loadEntries = async () => {
    if (facultyId == null || termId == null) { setEntries([]); return; }
    setEntries((await api.get<{ entries: Entry[] }>(`/api/faculty/profiles/${facultyId}/availability?term_id=${termId}`)).entries);
  };
  useEffect(() => { void loadEntries().catch(() => setEntries([])); }, [facultyId, termId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (facultyId == null || yearId == null) { setWorkload(null); return; }
    void api.get<Workload>(`/api/faculty/profiles/${facultyId}/workload?year_id=${yearId}`).then(setWorkload).catch(() => setWorkload(null));
  }, [facultyId, yearId]);
  return (
    <>
      <div className="card"><div className="row">
        <Picker label="Faculty member" rows={profiles} value={facultyId} onChange={setFacultyId} idOf={p => p.id} labelOf={p => p.name} required />
        <Picker label="Term" rows={terms} value={termId} onChange={setTermId} idOf={t => t.id} labelOf={t => `${t.parity} ${t.start_date}`} />
        <Picker label="Academic year (workload)" rows={years} value={yearId} onChange={setYearId} idOf={y => y.id} labelOf={y => y.label} />
      </div></div>
      {workload && (
        <div className="card">
          <h2>Workload</h2>
          <p><b>{VERDICT[workload.result.verdict] ?? workload.result.verdict}</b> · duties {workload.duty_hours} h a week
            {workload.result.limit != null ? ` · limit ${workload.result.limit} h (+${workload.result.tolerance})` : ''}</p>
          <p className="note">{workload.teaching_pending}</p>
        </div>
      )}
      {facultyId != null && termId != null && (
        <>
          <div className="card"><h2>Availability entered</h2><Table rows={entries} keyOf={r => r.id} empty="Nothing entered for this term. The timetable will not place this person." columns={[
            { label: 'Day', render: r => r.day_name }, { label: 'Time', render: r => `${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)}` },
            { label: 'Free or busy', render: r => (r.status === 'AVAILABLE' ? 'Free' : 'Busy') },
            { label: 'Entered by', render: r => (r.source === 'SUBMITTED' ? 'The faculty member' : `Office: ${r.reason ?? ''}`) },
          ]} /></div>
          {isAdmin && <QuickForm title="Office correction" submitLabel="Save correction" intro={<p className="note">A correction needs a reason. It is shown to the faculty member.</p>} fields={[
            { name: 'day_name', label: 'Day', type: 'select', required: true, options: DAYS.map(d => ({ value: d, label: d })) },
            { name: 'start_time', label: 'From', type: 'time', required: true },
            { name: 'end_time', label: 'To', type: 'time', required: true },
            { name: 'status', label: 'Free or busy', type: 'select', required: true, options: [{ value: 'AVAILABLE', label: 'Free' }, { value: 'UNAVAILABLE', label: 'Busy' }] },
            { name: 'reason', label: 'Reason', type: 'text', required: true },
          ]} onSubmit={async b => { await api.post(`/api/faculty/profiles/${facultyId}/availability/corrections`, { ...b, term_id: termId }); await loadEntries(); return 'Correction saved.'; }} />}
        </>
      )}
    </>
  );
}
