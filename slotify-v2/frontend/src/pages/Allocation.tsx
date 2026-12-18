import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, RequestFailed } from '../api/client';
import { Badge, EmptyState, Figures, Notice, Msg, Table, Tone, componentWord, dateTimeLabel, useConfirm, useList } from '../components/kit';
import { messageOf, useSession } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';
import { useOptionalAcademicContext } from '../components/AcademicContext';

interface Assigned { assignment_id: number; faculty: string; role: string; status: string; source: string; weekly_hours: number; is_locked?: boolean; lock_reason?: string | null }
interface PlanRow { audience_id: number; subject_code: string; subject_name: string; component: string; division: string | null; batch: string | null;
  required_role: string; assigned: Assigned[]; blockers: string[] }
interface Profile { id: number; name: string; is_active: boolean }
interface Semester { id: number; semester_no: number; scheme_id: number; is_active: boolean }
interface Scheme { id: number; program_id: number; is_active: boolean }
interface Program { id: number; dept_id: number; program_name: string; is_active: boolean }
interface TermSemester { id: number; term_id: number; semester_id: number; is_active: boolean }
interface DemandItem { audience_id: number; semester_id: number; subject_code: string; subject_name: string; component: string; division: string | null; batch: string | null;
  required_role: string; required_weekly_hours: number; assigned_hours: number; remaining_hours: number; assignments: Array<{ id: number; status: string; is_locked?: boolean }>;
  ready: boolean; warnings: string[] }
interface Demand { semester_ids: number[]; total_required_hours: number; assigned_hours: number; remaining_hours: number; items: DemandItem[]; issues: Array<Record<string, unknown>>; warnings: string[] }
interface AllocationReadiness extends Demand { allocation_complete: boolean; finalized: boolean; ready: boolean; blockers: string[] }
interface Proposed { requirement_id: number | string; audience_id: number; semester_id: number; subject_id: number; role: string; faculty_id: number; weekly_hours: number;
  status: 'PROPOSED' | 'PROTECTED_FINAL' | 'PROTECTED_LOCKED'; assignment_id?: number; source?: string; override_reason?: string; workload_warnings?: string[] }
interface AllocationException { code: string; message?: string; audience_id?: number; reasons?: string[]; messages?: string[] }
interface OptimizerResult { status: 'OPTIMAL' | 'BUDGET_EXHAUSTED' | 'INFEASIBLE' | 'PARTIAL'; optimal: boolean; nodes_visited: number; assignments: Proposed[]; exceptions: AllocationException[] }
interface Preview { id: number; term_id: number; department_id: number; semester_ids: number[]; status: 'PREVIEW' | 'APPLIED' | 'STALE'; optimizer_status: OptimizerResult['status'] | 'PARTIAL';
  optimal: boolean; created_at: string; result: OptimizerResult & { report?: ShortageReport | null; coverage_complete?: boolean; totals?: { uncovered_hours: number } }; settings: { search_budget: number; override_reason: string | null; audience_ids: number[] | null } }
interface PreviewValidation { current: boolean; optimizer_status: string; optimal: boolean; exceptions: AllocationException[]; apply_requires_accept_suboptimal: boolean;
  apply_requires_accept_partial?: boolean; blocking_exceptions?: number }
interface ShortageReport {
  max_subjects_per_faculty: number; required_hours: number; allocated_hours: number; uncovered_hours: number;
  unassigned: Array<{ audience_id: number; code: string; subject_code: string | null; subject_name: string | null; division: string | null; batch: string | null;
    component: string | null; weekly_hours: number | null; reasons: string[]; reason_codes: string[] }>;
  faculty_total: number; faculty_available: number; faculty_with_approved_eligibility: number; faculty_assigned: number; faculty_not_assigned: number; faculty_at_subject_limit: number;
  faculty: Array<{ faculty_id: number; name: string; form_state: string; approved_subjects: number; base_hours: number; proposed_hours: number; total_hours: number;
    hours_in_scope: number; target_hours: number; ceiling: number | null; subject_count: number; subjects: string[]; at_subject_limit: boolean; at_workload_limit: boolean;
    not_assigned_reasons: string[] }>;
}
interface WorkloadRow { faculty_id: number; name: string; is_active: boolean; teaching_hours: number; duty_hours: number; total_hours: number; limit: number | null;
  verdict: string; subject_count: number; subject_limit: number; at_subject_limit: boolean; over_subject_limit: boolean; subjects: string[]; form_state: string; approved_subjects: number }
const REASON_WORDS: Record<string, string> = {
  PENDING_FORM_OR_APPROVAL: 'Form not submitted or waiting for approval', NO_APPROVED_ELIGIBILITY: 'Not approved to teach this subject',
  SERVICE_PERIOD: 'On leave or not in service', ROLE_INCOMPATIBLE: 'Role not allowed (e.g. teaching assistant for a primary role)',
  NOT_AVAILABLE: 'Inactive or in another department', WORKLOAD_LIMIT: 'Maximum weekly workload reached',
  SUBJECT_LIMIT: 'Maximum of three distinct subjects reached', SUBJECT_FACULTY_CAP: 'The subject already has its maximum number of teachers',
  LOCKED_OR_EXISTING_ASSIGNMENT: 'Already teaching this division', SEARCH_BUDGET_EXHAUSTED: 'The search stopped before checking every option', OTHER: 'Another rule prevents it',
};
const FORM_WORDS: Record<string, string> = { NOT_SUBMITTED: 'Not submitted', DRAFT: 'Draft only', SUBMITTED: 'Waiting for review', RETURNED: 'Returned',
  REVIEWED: 'Reviewed', LEGACY_ACCEPTED: 'Accepted (earlier form)' };
const fmtHours = (value: number | null | undefined) => value == null ? '—' : `${Math.round(value * 100) / 100} h`;

const ROLE: Record<string, string> = { LECTURER: 'Lecturer', TUTOR: 'Tutor', LAB_LEAD: 'Lab lead', LAB_ASSISTANT: 'Lab assistant' };
const nice = (s: string) => s.toLowerCase().replaceAll('_', ' ');
/** What the automatic search found, in words. */
const RESULT_WORDS: Record<string, { text: string; tone: Tone; detail: string }> = {
  OPTIMAL: { text: 'Best allocation found', tone: 'ok', detail: 'Every option was checked; no better allocation exists under the current rules.' },
  BUDGET_EXHAUSTED: { text: 'Good allocation, not proven best', tone: 'warn', detail: 'The search stopped at its limit. The result follows every rule, but a better one may exist.' },
  PARTIAL: { text: 'Some classes could not be covered', tone: 'warn', detail: 'Classes left uncovered are listed below with the reason.' },
  INFEASIBLE: { text: 'No allocation is possible', tone: 'bad', detail: 'The current approvals and limits do not allow a valid allocation. See the reasons below.' },
};
const EXCEPTION_WORDS: Record<string, string> = {
  NO_ELIGIBLE_FACULTY: 'No approved teacher', UNCOVERED_DEMAND: 'Not covered', SEARCH_BUDGET_EXHAUSTED: 'Search stopped early',
};
const resultWords = (status: string) => RESULT_WORDS[status] ?? { text: nice(status), tone: 'neutral' as Tone, detail: '' };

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

function WorkloadCard({ value, error }: { value: { faculty: WorkloadRow[]; subject_limit: number } | null; error: string }) {
  return <div className="card" aria-label="Workload and subjects">
    <div className="section-head"><div><h2>Workload per teacher</h2>
    <p className="note">Weekly hours count every division. A subject counts once, however many divisions it is taught to. Each teacher can take at most {value?.subject_limit ?? 3} distinct subjects this term.</p></div></div>
    {error && <p className="msg error" role="alert">{error}</p>}
    {value && <div className="scroll"><table>
      <thead><tr><th>Teacher</th><th>Weekly hours</th><th>Distinct subjects</th><th>Subjects</th><th>Teaching subjects form</th><th>Notes</th></tr></thead>
      <tbody>{value.faculty.length === 0 ? <tr><td colSpan={6} className="note">No teachers in this department yet.</td></tr> : value.faculty.map(f => (
        <tr key={f.faculty_id}>
          <td><strong>{f.name}</strong>{!f.is_active && <div className="note">Inactive</div>}</td>
          <td>{f.teaching_hours} h{f.duty_hours ? <div className="note">plus {f.duty_hours} h duties</div> : null}
            {f.limit != null && <div className="note">limit {f.limit} h</div>}
            {f.verdict === 'BLOCKED' && <Badge tone="bad">Over the hour limit</Badge>}</td>
          <td><Badge tone={f.over_subject_limit ? 'bad' : f.at_subject_limit ? 'warn' : 'ok'}>{f.subject_count} of {f.subject_limit}</Badge></td>
          <td className="note">{f.subjects.length ? f.subjects.join(', ') : 'None yet'}</td>
          <td>{FORM_WORDS[f.form_state] ?? f.form_state}{f.approved_subjects ? <div className="note">{f.approved_subjects} approved</div> : null}</td>
          <td>{f.at_subject_limit ? <span className="note">At the subject limit</span> : f.teaching_hours === 0 ? <span className="note">No teaching yet</span> : <span className="note">—</span>}</td>
        </tr>))}</tbody>
    </table></div>}
  </div>;
}

function ShortageCard({ report }: { report: ShortageReport }) {
  const uncovered = report.uncovered_hours > 0;
  return <div className="allocation-shortage" aria-label="Allocation shortage report">
    <h3 style={{ marginTop: 16 }}>Coverage</h3>
    <Figures items={[
      { label: 'Required per week', value: fmtHours(report.required_hours) },
      { label: 'Proposed per week', value: fmtHours(report.allocated_hours) },
      { label: 'Uncovered per week', value: fmtHours(report.uncovered_hours), attention: report.uncovered_hours > 0 },
      { label: 'Teachers with approved subjects', value: `${report.faculty_with_approved_eligibility} of ${report.faculty_total}` },
      { label: 'Teachers assigned', value: report.faculty_assigned },
      { label: 'At the subject limit', value: report.faculty_at_subject_limit },
    ]} />
    {uncovered ? <>
      <h3>Classes left without a teacher</h3>
      <ul className="allocation-exceptions">{report.unassigned.map((u, i) => <li key={`${u.audience_id}-${i}`}>
        <b>{u.subject_code ?? 'Requirement'}</b> {u.division ?? ''}{u.batch ? ` · ${u.batch}` : ''} ({fmtHours(u.weekly_hours)}): {u.reason_codes.length
          ? u.reason_codes.map(c => REASON_WORDS[c] ?? c).join('; ') : (u.reasons[0] ?? 'No eligible teacher')}
        {u.reasons.length > 0 && <ul className="note">{u.reasons.map((r, j) => <li key={j}>{r}</li>)}</ul>}
      </li>)}</ul>
    </> : <p className="note">Every class in this preview has a teacher.</p>}
    <h3>Teachers not assigned</h3>
    {report.faculty.filter(f => f.hours_in_scope === 0).length === 0 ? <p className="note">Every teacher has work in this preview.</p> : <ul className="allocation-exceptions">
      {report.faculty.filter(f => f.hours_in_scope === 0).map(f => <li key={f.faculty_id}><b>{f.name}</b>: {f.not_assigned_reasons.join('; ') || 'No reason recorded'}</li>)}
    </ul>}
    <p className="note">A teacher below their target hours may still have capacity. The target spreads work fairly; it is not a hard limit.</p>
  </div>;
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
      const program = scheme ? programById.get(scheme.program_id) : undefined;
      if (!program || program.is_active === false || (departmentId != null && program.dept_id !== departmentId)) return [];
      return [{ ...semester, owner: program.dept_id, program_id: program.id }];
    }).sort((a, b) => a.semester_no - b.semester_no);
  }, [links.rows, semesters.rows, schemes.rows, programs.rows, departmentId]);
  const [selectedSemesters, setSelectedSemesters] = useState<number[]>([]);
  const programOptions = useMemo(() => [...new Set(linkedSemesterOptions.map(s => s.program_id))]
    .map(id => programs.rows.find(program => program.id === id)).filter((p): p is Program => !!p), [linkedSemesterOptions, programs.rows]);
  const [programId, setProgramId] = useState('');
  useEffect(() => {
    if (!programOptions.some(program => String(program.id) === programId)) setProgramId(programOptions[0] ? String(programOptions[0].id) : '');
  }, [programOptions, programId]);
  const programSemesters = linkedSemesterOptions.filter(s => programId === '' || s.program_id === Number(programId));
  const programSemesterKey = programSemesters.map(s => s.id).join(',');
  useEffect(() => { setSelectedSemesters(programSemesterKey ? programSemesterKey.split(',').map(Number) : []); }, [termId, programId, programSemesterKey]);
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
  const [replaceDrafts, setReplaceDrafts] = useState(false);
  const [acceptSuboptimal, setAcceptSuboptimal] = useState(false);
  const [acceptPartial, setAcceptPartial] = useState(false);
  const workloadPath = termId && departmentId ? `/api/allocation/terms/${termId}/workload-summary` + (isAdmin ? `?department_id=${departmentId}` : '') : null;
  const workload = useResource<{ faculty: WorkloadRow[]; subject_limit: number }>(workloadPath);
  const [limitReason, setLimitReason] = useState<Record<number, string>>({});
  const [activeTab, setActiveTab] = useState<'overview' | 'preview' | 'manual'>('overview');
  const [partialMode, setPartialMode] = useState(false);
  const [selectedAudiences, setSelectedAudiences] = useState<number[]>([]);
  const [lockTarget, setLockTarget] = useState<{ id: number; locked: boolean; faculty: string } | null>(null);
  const [lockReason, setLockReason] = useState('');
  const [confirm, confirmDialog] = useConfirm();
  const [demandFilter, setDemandFilter] = useState<'ALL' | 'OPEN'>('ALL');
  const [planQuery, setPlanQuery] = useState('');

  useEffect(() => { setPreviewId(null); setPreviewDetail(null); setValidation(null); }, [termId]);

  useEffect(() => {
    if (previewId == null) { setPreviewDetail(null); setValidation(null); return; }
    let live = true;
    void api.get<Preview>(`/api/allocation/previews/${previewId}`).then(p => { if (live) setPreviewDetail(p); })
      .catch(e => { if (live) setMsg({ kind: 'error', text: messageOf(e) }); });
    void api.get<PreviewValidation>(`/api/allocation/previews/${previewId}/validation`).then(v => { if (live) setValidation(v); })
      .catch(e => { if (live) setValidation(null); if (live) setMsg({ kind: 'error', text: messageOf(e) }); });
    setReplaceDrafts(false); setAcceptSuboptimal(false); setAcceptPartial(false);
    return () => { live = false; };
  }, [previewId]);

  const assign = async (row: PlanRow) => {
    const facultyId = Number(pick[row.audience_id] ?? '');
    if (!facultyId) { setMsg({ kind: 'error', text: 'Choose a teacher first.' }); return; }
    try {
      const out = await api.post<{ warnings: string[]; weekly_load_after: number }>('/api/allocation/assignments',
        { audience_id: row.audience_id, faculty_id: facultyId, override_reason: (reason[row.audience_id] ?? '').trim() || null,
          subject_limit_override_reason: (limitReason[row.audience_id] ?? '').trim() || null });
      setMsg(out.warnings.length ? { kind: 'warn', text: `Assigned. Weekly load is now ${out.weekly_load_after} hours. Please note:`, list: out.warnings }
        : { kind: 'ok', text: `Assigned. Weekly load is now ${out.weekly_load_after} hours.` });
      await Promise.all([plan.reload(), demand.reload(), readiness.reload()]);
    } catch (e) {
      if (e instanceof RequestFailed && e.code === 'NO_APPROVED_ELIGIBILITY') setMsg({ kind: 'error', text: `${e.message} Only the coordinator can assign them, with a reason.` });
      else if (e instanceof RequestFailed && e.code === 'SUBJECT_LIMIT') setMsg({ kind: 'warn', text: `${e.message}. A coordinator may override this with a written reason.` });
      else setMsg({ kind: 'error', text: messageOf(e) });
    }
  };
  const revoke = async (id: number) => {
    if (!(await confirm({ title: 'Remove this draft assignment?', confirmLabel: 'Remove assignment', danger: true, body: <p>The class will have no teacher until you assign one.</p> }))) return;
    try { await api.del(`/api/allocation/assignments/${id}`); await Promise.all([plan.reload(), demand.reload(), readiness.reload()]); setMsg(null); }
    catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const finalize = async () => {
    if (termId == null) return;
    if (!(await confirm({ title: 'Finalize allocation?', confirmLabel: 'Finalize allocation',
      body: <><p>All draft assignments for this term become final. The timetable is generated from final assignments, and faculty see them on their dashboard.</p>
        <p>Final assignments can only be changed later by replacing a teacher, with a reason.</p></> }))) return;
    try { const out = await api.post<{ finalized: number }>(`/api/allocation/terms/${termId}/finalize`); setMsg({ kind: 'ok', text: `Allocation finalized. ${out.finalized} ${out.finalized === 1 ? 'assignment is' : 'assignments are'} now final.` }); await Promise.all([plan.reload(), demand.reload(), readiness.reload()]); }
    catch (e) {
      if (e instanceof RequestFailed && e.code === 'UNFILLED') setMsg({ kind: 'error', text: 'The allocation was not finalized because these classes still have no teacher. Assign them, then finalize again:', list: (e.details as { open?: string[] })?.open ?? [] });
      else setMsg({ kind: 'error', text: messageOf(e) });
    }
  };
  const replace = async () => {
    if (!replacing) return;
    try {
      await api.post(`/api/allocation/assignments/${replacing.id}/replace`, { faculty_id: Number(rep.faculty_id), effective_from: rep.effective_from, reason: rep.reason });
      setMsg({ kind: 'ok', text: `Teacher replaced from ${rep.effective_from}.` }); setReplacing(null); setRep({ faculty_id: '', effective_from: '', reason: '' }); await Promise.all([plan.reload(), demand.reload(), readiness.reload()]);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const submitLock = async () => {
    if (!lockTarget) return;
    try {
      await api.post(`/api/allocation/assignments/${lockTarget.id}/lock`, { locked: lockTarget.locked, reason: lockReason.trim() });
      setMsg({ kind: 'ok', text: lockTarget.locked ? 'Assignment locked. A new suggested allocation will keep it.' : 'Assignment unlocked. A new suggested allocation may change it.' });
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
      });
      setPreviewId(created.id); setActiveTab('preview'); setMsg({ kind: created.optimizer_status === 'OPTIMAL' ? 'ok' : 'warn',
        text: created.optimizer_status === 'OPTIMAL' ? 'Preview generated. Review it below, then apply it as draft assignments.' : `Preview generated: ${resultWords(created.optimizer_status).text.toLowerCase()}. Review the problems listed before applying it.` });
      await history.reload();
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
    finally { setPreviewBusy(false); }
  };
  const applyPreview = async () => {
    if (!previewId) return;
    try {
      const applied = await api.post<{ status: string; assignment_ids: number[]; optimizer_status: string; optimal: boolean; partial?: boolean; uncovered_hours?: number }>(`/api/allocation/previews/${previewId}/apply`, {
        replace_drafts: replaceDrafts, accept_suboptimal: acceptSuboptimal, accept_partial: acceptPartial,
      });
      setMsg({ kind: applied.partial ? 'warn' : 'ok', text: applied.partial
        ? `${applied.assignment_ids.length} assignments saved as drafts. ${applied.uncovered_hours ?? 0} weekly hours still have no teacher; assign them in step 3.`
        : `${applied.assignment_ids.length} assignments saved as drafts. Check them in step 3, then finalize the allocation.` });
      await Promise.all([history.reload(), plan.reload(), demand.reload(), readiness.reload(), workload.reload()]);
      setPreviewId(null);
    } catch (e) {
      if (e instanceof RequestFailed && e.code === 'PARTIAL_CONFIRMATION_REQUIRED') setMsg({ kind: 'warn', text: e.message });
      else if (e instanceof RequestFailed && e.code === 'PREVIEW_STALE') {
        setValidation(current => current ? { ...current, current: false } : current);
        setPreviewDetail(current => current ? { ...current, status: 'STALE' } : current);
        await history.reload();
        setMsg({ kind: 'warn', text: 'Approvals or assignments changed after this preview was made, so it is out of date. Generate a new preview before applying.' });
      } else setMsg({ kind: 'error', text: messageOf(e) });
    }
  };

  const open = plan.rows.filter(r => r.blockers.length > 0).length;
  const targetAudienceIds = previewDetail?.settings.audience_ids ?? (demand.value?.items ?? []).map(i => i.audience_id);
  const targetAudienceSet = new Set(targetAudienceIds);
  const scopeDraftCount = plan.rows.filter(row => targetAudienceSet.has(row.audience_id)).flatMap(row => row.assigned).filter(a => a.status === 'DRAFT' && !a.is_locked).length;
  const exceptions = previewDetail?.result.exceptions ?? [];
  const COVERAGE = ['NO_ELIGIBLE_FACULTY', 'UNCOVERED_DEMAND', 'SEARCH_BUDGET_EXHAUSTED'];
  const blockingExceptions = exceptions.filter(e => !COVERAGE.includes(e.code));
  const isPartial = !!previewDetail && (previewDetail.optimizer_status === 'PARTIAL' || previewDetail.result.coverage_complete === false || exceptions.some(e => e.code === 'UNCOVERED_DEMAND' || e.code === 'NO_ELIGIBLE_FACULTY'));
  const assignments = previewDetail?.result.assignments ?? [];
  const audienceById = new Map((demand.value?.items ?? []).map(item => [item.audience_id, item]));
  const profileById = new Map(profiles.rows.map(p => [p.id, p.name]));

  const allAssigned = plan.rows.flatMap(r => r.assigned);
  const draftCount = allAssigned.filter(a => a.status === 'DRAFT').length;
  const lockedCount = allAssigned.filter(a => a.status === 'DRAFT' && a.is_locked).length;
  const finalCount = allAssigned.filter(a => a.status === 'FINAL').length;
  const latestPreview = history.rows.slice().sort((a, b) => b.id - a.id)[0];
  const stepState = (i: number) => {
    if (i === 0) return (demand.value?.remaining_hours ?? 1) === 0 ? 'done' : '';
    if (i === 1) return latestPreview?.status === 'APPLIED' || (demand.value != null && demand.value.remaining_hours === 0) ? 'done' : '';
    return readiness.value?.finalized ? 'done' : '';
  };
  const stepDetail = [
    demand.value ? (demand.value.remaining_hours === 0 ? 'Every class has a teacher' : `${fmtHours(demand.value.remaining_hours)} per week without a teacher`) : 'Choose semesters',
    latestPreview ? `Latest: ${resultWords(latestPreview.optimizer_status).text.toLowerCase()}, ${latestPreview.status === 'APPLIED' ? 'applied' : latestPreview.status === 'STALE' ? 'out of date' : 'not applied'}` : 'No preview yet',
    readiness.value?.finalized ? 'Final' : `${draftCount} draft${lockedCount ? ` (${lockedCount} locked)` : ''}, ${finalCount} final`,
  ];
  const tabs = [{ id: 'overview', label: 'Review demand' }, { id: 'preview', label: 'Suggested allocation' }, { id: 'manual', label: 'Adjust and finalize' }] as const;
  const demandRows = (demand.value?.items ?? []).filter(i => demandFilter === 'ALL' || i.remaining_hours > 0 || i.warnings.length > 0);
  const pq = planQuery.trim().toLowerCase();
  const planRows = plan.rows.filter(r => !pq || `${r.subject_code} ${r.subject_name} ${r.division ?? ''} ${r.assigned.map(a => a.faculty).join(' ')}`.toLowerCase().includes(pq));
  const semesterNoOf = (id: number) => linkedSemesterOptions.find(s => s.id === id)?.semester_no ?? id;

  return <>
    {confirmDialog}
    <section className="card" aria-label="Allocation scope">
      <div className="section-head">
        <div><h2>Scope</h2><p className="note">Allocation covers the programme and semesters you choose here, for the term and department in the working context.</p></div>
        <div className="section-actions"><TermPicker terms={terms} termId={termId} onChange={setTermId} /></div>
      </div>
      <div className="row" style={{ alignItems: 'center' }}>
        <label style={{ flex: '0 1 340px' }}><span>Programme</span><select aria-label="Program" value={programId} onChange={e => setProgramId(e.target.value)}>
          {programOptions.length === 0 && <option value="">No active programme</option>}
          {programOptions.map(program => <option key={program.id} value={program.id}>{program.program_name}</option>)}
        </select></label>
        <div className="day-toggles" role="group" aria-label="Selected semesters" style={{ marginTop: 8 }}>
          {programSemesters.map(semester => <label key={semester.id}>
            <input type="checkbox" aria-label={`Semester ${semester.semester_no}`} checked={selectedSemesters.includes(semester.id)}
              onChange={e => setSelectedSemesters(current => e.target.checked ? [...current, semester.id] : current.filter(id => id !== semester.id))} />
            Semester {semester.semester_no}
          </label>)}
          {programSemesters.length === 0 && <span className="note">No active semesters are linked to this programme in this term. Link them in Academic setup.</span>}
        </div>
      </div>
    </section>

    <div className="steps" role="tablist" aria-label="Allocation steps">
      {tabs.map((tab, i) => <button key={tab.id} type="button" role="tab" aria-selected={activeTab === tab.id}
        className={`step step-button ${stepState(i)}${activeTab === tab.id ? ' active' : ''}`} onClick={() => { setActiveTab(tab.id); setMsg(null); }}>
        <strong>{tab.label}</strong><span>{stepDetail[i]}</span>
      </button>)}
    </div>
    <Notice msg={msg} />

    {activeTab === 'overview' && <>
      {demand.error && <Notice msg={{ kind: 'error', text: `Teaching demand could not be loaded. ${demand.error}` }} />}
      {readiness.error && <Notice msg={{ kind: 'error', text: `Allocation readiness could not be loaded. ${readiness.error}` }} />}
      {selectedSemesters.length === 0 && <EmptyState>Choose at least one semester in the scope above.</EmptyState>}
      {demand.value && readiness.value && <>
        <div className={`msg ${readiness.value.ready ? 'ok' : 'warn'}`} role="status">
          {readiness.value.ready ? 'Allocation is complete and final for these semesters.'
            : demand.value.remaining_hours > 0 ? `${fmtHours(demand.value.remaining_hours)} per week still have no teacher. Generate a suggested allocation in step 2, or assign teachers in step 3.`
            : 'Every class has a teacher. Finalize the allocation in step 3 so the timetable can be generated.'}
        </div>
        <Figures label="Demand" items={[
          { label: 'Classes needing a teacher', value: demand.value.items.length },
          { label: 'Required per week', value: fmtHours(demand.value.total_required_hours) },
          { label: 'Assigned', value: fmtHours(demand.value.assigned_hours) },
          { label: 'Without a teacher', value: fmtHours(demand.value.remaining_hours), attention: demand.value.remaining_hours > 0 },
        ]} />
        {(readiness.value.blockers.length > 0 || demand.value.issues.length > 0) && <section className="card"><h2>Problems to resolve</h2>
          <p className="note" style={{ marginBottom: 10 }}>These stop the allocation from being finalized.</p>
          <ul className="allocation-exceptions">
            {readiness.value.blockers.map((item, i) => <li key={`b${i}`}>{item}</li>)}
            {demand.value.issues.map((issue, i) => <li key={`i${i}`}>{String(issue.subject_code ?? 'A class')}: {(issue.warnings as string[] | undefined)?.join('; ') ?? 'The teaching demand needs checking.'}</li>)}
          </ul>
        </section>}
        <section className="card"><div className="section-head"><div><h2>Classes and teachers</h2><p className="note">Each row is one subject part for one division or batch.</p></div>
          <div className="section-actions filter-pills" role="group" aria-label="Show classes">
            <button type="button" className="filter-pill" aria-pressed={demandFilter === 'ALL'} onClick={() => setDemandFilter('ALL')}>All<b>{demand.value.items.length}</b></button>
            <button type="button" className="filter-pill" aria-pressed={demandFilter === 'OPEN'} onClick={() => setDemandFilter('OPEN')}>Need attention<b>{demand.value.items.filter(i => i.remaining_hours > 0 || i.warnings.length > 0).length}</b></button>
          </div></div>
          <Table rows={demandRows} keyOf={i => i.audience_id} empty={demandFilter === 'OPEN' ? 'Every class in this scope has a teacher.' : 'No teaching demand in this scope. Check that subjects are offered to divisions this term.'} columns={[
            { label: 'Sem', render: i => semesterNoOf(i.semester_id) },
            { label: 'Subject', render: i => <><b>{i.subject_code}</b><div className="note">{i.subject_name}</div></> },
            { label: 'Type', render: i => componentWord(i.component) }, { label: 'Division', render: i => `${i.division ?? '—'}${i.batch ? `, ${i.batch}` : ''}` },
            { label: 'Role', render: i => ROLE[i.required_role] ?? i.required_role }, { label: 'Hours / week', render: i => `${i.assigned_hours} of ${i.required_weekly_hours}` },
            { label: 'Status', render: i => <>{i.warnings.length ? <Badge tone="bad">Needs review</Badge> : i.remaining_hours === 0 ? <Badge tone="ok">Has teacher</Badge> : <Badge tone="warn">No teacher</Badge>}
              {i.assignments.some(a => a.is_locked) && <div style={{ marginTop: 4 }}><Badge tone="info">Locked</Badge></div>}
              {i.warnings.length > 0 && <div className="note">{i.warnings.join('; ')}</div>}</> },
          ]} />
        </section>
        <WorkloadCard value={workload.value} error={workload.error} />
        {demand.value.warnings.length > 0 && <details className="card"><summary style={{ cursor: 'pointer', fontWeight: 600 }}>Data notes ({demand.value.warnings.length})</summary>
          <p className="note" style={{ margin: '8px 0' }}>Notes about how the curriculum data was read. They do not stop allocation.</p>
          <ul className="allocation-exceptions">{demand.value.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></details>}
      </>}
    </>}

    {activeTab === 'preview' && <>
      <section className="card" aria-labelledby="suggest-heading">
        <div className="section-head"><div><h2 id="suggest-heading">Suggest an allocation</h2>
          <p className="note">Slotify matches classes to teachers using approved teaching subjects, workload limits and the subject limit. You see a preview first; nothing changes until you apply it.</p></div></div>
        <label className="check"><input type="checkbox" aria-label="Regenerate selected requirements only" checked={partialMode} onChange={e => { setPartialMode(e.target.checked); setSelectedAudiences([]); }} />
          <span>Only redo selected classes. Other, locked and final assignments are kept.</span></label>
        {partialMode && <div className="scroll" style={{ marginTop: 10, maxHeight: 260, overflowY: 'auto' }}><table><tbody>
          {(demand.value?.items ?? []).map(i => <tr key={i.audience_id}><td style={{ width: 36 }}>
            <input aria-label={`Regenerate ${i.subject_code} ${i.division ?? ''} ${i.batch ?? ''}`} type="checkbox" checked={selectedAudiences.includes(i.audience_id)} onChange={e => setSelectedAudiences(current => e.target.checked ? [...current, i.audience_id] : current.filter(id => id !== i.audience_id))} /></td>
            <td><b>{i.subject_code}</b> {componentWord(i.component)}, Division {i.division ?? '—'}{i.batch ? `, ${i.batch}` : ''}</td>
            <td>{i.remaining_hours > 0 ? <Badge tone="warn">No teacher</Badge> : <Badge tone="ok">Has teacher</Badge>}</td></tr>)}
        </tbody></table></div>}
        <details style={{ marginTop: 12 }}><summary className="note" style={{ cursor: 'pointer' }}>Advanced</summary>
          <label style={{ maxWidth: 260, marginTop: 8 }}><span>Search effort</span><input type="number" min="1" max="2000000" value={searchBudget} onChange={e => setSearchBudget(e.target.value)} />
            <span className="field-hint">How many combinations to try. Raise it if the result says the search stopped early.</span></label>
        </details>
        <div className="page-actions">
          <button className="btn" type="button" disabled={previewBusy || !termId || !departmentId || !programId || selectedSemesters.length === 0 || (partialMode && selectedAudiences.length === 0) || Number(searchBudget) < 1} onClick={() => void makePreview()}>
            {previewBusy ? 'Generating preview…' : 'Generate preview'}
          </button>
          {partialMode && selectedAudiences.length === 0 && <span className="note">Select at least one class.</span>}
        </div>
      </section>

      {previewDetail && <section className="card" aria-labelledby="preview-heading">
        <div className="section-head"><div><h2 id="preview-heading">Preview from {dateTimeLabel(previewDetail.created_at)}</h2>
          <p className="note">{resultWords(previewDetail.optimizer_status).detail}</p></div>
          <div className="section-actions"><Badge tone={resultWords(previewDetail.optimizer_status).tone}>{resultWords(previewDetail.optimizer_status).text}</Badge></div></div>
        {validation && !validation.current && <div className="msg warn" role="status">Approvals or assignments changed after this preview was made, so it is out of date. Generate a new preview.</div>}
        {exceptions.length > 0 && <><h3>Problems found</h3><ul className="allocation-exceptions">{exceptions.map((ex, i) => {
          const item = ex.audience_id ? audienceById.get(ex.audience_id) : undefined;
          return <li key={`${ex.code}-${i}`}><b>{EXCEPTION_WORDS[ex.code] ?? nice(ex.code)}</b>{item ? ` · ${item.subject_code} ${componentWord(item.component)}, Division ${item.division ?? '—'}` : ''}: {ex.message ?? ex.messages?.join('; ') ?? ex.reasons?.join('; ') ?? 'Check this class.'}</li>;
        })}</ul></>}
        {previewDetail.result.report && <ShortageCard report={previewDetail.result.report} />}
        <h3 style={{ marginTop: 16 }}>Proposed assignments ({assignments.length})</h3>
        <Table rows={assignments} keyOf={a => `${a.requirement_id}-${a.audience_id}`} empty="No assignments were proposed." columns={[
          { label: 'Class', render: a => { const item = audienceById.get(a.audience_id); return item ? <><b>{item.subject_code}</b><div className="note">Sem {semesterNoOf(item.semester_id)}, Division {item.division ?? '—'}{item.batch ? `, ${item.batch}` : ''} · {componentWord(item.component)}</div></> : `Class ${a.audience_id}`; } },
          { label: 'Teacher', render: a => profileById.get(a.faculty_id) ?? `Teacher ${a.faculty_id}` },
          { label: 'Role and hours', render: a => `${ROLE[a.role] ?? a.role}, ${a.weekly_hours} h/week` },
          { label: 'State', render: a => a.status === 'PROTECTED_FINAL' ? <Badge tone="ok">Already final, kept</Badge> : a.status === 'PROTECTED_LOCKED' ? <Badge tone="info">Locked, kept</Badge> : <Badge tone="warn">New draft</Badge> },
          { label: 'Basis', render: a => a.source === 'OVERRIDE' ? `Coordinator override${a.override_reason ? `: ${a.override_reason}` : ''}` : a.status === 'PROTECTED_FINAL' ? 'Existing final assignment' : 'Approved teaching subject' },
          { label: 'Workload notes', render: a => a.workload_warnings?.join('; ') || '—' },
        ]} />
        {previewDetail.settings.override_reason && <p className="note">Coordinator override reason: {previewDetail.settings.override_reason}</p>}
        {previewDetail.status === 'PREVIEW' && <div className="allocation-apply">
          <strong>Apply this preview</strong>
          {scopeDraftCount > 0 && <label className="check"><input aria-label="Replace existing draft allocations" type="checkbox" checked={replaceDrafts} onChange={e => setReplaceDrafts(e.target.checked)} /><span>Replace the {scopeDraftCount} existing draft {scopeDraftCount === 1 ? 'assignment' : 'assignments'} in this scope. Locked and final assignments are kept.</span></label>}
          {previewDetail.optimizer_status === 'BUDGET_EXHAUSTED' && <label className="check"><input aria-label="Accept non-optimal allocation result" type="checkbox" checked={acceptSuboptimal} onChange={e => setAcceptSuboptimal(e.target.checked)} /><span>Use this result even though the search stopped before proving it is the best.</span></label>}
          {isPartial && <label className="check"><input aria-label="Accept partial allocation" type="checkbox" checked={acceptPartial} onChange={e => setAcceptPartial(e.target.checked)} /><span>{previewDetail.result.report?.uncovered_hours ?? previewDetail.result.totals?.uncovered_hours ?? 0} weekly hours will stay without a teacher. I will assign them myself in step 3.</span></label>}
          {blockingExceptions.length > 0 && <p className="note">This preview cannot be applied until the problems above are resolved.</p>}
          {blockingExceptions.length === 0 && assignments.filter(a => a.status === 'PROPOSED').length === 0 && <p className="note">Nothing new to apply: every class in this preview already has a final or locked assignment.</p>}
          {validation && !validation.current && <p className="note">This preview is out of date. Generate a new preview to apply.</p>}
          <div className="section-actions">
            <button className="btn" type="button" disabled={!validation?.current || blockingExceptions.length > 0 || assignments.filter(a => a.status === 'PROPOSED').length === 0 || (scopeDraftCount > 0 && !replaceDrafts) || (previewDetail.optimizer_status === 'BUDGET_EXHAUSTED' && !acceptSuboptimal) || (isPartial && !acceptPartial)} onClick={() => void applyPreview()}>Apply as draft assignments</button>
            <span className="note">Applying saves drafts. Nothing becomes final until you finalize the allocation in step 3.</span>
          </div>
        </div>}
      </section>}

      <section className="card" aria-labelledby="history-heading">
        <div className="section-head"><div><h2 id="history-heading">Earlier previews</h2></div></div>
        {history.error && <Notice msg={{ kind: 'error', text: history.error }} />}
        {history.rows.length === 0 ? <EmptyState>No previews have been generated for this term yet.</EmptyState> : <div className="scroll"><table><thead><tr><th>Created</th><th>Semesters</th><th>Result</th><th>State</th><th /></tr></thead><tbody>
          {history.rows.slice().sort((a, b) => b.id - a.id).map(p => <tr key={p.id}><td>{dateTimeLabel(p.created_at)}</td>
            <td>{p.semester_ids.map(id => `Sem ${semesterNoOf(id)}`).join(', ')}</td>
            <td><Badge tone={resultWords(p.optimizer_status).tone}>{resultWords(p.optimizer_status).text}</Badge></td>
            <td>{p.status === 'APPLIED' ? 'Applied' : p.status === 'STALE' ? 'Out of date' : 'Not applied'}</td>
            <td><button className="btn secondary small" type="button" aria-pressed={previewId === p.id} onClick={() => setPreviewId(p.id)}>{previewId === p.id ? 'Shown above' : 'Review'}</button></td></tr>)}
        </tbody></table></div>}
      </section>
    </>}

    {activeTab === 'manual' && <>
      <section className="card" aria-labelledby="finalize-heading">
        <div className="section-head"><div><h2 id="finalize-heading">Finalize the allocation</h2>
          <p className="note">{open === 0 ? 'Every class has a teacher.' : `${open} of ${plan.rows.length} classes still have no teacher.`} The timetable is generated from final assignments. Draft assignments can be removed; final ones can only be replaced, with a reason.</p></div>
          {can('assignments.finalize') && <div className="section-actions"><button className="btn" type="button" disabled={draftCount === 0 && open === 0} onClick={() => void finalize()}>Finalize allocation</button></div>}</div>
        {draftCount === 0 && open === 0 && plan.rows.length > 0 && <p className="note" style={{ marginBottom: 8 }}>Nothing to finalize: every assignment is already final.</p>}
        <div className="eligibility-period"><Badge tone="neutral">{draftCount} draft</Badge><Badge tone="info">{lockedCount} locked</Badge><Badge tone="ok">{finalCount} final</Badge></div>
      </section>
      {replacing && <div className="inline-panel" aria-label="Replace a teacher"><h2>Replace the teacher of {replacing.label}</h2>
        <p className="note">The new teacher takes over from the date you choose. The change is recorded with your reason.</p>
        <div className="row" style={{ marginTop: 12 }}><label><span>New teacher</span><select value={rep.faculty_id} onChange={e => setRep({ ...rep, faculty_id: e.target.value })}><option value="">Choose…</option>{profiles.rows.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          <label><span>From</span><input type="date" value={rep.effective_from} onChange={e => setRep({ ...rep, effective_from: e.target.value })} /></label>
          <label><span>Reason</span><input value={rep.reason} onChange={e => setRep({ ...rep, reason: e.target.value })} /></label></div>
        <div className="section-actions"><button className="btn" type="button" disabled={!rep.faculty_id || !rep.effective_from || rep.reason.trim().length < 3} onClick={() => void replace()}>Replace teacher</button>
          <button className="btn ghost" type="button" onClick={() => setReplacing(null)}>Cancel</button></div>
      </div>}
      {lockTarget && <div className="inline-panel" aria-label="Change assignment lock"><h2>{lockTarget.locked ? 'Lock' : 'Unlock'} {lockTarget.faculty}'s draft assignment?</h2>
        <p className="note">{lockTarget.locked ? 'A locked assignment is kept when a new suggested allocation is applied.' : 'After unlocking, a new suggested allocation may change this assignment.'}</p>
        <label style={{ marginTop: 12 }}><span>Reason</span><input aria-label="Lock change reason" maxLength={255} value={lockReason} onChange={e => setLockReason(e.target.value)} /><span className="field-hint">Required. At least 3 characters.</span></label>
        <div className="section-actions"><button className="btn" type="button" disabled={lockReason.trim().length < 3} onClick={() => void submitLock()}>{lockTarget.locked ? 'Lock assignment' : 'Unlock assignment'}</button>
          <button className="btn ghost" type="button" onClick={() => { setLockTarget(null); setLockReason(''); }}>Cancel</button></div>
      </div>}
      <section className="card" aria-labelledby="assign-heading">
        <div className="section-head"><div><h2 id="assign-heading">Assignments</h2></div>
          <div className="section-actions"><label style={{ margin: 0 }}><span className="sr-only">Find a class or teacher</span><input type="search" placeholder="Find a class or teacher" value={planQuery} onChange={e => setPlanQuery(e.target.value)} /></label></div></div>
        {isAdmin && <p className="note" style={{ marginBottom: 10 }}>As coordinator you can assign a teacher who is not approved for a subject, or who is over the subject limit, by giving a reason.</p>}
        <Table rows={planRows} keyOf={r => r.audience_id} empty={pq ? 'No class or teacher matches your search.' : 'Nothing to allocate yet: no subject is offered to a division in this term.'} columns={[
          { label: 'Subject', render: r => <><b>{r.subject_code}</b><div className="note">{r.subject_name}</div></> },
          { label: 'Type', render: r => componentWord(r.component) },
          { label: 'Division', render: r => `${r.division ?? ''}${r.batch ? `, ${r.batch}` : ''}` },
          { label: 'Teacher', render: r => r.assigned.length === 0 ? <Badge tone="bad">No teacher</Badge> : r.assigned.map(a => <div className="teacher-line" key={a.assignment_id}>
            <span>{a.faculty} <span className="note">({ROLE[a.role] ?? a.role}, {a.weekly_hours} h{a.source === 'OVERRIDE' ? ', assigned by override' : ''})</span></span>
            {a.status === 'FINAL' ? <Badge tone="ok">Final</Badge> : a.is_locked ? <Badge tone="info">Locked</Badge> : <Badge tone="neutral">Draft</Badge>}
            {a.status === 'DRAFT' ? (a.is_locked
              ? <button className="btn ghost small" type="button" onClick={() => setLockTarget({ id: a.assignment_id, locked: false, faculty: a.faculty })}>Unlock</button>
              : <><button className="btn ghost small" type="button" onClick={() => setLockTarget({ id: a.assignment_id, locked: true, faculty: a.faculty })}>Lock</button><button className="btn ghost small" type="button" onClick={() => void revoke(a.assignment_id)}>Remove</button></>)
              : <button className="btn ghost small" type="button" onClick={() => setReplacing({ id: a.assignment_id, label: `${r.subject_code} ${r.division ?? ''}` })}>Replace</button>}
          </div>) },
          { label: 'Assign', render: r => r.assigned.length > 0 ? null : <span className="assign-cell">
            <select aria-label={`Teacher for ${r.subject_code} ${r.division ?? ''} ${r.batch ?? ''}`} value={pick[r.audience_id] ?? ''} onChange={e => setPick({ ...pick, [r.audience_id]: e.target.value })}><option value="">Choose a teacher</option>{profiles.rows.filter(p => p.is_active).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            {isAdmin && <input aria-label={`Reason for ${r.subject_code}`} placeholder="Reason, if not approved for it" value={reason[r.audience_id] ?? ''} onChange={e => setReason({ ...reason, [r.audience_id]: e.target.value })} />}
            {isAdmin && <input aria-label={`Limit override reason for ${r.subject_code}`} placeholder="Reason, if over the subject limit" value={limitReason[r.audience_id] ?? ''} onChange={e => setLimitReason({ ...limitReason, [r.audience_id]: e.target.value })} />}
            <button className="btn small" type="button" onClick={() => void assign(r)}>Assign</button>
          </span> },
        ]} />
      </section>
    </>}
  </>;
}
