import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { messageOf } from '../components/Session';
import { useAcademicContext } from '../components/AcademicContext';
import TermPicker, { useTerms } from '../components/TermPicker';
import { Badge, Notice } from '../components/kit';

type Day = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN';
type Component = 'THEORY' | 'LAB' | 'PROJECT' | 'OTHER';
interface ReferenceEntry {
  semester_no: number;
  division: string;
  day_name: Day;
  start_time: string;
  end_time: string;
  subject_code: string;
  subject_name: string;
  faculty_names: string;
  room_label: string;
  component: Component;
  batch_label: string | null;
}
interface ReferenceTimetable {
  id: number;
  term_id: number;
  dept_id: number;
  title: string;
  source_filename: string;
  entry_count: number;
  entries: ReferenceEntry[];
  created_at: string;
}
interface ImportFile { title: string; entries: ReferenceEntry[] }

const DAY_ORDER: Day[] = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const DAY_LABELS: Record<Day, string> = {
  MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday',
  FRI: 'Friday', SAT: 'Saturday', SUN: 'Sunday',
};
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isReferenceEntry = (value: unknown): value is ReferenceEntry => {
  if (!isRecord(value)) return false;
  return Number.isInteger(value.semester_no) && typeof value.division === 'string' &&
    DAY_ORDER.includes(value.day_name as Day) && typeof value.start_time === 'string' &&
    typeof value.end_time === 'string' && typeof value.subject_code === 'string' &&
    typeof value.subject_name === 'string' && typeof value.faculty_names === 'string' &&
    typeof value.room_label === 'string' && ['THEORY', 'LAB', 'PROJECT', 'OTHER'].includes(String(value.component)) &&
    (value.batch_label === null || typeof value.batch_label === 'string');
};

export default function ReferenceTimetables() {
  const { value: academic } = useAcademicContext();
  const { terms, termId, setTermId } = useTerms();
  const deptId = academic?.context.department_id ?? null;
  const [imports, setImports] = useState<ReferenceTimetable[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [division, setDivision] = useState('ALL');
  const [fileName, setFileName] = useState('');
  const [payload, setPayload] = useState<ImportFile | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const requestSequence = useRef(0);

  const loadImports = useCallback(async () => {
    const request = ++requestSequence.current;
    if (termId == null || deptId == null) { setImports([]); setSelectedId(null); return; }
    const records = await api.get<ReferenceTimetable[]>(`/api/timetable/references?term_id=${termId}&dept_id=${deptId}`);
    if (request !== requestSequence.current) return;
    setImports(records);
    setSelectedId(current => records.some(item => item.id === current) ? current : records[0]?.id ?? null);
  }, [termId, deptId]);
  useEffect(() => {
    void loadImports().catch(e => setMessage({ kind: 'error', text: messageOf(e) }));
    return () => { requestSequence.current++; };
  }, [loadImports]);

  const selected = imports.find(item => item.id === selectedId) ?? null;
  const divisions = useMemo(() => [...new Set(selected?.entries.map(item => item.division) ?? [])].sort(), [selected]);
  const visibleEntries = useMemo(() => (selected?.entries ?? [])
    .filter(item => division === 'ALL' || item.division === division)
    .slice()
    .sort((a, b) => a.division.localeCompare(b.division) ||
      DAY_ORDER.indexOf(a.day_name) - DAY_ORDER.indexOf(b.day_name) ||
      a.start_time.localeCompare(b.start_time)), [selected, division]);

  const chooseFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    setFileName('');
    setPayload(null);
    setMessage(null);
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.json') || file.size === 0 || file.size > 100_000) {
      setMessage({ kind: 'error', text: 'Choose a non-empty JSON file no larger than 100 KB.' });
      return;
    }
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!isRecord(parsed) || typeof parsed.title !== 'string' || !Array.isArray(parsed.entries) ||
        parsed.entries.length === 0 || !parsed.entries.every(isReferenceEntry)) {
        throw new Error('The file must contain a title and an entries array in the reference timetable format.');
      }
      setFileName(file.name);
      setPayload({ title: parsed.title, entries: parsed.entries });
    } catch (e) {
      setMessage({ kind: 'error', text: e instanceof Error ? e.message : 'The JSON file could not be read.' });
    }
  };

  const importFile = async () => {
    if (!payload || !fileName || termId == null || deptId == null) return;
    setBusy(true);
    setMessage(null);
    try {
      const record = await api.post<ReferenceTimetable>('/api/timetable/references', {
        term_id: termId, dept_id: deptId, title: payload.title, source_filename: fileName, entries: payload.entries,
      });
      setPayload(null);
      setFileName('');
      setDivision('ALL');
      setMessage({ kind: 'ok', text: `Imported ${record.entry_count} reference classes. This is not a generated timetable version and cannot be published.` });
      await loadImports();
    } catch (e) {
      setMessage({ kind: 'error', text: messageOf(e) });
    } finally { setBusy(false); }
  };

  const notice = message ? { ...message, kind: message.kind === 'warn' ? 'warn' as const : message.kind } : null;
  return (
    <>
      <section className="card">
        <div className="section-head">
          <div>
            <h2>Import a reference timetable</h2>
            <p className="note">Preserves the supplied printed schedule as reference data. It does not change generated versions, validate room or faculty conflicts, or allow approval and publication.</p>
          </div>
          <TermPicker terms={terms} termId={termId} onChange={setTermId} />
        </div>
        <div className="row">
          <label><span>Reference JSON file</span>
            <input type="file" accept=".json,application/json" onChange={event => void chooseFile(event)} />
          </label>
          <button className="btn" type="button" disabled={busy || !payload || termId == null || deptId == null} onClick={() => void importFile()}>
            {busy ? 'Importing…' : 'Import as reference only'}
          </button>
        </div>
        {payload && <p className="note" role="status">{payload.title} · {payload.entries.length} classes · {fileName}</p>}
      </section>

      <Notice msg={notice} />

      {imports.length > 0 && (
        <section className="card">
          <div className="row">
            <label><span>Saved reference timetable</span>
              <select aria-label="Saved reference timetable" value={selectedId ?? ''} onChange={event => setSelectedId(Number(event.target.value))}>
                {imports.map(item => <option key={item.id} value={item.id}>{item.title} ({item.entry_count} classes)</option>)}
              </select>
            </label>
            <label><span>Division</span>
              <select aria-label="Filter by division" value={division} onChange={event => setDivision(event.target.value)}>
                <option value="ALL">All divisions</option>
                {divisions.map(item => <option key={item} value={item}>Division {item}</option>)}
              </select>
            </label>
          </div>
          {selected && (
            <>
              <div className="eligibility-period">
                <Badge tone="warn">Reference only - not publishable</Badge>
                <span className="note">Source: {selected.source_filename} · {selected.entry_count} classes</span>
              </div>
              <div className="scroll" style={{ marginTop: 12 }}>
                <table>
                  <thead><tr><th>Division</th><th>Day</th><th>Time</th><th>Course</th><th>Faculty as printed</th><th>Room / batch</th></tr></thead>
                  <tbody>
                    {visibleEntries.map((entry, index) => (
                      <tr key={`${entry.division}-${entry.day_name}-${entry.start_time}-${entry.subject_code}-${index}`}>
                        <td>Semester {entry.semester_no}, {entry.division}</td>
                        <td>{DAY_LABELS[entry.day_name]}</td>
                        <td>{entry.start_time}–{entry.end_time}</td>
                        <td><strong>{entry.subject_code}</strong><br />{entry.subject_name}</td>
                        <td>{entry.faculty_names}</td>
                        <td>{entry.room_label}{entry.batch_label ? <><br />{entry.batch_label}</> : null}</td>
                      </tr>
                    ))}
                    {visibleEntries.length === 0 && <tr><td colSpan={6}>No classes for this division.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}
      {imports.length === 0 && termId != null && !message?.kind.includes('error') && (
        <div className="card"><p className="note">No reference schedules have been imported for this term and department.</p></div>
      )}
    </>
  );
}
