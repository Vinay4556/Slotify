import { useEffect, useState } from 'react';
import { api } from '../api/client';
import TermPicker, { useTerms } from '../components/TermPicker';

interface Section { id: number; section_name: string; semester_id: number; term_id: number }
interface Semester { id: number; semester_no: number }
interface Year { id: number; label: string }
interface Version { id: number; version_no: number; status: string }

/** The class timetable link: the published timetable on a date, or one saved version printed as a draft. */
export function classTimetableUrl(sectionId: string, date: string, versionId: string): string {
  return versionId
    ? `/api/reports/class-timetable?section_id=${sectionId}&version_id=${versionId}`
    : `/api/reports/class-timetable?section_id=${sectionId}&date=${date}`;
}

export default function Reports() {
  const { terms, termId, setTermId } = useTerms();
  const [sections, setSections] = useState<Section[]>([]);
  const [semesters, setSemesters] = useState<Semester[]>([]);
  const [years, setYears] = useState<Year[]>([]);
  const [sectionId, setSectionId] = useState('');
  const [semesterId, setSemesterId] = useState('');
  const [yearId, setYearId] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [versions, setVersions] = useState<Version[]>([]);
  const [versionId, setVersionId] = useState('');

  useEffect(() => {
    void Promise.all([api.get<Section[]>('/api/academic/sections'), api.get<Semester[]>('/api/academic/semesters'), api.get<Year[]>('/api/academic/years')])
      .then(([s, sem, y]) => { setSections(s); setSemesters(sem); setYears(y); if (y.length) setYearId(String(y[y.length - 1].id)); }).catch(() => undefined);
  }, []);
  useEffect(() => {
    setVersionId(''); setVersions([]);
    if (termId == null) return;
    void api.get<Version[]>(`/api/timetable/terms/${termId}/versions`).then(setVersions).catch(() => setVersions([]));
  }, [termId]);
  const semesterNo = (id: number) => semesters.find(x => x.id === id)?.semester_no;
  const open = (url: string) => window.open(url, '_blank', 'noopener');

  return (
    <>
      <div className="page-intro">
        <p className="page-intro-text">Each report opens in a new tab, ready to print. The class timetable uses the official layout; a version that is not published is marked as a draft.</p>
        <TermPicker terms={terms} termId={termId} onChange={setTermId} />
      </div>
      <div className="card">
        <h2>Class timetable</h2>
        <div className="row">
          <label><span>Division</span>
            <select value={sectionId} onChange={e => setSectionId(e.target.value)}><option value="">Choose</option>
              {sections.filter(s => termId == null || s.term_id === termId)
                .sort((a, b) => (semesterNo(a.semester_id) ?? 0) - (semesterNo(b.semester_id) ?? 0) || a.section_name.localeCompare(b.section_name))
                .map(s => <option key={s.id} value={s.id}>{semesterNo(s.semester_id) != null ? `Sem ${semesterNo(s.semester_id)} – ` : ''}Division {s.section_name}</option>)}</select></label>
          <label><span>Timetable</span>
            <select value={versionId} onChange={e => setVersionId(e.target.value)}>
              <option value="">Published timetable on a date</option>
              {versions.map(v => <option key={v.id} value={v.id}>Version {v.version_no} ({v.status.toLowerCase()})</option>)}</select></label>
          {!versionId && <label><span>As on</span><input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>}
          <button className="btn" type="button" disabled={!sectionId} onClick={() => open(classTimetableUrl(sectionId, date, versionId))}>Open class timetable</button>
        </div>
      </div>
      <div className="card">
        <h2>Subject allotment and curriculum</h2>
        <div className="row">
          <label><span>Semester</span>
            <select value={semesterId} onChange={e => setSemesterId(e.target.value)}><option value="">Choose</option>
              {semesters.map(s => <option key={s.id} value={s.id}>Semester {s.semester_no}</option>)}</select></label>
          <button className="btn" type="button" disabled={!semesterId || termId == null} onClick={() => open(`/api/reports/allotment?term_id=${termId}&semester_id=${semesterId}`)}>Subject allotment</button>
          <button className="btn secondary" type="button" disabled={!semesterId} onClick={() => open(`/api/reports/curriculum?semester_id=${semesterId}`)}>Curriculum structure</button>
        </div>
      </div>
      <div className="card">
        <h2>Faculty workload</h2>
        <div className="row">
          <label><span>Academic year</span>
            <select value={yearId} onChange={e => setYearId(e.target.value)}>
              {years.map(y => <option key={y.id} value={y.id}>{y.label}</option>)}</select></label>
          <button className="btn" type="button" disabled={!yearId} onClick={() => open(`/api/reports/faculty-workload?year_id=${yearId}`)}>Open workload report</button>
        </div>
      </div>
    </>
  );
}
