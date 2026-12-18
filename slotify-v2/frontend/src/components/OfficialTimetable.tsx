import { useEffect, useMemo, useState } from 'react';
import { componentClass, componentWord, VERSION_WORDS } from './kit';

export interface OfficialSession {
  id: number;
  session_key: string;
  section_id: number;
  batch_id: number | null;
  subject_id: number;
  component: string;
  faculty_id: number;
  day_name: string;
  start_time: string;
  end_time: string;
  room_id: number;
}

export interface OfficialNamed {
  id: number;
  name?: string;
  course_code?: string;
  course_name?: string;
  room_code?: string;
  section_name?: string;
  semester_id?: number;
  term_id?: number;
  semester_no?: number;
  scheme_id?: number;
  program_id?: number;
  dept_id?: number;
  program_name?: string;
  program_code?: string;
  degree_label?: string | null;
  code?: string;
  label?: string;
}

export interface DepartmentPolicy {
  day_start: string;
  latest_end: string;
  period_minutes: number;
  working_days: string[];
  unavailable_windows: Array<{ day_name: string; start: string; end: string; label: string; kind: 'BREAK' | 'LUNCH' }>;
  morning_break_start?: string | null;
  lunch_start?: string | null;
  /** Derived by the server: break ends and the Saturday cutoff (never typed in). */
  derived?: { morning_break_end: string | null; lunch_end: string | null; saturday_cutoff: string; saturday_end: string | null; saturday_is_working_day: boolean };
}

export interface DepartmentSlot {
  day_name: string;
  start_time: string;
  end_time: string;
  slot_type: 'TEACHING' | 'LUNCH' | 'BREAK';
  label?: string | null;
}

interface OfficialTimetableProps {
  sessions: OfficialSession[];
  sections: OfficialNamed[];
  semesters: OfficialNamed[];
  schemes: OfficialNamed[];
  programs: OfficialNamed[];
  departments: OfficialNamed[];
  subjects: OfficialNamed[];
  faculty: OfficialNamed[];
  rooms: OfficialNamed[];
  term?: { parity: string; start_date: string; end_date: string; year_id: number };
  termId: number | null;
  years: OfficialNamed[];
  policy: DepartmentPolicy | null;
  slots: DepartmentSlot[];
  gridWarnings: string[];
  policyError: string;
  metadataError: string;
  unplacedCount: number;
  editable: boolean;
  onEdit: (session: OfficialSession) => void;
  /** Version status: DRAFT, SUBMITTED, APPROVED or PUBLISHED. Decides the printed title and stamp. */
  status?: string;
  publicationOverride?: { reason: string; violationCount: number; rules: string[] } | null;
}

/** True on phone-width screens, where the grid is replaced by a list of days. */
export function useNarrow(query = '(max-width: 640px)') {
  const get = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  const [narrow, setNarrow] = useState(get);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    const on = () => setNarrow(list.matches);
    list.addEventListener?.('change', on);
    return () => list.removeEventListener?.('change', on);
  }, [query]);
  return narrow;
}

const DAYS = [
  { code: 'MON', label: 'Monday' }, { code: 'TUE', label: 'Tuesday' },
  { code: 'WED', label: 'Wednesday' }, { code: 'THU', label: 'Thursday' },
  { code: 'FRI', label: 'Friday' }, { code: 'SAT', label: 'Saturday' },
];
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

const minutesOf = (time: string) => {
  const [hours, minutes] = time.slice(0, 5).split(':').map(Number);
  return hours * 60 + minutes;
};
const timeOf = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
export const displayOfficialTime = (time: string) => {
  const [rawHour, minute] = time.slice(0, 5).split(':');
  const hour = Number(rawHour) % 12 || 12;
  return `${String(hour).padStart(2, '0')}.${minute}`;
};

function mergeConsecutiveSessions(sessions: OfficialSession[]): OfficialSession[] {
  const classes = new Map<string, OfficialSession[]>();
  for (const session of sessions) {
    const key = [session.day_name, session.subject_id, session.section_id, session.batch_id, session.component, session.faculty_id, session.room_id].join('|');
    const group = classes.get(key) ?? [];
    group.push(session);
    classes.set(key, group);
  }
  const merged: OfficialSession[] = [];
  for (const group of classes.values()) {
    const ordered = group.sort((a, b) => a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time));
    for (const session of ordered) {
      const previous = merged[merged.length - 1];
      const sameClass = previous && previous.day_name === session.day_name &&
        previous.subject_id === session.subject_id && previous.section_id === session.section_id &&
        previous.batch_id === session.batch_id && previous.component === session.component &&
        previous.faculty_id === session.faculty_id && previous.room_id === session.room_id &&
        previous.end_time === session.start_time;
      if (sameClass) merged[merged.length - 1] = { ...previous, end_time: session.end_time };
      else merged.push(session);
    }
  }
  return merged.sort((a, b) => a.day_name.localeCompare(b.day_name) || a.start_time.localeCompare(b.start_time));
}

function contiguousGroups(indices: number[]) {
  const groups: Array<{ first: number; length: number }> = [];
  for (const index of indices) {
    const last = groups[groups.length - 1];
    if (last && last.first + last.length === index) last.length += 1;
    else groups.push({ first: index, length: 1 });
  }
  return groups;
}

export default function OfficialTimetable(props: OfficialTimetableProps) {
  const {
    sessions, sections, semesters, schemes, programs, departments, subjects, faculty, rooms,
    term, termId, years, policy, slots, gridWarnings, policyError, metadataError, unplacedCount, editable, onEdit, status,
    publicationOverride,
  } = props;
  const narrow = useNarrow();
  const [selectedSectionId, setSelectedSectionId] = useState<number | null>(null);

  const departmentIdOf = (section: OfficialNamed | undefined) => {
    const semester = semesters.find(item => item.id === section?.semester_id);
    const scheme = schemes.find(item => item.id === semester?.scheme_id);
    return programs.find(item => item.id === scheme?.program_id)?.dept_id;
  };
  const versionDepartmentId = departmentIdOf(sections.find(section => sessions.some(session => session.section_id === section.id)));
  const sectionOptions = useMemo(() => {
    const sessionIds = new Set(sessions.map(session => session.section_id));
    const linkedSections = sections.filter(section => (section.term_id === termId || sessionIds.has(section.id)) &&
      (versionDepartmentId == null || departmentIdOf(section) === versionDepartmentId));
    const semNo = (x: OfficialNamed) => Number(semesters.find(item => item.id === x.semester_id)?.semester_no ?? 0);
    return linkedSections.sort((a, b) => semNo(a) - semNo(b) || String(a.section_name ?? a.id).localeCompare(String(b.section_name ?? b.id)));
  }, [sections, sessions, termId, versionDepartmentId, semesters, schemes, programs]);

  useEffect(() => {
    if (!sectionOptions.some(section => section.id === selectedSectionId)) {
      setSelectedSectionId(sectionOptions[0]?.id ?? null);
    }
  }, [sectionOptions, selectedSectionId]);

  const section = sectionOptions.find(item => item.id === selectedSectionId);
  const semester = semesters.find(item => item.id === section?.semester_id);
  const scheme = schemes.find(item => item.id === semester?.scheme_id);
  const program = programs.find(item => item.id === scheme?.program_id);
  const department = departments.find(item => item.id === program?.dept_id);
  const semesterSections = sectionOptions.filter(item => item.semester_id === semester?.id);
  const semesterOptions = useMemo(() => {
    const ids = new Set(sectionOptions.map(item => item.semester_id).filter((id): id is number => id != null));
    return semesters.filter(item => ids.has(item.id)).sort((a, b) => Number(a.semester_no ?? 0) - Number(b.semester_no ?? 0));
  }, [sectionOptions, semesters]);
  // The semester always follows the chosen division, so the two selectors can never disagree.
  const selectedSemesterId = section?.semester_id ?? null;
  const chooseSemester = (value: string) => {
    const nextId = value === '' ? null : Number(value);
    const firstSection = sectionOptions.find(item => item.semester_id === nextId);
    setSelectedSectionId(firstSection?.id ?? null);
  };

  const sectionSessions = useMemo(() => mergeConsecutiveSessions(
    sessions.filter(session => session.section_id === selectedSectionId),
  ), [selectedSectionId, sessions]);

  const boundaries = useMemo(() => {
    const values = new Set<number>();
    for (const slot of slots) {
      values.add(minutesOf(slot.start_time));
      values.add(minutesOf(slot.end_time));
    }
    if (policy) {
      values.add(minutesOf(policy.day_start));
      values.add(minutesOf(policy.latest_end));
    }
    if (values.size === 0) {
      for (const session of sectionSessions) {
        values.add(minutesOf(session.start_time));
        values.add(minutesOf(session.end_time));
      }
    }
    return [...values].sort((a, b) => a - b);
  }, [policy, sectionSessions, slots]);

  const boundariesIndex = new Map(boundaries.map((value, index) => [value, index]));
  const termYear = years.find(item => item.id === term?.year_id);
  const yearLabel = termYear?.label ?? 'Academic year';
  const roomNames = [...new Set(sectionSessions.map(session => rooms.find(item => item.id === session.room_id)?.room_code).filter((value): value is string => !!value))];
  const hallLabel = roomNames.length === 1 ? `Lecture Hall No. ${roomNames[0]}` :
    roomNames.length > 1 ? `Lecture halls: ${roomNames.join(', ')}` : 'Lecture hall details to be finalized';

  const subjectReferences = useMemo(() => {
    const bySubject = new Map<string, { code: string; name: string; component: string; facultyNames: Set<string> }>();
    for (const session of sectionSessions) {
      const subject = subjects.find(item => item.id === session.subject_id);
      const code = subject?.course_code ?? `Subject ${session.subject_id}`;
      const name = subject?.course_name ?? subject?.name ?? 'Subject details to be finalized';
      const key = `${session.subject_id}:${session.component}`;
      const item = bySubject.get(key) ?? { code, name, component: session.component, facultyNames: new Set<string>() };
      const teacher = faculty.find(person => person.id === session.faculty_id)?.name;
      if (teacher) item.facultyNames.add(teacher);
      bySubject.set(key, item);
    }
    return [...bySubject.values()].sort((a, b) => a.code.localeCompare(b.code) || a.component.localeCompare(b.component))
      .map(item => ({ ...item, facultyLabel: [...item.facultyNames].join(' / ') || 'Faculty details to be finalized' }));
  }, [faculty, sectionSessions, subjects]);

  const verticalBreaks = useMemo(() => {
    const merged = new Map<string, Set<number>>();
    for (const slot of slots.filter(item => item.slot_type !== 'TEACHING')) {
      const label = slot.label ?? (slot.slot_type === 'LUNCH' ? 'Lunch' : 'Break');
      const key = JSON.stringify([slot.start_time.slice(0, 5), slot.end_time.slice(0, 5), label]);
      const dayIndex = DAYS.findIndex(day => day.code === slot.day_name);
      if (dayIndex < 0 || sectionSessions.some(session => session.day_name === slot.day_name &&
        minutesOf(session.start_time) < minutesOf(slot.end_time) && minutesOf(session.end_time) > minutesOf(slot.start_time))) continue;
      const days = merged.get(key) ?? new Set<number>();
      days.add(dayIndex);
      merged.set(key, days);
    }
    const result = new Map<string, { rowSpan: number }>();
    for (const [key, days] of merged) {
      const indexes = [...days].sort((a, b) => a - b);
      for (const group of contiguousGroups(indexes)) {
        if (group.length < 2) continue;
        const [start, end, label] = JSON.parse(key) as [string, string, string];
        result.set(JSON.stringify([group.first, start, end, label]), { rowSpan: group.length });
      }
    }
    return result;
  }, [sectionSessions, slots]);

  // Periods after the Saturday cut-off, or on a non-working day, are closed rather than free.
  const saturdayCutoff = policy?.derived?.saturday_is_working_day && policy.derived.saturday_cutoff ? minutesOf(policy.derived.saturday_cutoff) : null;
  const closedAt = (dayCode: string, start: number) => {
    if (policy && Array.isArray(policy.working_days) && policy.working_days.length > 0 && !policy.working_days.includes(dayCode)) return true;
    return dayCode === 'SAT' && saturdayCutoff != null && start >= saturdayCutoff;
  };
  const visibleDays = DAYS.filter(day => !policy || !Array.isArray(policy.working_days) || policy.working_days.length === 0 || policy.working_days.includes(day.code)
    || sectionSessions.some(session => session.day_name === day.code));

  const deptHeading = department?.name ? `DEPARTMENT OF ${department.name}` :
    department?.code ? `DEPARTMENT OF ${department.code}` : 'DEPARTMENT DETAILS TO BE FINALIZED';
  const semesterNumber = Number(semester?.semester_no ?? 0);
  const semesterLabel = semesterNumber > 0 ? (ROMAN[semesterNumber] ?? String(semesterNumber)) : '—';
  const classDescription = `${semesterNumber ? `Class: ${semesterLabel} Semester` : 'Class details to be finalized'}${program?.degree_label || program?.program_name ? `, ${program.degree_label || program.program_name}` : ''}${section?.section_name ? ` - ${section.section_name} DIV.` : ''}`;

  return (
    <section className="official-timetable" aria-label="Official timetable preview">
      <div className="official-timetable-toolbar">
        <div>
          <strong>Official timetable</strong>
          <span>Printable on landscape A4. Choose a division to view or print its timetable.</span>
        </div>
        <div className="official-timetable-actions">
          <label>
            <span>Semester</span>
            <select aria-label="Print timetable semester" value={selectedSemesterId ?? ''} onChange={event => chooseSemester(event.target.value)}>
              {semesterOptions.map(item => <option key={item.id} value={item.id}>Semester {item.semester_no ?? item.id}</option>)}
            </select>
          </label>
          <label>
            <span>Division</span>
            <select aria-label="Print timetable division" value={selectedSectionId ?? ''} onChange={event => setSelectedSectionId(event.target.value === '' ? null : Number(event.target.value))}>
              {semesterSections.map(item => <option key={item.id} value={item.id}>Division {item.section_name ?? item.id}</option>)}
            </select>
          </label>
          <button className="btn" type="button" disabled={!section || boundaries.length < 2} onClick={() => window.print()}>Print / Save PDF</button>
        </div>
      </div>
      <article className="official-timetable-paper">
        <header className="official-timetable-header">
          <span className="official-logo"><img src="/assets/kle-tech-horizontal-transparent.png" alt="KLE Technological University" /></span>
          <div className="official-timetable-department">{deptHeading}</div>
        </header>
        <h2 className="official-timetable-title"><span>{status === 'PUBLISHED' ? 'TIME-TABLE' : 'TENTATIVE TIME-TABLE'}</span>
          {status && <span className={`version-stamp ${status}`}>{(VERSION_WORDS[status]?.text ?? status).toUpperCase()}</span>}</h2>
        <div className="official-timetable-meta">
          <div>
            <strong>{classDescription}</strong>
            <strong>{term ? `${term.parity} Semester: ${yearLabel}` : 'Academic term details to be finalized'}</strong>
          </div>
          <div className="official-timetable-date">
            <strong>{hallLabel}</strong>
            <strong>{status === 'PUBLISHED' ? 'Published timetable' : 'Effective from: set when published'}</strong>
          </div>
        </div>
        {publicationOverride && <p className="official-unplaced-note">DEMONSTRATION ONLY: Published with a scheduling-rule override ({publicationOverride.rules.join(', ')}, {publicationOverride.violationCount} violations). Reason: {publicationOverride.reason}</p>}
        {metadataError && <p className="msg warn official-print-notice" role="status">Some timetable reference data could not be loaded: {metadataError}</p>}
        {policyError && <p className="msg warn official-print-notice" role="status">{policyError} The saved sessions remain visible, but configured breaks are unavailable in this preview.</p>}
        {gridWarnings.map((warning, index) => <p className="msg warn official-print-notice" key={`${warning}-${index}`} role="status">{warning}</p>)}
        {unplacedCount > 0 && <p className="official-unplaced-note">Warning: {unplacedCount} required class(es) remain unplaced in this version.</p>}
        {!section ? (
          <p className="empty-state">Choose a semester and division with a timetable in this version.</p>
        ) : boundaries.length < 2 ? (
          <p className="msg warn">The configured time grid is unavailable, so the timetable cannot be laid out.</p>
        ) : narrow ? (
          <div className="official-day-list">{visibleDays.map(day => {
            const daySessions = sectionSessions.filter(session => session.day_name === day.code).sort((a, b) => a.start_time.localeCompare(b.start_time));
            return <section key={day.code} className="day-list-day">
              <h3>{day.label}</h3>
              {daySessions.length === 0 ? <p className="week-empty">No classes</p> : daySessions.map(session => {
                const subject = subjects.find(item => item.id === session.subject_id);
                return <div key={session.id} className={`session-block ${componentClass(session.component)}`}>
                  <time>{displayOfficialTime(session.start_time)} – {displayOfficialTime(session.end_time)} · {componentWord(session.component)}</time>
                  <strong>{subject?.course_code ?? `Subject ${session.subject_id}`} {subject?.course_name ?? ''}</strong>
                  <span>{faculty.find(item => item.id === session.faculty_id)?.name ?? 'Teacher not recorded'} · {rooms.find(item => item.id === session.room_id)?.room_code ?? 'Room not recorded'}</span>
                  {editable && <button className="btn secondary small official-edit-button" type="button" onClick={() => onEdit(session)}>Change</button>}
                </div>;
              })}
            </section>;
          })}</div>
        ) : (
          <div className="official-timetable-grid-scroll">
            <table className="official-timetable-grid">
              <caption className="sr-only">Official weekly timetable for {classDescription}</caption>
              <colgroup>
                <col className="official-day-column" />
                {boundaries.slice(0, -1).map((_, index) => <col key={index} />)}
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  {boundaries.slice(0, -1).map((start, index) => (
                    <th scope="col" key={start}>{displayOfficialTime(timeOf(start))} – {displayOfficialTime(timeOf(boundaries[index + 1]))}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleDays.map(day => {
                  const dayIndex = DAYS.indexOf(day);
                  const daySessions = sectionSessions.filter(session => session.day_name === day.code);
                  const daySlots = slots.filter(slot => slot.day_name === day.code && slot.slot_type !== 'TEACHING');
                  const cells = [];
                  let columnIndex = 0;
                  while (columnIndex < boundaries.length - 1) {
                    const start = boundaries[columnIndex];
                    const sessionsStarting = daySessions.filter(session => minutesOf(session.start_time) === start);
                    if (sessionsStarting.length) {
                      let end = Math.max(...sessionsStarting.map(session => minutesOf(session.end_time)));
                      let cellSessions = [...sessionsStarting];
                      let expanded = true;
                      while (expanded) {
                        expanded = false;
                        for (const session of daySessions) {
                          const sessionStart = minutesOf(session.start_time);
                          const sessionEnd = minutesOf(session.end_time);
                          if (sessionStart < end && sessionEnd > start && !cellSessions.includes(session)) {
                            cellSessions = [...cellSessions, session];
                            if (sessionEnd > end) { end = sessionEnd; expanded = true; }
                          }
                        }
                      }
                      const endIndex = boundariesIndex.get(end);
                      const span = endIndex == null ? 1 : Math.max(1, endIndex - columnIndex);
                      cells.push(
                        <td className="official-session-cell" colSpan={span} key={`${day.code}-${start}-sessions`}>
                          <div className={`official-session-stack${cellSessions.length > 1 ? ' parallel' : ''}`}>
                            {cellSessions.map(session => {
                              const subject = subjects.find(item => item.id === session.subject_id);
                              const teacher = faculty.find(item => item.id === session.faculty_id)?.name;
                              const room = rooms.find(item => item.id === session.room_id)?.room_code;
                              return (
                                <div className={`official-session official-${session.component.toLowerCase()} official-${componentClass(session.component)}`} key={session.id}>
                                  <span className="official-session-component">{componentWord(session.component)}</span>
                                  <span className="official-session-time">{displayOfficialTime(session.start_time)} – {displayOfficialTime(session.end_time)}</span>
                                  <strong>{subject?.course_code ?? `Subject ${session.subject_id}`}</strong>
                                  <span>{subject?.course_name ?? subject?.name ?? 'Subject details to be finalized'}</span>
                                  <span>{teacher ?? 'Faculty details to be finalized'}</span>
                                  <span>{room ?? 'Room details to be finalized'}</span>
                                  {editable && <button className="btn secondary official-edit-button" type="button" onClick={() => onEdit(session)}>Change</button>}
                                </div>
                              );
                            })}
                          </div>
                        </td>,
                      );
                      columnIndex += span;
                      continue;
                    }

                    const end = boundaries[columnIndex + 1];
                    const breakSlot = daySlots.find(slot => minutesOf(slot.start_time) === start && minutesOf(slot.end_time) === end);
                    if (breakSlot) {
                      const label = breakSlot.label ?? (breakSlot.slot_type === 'LUNCH' ? 'Lunch' : 'Break');
                      const mergeKey = JSON.stringify([start, end, label]);
                      const merge = verticalBreaks.get(JSON.stringify([dayIndex, timeOf(start), timeOf(end), label]));
                      const isCovered = [...verticalBreaks.entries()].some(([key, value]) => {
                        const [first, from, to, breakLabel] = JSON.parse(key) as [number, string, string, string];
                        return first < dayIndex && dayIndex < first + value.rowSpan &&
                          from === timeOf(start) && to === timeOf(end) && breakLabel === label;
                      });
                      if (isCovered) {
                        columnIndex += 1;
                        continue;
                      }
                      cells.push(<td className={`official-break-cell ${breakSlot.slot_type === 'LUNCH' ? 'lunch' : 'break'}`} key={`${day.code}-${mergeKey}`} rowSpan={merge?.rowSpan}>
                        <span>{label}</span>
                      </td>);
                    } else if (closedAt(day.code, start)) {
                      cells.push(<td className="official-closed-cell" key={`${day.code}-${start}`} aria-label={`${day.label}, ${displayOfficialTime(timeOf(start))}: no classes at this time`} />);
                    } else {
                      cells.push(<td className="official-empty-cell" key={`${day.code}-${start}`} aria-label={`${day.label}, ${displayOfficialTime(timeOf(start))} to ${displayOfficialTime(timeOf(end))}: no class`} />);
                    }
                    columnIndex += 1;
                  }
                  return <tr key={day.code}><th scope="row">{day.label}</th>{cells}</tr>;
                })}
              </tbody>
            </table>
          </div>
        )}
        {section && sectionSessions.length === 0 && <p className="official-empty-schedule-note">No classes are scheduled for this division in the selected version. Unused periods remain blank.</p>}
        {subjectReferences.length > 0 && (
          <section className="official-subject-reference" aria-label="Subject and faculty reference">
            <h3>SUBJECT &amp; FACULTY REFERENCE</h3>
            <table>
              <thead><tr><th scope="col">CODE</th><th scope="col">SUBJECT NAME</th><th scope="col">TYPE</th><th scope="col">FACULTY</th></tr></thead>
              <tbody>{subjectReferences.map((item, index) => (
                <tr key={`${item.code}-${item.component}-${index}`}>
                  <td>{item.code}</td><td>{item.name}</td><td>{componentWord(item.component)}</td><td>{item.facultyLabel}</td>
                </tr>
              ))}</tbody>
            </table>
          </section>
        )}
        <footer className="official-timetable-footer">
          {policy && <span>Department timing: {displayOfficialTime(policy.day_start)}–{displayOfficialTime(policy.latest_end)} · {policy.period_minutes}-minute periods</span>}
          {policy?.derived?.saturday_is_working_day && policy.derived.saturday_cutoff && <span>Saturday classes end by {displayOfficialTime(policy.derived.saturday_cutoff)}</span>}
          {policy?.derived?.morning_break_end && <span>Morning break {displayOfficialTime(policy.morning_break_start ?? '')}–{displayOfficialTime(policy.derived.morning_break_end)}</span>}
          {policy?.derived?.lunch_end && <span>Lunch {displayOfficialTime(policy.lunch_start ?? '')}–{displayOfficialTime(policy.derived.lunch_end)}</span>}
          <span>Academic scheduling · KLE Technological University, Belagavi</span>
        </footer>
      </article>
    </section>
  );
}
