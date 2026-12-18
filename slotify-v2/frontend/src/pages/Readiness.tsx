import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { messageOf, useSession } from '../components/Session';
import TermPicker, { useTerms } from '../components/TermPicker';
import { Badge, Figures, Tone } from '../components/kit';

interface Rule { rule_id: string; title: string; status: 'PASSED' | 'WARNING' | 'BLOCKER' | 'NOT_CHECKED'; messages: string[] }
interface Report { term_id: number; ready: boolean; summary: { counts: { passed: number; warnings: number; blockers: number; not_checked: number } }; rules: Rule[] }

const ORDER: Record<Rule['status'], number> = { BLOCKER: 0, NOT_CHECKED: 1, WARNING: 2, PASSED: 3 };
const WORDS: Record<Rule['status'], { text: string; tone: Tone }> = {
  BLOCKER: { text: 'Must be fixed', tone: 'bad' }, NOT_CHECKED: { text: 'Not checked yet', tone: 'neutral' },
  WARNING: { text: 'Please check', tone: 'warn' }, PASSED: { text: 'Fine', tone: 'ok' },
};
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function Readiness() {
  const { can } = useSession();
  const { terms, termId, setTermId } = useTerms();
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [showPassed, setShowPassed] = useState(false);
  useEffect(() => {
    if (termId == null) return;
    setError('');
    void api.get<Report>(`/api/readiness/terms/${termId}`).then(setReport).catch(e => { setReport(null); setError(`Readiness could not be checked. ${messageOf(e)}`); });
  }, [termId]);
  const rules = [...(report?.rules ?? [])].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.rule_id.localeCompare(b.rule_id));
  const shown = showPassed ? rules : rules.filter(r => r.status !== 'PASSED');
  const c = report?.summary.counts;
  return (
    <>
      <div className="page-intro">
        <p className="page-intro-text">Checks that the curriculum, rooms, faculty and allocation are complete before the timetable is generated.</p>
        <TermPicker terms={terms} termId={termId} onChange={setTermId} />
      </div>
      {error && <div className="msg error" role="alert">{error}</div>}
      {report && c && (
        <>
          <div className={`msg ${report.ready ? 'ok' : 'warn'}`} role="status">
            {report.ready
              ? <>Everything needed is in place. {can('timetable.generate') && <Link to="/generate">Generate the timetable</Link>}</>
              : `${plural(c.blockers, 'item must', 'items must')} be fixed and ${plural(c.not_checked, 'item is', 'items are')} not checked yet.`}
          </div>
          <Figures label="Readiness summary" items={[
            { label: 'Must be fixed', value: c.blockers, attention: c.blockers > 0 }, { label: 'Not checked yet', value: c.not_checked },
            { label: 'Please check', value: c.warnings }, { label: 'Fine', value: c.passed },
          ]} />
          <section className="card" aria-labelledby="checks-heading">
            <div className="section-head"><div><h2 id="checks-heading">Checks</h2><p className="note">Problems that stop generation are listed first.</p></div>
              <div className="section-actions"><label className="check"><input type="checkbox" checked={showPassed} onChange={e => setShowPassed(e.target.checked)} /><span>Show passed checks ({c.passed})</span></label></div></div>
            <div className="scroll"><table>
              <thead><tr><th style={{ width: 150 }}>Status</th><th>What is checked</th><th>Details</th></tr></thead>
              <tbody>
                {shown.length === 0 ? <tr><td colSpan={3} className="note">Every check passed.</td></tr> : shown.map(r => {
                  const open = expanded[r.rule_id]; const list = open ? r.messages : r.messages.slice(0, 6);
                  return <tr key={r.rule_id}>
                    <td><Badge tone={WORDS[r.status].tone}>{WORDS[r.status].text}</Badge></td>
                    <td>{r.title}</td>
                    <td>{r.messages.length === 0 ? <span className="note">—</span> : (
                      <ul>{list.map((m, i) => <li key={i}>{m}</li>)}
                        {r.messages.length > 6 && <li style={{ listStyle: 'none' }}><button className="link-button" type="button" onClick={() => setExpanded({ ...expanded, [r.rule_id]: !open })}>{open ? 'Show fewer' : `Show ${r.messages.length - 6} more`}</button></li>}</ul>
                    )}</td>
                  </tr>;
                })}
              </tbody>
            </table></div>
          </section>
        </>
      )}
    </>
  );
}
