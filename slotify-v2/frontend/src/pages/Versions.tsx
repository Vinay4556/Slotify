import { useEffect, useState } from 'react';
import { api, RequestFailed } from '../api/client';
import { messageOf } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';
import { useSession } from '../components/Session';
import { Badge, EmptyState, Notice, VERSION_WORDS, dateTimeLabel, useConfirm } from '../components/kit';
import { Link } from 'react-router-dom';
import OfficialTimetable, { DepartmentPolicy, DepartmentSlot, OfficialNamed, OfficialSession } from '../components/OfficialTimetable';

interface Version {
  id: number; version_no: number; status: string; placed_count: number; unplaced_count: number;
  quality: { q1_violations?: number; q2_violations?: number }; budget_reached: boolean; created_at: string;
  publish_override_reason?: string | null; publish_override_count?: number | null; publish_override_rules?: string[] | null;
}
type Session = OfficialSession;
type Named = OfficialNamed;

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
interface Comparison { moved: Array<{ key: string; subject: string; from: string; to: string }>; added: Array<{ key: string; subject: string; at: string }>;
  removed: Array<{ key: string; subject: string; at: string }>; unchanged: number }
const DAY_WORDS: Record<string, string> = { MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday', FRI: 'Friday', SAT: 'Saturday' };

export default function Versions() {
  const { can } = useSession();
  const { terms, termId, setTermId } = useTerms();
  const [versions, setVersions] = useState<Version[]>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [names, setNames] = useState<{
    subjects: Named[]; rooms: Named[]; faculty: Named[]; sections: Named[];
    semesters: Named[]; schemes: Named[]; programs: Named[]; departments: Named[]; years: Named[];
  }>({ subjects: [], rooms: [], faculty: [], sections: [], semesters: [], schemes: [], programs: [], departments: [], years: [] });
  const [policy, setPolicy] = useState<DepartmentPolicy | null>(null);
  const [slots, setSlots] = useState<DepartmentSlot[]>([]);
  const [gridWarnings, setGridWarnings] = useState<string[]>([]);
  const [policyError, setPolicyError] = useState('');
  const [metadataError, setMetadataError] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string; list?: string[] } | null>(null);
  const [editing, setEditing] = useState<Session | null>(null);
  const [form, setForm] = useState({ day_name: 'MON', start_time: '', end_time: '', room_id: '', reason: '' });
  const [other, setOther] = useState<number | null>(null);
  const [cmp, setCmp] = useState<Comparison | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const compare = async () => {
    if (chosen == null || other == null) return;
    try { setCmp(await api.get<Comparison>(`/api/timetable/compare?a=${other}&b=${chosen}`)); } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  const loadVersions = async (id: number) => {
    const list = await api.get<Version[]>(`/api/timetable/terms/${id}/versions`);
    setVersions(list);
    setChosen(list.length ? list[list.length - 1].id : null);
  };
  useEffect(() => { if (termId != null) void loadVersions(termId).catch(e => setMsg({ kind: 'error', text: messageOf(e) })); }, [termId]);
  useEffect(() => {
    void Promise.all([
      api.get<Named[]>('/api/curriculum/subjects'), api.get<Named[]>('/api/rooms/rooms'),
      api.get<Named[]>('/api/faculty/profiles'), api.get<Named[]>('/api/academic/sections'),
      api.get<Named[]>('/api/academic/semesters'), api.get<Named[]>('/api/academic/schemes'), api.get<Named[]>('/api/academic/programs'),
      api.get<Named[]>('/api/academic/departments'), api.get<Named[]>('/api/academic/years'),
    ]).then(([subjects, rooms, faculty, sections, semesters, schemes, programs, departments, years]) =>
      setNames({ subjects, rooms, faculty, sections, semesters, schemes, programs, departments, years }))
      .catch(e => setMetadataError(messageOf(e)));
  }, []);
  useEffect(() => {
    if (chosen == null) { setSessions([]); return; }
    void api.get<Session[]>(`/api/timetable/versions/${chosen}/sessions`).then(setSessions).catch(e => setMsg({ kind: 'error', text: messageOf(e) }));
  }, [chosen]);

  const firstSection = names.sections.find(section => sessions.some(session => session.section_id === section.id));
  const firstSemester = names.semesters.find(item => item.id === firstSection?.semester_id);
  const firstScheme = names.schemes.find(item => item.id === firstSemester?.scheme_id);
  const firstProgram = names.programs.find(item => item.id === firstScheme?.program_id);
  const timetableDepartmentId = firstProgram?.dept_id ?? null;

  useEffect(() => {
    let live = true;
    setPolicy(null);
    setSlots([]);
    setGridWarnings([]);
    setPolicyError('');
    if (timetableDepartmentId == null || termId == null || sessions.length === 0) return () => { live = false; };
    void Promise.all([
      api.get<DepartmentPolicy>(`/api/academic/departments/${timetableDepartmentId}/time-policy`),
      api.get<{ slots: DepartmentSlot[]; warnings: string[] }>(`/api/academic/departments/${timetableDepartmentId}/time-grid`),
    ]).then(([departmentPolicy, grid]) => {
      if (live) { setPolicy(departmentPolicy); setSlots(grid.slots); setGridWarnings(grid.warnings ?? []); }
    }).catch(e => {
      if (live) setPolicyError(messageOf(e));
    });
    return () => { live = false; };
  }, [sessions.length, termId, timetableDepartmentId]);

  const nameOf = (list: Named[], id: number, key: keyof Named) => String(list.find(x => x.id === id)?.[key] ?? '');
  const version = versions.find(v => v.id === chosen) ?? null;
  const editable = version?.status === 'DRAFT' && can('timetable.generate');

  const startEdit = (s: Session) => {
    setEditing(s);
    setForm({ day_name: s.day_name, start_time: s.start_time, end_time: s.end_time, room_id: String(s.room_id), reason: '' });
    setMsg(null);
  };
  const apply = async (op: 'MOVE' | 'REMOVE') => {
    if (!editing || chosen == null) return;
    if (op === 'REMOVE' && !(await confirm({ title: 'Remove this class?', confirmLabel: 'Remove class', danger: true,
      body: <p>The class is removed from a new draft version. The current version stays unchanged, so you can go back to it.</p> }))) return;
    try {
      const body = op === 'REMOVE'
        ? { op, session_key: editing.session_key, reason: form.reason }
        : { op, session_key: editing.session_key, day_name: form.day_name, start_time: form.start_time, end_time: form.end_time, room_id: Number(form.room_id), reason: form.reason };
      const out = await api.post<{ version_no: number; version_id: number }>(`/api/timetable/versions/${chosen}/edits`, body);
      setEditing(null);
      setMsg({ kind: 'ok', text: op === 'REMOVE' ? `Class removed. Saved as version ${out.version_no}; the earlier version is unchanged.` : `Class moved. Saved as version ${out.version_no}; the earlier version is unchanged.` });
      if (termId != null) await loadVersions(termId);
      setChosen(out.version_id);
    } catch (e) {
      if (e instanceof RequestFailed && e.code === 'BREAKS_RULE') {
        const list = ((e.details as { violations?: Array<{ message: string }> })?.violations ?? []).map(v => v.message);
        setMsg({ kind: 'error', text: 'The class was not moved, because the change would break these rules:', list });
      } else setMsg({ kind: 'error', text: messageOf(e) });
    }
  };
  const submit = async () => {
    if (chosen == null) return;
    if (!(await confirm({ title: 'Send this timetable for approval?', confirmLabel: 'Send for approval',
      body: <p>Version {version?.version_no} goes to the coordinator for approval. You cannot change it while it is waiting; to make changes, generate a new version.</p> }))) return;
    try {
      await api.post(`/api/timetable/versions/${chosen}/submit`);
      setMsg({ kind: 'ok', text: `Version ${version?.version_no} sent for approval. The coordinator can now approve and publish it.` });
      if (termId != null) await loadVersions(termId);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  const words = version ? VERSION_WORDS[version.status] : null;
  const nextStep = !version ? '' : version.status === 'DRAFT'
    ? (editable ? 'Review the timetable below. Change classes if needed, then send it for approval.' : 'This draft is still being prepared by the administrator.')
    : version.status === 'SUBMITTED' ? 'Waiting for the coordinator to approve it. It cannot be changed now.'
    : version.status === 'APPROVED' ? 'Approved. The coordinator can publish it from a chosen date.'
    : 'In use. Faculty see this timetable. A newer version can replace it from a chosen date.';

  return (
    <>
      {confirmDialog}
      <section className="card" aria-label="Choose a timetable version">
        <div className="section-head">
          <div className="toolbar">
            <TermPicker terms={terms} termId={termId} onChange={setTermId} />
            <label><span>Version</span>
              <select value={chosen ?? ''} onChange={e => setChosen(Number(e.target.value))} disabled={versions.length === 0}>
                {versions.length === 0 && <option value="">No versions yet</option>}
                {[...versions].reverse().map(v => <option key={v.id} value={v.id}>Version {v.version_no}: {VERSION_WORDS[v.status]?.text ?? v.status}, {v.placed_count} classes</option>)}
              </select>
            </label>
          </div>
          {version?.status === 'DRAFT' && can('timetable.generate') && (
            <div className="section-actions"><button className="btn" type="button" onClick={() => void submit()}>Send for approval</button></div>
          )}
        </div>
        {version && words && <div className="eligibility-period">
          <Badge tone={words.tone}>{words.text}</Badge>
          <span className="note">{nextStep} Generated {dateTimeLabel(version.created_at)}.</span>
        </div>}
        {version && version.unplaced_count > 0 && (
          <p className="msg warn" style={{ marginTop: 12, marginBottom: 0 }}>{version.unplaced_count} {version.unplaced_count === 1 ? 'class has' : 'classes have'} no time slot in this version. <Link to="/generate">See why on Generate timetable</Link>.</p>
        )}
        {version?.publish_override_reason && (
          <p className="msg warn" role="status">DEMONSTRATION ONLY: Published with a scheduling-rule override ({(version.publish_override_rules ?? []).join(', ')}, {version.publish_override_count ?? 0} violations). Reason: {version.publish_override_reason}</p>
        )}
      </section>

      {versions.length > 1 && (
        <details className="card">
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Compare with another version</summary>
          <div className="row" style={{ marginTop: 12 }}>
            <label><span>Earlier version</span>
              <select value={other ?? ''} onChange={e => { setOther(e.target.value === '' ? null : Number(e.target.value)); setCmp(null); }}>
                <option value="">Choose…</option>
                {versions.filter(v => v.id !== chosen).map(v => <option key={v.id} value={v.id}>Version {v.version_no}</option>)}
              </select></label>
            <button className="btn secondary" type="button" disabled={other == null} onClick={() => void compare()}>Compare</button>
          </div>
          {cmp && (
            <div aria-label="Comparison">
              <p className="note">{cmp.unchanged} {cmp.unchanged === 1 ? 'class' : 'classes'} unchanged · {cmp.moved.length} moved · {cmp.added.length} added · {cmp.removed.length} removed</p>
              {cmp.moved.length > 0 && <><h3>Moved</h3><ul>{cmp.moved.map(m => <li key={m.key}>{m.subject}: {m.from} to {m.to}</li>)}</ul></>}
              {cmp.added.length > 0 && <><h3>Added</h3><ul>{cmp.added.map(m => <li key={m.key}>{m.subject} at {m.at}</li>)}</ul></>}
              {cmp.removed.length > 0 && <><h3>Removed</h3><ul>{cmp.removed.map(m => <li key={m.key}>{m.subject} at {m.at}</li>)}</ul></>}
            </div>
          )}
        </details>
      )}

      <Notice msg={msg} />

      {editing && (
        <div className="inline-panel" aria-label="Change this class">
          <h2>Change this class</h2>
          <p className="note">
            {nameOf(names.subjects, editing.subject_id, 'course_code')}, Division {nameOf(names.sections, editing.section_id, 'section_name')},
            {' now on '}{DAY_WORDS[editing.day_name] ?? editing.day_name} at {editing.start_time}. Changes are saved as a new draft version.
          </p>
          <div className="row" style={{ marginTop: 12 }}>
            <label><span>Day</span>
              <select value={form.day_name} onChange={e => setForm({ ...form, day_name: e.target.value })}>
                {DAYS.map(d => <option key={d} value={d}>{DAY_WORDS[d]}</option>)}
              </select></label>
            <label><span>Starts</span><input type="time" value={form.start_time} onChange={e => setForm({ ...form, start_time: e.target.value })} /></label>
            <label><span>Ends</span><input type="time" value={form.end_time} onChange={e => setForm({ ...form, end_time: e.target.value })} /></label>
            <label><span>Room</span>
              <select value={form.room_id} onChange={e => setForm({ ...form, room_id: e.target.value })}>
                {names.rooms.map(r => <option key={r.id} value={r.id}>{r.room_code}</option>)}
              </select></label>
          </div>
          <label><span>Reason for the change</span>
            <input value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} placeholder="For example: the teacher is on leave" />
            <span className="field-hint">Required. At least 3 characters. Saved in the audit log.</span></label>
          <div className="section-actions">
            <button className="btn" type="button" disabled={form.reason.trim().length < 3} onClick={() => void apply('MOVE')}>Move the class</button>
            <button className="btn danger" type="button" disabled={form.reason.trim().length < 3} onClick={() => void apply('REMOVE')}>Remove class</button>
            <button className="btn ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </div>
      )}

      {versions.length === 0 && termId != null ? <EmptyState title="No timetable versions for this term" action={can('timetable.generate') ? { label: 'Generate timetable', to: '/generate' } : undefined}>A version is saved each time the timetable is generated.</EmptyState>
        : sessions.length === 0 ? <EmptyState>This version has no classes to show.</EmptyState> : (
        <OfficialTimetable
          sessions={sessions}
          sections={names.sections}
          semesters={names.semesters}
          schemes={names.schemes}
          programs={names.programs}
          departments={names.departments}
          subjects={names.subjects}
          faculty={names.faculty}
          rooms={names.rooms}
          term={terms.find(item => item.id === termId)}
          termId={termId}
          years={names.years}
          policy={policy}
          slots={slots}
          gridWarnings={gridWarnings}
          policyError={policyError}
          metadataError={metadataError}
          unplacedCount={version?.unplaced_count ?? 0}
          editable={editable}
          onEdit={startEdit}
          status={version?.status}
          publicationOverride={version?.publish_override_reason ? {
            reason: version.publish_override_reason, violationCount: version.publish_override_count ?? 0,
            rules: version.publish_override_rules ?? [],
          } : null}
        />
      )}
    </>
  );
}
