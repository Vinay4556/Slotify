import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, RequestFailed } from '../api/client';
import { Notice, Msg, Table, useList } from '../components/kit';
import { messageOf, useSession } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';
import { useOptionalAcademicContext } from '../components/AcademicContext';

interface Assigned { assignment_id: number; faculty: string; role: string; status: string; source: string; weekly_hours: number; is_locked?: boolean; lock_reason?: string | null }
interface PlanRow { audience_id: number; subject_code: string; subject_name: string; component: string; division: string | null; batch: string | null;
  required_role: string; assigned: Assigned[]; blockers: string[] }
interface Profile { id: number; name: string; is_active: boolean }
interface Semester { id: number; semester_no: number; scheme_id: number; is_active: boolean }
interface Scheme { id: number; program_id: number; is_active: boolean }
interface Program { id: number; dept_id: number; is_active: boolean }
interface TermSemester { id: number; term_id: number; semester_id: number; is_active: boolean }
interface DemandItem { audience_id: number; semester_id: number; subject_code: string; subject_name: string; component: string; division: string | null; batch: string | null;
  required_role: string; required_weekly_hours: number; assigned_hours: number; remaining_hours: number; assignments: Array<{ id: number; status: string; is_locked?: boolean }>;
  ready: boolean; warnings: string[] }
interface Demand { semester_ids: number[]; total_required_hours: number; assigned_hours: number; remaining_hours: number; items: DemandItem[]; issues: Array<Record<string, unknown>>; warnings: string[] }
interface AllocationReadiness extends Demand { allocation_complete: boolean; finalized: boolean; ready: boolean; blockers: string[] }
interface Proposed { requirement_id: number | string; audience_id: number; semester_id: number; subject_id: number; role: string; faculty_id: number; weekly_hours: number;
  status: 'PROPOSED' | 'PROTECTED_FINAL' | 'PROTECTED_LOCKED'; assignment_id?: number; source?: string; override_reason?: string; workload_warnings?: string[] }
interface AllocationException { code: string; message?: string; audience_id?: number; reasons?: string[]; messages?: string[] }
interface OptimizerResult { status: 'OPTIMAL' | 'BUDGET_EXHAUSTED' | 'INFEASIBLE'; optimal: boolean; nodes_visited: number; assignments: Proposed[]; exceptions: AllocationException[] }
interface Preview { id: number; term_id: number; department_id: number; semester_ids: number[]; status: 'PREVIEW' | 'APPLIED' | 'STALE'; optimizer_status: OptimizerResult['status']; optimal: boolean;
  created_at: string; result: OptimizerResult; settings: { search_budget: number; override_reason: string | null; audience_ids: number[] | null } }
interface PreviewValidation { current: boolean; optimizer_status: string; optimal: boolean; exceptions: AllocationException[]; apply_requires_accept_suboptimal: boolean }

const ROLE: Record<string, string> = { LECTURER: 'Lecturer', TUTOR: 'Tutor', LAB_LEAD: 'Lab lead', LAB_ASSISTANT: 'Lab assistant' };
const nice = (s: string) => s.toLowerCase().replaceAll('_', ' ');

function useResource<T>(path: string | null) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(async () => {
    if (!path) { setValue(null); return; }
    try { setValue(await api.get<T>(path)); setError(''); }
    catch (e) { setError(messageOf(e)); setValue(null); }
  }, [path]);
  useEffect(() => { void reload(); }, [reload]);
  return { value, error, reload };
}

export default function Allocation() {
  const { me, can } = useSession();
  const academic = useOptionalAcademicContext();
  const { terms, termId, setTermId } = useTerms();
  const isAdmin = me?.user.role === 'ADMIN';
  const departmentId = academic?.value?.context.department_id ?? me?.user.department_id ?? null;
  const plan = useList<PlanRow>(termId ? `/api/allocation/terms/${termId}/plan` : null);
  const profiles = useList<Profile>('/api/faculty/profiles');
  const links = useList<TermSemester>(termId ? `/api/academic/term-semesters?term_id=${termId}` : null);
  const semesters = useList<Semester>('/api/academic/semesters');
  const schemes = useList<Scheme>('/api/academic/schemes');
  const programs = useList<Program>('/api/academic/programs');
  const linkedSemesterOptions = useMemo(() => {
    const schemeById = new Map(schemes.rows.map(row => [row.id, row]));
    const programById = new Map(programs.rows.map(row => [row.id, row]));
    return links.rows.filter(link => link.is_active).flatMap(link => {
      const semester = semesters.rows.find(s => s.id === link.semester_id && s.is_active !== false);
      if (!semester) return [];
      const scheme = schemeById.get(semester.scheme_id);
      const owner = scheme ? programById.get(scheme.program_id)?.dept_id : undefined;
      return departmentId == null || owner === departmentId ? [{ ...semester, owner }] : [];
    }).sort((a, b) => a.semester_no - b.semester_no);
  }, [links.rows, semesters.rows, schemes.rows, programs.rows, departmentId]);
  const optionKey = linkedSemesterOptions.map(s => s.id).join(',');
  const [selectedSemesters, setSelectedSemesters] = useState<number[]>([]);
  useEffect(() => { setSelectedSemesters(optionKey ? optionKey.split(',').map(Number) : []); }, [termId, optionKey]);
  const semesterIdsQuery = [...selectedSemesters].sort((a, b) => a - b).join(',');
  const demand = useResource<Demand>(termId && semesterIdsQuery ? `/api/allocation/terms/${termId}/demand?semester_ids=${semesterIdsQuery}` : null);
  const readiness = useResource<AllocationReadiness>(termId && semesterIdsQuery ? `/api/allocation/terms/${termId}/readiness?semester_ids=${semesterIdsQuery}` : null);
  const history = useList<Preview>(termId ? `/api/allocation/terms/${termId}/previews` : null);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [pick, setPick] = useState<Record<number, string>>({});
  const [reason, setReason] = useState<Record<number, string>>({});
  const [replacing, setReplacing] = useState<{ id: number; label: string } | null>(null);
  const [rep, setRep] = useState({ faculty_id: '', effective_from: '', reason: '' });
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [previewDetail, setPreviewDetail] = useState<Preview | null>(null);
  const [validation, setValidation] = useState<PreviewValidation | null>(null);
  const [searchBudget, setSearchBudget] = useState('100000');
  const [overrideEnabled, setOverrideEnabled] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [replaceDrafts, setReplaceDrafts] = useState(false);
  const [acceptSuboptimal, setAcceptSuboptimal] = useState(false);
  const [activeTab, setActiveTab] = useState<'overview' | 'preview' | 'manual'>('overview');
  const [partialMode, setPartialMode] = useState(false);
  const [selectedAudiences, setSelectedAudiences] = useState<number[]>([]);
  const [lockTarget, setLockTarget] = useState<{ id: number; locked: boolean; faculty: string } | null>(null);
  const [lockReason, setLockReason] = useState('');

  useEffect(() => { setPreviewId(null); setPreviewDetail(null); setValidation(null); }, [termId]);

  useEffect(() => {
    if (previewId == null) { setPreviewDetail(null); setValidation(null); return; }
    let live = true;
    void api.get<Preview>(`/api/allocation/previews/${previewId}`).then(p => { if (live) setPreviewDetail(p); })
      .catch(e => { if (live) setMsg({ kind: 'error', text: messageOf(e) }); });
    void api.get<PreviewValidation>(`/api/allocation/previews/${previewId}/validation`).then(v => { if (live) setValidation(v); })
      .catch(e => { if (live) setValidation(null); if (live) setMsg({ kind: 'error', text: messageOf(e) }); });
    setReplaceDrafts(false); setAcceptSuboptimal(false);
    return () => { live = false; };
  }, [previewId]);

  const assign = async (row: PlanRow) => {
    const facultyId = Number(pick[row.audience_id] ?? '');
    if (!facultyId) { setMsg({ kind: 'error', text: 'Choose a teacher first.' }); return; }
    try {
      const out = await api.post<{ warnings: string[]; weekly_load_after: number }>('/api/allocation/assignments',
        { audience_id: row.audience_id, faculty_id: facultyId, override_reason: (reason[row.audience_id] ?? '').trim() || null });
      setMsg(out.warnings.length ? { kind: 'warn', text: `Assigned. Weekly load is now ${out.weekly_load_after} hours. Please note:`, list: out.warnings }
        : { kind: 'ok', text: `Assigned. Weekly load is now ${out.weekly_load_after} hours.` });
      await Promise.all([plan.reload(), demand.reload(), readiness.reload()]);
    } catch (e) {
      if (e instanceof RequestFailed && e.code === 'NO_ACCEPTED_PREFERENCE') setMsg({ kind: 'error', text: 'This teacher did not choose this subject. Only the administrator can assign them, with a reason.' });
      else setMsg({ kind: 'error', text: messageOf(e) });
    }
  };
  const revoke = async (id: number) => {
    try { await api.del(`/api/allocation/assignments/${id}`); await Promise.all([plan.reload(), demand.reload(), readiness.reload()]); setMsg(null); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const finalize = async () => {
    if (termId == null) return;
    try { const out = await api.post<{ finalized: number }>(`/api/allocation/terms/${termId}/finalize`); setMsg({ kind: 'ok', text: `${out.finalized} assignment(s) are now final.` }); await Promise.all([plan.reload(), demand.reload(), readiness.reload()]); }
    catch (e) {
      if (e instanceof RequestFailed && e.code === 'UNFILLED') setMsg({ kind: 'error', text: e.message, list: (e.details as { open?: string[] })?.open ?? [] });
      else setMsg({ kind: 'error', text: messageOf(e) });
    }
  };
  const replace = async () => {
    if (!replacing) return;
    try {
      await api.post(`/api/allocation/assignments/${replacing.id}/replace`, { faculty_id: Number(rep.faculty_id), effective_from: rep.effective_from, reason: rep.reason });
      setMsg({ kind: 'ok', text: `Replaced from ${rep.effective_from}.` }); setReplacing(null); setRep({ faculty_id: '', effective_from: '', reason: '' }); await Promise.all([plan.reload(), demand.reload(), readiness.reload()]);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const submitLock = async () => {
    if (!lockTarget) return;
    try {
      await api.post(`/api/allocation/assignments/${lockTarget.id}/lock`, { locked: lockTarget.locked, reason: lockReason.trim() });
      setMsg({ kind: 'ok', text: lockTarget.locked ? 'Draft assignment locked; regeneration will preserve it.' : 'Draft assignment unlocked.' });
      setLockTarget(null); setLockReason(''); await Promise.all([plan.reload(), demand.reload(), readiness.reload()]);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const makePreview = async () => {
    if (!termId || !departmentId || selectedSemesters.length === 0) return;
    setPreviewBusy(true); setMsg(null);
    try {
      const created = await api.post<Preview>(`/api/allocation/terms/${termId}/previews`, {
        department_id: isAdmin ? departmentId : undefined, semester_ids: selectedSemesters, search_budget: Number(searchBudget),
        ...(partialMode ? { audience_ids: selectedAudiences } : {}),
        ...(isAdmin && overrideEnabled ? { admin_override: true, override_reason: overrideReason.trim() } : {}),
      });
      setPreviewId(created.id); setActiveTab('preview'); setMsg({ kind: created.optimizer_status === 'OPTIMAL' ? 'ok' : 'warn',
        text: created.optimizer_status === 'OPTIMAL' ? 'Preview generated. Review it before applying.' : `Preview generated with status ${nice(created.optimizer_status)}. Review its exceptions before continuing.` });
      await history.reload();
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
    finally { setPreviewBusy(false); }
  };
  const applyPreview = async () => {
    if (!previewId) return;
    try {
      const applied = await api.post<{ status: string; assignment_ids: number[]; optimizer_status: string; optimal: boolean }>(`/api/allocation/previews/${previewId}/apply`, {
        replace_drafts: replaceDrafts, accept_suboptimal: acceptSuboptimal,
      });
      setMsg({ kind: 'ok', text: `${applied.assignment_ids.length} proposed assignment(s) saved as drafts. Review and finalize them in Manual corrections.` });
      await Promise.all([history.reload(), plan.reload(), demand.reload(), readiness.reload()]);
      setPreviewId(null);
    } catch (e) {
      if (e instanceof RequestFailed && e.code === 'PREVIEW_STALE') {
        setValidation(current => current ? { ...current, current: false } : current);
        setPreviewDetail(current => current ? { ...current, status: 'STALE' } : current);
        await history.reload();
        setMsg({ kind: 'warn', text: 'The source data changed. This preview is now stale; generate a new preview before applying.' });
      } else setMsg({ kind: 'error', text: messageOf(e) });
    }
  };

  const open = plan.rows.filter(r => r.blockers.length > 0).length;
  const targetAudienceIds = previewDetail?.settings.audience_ids ?? (demand.value?.items ?? []).map(i => i.audience_id);
  const targetAudienceSet = new Set(targetAudienceIds);
  const scopeDraftCount = plan.rows.filter(row => targetAudienceSet.has(row.audience_id)).flatMap(row => row.assigned).filter(a => a.status === 'DRAFT' && !a.is_locked).length;
  const exceptions = previewDetail?.result.exceptions ?? [];
  const assignments = previewDetail?.result.assignments ?? [];
  const audienceById = new Map((demand.value?.items ?? []).map(item => [item.audience_id, item]));
  const profileById = new Map(profiles.rows.map(p => [p.id, p.name]));

  return <>
    <div className="card">
      <h2>Faculty allocation</h2>
      <div className="row">
        <TermPicker terms={terms} termId={termId} onChange={setTermId} />
        {can('assignments.finalize') && <button className="btn secondary" type="button" onClick={() => void finalize()}>Finalize current drafts</button>}
      </div>
      <p className="note">Choose the semesters for a year-wide workload check. Automatic allocation is shown as a preview first; applying it saves draft assignments for review.</p>
      <div className="row" aria-label="Selected semesters">
        {linkedSemesterOptions.map(semester => <label key={semester.id} style={{ flex: '0 0 auto' }}>
          <input type="checkbox" aria-label={`Semester ${semester.semester_no}`} checked={selectedSemesters.includes(semester.id)} style={{ width: 'auto', marginRight: 7 }}
            onChange={e => setSelectedSemesters(current => e.target.checked ? [...current, semester.id] : current.filter(id => id !== semester.id))} />
          Semester {semester.semester_no}
        </label>)}
        {linkedSemesterOptions.length === 0 && <span className="note">No active semesters are linked to this term and department.</span>}
      </div>
    </div>
    <Notice msg={msg} />
    <div className="tabs" role="tablist" aria-label="Allocation views">
      {([{ id: 'overview', label: 'Overview & readiness' }, { id: 'preview', label: 'Preview & history' }, { id: 'manual', label: 'Manual corrections' }] as const).map(tab =>
        <button key={tab.id} type="button" role="tab" aria-selected={activeTab === tab.id} className={activeTab === tab.id ? 'tab active' : 'tab'} onClick={() => setActiveTab(tab.id)}>{tab.label}</button>)}
    </div>

    {activeTab === 'overview' && <>
      {demand.error && <Notice msg={{ kind: 'error', text: demand.error }} />}
      {readiness.error && <Notice msg={{ kind: 'error', text: readiness.error }} />}
      {demand.value && readiness.value && <>
        <div className={`msg ${readiness.value.ready ? 'ok' : 'warn'}`} role="status">
          {readiness.value.ready ? 'Allocation is complete and finalized for this selected scope.' : `${readiness.value.remaining_hours} weekly hour(s) remain unallocated; ${readiness.value.blockers.length} readiness item(s) need attention.`}
        </div>
        <div className="row allocation-metrics">
          <div className="card"><strong>{demand.value.items.length}</strong><div className="note">Teaching requirements</div></div>
          <div className="card"><strong>{demand.value.total_required_hours}</strong><div className="note">Required hours / week</div></div>
          <div className="card"><strong>{demand.value.assigned_hours}</strong><div className="note">Already assigned</div></div>
          <div className="card"><strong>{demand.value.remaining_hours}</strong><div className="note">Remaining</div></div>
        </div>
        <div className="card"><h2>Readiness and exceptions</h2>
          {readiness.value.blockers.length === 0 && demand.value.issues.length === 0 ? <p className="note">No allocation blockers for this semester scope.</p> : <ul className="allocation-exceptions">
            {readiness.value.blockers.map((item, i) => <li key={`b${i}`}>{item}</li>)}
            {demand.value.issues.map((issue, i) => <li key={`i${i}`}>{String(issue.subject_code ?? 'Teaching requirement')}: {(issue.warnings as string[] | undefined)?.join('; ') ?? 'Demand needs review'}</li>)}
          </ul>}
          {demand.value.warnings.length > 0 && <><h3>Scope warnings</h3><ul className="allocation-exceptions">{demand.value.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></>}
        </div>
        <div className="card"><h2>Demand by division and batch</h2><Table rows={demand.value.items} keyOf={i => i.audience_id} empty="No active teaching demand in this scope." columns={[
          { label: 'Semester', render: i => linkedSemesterOptions.find(s => s.id === i.semester_id)?.semester_no ?? i.semester_id },
          { label: 'Subject', render: i => <><b>{i.subject_code}</b><div className="note">{i.subject_name}</div></> },
          { label: 'Part', render: i => i.component }, { label: 'Division / batch', render: i => `${i.division ?? '—'}${i.batch ? ` · ${i.batch}` : ''}` },
          { label: 'Role', render: i => ROLE[i.required_role] ?? i.required_role }, { label: 'Required', render: i => `${i.required_weekly_hours} h/wk` },
          { label: 'Assigned / remaining', render: i => `${i.assigned_hours} / ${i.remaining_hours} h` },
          { label: 'Status', render: i => <>{i.warnings.length ? <span className="status BLOCKER">Needs review</span> : i.remaining_hours === 0 ? <span className="status PASSED">Assigned</span> : <span className="status WARNING">Open</span>}{i.assignments.some(a => a.is_locked) && <div><span className="status PASSED">Locked</span></div>}</> },
          ...(partialMode ? [{ label: 'Regenerate', render: (i: DemandItem) => <input aria-label={`Regenerate ${i.subject_code} ${i.division ?? ''} ${i.batch ?? ''}`} type="checkbox" style={{ width: 'auto' }} checked={selectedAudiences.includes(i.audience_id)} onChange={e => setSelectedAudiences(current => e.target.checked ? [...current, i.audience_id] : current.filter(id => id !== i.audience_id))} /> }] : []),
        ]} /></div>
        <div className="card">
          <h2>Generate automatic preview</h2>
          <label><input type="checkbox" aria-label="Regenerate selected requirements only" checked={partialMode} style={{ width: 'auto', marginRight: 8 }} onChange={e => { setPartialMode(e.target.checked); setSelectedAudiences([]); }} />Regenerate selected requirements only</label>
          {partialMode && <p className="note">Select one or more rows in the demand table above. Assignments outside this list, locked assignments, and FINAL assignments are preserved.</p>}
          <div className="row">
            <label><span>Search budget</span><input type="number" min="1" max="2000000" value={searchBudget} onChange={e => setSearchBudget(e.target.value)} /></label>
            {isAdmin && <label style={{ flex: '0 0 auto' }}><input type="checkbox" checked={overrideEnabled} style={{ width: 'auto', marginRight: 7 }} onChange={e => setOverrideEnabled(e.target.checked)} />Allow administrator preference override</label>}
            {isAdmin && overrideEnabled && <label><span>Override reason</span><input value={overrideReason} maxLength={255} onChange={e => setOverrideReason(e.target.value)} /></label>}
          </div>
          <button className="btn" type="button" disabled={previewBusy || !termId || !departmentId || selectedSemesters.length === 0 || (partialMode && selectedAudiences.length === 0) || Number(searchBudget) < 1 || (overrideEnabled && overrideReason.trim().length < 3)} onClick={() => void makePreview()}>
            {previewBusy ? 'Building preview…' : 'Generate preview'}
          </button>
        </div>
      </>}
    </>}

    {activeTab === 'preview' && <>
      <div className="card"><h2>Preview history</h2>
        {history.error && <Notice msg={{ kind: 'error', text: history.error }} />}
        {history.rows.length === 0 ? <p className="note">No previews have been generated for this term yet.</p> : <div className="scroll"><table><thead><tr><th>Created</th><th>Semester scope</th><th>Search result</th><th>State</th><th /></tr></thead><tbody>
          {history.rows.slice().sort((a, b) => b.id - a.id).map(p => <tr key={p.id}><td>{new Date(p.created_at).toLocaleString()}</td>
            <td>{p.semester_ids.map(id => `Sem ${linkedSemesterOptions.find(s => s.id === id)?.semester_no ?? id}`).join(', ')}</td>
            <td><span className={`status ${p.optimizer_status === 'OPTIMAL' ? 'PASSED' : p.optimizer_status === 'BUDGET_EXHAUSTED' ? 'WARNING' : 'BLOCKER'}`}>{nice(p.optimizer_status)}{p.optimal ? ' · optimal' : ' · not proven optimal'}</span></td>
            <td>{nice(p.status)}</td><td><button className="btn secondary" type="button" onClick={() => setPreviewId(p.id)}>Review</button></td></tr>)}
        </tbody></table></div>}
      </div>
      {previewDetail && <>
        <div className="card"><h2>Preview #{previewDetail.id}</h2>
          <p><span className={`status ${previewDetail.optimizer_status === 'OPTIMAL' ? 'PASSED' : previewDetail.optimizer_status === 'BUDGET_EXHAUSTED' ? 'WARNING' : 'BLOCKER'}`}>{nice(previewDetail.optimizer_status)}{previewDetail.optimal ? ' · proven optimal' : ' · optimality not proven'}</span></p>
          <p className="note">{previewDetail.result.assignments.length} proposed or protected assignment(s), {exceptions.length} exception(s), {previewDetail.result.nodes_visited} search node(s).</p>
          {validation && <div className={`msg ${validation.current ? 'ok' : 'warn'}`} role="status">{validation.current ? 'Preview inputs still match the current data.' : 'This preview is stale or no longer matches the current data. Generate a new preview.'}</div>}
          {exceptions.length > 0 && <><h3>Exceptions to resolve</h3><ul className="allocation-exceptions">{exceptions.map((ex, i) => <li key={`${ex.code}-${i}`}><b>{nice(ex.code)}</b>{ex.audience_id ? ` · requirement ${ex.audience_id}` : ''}: {ex.message ?? ex.messages?.join('; ') ?? ex.reasons?.join('; ') ?? 'Review this requirement.'}</li>)}</ul></>}
          <div className="scroll"><Table rows={assignments} keyOf={a => `${a.requirement_id}-${a.audience_id}`} empty="No assignments were proposed." columns={[
            { label: 'Requirement', render: a => { const item = audienceById.get(a.audience_id); return item ? <><b>{item.subject_code}</b><div className="note">Sem {linkedSemesterOptions.find(s => s.id === item.semester_id)?.semester_no ?? item.semester_id} · {item.division ?? '—'}{item.batch ? ` · ${item.batch}` : ''} · {item.component}</div></> : `Audience ${a.audience_id}`; } },
            { label: 'Faculty', render: a => profileById.get(a.faculty_id) ?? `Faculty ${a.faculty_id}` },
            { label: 'Role / hours', render: a => `${ROLE[a.role] ?? a.role} · ${a.weekly_hours} h/wk` },
            { label: 'Allocation state', render: a => a.status === 'PROTECTED_FINAL' ? <span className="status PASSED">Existing final · protected</span> : a.status === 'PROTECTED_LOCKED' ? <span className="status PASSED">Locked draft · protected</span> : <span className="status WARNING">Proposed draft</span> },
            { label: 'Basis', render: a => a.source === 'OVERRIDE' ? `Administrator override${a.override_reason ? `: ${a.override_reason}` : ''}` : a.status === 'PROTECTED_FINAL' ? 'Existing final assignment' : 'Accepted preference' },
            { label: 'Workload notes', render: a => a.workload_warnings?.join('; ') ?? '—' },
          ]} /></div>
          {previewDetail.settings.override_reason && <p className="note">Administrator override reason: {previewDetail.settings.override_reason}</p>}
          {previewDetail.status === 'PREVIEW' && <div className="card allocation-apply">
            {scopeDraftCount > 0 && <label><input aria-label="Replace existing draft allocations" type="checkbox" checked={replaceDrafts} style={{ width: 'auto', marginRight: 8 }} onChange={e => setReplaceDrafts(e.target.checked)} />I understand that {scopeDraftCount} existing draft assignment(s) in this selected scope will be superseded.</label>}
            {previewDetail.optimizer_status === 'BUDGET_EXHAUSTED' && <label><input aria-label="Accept non-optimal allocation result" type="checkbox" checked={acceptSuboptimal} style={{ width: 'auto', marginRight: 8 }} onChange={e => setAcceptSuboptimal(e.target.checked)} />I accept this feasible result even though the search did not prove it optimal.</label>}
            <button className="btn" type="button" disabled={!validation?.current || exceptions.length > 0 || assignments.length === 0 || (scopeDraftCount > 0 && !replaceDrafts) || (previewDetail.optimizer_status === 'BUDGET_EXHAUSTED' && !acceptSuboptimal)} onClick={() => void applyPreview()}>Apply as draft assignments</button>
            <span className="note" style={{ marginLeft: 10 }}>Applying never finalizes assignments. Review them in Manual corrections and finalize when ready.</span>
          </div>}
        </div>
      </>}
    </>}

    {activeTab === 'manual' && <>
      <div className="card"><h2>Manual corrections and finalization</h2>
        <p className="note">{plan.rows.length} class(es) need a teacher; {open} still without one. Drafts can be removed; final assignments can only be changed with a reason.</p>
        {can('assignments.finalize') && <button className="btn" type="button" onClick={() => void finalize()}>Make the allocation final</button>}
      </div>
      {replacing && <div className="card" aria-label="Replace a teacher"><h2>Replace the teacher of {replacing.label}</h2>
        <div className="row"><label><span>New teacher</span><select value={rep.faculty_id} onChange={e => setRep({ ...rep, faculty_id: e.target.value })}><option value="">Choose</option>{profiles.rows.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label><span>From</span><input type="date" value={rep.effective_from} onChange={e => setRep({ ...rep, effective_from: e.target.value })} /></label>
          <label><span>Reason</span><input value={rep.reason} onChange={e => setRep({ ...rep, reason: e.target.value })} /></label></div>
        <button className="btn" type="button" disabled={!rep.faculty_id || !rep.effective_from || rep.reason.trim().length < 3} onClick={() => void replace()}>Replace</button>
        <button className="btn secondary" type="button" style={{ marginLeft: 8 }} onClick={() => setReplacing(null)}>Cancel</button>
      </div>}
      {lockTarget && <div className="card" aria-label="Change assignment lock"><h2>{lockTarget.locked ? 'Lock' : 'Unlock'} {lockTarget.faculty}'s draft assignment?</h2>
        <p className="note">{lockTarget.locked ? 'Locked assignments are fixed during automatic regeneration.' : 'After unlocking, this draft may be changed by regeneration.'}</p>
        <label><span>Reason</span><input aria-label="Lock change reason" maxLength={255} value={lockReason} onChange={e => setLockReason(e.target.value)} /></label>
        <button className="btn" type="button" disabled={lockReason.trim().length < 3} onClick={() => void submitLock()}>{lockTarget.locked ? 'Lock assignment' : 'Unlock assignment'}</button>
        <button className="btn secondary" type="button" style={{ marginLeft: 8 }} onClick={() => { setLockTarget(null); setLockReason(''); }}>Cancel</button>
      </div>}
      <div className="card"><Table rows={plan.rows} keyOf={r => r.audience_id} empty="Nothing to allocate: no subject is offered to a division in this term yet." columns={[
        { label: 'Subject', render: r => <><b>{r.subject_code}</b><div className="note">{r.subject_name}</div></> },
        { label: 'Part', render: r => r.component.charAt(0) + r.component.slice(1).toLowerCase() },
        { label: 'Division', render: r => `${r.division ?? ''}${r.batch ? ` · ${r.batch}` : ''}` },
        { label: 'Teacher', render: r => r.assigned.length === 0 ? <span className="status BLOCKER">None yet</span> : r.assigned.map(a => <div key={a.assignment_id}>
          {a.faculty} <span className="note">({ROLE[a.role] ?? a.role}, {a.weekly_hours} h{a.source === 'OVERRIDE' ? ', assigned without preference' : ''}, {a.status === 'FINAL' ? 'final' : 'draft'})</span>{' '}
          {a.status === 'DRAFT' ? <>{a.is_locked && <span className="status PASSED">Locked</span>}{a.is_locked
            ? <button className="btn secondary" type="button" onClick={() => setLockTarget({ id: a.assignment_id, locked: false, faculty: a.faculty })}>Unlock</button>
            : <><button className="btn secondary" type="button" onClick={() => setLockTarget({ id: a.assignment_id, locked: true, faculty: a.faculty })}>Lock</button><button className="btn secondary" type="button" onClick={() => void revoke(a.assignment_id)}>Remove</button></>}</>
            : <button className="btn secondary" type="button" onClick={() => setReplacing({ id: a.assignment_id, label: `${r.subject_code} ${r.division ?? ''}` })}>Replace</button>}
        </div>) },
        { label: 'Assign', render: r => r.assigned.length > 0 ? null : <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <select aria-label={`Teacher for ${r.subject_code} ${r.division ?? ''} ${r.batch ?? ''}`} value={pick[r.audience_id] ?? ''} onChange={e => setPick({ ...pick, [r.audience_id]: e.target.value })}><option value="">Choose a teacher</option>{profiles.rows.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          {isAdmin && <input aria-label={`Reason for ${r.subject_code}`} placeholder="Reason, if they did not choose it" value={reason[r.audience_id] ?? ''} onChange={e => setReason({ ...reason, [r.audience_id]: e.target.value })} />}
          <button className="btn" type="button" onClick={() => void assign(r)}>Assign</button>
        </span> },
      ]} /></div>
    </>}
  </>;
}
