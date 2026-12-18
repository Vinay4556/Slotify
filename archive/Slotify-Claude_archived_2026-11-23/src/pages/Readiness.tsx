import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { messageOf } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';

interface Rule { rule_id: string; title: string; status: 'PASSED' | 'WARNING' | 'BLOCKER' | 'NOT_CHECKED'; messages: string[] }
interface Report { term_id: number; ready: boolean; summary: { counts: { passed: number; warnings: number; blockers: number; not_checked: number } }; rules: Rule[] }

const ORDER: Record<Rule['status'], number> = { BLOCKER: 0, NOT_CHECKED: 1, WARNING: 2, PASSED: 3 };
const WORDS: Record<Rule['status'], string> = { BLOCKER: 'Must be fixed', NOT_CHECKED: 'Not checked yet', WARNING: 'Please check', PASSED: 'Fine' };

export default function Readiness() {
  const { terms, termId, setTermId } = useTerms();
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (termId == null) return;
    setError('');
    void api.get<Report>(`/api/readiness/terms/${termId}`).then(setReport).catch(e => { setReport(null); setError(messageOf(e)); });
  }, [termId]);
  const rules = [...(report?.rules ?? [])].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.rule_id.localeCompare(b.rule_id));
  return (
    <>
      <div className="card">
        <h2>Readiness</h2>
        <div className="row"><TermPicker terms={terms} termId={termId} onChange={setTermId} /></div>
      </div>
      {error && <div className="msg error" role="alert">{error}</div>}
      {report && (
        <>
          <div className={`msg ${report.ready ? 'ok' : 'warn'}`}>
            {report.ready
              ? 'Everything needed is in place. You can generate the timetable.'
              : `${report.summary.counts.blockers} item(s) must be fixed and ${report.summary.counts.not_checked} not checked yet.`}
          </div>
          <div className="card">
            <table>
              <thead><tr><th style={{ width: 150 }}>Status</th><th>What is checked</th><th>Details</th></tr></thead>
              <tbody>
                {rules.map(r => (
                  <tr key={r.rule_id}>
                    <td><span className={`status ${r.status}`}>{WORDS[r.status]}</span></td>
                    <td>{r.title}</td>
                    <td>{r.messages.length === 0 ? <span className="note">—</span> : (
                      <ul style={{ margin: 0, paddingLeft: 18 }}>{r.messages.slice(0, 6).map((m, i) => <li key={i}>{m}</li>)}
                        {r.messages.length > 6 && <li className="note">and {r.messages.length - 6} more</li>}</ul>
                    )}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
