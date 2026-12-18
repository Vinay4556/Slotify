import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { messageOf } from '../components/Session';

type Kind = 'rooms' | 'subjects' | 'faculty' | 'curriculum' | 'students' | 'electives';
interface Dept { id: number; code: string; name: string }
interface Term { id: number; parity: string; start_date: string }
interface Semester { id: number; semester_no: number; scheme_id: number }
interface Preview {
  id: number; headers: string[]; rows_count: number; unrecognized_columns: string[]; missing_required: string[];
  preview: {
    counts: Record<string, number>;
    problems?: Array<{ row: number; message: string }>;
    new?: unknown[]; changed?: Array<{ existing_id: number; code?: string; name?: string; changes: Array<{ field: string; from: unknown; to: unknown }> }>;
    not_in_file?: unknown[];
    full?: Array<{ roll_no: string; message: string }>;
    seats_left?: Array<{ option_code: string; left: number | null }>;
  };
}

const KINDS: Array<{ key: Kind; label: string; needs: Array<'dept' | 'term' | 'semester' | 'notation'> }> = [
  { key: 'rooms', label: 'Rooms', needs: ['dept'] },
  { key: 'subjects', label: 'Subject list', needs: ['dept'] },
  { key: 'faculty', label: 'Faculty list', needs: ['dept'] },
  { key: 'curriculum', label: 'Curriculum of a semester', needs: ['semester', 'notation'] },
  { key: 'students', label: 'Student list', needs: ['term', 'semester'] },
  { key: 'electives', label: 'Elective choices (form responses)', needs: ['term', 'semester'] },
];

export default function Imports() {
  const [kind, setKind] = useState<Kind>('rooms');
  const [depts, setDepts] = useState<Dept[]>([]);
  const [terms, setTerms] = useState<Term[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [deptId, setDeptId] = useState('');
  const [termId, setTermId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [notation, setNotation] = useState<'CREDIT_UNITS' | 'HOURS'>('CREDIT_UNITS');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void Promise.all([api.get<Dept[]>('/api/academic/departments'), api.get<Term[]>('/api/academic/terms'), api.get<Semester[]>('/api/academic/semesters')])
      .then(([d, t, s]) => { setDepts(d); setTerms(t); setSemesters(s); }).catch(() => undefined);
  }, []);

  const needs = KINDS.find(k => k.key === kind)!.needs;
  const upload = async () => {
    if (!file) { setMsg({ kind: 'error', text: 'Choose a file first.' }); return; }
    setBusy(true); setMsg(null); setPreview(null);
    try {
      const content_base64 = btoa(String.fromCharCode(...new Uint8Array(await file.arrayBuffer())));
      const body: Record<string, unknown> = { filename: file.name, content_base64 };
      if (needs.includes('dept')) body.dept_id = Number(deptId);
      if (needs.includes('term')) body.term_id = Number(termId);
      if (needs.includes('semester')) body.semester_id = Number(semesterId);
      if (needs.includes('notation')) body.printed_notation = notation;
      setPreview(await api.post<Preview>(`/api/import/${kind}/uploads`, body));
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
    finally { setBusy(false); }
  };
  const apply = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const changeIds = (preview.preview.changed ?? []).map(c => c.existing_id);
      const body = kind === 'electives' ? {} : { create_new: true, change_ids: changeIds };
      const out = await api.post<Record<string, number>>(`/api/import/${kind}/uploads/${preview.id}/apply`, body);
      setMsg({ kind: 'ok', text: `Saved. ${Object.entries(out).filter(([, v]) => typeof v === 'number').map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(', ')}` });
      setPreview(null); setFile(null);
    } catch (e) { setMsg({ kind: 'error', text: messageOf(e) }); }
    finally { setBusy(false); }
  };

  const counts = preview?.preview.counts ?? {};
  const problems = preview?.preview.problems ?? [];
  return (
    <>
      <div className="card">
        <h2>Import a sheet</h2>
        <div className="row">
          <label><span>What are you importing?</span>
            <select value={kind} onChange={e => { setKind(e.target.value as Kind); setPreview(null); setMsg(null); }}>
              {KINDS.map(k => <option key={k.key} value={k.key}>{k.label}</option>)}
            </select></label>
          {needs.includes('dept') && <label><span>Department</span>
            <select value={deptId} onChange={e => setDeptId(e.target.value)}><option value="">Choose</option>
              {depts.map(d => <option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}</select></label>}
          {needs.includes('term') && <label><span>Term</span>
            <select value={termId} onChange={e => setTermId(e.target.value)}><option value="">Choose</option>
              {terms.map(t => <option key={t.id} value={t.id}>{t.parity} · {t.start_date}</option>)}</select></label>}
          {needs.includes('semester') && <label><span>Semester</span>
            <select value={semesterId} onChange={e => setSemesterId(e.target.value)}><option value="">Choose</option>
              {semesters.map(s => <option key={s.id} value={s.id}>Semester {s.semester_no}</option>)}</select></label>}
          {needs.includes('notation') && <label><span>The L-T-P figures in this sheet are</span>
            <select value={notation} onChange={e => setNotation(e.target.value as 'CREDIT_UNITS' | 'HOURS')}>
              <option value="CREDIT_UNITS">Credit units</option><option value="HOURS">Hours per week</option></select></label>}
        </div>
        <div className="row">
          <label><span>File (CSV or Excel)</span>
            <input type="file" accept=".csv,.xlsx" onChange={e => setFile(e.target.files?.[0] ?? null)} /></label>
          <button className="btn" type="button" disabled={busy} onClick={() => void upload()}>Check the file</button>
        </div>
        <p className="note">Nothing is saved until you look at the preview and choose to save it.</p>
      </div>

      {msg && <div className={`msg ${msg.kind}`} role="alert">{msg.text}</div>}

      {preview && (
        <>
          {preview.missing_required.length > 0 && (
            <div className="msg error">These columns are needed and were not found: {preview.missing_required.join(', ')}.</div>
          )}
          <div className="card">
            <h2>What this file will do</h2>
            <table>
              <tbody>
                {Object.entries(counts).map(([k, v]) => (
                  <tr key={k}><td>{k.replace(/_/g, ' ')}</td><td className="center">{v}</td></tr>
                ))}
                {preview.preview.not_in_file && <tr><td>In the system but not in this file (kept)</td><td className="center">{preview.preview.not_in_file.length}</td></tr>}
              </tbody>
            </table>
            {preview.unrecognized_columns.length > 0 && (
              <p className="note">Columns not used: {preview.unrecognized_columns.join(', ')}.</p>
            )}
          </div>

          {problems.length > 0 && (
            <div className="card">
              <h2>Rows that cannot be used</h2>
              <table><thead><tr><th style={{ width: 80 }}>Row</th><th>Problem</th></tr></thead>
                <tbody>{problems.map((p, i) => <tr key={i}><td>{p.row}</td><td>{p.message}</td></tr>)}</tbody></table>
              <p className="note">These rows are skipped. The rest can still be saved.</p>
            </div>
          )}

          {(preview.preview.changed ?? []).length > 0 && (
            <div className="card">
              <h2>Changes to records already in the system</h2>
              <table><thead><tr><th>Record</th><th>What changes</th></tr></thead>
                <tbody>{(preview.preview.changed ?? []).map((c, i) => (
                  <tr key={i}><td>{c.code ?? c.name ?? c.existing_id}</td>
                    <td>{c.changes.map((ch, j) => <div key={j}>{ch.field.replace(/_/g, ' ')}: {String(ch.from ?? '—')} → <b>{String(ch.to ?? '—')}</b></div>)}</td></tr>
                ))}</tbody></table>
            </div>
          )}

          {(preview.preview.full ?? []).length > 0 && (
            <div className="card">
              <h2>Students who must choose again</h2>
              <ul>{(preview.preview.full ?? []).map((f, i) => <li key={i}>{f.roll_no}: {f.message}</li>)}</ul>
            </div>
          )}

          <div className="card">
            <button className="btn" type="button" disabled={busy || preview.missing_required.length > 0} onClick={() => void apply()}>Save these changes</button>
            <button className="btn secondary" type="button" style={{ marginLeft: 8 }} onClick={() => setPreview(null)}>Cancel</button>
          </div>
        </>
      )}
    </>
  );
}
