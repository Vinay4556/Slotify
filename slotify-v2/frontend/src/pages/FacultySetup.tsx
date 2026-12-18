import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { ActiveLabel, Notice, Msg, QuickForm, Table, Tabs, Picker, useConfirm, useInactiveFilter, useList, optionsOf } from '../components/kit';
import { messageOf, useSession } from '../components/Session';

interface Dept { id: number; code: string; is_active: boolean }
interface Designation { id: number; code: string; name: string; is_active: boolean }
interface Profile { id: number; dept_id: number; name: string; short_name: string | null; staff_code: string | null; email: string | null; designation_id: number | null; teaching_role: 'PRIMARY' | 'TEACHING_ASSISTANT' | null; user_id: number | null; is_active: boolean }
interface User { id: number; username: string; display_name: string; role: string; department_id: number | null; is_active: boolean }
interface Year { id: number; label: string; is_active?: boolean }
interface Term { id: number; parity: string; start_date: string; is_active?: boolean }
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
  const activeYears = years.rows.filter(y => y.is_active !== false);
  const activeTerms = terms.rows.filter(t => t.is_active !== false);
  const dutyTypes = useList<DutyType>('/api/faculty/duty-types');
  const users = useList<User>(isAdmin ? '/api/admin/users' : null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
  const [confirm, confirmElement] = useConfirm();
  const { visibleRows: visibleProfiles, control: profileFilter } = useInactiveFilter(profiles.rows);
  const designationOf = (id: number | null) => designations.rows.find(d => d.id === id)?.name ?? 'not recorded';

  const link = async (p: Profile, userId: string) => {
    try { await api.put(`/api/faculty/profiles/${p.id}/login`, { user_id: userId === '' ? null : Number(userId) }); await profiles.reload(); setMsg({ kind: 'ok', text: `Login updated for ${p.name}.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const setTeachingRole = async (p: Profile, value: string) => {
    try { await api.patch(`/api/faculty/profiles/${p.id}`, { teaching_role: value || null }); await profiles.reload(); setMsg({ kind: 'ok', text: `Teaching role updated for ${p.name}.` }); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const toggleProfile = async (p: Profile) => {
    const activate = !p.is_active;
    if (!activate && !(await confirm({ title: 'Deactivate faculty member?', body: `Deactivate ${p.name}? Their login will be blocked and existing sessions revoked.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try {
      await api.patch(`/api/faculty/profiles/${p.id}`, { is_active: activate });
      await profiles.reload();
      setMsg({ kind: 'ok', text: `${p.name} ${activate ? 'activated' : 'deactivated'}.` });
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const deleteProfile = async (p: Profile) => {
    if (!(await confirm({ title: 'Delete faculty member?', body: `Delete ${p.name}? This is only allowed if no account, assignments, preferences, or other records use this profile. Otherwise, deactivate it instead.`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api.del(`/api/faculty/profiles/${p.id}`);
      await profiles.reload();
      setMsg({ kind: 'ok', text: `${p.name} deleted.` });
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const activeDesignations = designations.rows.filter(d => d.is_active);
  const profileDesignationOptions = (editingProfile?.designation_id != null && !activeDesignations.some(d => d.id === editingProfile.designation_id))
    ? [...activeDesignations, ...designations.rows.filter(d => d.id === editingProfile.designation_id)]
    : activeDesignations;

  return (
    <>
      <div className="page-intro"><p className="page-intro-text">Faculty records, designations and workload limits. Teaching subjects are chosen by each teacher and approved under Subject approvals.</p></div>
      <Notice msg={msg} />
      {confirmElement}
      <Tabs tabs={[
        { key: 'people', label: 'Faculty members', body: () => (
          <>
            <QuickForm key={editingProfile?.id ?? 'new-profile'} title={editingProfile ? `Edit ${editingProfile.name}` : 'Add a faculty member'}
              submitLabel={editingProfile ? 'Save changes' : 'Add'} initialValues={editingProfile ? { ...editingProfile } : undefined}
              onCancel={editingProfile ? () => setEditingProfile(null) : undefined}
              fields={[
                ...(!editingProfile ? [{ name: 'dept_id', label: 'Department', type: 'select' as const, required: true, options: optionsOf(depts.rows.filter(d => d.is_active), d => d.id, d => d.code) }] : []),
                { name: 'name', label: 'Full name', type: 'text', required: true },
                { name: 'short_name', label: 'Short name', type: 'text', nullable: true, placeholder: 'Neha N' },
                { name: 'staff_code', label: 'Staff code', type: 'text', nullable: true },
                { name: 'email', label: 'College email', type: 'text', nullable: true },
                { name: 'designation_id', label: 'Designation', type: 'select', nullable: true,
                  options: optionsOf(profileDesignationOptions, d => d.id, d => `${d.name}${d.is_active ? '' : ' (Inactive)'}`) },
                { name: 'teaching_role', label: 'Teaching role', type: 'select', nullable: true,
                  options: [{ value: 'PRIMARY', label: 'Primary faculty' }, { value: 'TEACHING_ASSISTANT', label: 'Teaching assistant' }] },
              ]}
              onSubmit={async b => {
                if (editingProfile) {
                  await api.patch(`/api/faculty/profiles/${editingProfile.id}`, b);
                  await profiles.reload();
                  setMsg({ kind: 'ok', text: `${editingProfile.name} updated.` });
                  setEditingProfile(null);
                  return;
                }
                await api.post('/api/faculty/profiles', b);
                await profiles.reload();
                setMsg({ kind: 'ok', text: 'Faculty member added.' });
              }} />
            <div className="section-actions">{profileFilter}</div>
            <div className="card"><Table rows={visibleProfiles} keyOf={r => r.id} empty="No faculty members yet. The list can also be imported from a sheet." columns={[
              { label: 'Name', render: r => <><b>{r.name}</b>{r.short_name ? <div className="note">{r.short_name}</div> : null}{!r.is_active && <div><ActiveLabel isActive={false} /></div>}</> },
              { label: 'Staff code', render: r => r.staff_code ?? '—' },
              { label: 'College email', render: r => r.email ?? '—' },
              { label: 'Designation', render: r => designationOf(r.designation_id) },
              { label: 'Teaching role', render: r => (
                <select aria-label={`Teaching role for ${r.name}`} value={r.teaching_role ?? ''} onChange={e => void setTeachingRole(r, e.target.value)}>
                  <option value="">Unclassified</option><option value="PRIMARY">Primary faculty</option><option value="TEACHING_ASSISTANT">Teaching assistant</option>
                </select>
              ) },
              { label: 'Login', render: r => isAdmin ? (
                <select aria-label={`Login for ${r.name}`} value={r.user_id ?? ''} onChange={e => void link(r, e.target.value)}>
                  <option value="">Not linked</option>
                  {users.rows.filter(u => u.is_active && u.role === 'FACULTY' && u.department_id === r.dept_id).map(u => <option key={u.id} value={u.id}>{u.username}</option>)}
                </select>
              ) : (r.user_id ? 'Linked' : 'Not linked') },
              { label: 'Actions', render: r => <div className="row-actions">
                <button className="btn secondary small" type="button" onClick={() => setEditingProfile(r)}>Edit</button>
                <button className="btn secondary small" type="button" onClick={() => void toggleProfile(r)}>{r.is_active ? 'Deactivate' : 'Activate'}</button>
                <button className="btn danger small" type="button" onClick={() => void deleteProfile(r)}>Delete</button>
              </div> },
            ]} /></div>
          </>
        ) },
        { key: 'limits', label: 'Designations and limits', body: () => <Limits designations={designations} years={activeYears} isAdmin={isAdmin} /> },
        { key: 'duties', label: 'Duties', body: () => <Duties profiles={profiles.rows.filter(p => p.is_active)} years={activeYears} dutyTypes={dutyTypes} isAdmin={isAdmin} /> },
        { key: 'service', label: 'Service and guest terms', body: () => <ServiceTab profiles={profiles.rows.filter(p => p.is_active)} /> },
        { key: 'availability', label: 'Historical availability and workload', body: () => <AvailabilityTab profiles={profiles.rows.filter(p => p.is_active)} terms={activeTerms} years={activeYears} isAdmin={isAdmin} /> },
      ]} />
    </>
  );
}

function Limits({ designations, years, isAdmin }: { designations: { rows: Designation[]; reload: () => Promise<void> }; years: Year[]; isAdmin: boolean }) {
  const [yearId, setYearId] = useState<number | null>(null);
  const rules = useList<Rule>(yearId ? `/api/faculty/workload-rules?year_id=${yearId}` : null);
  const [editingDesignation, setEditingDesignation] = useState<Designation | null>(null);
  const [editingRule, setEditingRule] = useState<Rule | null>(null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [confirm, confirmElement] = useConfirm();
  const { visibleRows: visibleDesignations, control: designationFilter } = useInactiveFilter(designations.rows);
  const activeDesignations = designations.rows.filter(d => d.is_active);

  const toggleDesignation = async (item: Designation) => {
    const activate = !item.is_active;
    if (!activate && !(await confirm({ title: 'Deactivate designation?', body: `Deactivate ${item.name}? Existing faculty records remain unchanged.`, confirmLabel: 'Deactivate', danger: true }))) return;
    try {
      await api.patch(`/api/faculty/designations/${item.id}`, { is_active: activate });
      await designations.reload();
      setMsg({ kind: 'ok', text: `${item.name} ${activate ? 'activated' : 'deactivated'}.` });
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const deleteDesignation = async (item: Designation) => {
    if (!(await confirm({ title: 'Delete designation?', body: `Delete ${item.name}? If faculty profiles or workload rules use it, deletion will be refused; deactivate it instead.`, confirmLabel: 'Delete', danger: true }))) return;
    try {
      await api.del(`/api/faculty/designations/${item.id}`);
      await designations.reload();
      setMsg({ kind: 'ok', text: `${item.name} deleted.` });
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const designationOptions = editingRule && !activeDesignations.some(d => d.id === editingRule.designation_id)
    ? [...activeDesignations, ...designations.rows.filter(d => d.id === editingRule.designation_id)]
    : activeDesignations;

  return (
    <>
      {confirmElement}
      <Notice msg={msg} />
      {isAdmin && <QuickForm key={editingDesignation?.id ?? 'new-designation'}
        title={editingDesignation ? `Edit ${editingDesignation.name}` : 'Add a designation'}
        submitLabel={editingDesignation ? 'Save changes' : 'Add'}
        initialValues={editingDesignation ? { name: editingDesignation.name } : undefined}
        onCancel={editingDesignation ? () => setEditingDesignation(null) : undefined}
        fields={[
          ...(!editingDesignation ? [{ name: 'code', label: 'Code', type: 'text' as const, required: true, placeholder: 'ASST_PROF' }] : []),
          { name: 'name', label: 'Name', type: 'text', required: true, placeholder: 'Assistant Professor' },
        ]} onSubmit={async b => {
          if (editingDesignation) {
            await api.patch(`/api/faculty/designations/${editingDesignation.id}`, b);
            await designations.reload();
            setMsg({ kind: 'ok', text: `${editingDesignation.name} updated.` });
            setEditingDesignation(null);
            return;
          }
          await api.post('/api/faculty/designations', b);
          await designations.reload();
          setMsg({ kind: 'ok', text: 'Designation added.' });
        }} />}
      <div className="section-actions">{designationFilter}</div>
      <div className="card"><Table rows={visibleDesignations} keyOf={d => d.id} empty="No designations recorded." columns={[
        { label: 'Code', render: d => d.code },
        { label: 'Name', render: d => <>{d.name} {!d.is_active && <ActiveLabel isActive={false} />}</> },
        { label: 'Actions', render: d => isAdmin ? <div className="row-actions">
          <button className="btn secondary small" type="button" onClick={() => setEditingDesignation(d)}>Edit</button>
          <button className="btn secondary small" type="button" onClick={() => void toggleDesignation(d)}>{d.is_active ? 'Deactivate' : 'Activate'}</button>
          <button className="btn danger small" type="button" onClick={() => void deleteDesignation(d)}>Delete</button>
        </div> : <ActiveLabel isActive={d.is_active} /> },
      ]} /></div>
      <div className="card"><div className="row"><Picker label="Academic year" rows={years} value={yearId} onChange={setYearId} idOf={y => y.id} labelOf={y => y.label} required /></div></div>
      {yearId != null && (
        <>
          {isAdmin && <QuickForm key={editingRule?.id ?? `new-rule-${yearId}`}
            title={editingRule ? 'Edit weekly limit' : 'Weekly limit for a designation'}
            submitLabel={editingRule ? 'Save changes' : 'Save limit'}
            initialValues={editingRule ? { ...editingRule, year_id: yearId } : undefined}
            onCancel={editingRule ? () => setEditingRule(null) : undefined}
            intro={<p className="note">A missing tolerance counts as zero. Guest lecturers have their own terms, set per person.</p>} fields={[
            { name: 'designation_id', label: 'Designation', type: 'select', required: true, options: optionsOf(designationOptions, d => d.id, d => `${d.name}${d.is_active ? '' : ' (Inactive)'}`) },
            { name: 'max_weekly_hours', label: 'Hours a week', type: 'number', step: '0.5' },
            { name: 'tolerance_hours', label: 'Tolerance (hours)', type: 'number', step: '0.5' },
            { name: 'status', label: 'Status', type: 'select', required: true, options: [{ value: 'VERIFIED', label: 'Confirmed' }, { value: 'UNCONFIRMED', label: 'Not yet confirmed' }] },
          ]} onSubmit={async b => {
            if (editingRule) {
              await api.patch(`/api/faculty/workload-rules/${editingRule.id}`, b);
              await rules.reload();
              setMsg({ kind: 'ok', text: `Workload limit for ${designations.rows.find(d => d.id === editingRule.designation_id)?.name ?? 'designation'} updated.` });
              setEditingRule(null);
              return;
            }
            await api.put('/api/faculty/workload-rules', { max_weekly_hours: null, tolerance_hours: null, ...b, year_id: yearId });
            await rules.reload();
            setMsg({ kind: 'ok', text: 'Workload limit saved.' });
          }} />}
          <div className="card"><Table rows={rules.rows} keyOf={r => r.id} empty="No limits recorded for this year." columns={[
            { label: 'Designation', render: r => designations.rows.find(d => d.id === r.designation_id)?.name ?? '' },
            { label: 'Hours a week', render: r => r.max_weekly_hours ?? 'no limit' },
            { label: 'Tolerance', render: r => r.tolerance_hours ?? 0 },
            { label: 'Status', render: r => (r.status === 'VERIFIED' ? 'Confirmed' : 'Not yet confirmed') },
            { label: 'Actions', render: r => isAdmin ? <button className="btn secondary small" type="button" onClick={() => setEditingRule(r)}>Edit</button> : null },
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
          <div className="card"><h2>Historical faculty availability</h2><p className="note">Kept for reference only. Faculty availability no longer affects allocation or timetable generation.</p><Table rows={entries} keyOf={r => r.id} empty="No historical availability record for this term." columns={[
            { label: 'Day', render: r => r.day_name }, { label: 'Time', render: r => `${r.start_time.slice(0, 5)}–${r.end_time.slice(0, 5)}` },
            { label: 'Free or busy', render: r => (r.status === 'AVAILABLE' ? 'Free' : 'Busy') },
            { label: 'Entered by', render: r => (r.source === 'SUBMITTED' ? 'The faculty member' : `Office: ${r.reason ?? ''}`) },
          ]} /></div>
          {isAdmin && <QuickForm title="Add a historical record" submitLabel="Save record" intro={<p className="note">A reason is required. This record is retained for reference and does not constrain scheduling.</p>} fields={[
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
