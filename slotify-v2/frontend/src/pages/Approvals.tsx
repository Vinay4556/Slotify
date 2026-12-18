import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { messageOf } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';
import { Badge, EmptyState, VERSION_WORDS, dateLabel, dateTimeLabel, useConfirm } from '../components/kit';

interface Version {
  id: number; version_no: number; status: string; placed_count: number; unplaced_count: number;
  quality: Record<string, number>; created_at: string;
  publish_override_reason?: string | null; publish_override_count?: number | null; publish_override_rules?: string[] | null;
}

export default function Approvals() {
  const { terms, termId, setTermId } = useTerms();
  const [versions, setVersions] = useState<Version[]>([]);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [remarks, setRemarks] = useState<Record<number, string>>({});
  const [dates, setDates] = useState<Record<number, string>>({});
  const [overrideReasons, setOverrideReasons] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const term = terms.find(t => t.id === termId);

  const load = async (id: number) => { setLoading(true); try { setVersions(await api.get<Version[]>(`/api/timetable/terms/${id}/versions`)); } finally { setLoading(false); } };
  useEffect(() => { if (termId != null) void load(termId).catch(e => setMsg({ kind: 'error', text: `Timetable versions could not be loaded. ${messageOf(e)}` })); }, [termId]);

  const act = async (v: Version, what: 'APPROVE' | 'RETURN' | 'PUBLISH' | 'PUBLISH_WITH_DEMO_OVERRIDE') => {
    try {
      if (what === 'PUBLISH' || what === 'PUBLISH_WITH_DEMO_OVERRIDE') {
        const override = what === 'PUBLISH_WITH_DEMO_OVERRIDE';
        const effective_from = dates[v.id] ?? '';
        if (!effective_from) { setMsg({ kind: 'error', text: 'Choose the date the timetable comes into use, then publish it.' }); return; }
        const overrideReason = overrideReasons[v.id]?.trim() ?? '';
        if (override && overrideReason.length < 10) { setMsg({ kind: 'error', text: 'Give a reason of at least 10 characters for the demo override.' }); return; }
        if (!(await confirm({ title: override ? 'Publish with demo override?' : 'Publish timetable?',
          confirmLabel: override ? 'Publish with override' : 'Publish timetable',
          body: <><p>Version {v.version_no} comes into use on {dateLabel(effective_from)}. Faculty and students will see it, and everyone affected is notified.</p>
            {override && <p>This demo override permits home-room and room-type violations only. Other hard scheduling rules still apply. The reason and affected sessions will be recorded in the audit log: “{overrideReason}”</p>}
            <p>A published timetable cannot be edited. To change it later, publish a newer version from a later date.</p></> }))) return;
        const out = await api.post<{ notified: number; override_violation_count?: number }>(`/api/timetable/versions/${v.id}/publish`, {
          effective_from, ...(override ? { demo_override_reason: overrideReason } : {}),
        });
        setMsg({ kind: 'ok', text: `${override ? 'Timetable published with a demo scheduling-rule override.' : 'Timetable published.'} Version ${v.version_no} is in use from ${dateLabel(effective_from)}. ${out.notified} people were notified.${override ? ` ${out.override_violation_count ?? 0} rule violations were recorded.` : ''}` });
      } else {
        await api.post(`/api/timetable/versions/${v.id}/review`, { decision: what, remarks: remarks[v.id] ?? null });
        setMsg({ kind: 'ok', text: what === 'APPROVE' ? `Version ${v.version_no} approved. Choose a start date and publish it when ready.` : `Version ${v.version_no} was sent back to the administrator with your reason.` });
      }
      if (termId != null) await load(termId);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };
  const ordered = [...versions].sort((a, b) => b.version_no - a.version_no);
  const waiting = ordered.filter(v => v.status === 'SUBMITTED' || v.status === 'APPROVED').length;

  return (
    <>
      {confirmDialog}
      <div className="page-intro">
        <p className="page-intro-text">Administrators send timetables here for approval. Approve or send back each one, then publish an approved timetable from the date it should come into use.</p>
        <TermPicker terms={terms} termId={termId} onChange={setTermId} />
      </div>
      {msg && <div className={`msg ${msg.kind}`} role="alert">{msg.text}</div>}
      <section className="card" aria-labelledby="versions-heading">
        <div className="section-head"><div><h2 id="versions-heading">Timetable versions</h2>
          <p className="note">{waiting ? `${waiting} ${waiting === 1 ? 'version needs' : 'versions need'} your decision.` : 'Nothing is waiting for your decision.'}</p></div></div>
        {loading && versions.length === 0 ? <p className="note" role="status">Loading versions…</p> : versions.length === 0 ? <EmptyState>No timetable has been generated for this term yet. Administrators generate timetables and send them here for approval.</EmptyState> : (
          <div className="scroll"><table>
            <thead><tr><th>Version</th><th>Status</th><th>Classes</th><th style={{ width: 380 }}>Your decision</th></tr></thead>
            <tbody>
              {ordered.map(v => (
                <tr key={v.id}>
                  <td><b>Version {v.version_no}</b><div className="note">Generated {dateTimeLabel(v.created_at)}</div></td>
                  <td><Badge tone={VERSION_WORDS[v.status]?.tone ?? 'neutral'}>{VERSION_WORDS[v.status]?.text ?? v.status}</Badge></td>
                  <td className="num">{v.placed_count} placed{v.unplaced_count > 0 ? <div className="note">{v.unplaced_count} not placed</div> : null}</td>
                  <td>
                    {v.status === 'SUBMITTED' && (
                      <>
                        <label><span>Reason, if you send it back</span>
                          <input value={remarks[v.id] ?? ''} onChange={e => setRemarks({ ...remarks, [v.id]: e.target.value })} placeholder="What should the administrator change?" /></label>
                        <div className="section-actions">
                          <button className="btn" type="button" onClick={() => void act(v, 'APPROVE')}>Approve</button>
                          <button className="btn secondary" type="button" disabled={(remarks[v.id] ?? '').trim().length < 3} onClick={() => void act(v, 'RETURN')}>Send back</button>
                        </div>
                      </>
                    )}
                    {v.status === 'APPROVED' && (
                      <>
                        <div className="row" style={{ marginBottom: 0 }}>
                          <label style={{ flex: '1 1 160px', marginBottom: 0 }}><span>In force from</span>
                            <input type="date" min={term?.start_date} max={term?.end_date} value={dates[v.id] ?? ''} onChange={e => setDates({ ...dates, [v.id]: e.target.value })} /></label>
                          <button className="btn" type="button" style={{ marginBottom: 0 }} onClick={() => void act(v, 'PUBLISH')}>Publish timetable</button>
                        </div>
                        <details style={{ marginTop: 10 }}>
                          <summary>Demo publish with scheduling-rule override</summary>
                          <p className="note">Use only for a demonstration. This overrides home-room and room-type violations only; other hard scheduling rules still block publication. The reason and affected sessions are recorded in the audit log.</p>
                          <label><span>Reason for this demo override</span>
                            <textarea value={overrideReasons[v.id] ?? ''} maxLength={500}
                              onChange={e => setOverrideReasons({ ...overrideReasons, [v.id]: e.target.value })} />
                          </label>
                          <button className="btn danger" type="button" disabled={(overrideReasons[v.id] ?? '').trim().length < 10}
                            onClick={() => void act(v, 'PUBLISH_WITH_DEMO_OVERRIDE')}>Publish with override</button>
                        </details>
                      </>
                    )}
                    {v.status === 'DRAFT' && <span className="note">The administrator is still working on this version.</span>}
                    {v.status === 'PUBLISHED' && <span className="note">In use. A newer version can replace it from a chosen date.</span>}
                    {v.status === 'PUBLISHED' && v.publish_override_reason && (
                      <p className="note" role="status">
                        Published with a demo override of {(v.publish_override_rules ?? []).join(', ')} ({v.publish_override_count ?? 0} violations). Reason: {v.publish_override_reason}
                      </p>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
