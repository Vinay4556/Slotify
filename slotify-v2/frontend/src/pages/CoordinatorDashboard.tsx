import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { messageOf, useSession } from '../components/Session';
import { useAcademicContext } from '../components/AcademicContext';
import TermPicker, { useTerms } from '../components/TermPicker';
import { Badge, EmptyState, Figures, Notice, VERSION_WORDS, dateTimeLabel, hoursLabel } from '../components/kit';

interface Assignment { id: number; status: string; is_locked?: boolean }
interface DemandRow { subject_code?: string; subject_name?: string; division?: string | null; batch?: string | null; component?: string;
  assignments: Assignment[]; remaining_hours: number; ready: boolean; warnings: string[] }
interface Demand { total_required_hours: number; assigned_hours: number; remaining_hours: number; items: DemandRow[]; issues: Array<{ message?: string }> }
interface Readiness { ready: boolean; finalized: boolean; blockers: string[]; warnings: string[] }
interface Version { id: number; version_no?: number; status: string; placed_count: number; unplaced_count: number; created_at?: string; quality?: { q1_violations?: number; q2_violations?: number } }
interface EligibilityCounts { faculty: number; not_submitted: number; pending_review: number; returned: number; reviewed: number; with_approved_eligibility: number; subjects_without_approved_faculty: number }
interface Eligibility { form_period: { status: 'NOT_OPENED' | 'OPEN' | 'CLOSED' }; counts: EligibilityCounts }
interface WorkloadRow { faculty_id: number; name: string; is_active: boolean; teaching_hours: number; limit: number | null; subject_count: number; subject_limit: number; verdict: string }
interface Workload { faculty: WorkloadRow[]; subject_limit: number }

type Step = { title: string; detail: string; state: 'done' | 'current' | 'todo' };
interface Task { tone: 'bad' | 'warn'; title: string; detail?: string; to: string; action: string }

export default function CoordinatorDashboard() {
  const { me, can } = useSession();
  const { value: academic } = useAcademicContext();
  const { terms, termId, setTermId } = useTerms();
  const department = academic?.options.departments.find(d => d.id === me?.user.department_id);
  const [demand, setDemand] = useState<Demand | null>(null);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [eligibility, setEligibility] = useState<Eligibility | null>(null);
  const [workload, setWorkload] = useState<Workload | null>(null);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    setDemand(null); setReadiness(null); setVersions([]); setEligibility(null); setWorkload(null); setError(''); setLoaded(false);
    if (termId == null) return () => { live = false; };
    void Promise.all([
      api.get<Demand>(`/api/allocation/terms/${termId}/demand`),
      api.get<Readiness>(`/api/allocation/terms/${termId}/readiness`),
      api.get<Version[]>(`/api/timetable/terms/${termId}/versions`),
    ]).then(([d, r, v]) => { if (live) { setDemand(d); setReadiness(r); setVersions(v); } })
      .catch(e => { if (live) setError(`Allocation and timetable status could not be loaded. ${messageOf(e)}`); })
      .finally(() => { if (live) setLoaded(true); });
    if (can('preferences.review')) {
      void api.get<Eligibility>(`/api/preferences/terms/${termId}/eligibility`).then(x => { if (live) setEligibility(x); }).catch(() => undefined);
    }
    if (can('assignments.manage')) {
      void api.get<Workload>(`/api/allocation/terms/${termId}/workload-summary`).then(x => { if (live) setWorkload(x); }).catch(() => undefined);
    }
    return () => { live = false; };
  }, [termId]); // eslint-disable-line react-hooks/exhaustive-deps

  const assignments = demand?.items.flatMap(i => i.assignments) ?? [];
  const draft = assignments.filter(a => a.status === 'DRAFT').length;
  const final = assignments.filter(a => a.status === 'FINAL').length;
  const locked = assignments.filter(a => a.is_locked || a.status === 'LOCKED').length;
  const ordered = [...versions].sort((a, b) => (b.version_no ?? b.id) - (a.version_no ?? a.id));
  const latest = ordered[0];
  const published = ordered.find(v => v.status === 'PUBLISHED');
  const uncovered = (demand?.items ?? []).filter(i => i.remaining_hours > 0);
  const blockers = [...new Set([...(readiness?.blockers ?? []), ...(demand?.issues ?? []).map(i => i.message).filter((m): m is string => !!m)])];
  const counts = eligibility?.counts;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  const tasks: Task[] = [];
  if (counts && counts.pending_review > 0) tasks.push({ tone: 'warn', title: `${plural(counts.pending_review, 'teacher is', 'teachers are')} waiting for subject approval`, to: '/preferences/review', action: 'Review subjects' });
  if (counts && counts.subjects_without_approved_faculty > 0) tasks.push({ tone: 'bad', title: `${plural(counts.subjects_without_approved_faculty, 'subject has', 'subjects have')} no approved teacher`, detail: 'These subjects cannot be allocated automatically.', to: '/preferences/review', action: 'See coverage' });
  if (counts && counts.not_submitted > 0) tasks.push({ tone: 'warn', title: `${plural(counts.not_submitted, 'teacher has', 'teachers have')} not sent their teaching subjects`, to: '/preferences/review', action: 'See who' });
  if (counts && counts.returned > 0) tasks.push({ tone: 'warn', title: `${plural(counts.returned, 'form was', 'forms were')} returned and not sent again yet`, to: '/preferences/review', action: 'View' });
  if (uncovered.length > 0) tasks.push({ tone: 'bad', title: `${hoursLabel(demand?.remaining_hours ?? 0)} per week have no teacher`, detail: `${plural(uncovered.length, 'class needs', 'classes need')} a teacher.`, to: '/allocation', action: 'Resolve' });
  if (draft > 0 && can('assignments.finalize')) tasks.push({ tone: 'warn', title: `${plural(draft, 'draft assignment is', 'draft assignments are')} not final`, detail: 'The timetable is generated from final assignments.', to: '/allocation', action: 'Review allocation' });
  blockers.slice(0, 4).forEach(b => tasks.push({ tone: 'bad', title: b, to: '/readiness', action: 'Check readiness' }));
  if (latest && latest.unplaced_count > 0) tasks.push({ tone: 'bad', title: `Version ${latest.version_no ?? ''} has ${plural(latest.unplaced_count, 'class', 'classes')} without a time slot`, to: '/generate', action: 'Generate again' });
  if (latest && latest.status === 'DRAFT' && can('timetable.generate')) tasks.push({ tone: 'warn', title: `Timetable version ${latest.version_no ?? ''} is a draft`, detail: 'Review it and send it for approval when it is ready.', to: '/versions', action: 'Review timetable' });

  const steps: Step[] = [
    { title: 'Teaching subjects', detail: counts ? `${counts.reviewed} of ${counts.faculty} teachers reviewed` : 'Status not available',
      state: counts && counts.faculty > 0 && counts.pending_review === 0 && counts.not_submitted === 0 && counts.returned === 0 ? 'done' : 'current' },
    { title: 'Allocation', detail: demand ? `${hoursLabel(demand.assigned_hours)} of ${hoursLabel(demand.total_required_hours)} assigned${readiness?.finalized ? ', final' : ''}` : 'Status not available',
      state: readiness?.ready ? 'done' : 'current' },
    { title: 'Timetable', detail: latest ? `Version ${latest.version_no ?? ''}: ${(VERSION_WORDS[latest.status]?.text ?? latest.status).toLowerCase()}` : 'Not generated yet',
      state: latest && latest.status !== 'DRAFT' ? 'done' : 'current' },
    { title: 'Publication', detail: published ? `Version ${published.version_no ?? ''} is published` : 'Not published yet', state: published ? 'done' : 'current' },
  ];
  // Only the first unfinished step is "current"; later unfinished steps are still to come.
  let seenOpen = false;
  steps.forEach(s => { if (s.state !== 'done') { s.state = seenOpen ? 'todo' : 'current'; seenOpen = true; } });

  const loadRows = (workload?.faculty ?? []).filter(f => f.is_active).sort((a, b) => b.teaching_hours - a.teaching_hours);
  const maxHours = Math.max(1, ...loadRows.map(f => f.teaching_hours));

  return <>
    <div className="page-intro">
      <div className="dash-greeting" style={{ margin: 0 }}>
        <h2>Welcome, {me?.user.display_name}</h2>
        <p>{department?.name ?? 'Your department'}: timetable preparation for the selected term.</p>
      </div>
      <TermPicker terms={terms} termId={termId} onChange={setTermId} />
    </div>
    {error && <Notice msg={{ kind: 'error', text: error }} />}

    <ol className="steps" aria-label="Timetable preparation progress">
      {steps.map(s => <li key={s.title} className={`step ${s.state}`} aria-current={s.state === 'current' ? 'step' : undefined}><strong>{s.title}</strong><span>{s.detail}</span></li>)}
    </ol>

    <div className="dash-grid">
      <div>
        <section className="card" aria-labelledby="attention-heading">
          <div className="section-head"><div><h2 id="attention-heading">Needs your attention</h2><p className="note">Open work that is holding up this term's timetable.</p></div></div>
          {termId == null ? <EmptyState>Choose a term to see what needs attention.</EmptyState>
            : !loaded ? <p className="note" role="status">Checking this term…</p>
            : tasks.length === 0 ? <EmptyState title="Nothing needs your attention">Subjects, allocation and the timetable have no open problems for this term.</EmptyState>
            : <ul className="task-list">{tasks.map((t, i) => <li key={`${i}-${t.title}`}>
              <span className={`task-marker ${t.tone}`} aria-hidden="true" />
              <div className="task-copy"><strong>{t.title}</strong>{t.detail && <span>{t.detail}</span>}</div>
              <Link className="btn secondary small" to={t.to}>{t.action}</Link>
            </li>)}</ul>}
        </section>

        <section className="card" aria-labelledby="allocation-heading">
          <div className="section-head">
            <div><h2 id="allocation-heading">Allocation</h2><p className="note">Weekly teaching hours the curriculum requires, and how many have a teacher.</p></div>
            {can('assignments.manage') && <div className="section-actions"><Link className="btn secondary small" to="/allocation">Open allocation</Link></div>}
          </div>
          {demand ? <>
            <Figures label="Allocation figures" items={[
              { label: 'Total demand', value: hoursLabel(demand.total_required_hours), hint: 'per week' },
              { label: 'Assigned', value: hoursLabel(demand.assigned_hours) },
              { label: 'Without a teacher', value: hoursLabel(demand.remaining_hours), attention: demand.remaining_hours > 0 },
              { label: 'Assignments', value: `${final} final`, hint: `${draft} draft${locked ? `, ${locked} locked` : ''}` },
            ]} />
            {uncovered.length > 0 && <>
              <h3 style={{ marginBottom: 8 }}>Classes without a teacher</h3>
              <div className="scroll"><table>
                <thead><tr><th>Subject</th><th>Division</th><th className="num">Hours per week</th></tr></thead>
                <tbody>{uncovered.slice(0, 6).map((u, i) => <tr key={i}>
                  <td>{u.subject_code ? <><b>{u.subject_code}</b> {u.subject_name}</> : 'Class'}</td>
                  <td>{u.division ?? '—'}{u.batch ? `, ${u.batch}` : ''}</td><td className="num">{u.remaining_hours}</td>
                </tr>)}</tbody>
              </table></div>
              {uncovered.length > 6 && <p className="note" style={{ marginTop: 8 }}>{uncovered.length - 6} more on the allocation page.</p>}
            </>}
          </> : loaded ? <p className="note">Allocation figures are not available for this term.</p> : <p className="note" role="status">Loading allocation…</p>}
        </section>
      </div>

      <div>
        <section className="card" aria-labelledby="tt-heading">
          <div className="section-head"><div><h2 id="tt-heading">Timetable</h2></div>
            {can('timetable.view_drafts') && <div className="section-actions"><Link className="btn secondary small" to="/versions">Review versions</Link></div>}</div>
          {latest ? <ul className="progress-list">
            <li><span>Latest version</span><Badge tone={VERSION_WORDS[latest.status]?.tone ?? 'neutral'}>Version {latest.version_no ?? ''}: {VERSION_WORDS[latest.status]?.text ?? latest.status}</Badge>
              <span className="note">{latest.placed_count} classes placed{latest.unplaced_count ? `, ${latest.unplaced_count} not placed` : ''}{latest.created_at ? `. Generated ${dateTimeLabel(latest.created_at)}` : ''}.</span></li>
            <li><span>In use by faculty</span>{published ? <Badge tone="ok">Version {published.version_no ?? ''}</Badge> : <Badge tone="neutral">None published</Badge>}</li>
          </ul> : <EmptyState title="No timetable yet">{readiness?.ready ? 'Allocation is final. You can generate the timetable now.' : 'Finish allocation, then generate the timetable.'}</EmptyState>}
          <div className="page-actions">
            {can('timetable.generate') && <Link className="btn small" to="/generate">Generate timetable</Link>}
            {(can('timetable.approve') || can('timetable.publish')) && <Link className="btn secondary small" to="/approvals">Approve and publish</Link>}
          </div>
        </section>

        {counts && <section className="card" aria-labelledby="subjects-heading">
          <div className="section-head"><div><h2 id="subjects-heading">Teaching subjects</h2>
            <p className="note">Submission period is {eligibility?.form_period.status === 'OPEN' ? 'open' : eligibility?.form_period.status === 'CLOSED' ? 'closed' : 'not opened yet'}.</p></div>
            <div className="section-actions"><Link className="btn secondary small" to="/preferences/review">Review</Link></div></div>
          <dl className="details">
            <dt>Waiting for approval</dt><dd className="num">{counts.pending_review}</dd>
            <dt>Reviewed</dt><dd className="num">{counts.reviewed}</dd>
            <dt>Returned for correction</dt><dd className="num">{counts.returned}</dd>
            <dt>Not sent yet</dt><dd className="num">{counts.not_submitted}</dd>
          </dl>
        </section>}

        {loadRows.length > 0 && <section className="card" aria-labelledby="load-heading">
          <div className="section-head"><div><h2 id="load-heading">Faculty workload</h2><p className="note">Assigned teaching hours per week.</p></div></div>
          <ul className="bar-list">{loadRows.slice(0, 10).map(f => <li key={f.faculty_id} title={`${f.name}: ${f.teaching_hours} hours, ${f.subject_count} of ${f.subject_limit} subjects`}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name.replace(/^(Dr|Prof)\.?\s+/, '')}</span>
            <div className={`meter${f.verdict === 'BLOCKED' ? ' partial' : ''}`}><i style={{ width: `${Math.min(100, f.teaching_hours / maxHours * 100)}%` }} /></div>
            <b>{f.teaching_hours}h</b>
          </li>)}</ul>
          {loadRows.length > 10 && <p className="note" style={{ marginTop: 8 }}><Link to="/allocation">See all {loadRows.length} teachers</Link></p>}
        </section>}
      </div>
    </div>
  </>;
}
