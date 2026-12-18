import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { messageOf } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';

interface Version {
  id: number; version_no: number; status: string; placed_count: number; unplaced_count: number;
  quality: Record<string, number>; created_at: string;
}

const WORDS: Record<string, string> = { DRAFT: 'Draft', SUBMITTED: 'Waiting for approval', APPROVED: 'Approved, not published', PUBLISHED: 'Published' };

export default function Approvals() {
  const { terms, termId, setTermId } = useTerms();
  const [versions, setVersions] = useState<Version[]>([]);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [remarks, setRemarks] = useState<Record<number, string>>({});
  const [dates, setDates] = useState<Record<number, string>>({});

  const load = async (id: number) => setVersions(await api.get<Version[]>(`/api/timetable/terms/${id}/versions`));
  useEffect(() => { if (termId != null) void load(termId).catch(e => setMsg({ kind: 'error', text: messageOf(e) })); }, [termId]);

  const act = async (v: Version, what: 'APPROVE' | 'RETURN' | 'PUBLISH') => {
    try {
      if (what === 'PUBLISH') {
        const effective_from = dates[v.id] ?? '';
        if (!effective_from) { setMsg({ kind: 'error', text: 'Choose the date the timetable starts from.' }); return; }
        const out = await api.post<{ notified: number }>(`/api/timetable/versions/${v.id}/publish`, { effective_from });
        setMsg({ kind: 'ok', text: `Version ${v.version_no} is published from ${effective_from}. ${out.notified} people were told.` });
      } else {
        await api.post(`/api/timetable/versions/${v.id}/review`, { decision: what, remarks: remarks[v.id] ?? null });
        setMsg({ kind: 'ok', text: what === 'APPROVE' ? `Version ${v.version_no} is approved. You can publish it now.` : `Version ${v.version_no} was sent back to the coordinator.` });
      }
      if (termId != null) await load(termId);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
  };

  return (
    <>
      <div className="card">
        <h2>Approve and publish</h2>
        <div className="row"><TermPicker terms={terms} termId={termId} onChange={setTermId} /></div>
      </div>
      {msg && <div className={`msg ${msg.kind}`} role="alert">{msg.text}</div>}
      <div className="card">
        {versions.length === 0 ? <p className="note">No timetable has been made for this term yet.</p> : (
          <table>
            <thead><tr><th>Version</th><th>Status</th><th>Classes</th><th style={{ width: 360 }}>What you can do</th></tr></thead>
            <tbody>
              {versions.map(v => (
                <tr key={v.id}>
                  <td>{v.version_no}<div className="note">{new Date(v.created_at).toLocaleString()}</div></td>
                  <td><span className={`status ${v.status === 'PUBLISHED' ? 'PASSED' : v.status === 'SUBMITTED' ? 'WARNING' : 'NOT_CHECKED'}`}>{WORDS[v.status] ?? v.status}</span></td>
                  <td>{v.placed_count} placed{v.unplaced_count > 0 ? `, ${v.unplaced_count} not placed` : ''}</td>
                  <td>
                    {v.status === 'SUBMITTED' && (
                      <>
                        <label><span>Reason, if you send it back</span>
                          <input value={remarks[v.id] ?? ''} onChange={e => setRemarks({ ...remarks, [v.id]: e.target.value })} /></label>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button className="btn" type="button" onClick={() => void act(v, 'APPROVE')}>Approve</button>
                          <button className="btn secondary" type="button" disabled={(remarks[v.id] ?? '').trim().length < 3} onClick={() => void act(v, 'RETURN')}>Send back</button>
                        </div>
                      </>
                    )}
                    {v.status === 'APPROVED' && (
                      <>
                        <label><span>In force from</span>
                          <input type="date" value={dates[v.id] ?? ''} onChange={e => setDates({ ...dates, [v.id]: e.target.value })} /></label>
                        <button className="btn" type="button" onClick={() => void act(v, 'PUBLISH')}>Publish</button>
                      </>
                    )}
                    {v.status === 'DRAFT' && <span className="note">The coordinator is still working on this one.</span>}
                    {v.status === 'PUBLISHED' && <span className="note">In use. A later timetable can replace it from a chosen date.</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
