import { Store } from '../index.js';
import type { PublicUser } from '../identity/service.js';
import { HttpError, notFound } from '../http/errors.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { deptOfSemester } from '../academic/structure.js';
import { classifyWeeklyLoad, sumWeeklyHours } from '../faculty/rules.js';
import { esc, page, table } from './html.js';
import { renderClassTimetable, GridSession, LegendRow } from './classTimetable.js';
import type { Row } from '../index.js';
import { assertTermSemester } from '../academic/structure.js';

const scoped = (u: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(u.role);
const d10 = (v: unknown) => (v == null ? null : String(v).slice(0, 10));
const hm = (v: unknown) => String(v).slice(0, 5);
const DAY_LABEL: Record<string, string> = { MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat', SUN: 'Sun' };
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

function allowedDept(actor: PublicUser, dept: number | null) {
  if (scoped(actor) && dept !== actor.department_id) throw notFound();
}
async function semesterDept(store: Store, semesterId: number) {
  const sem = await store.get('semesters', semesterId);
  if (!sem) throw notFound();
  return { sem, dept: deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') }, Number(sem.scheme_id)) };
}

/**
 * Class timetable for one division, in the official layout (see classTimetable.ts).
 * By default it shows the version PUBLISHED for the division's own department on the date. With versionId, the
 * coordinator or administrator can print a version that is not yet published (marked as a draft); the version must
 * belong to the division's term and department.
 */
export async function classTimetable(store: Store, actor: PublicUser, sectionId: number, date: string | null, versionId: number | null = null): Promise<string> {
  if (actor.role === 'STUDENT' || actor.role === 'FACULTY') throw new HttpError(403, 'FORBIDDEN', 'Reports are for the coordinator and administrator');
  const section = await store.get('sections', sectionId);
  if (!section) throw notFound();
  const { sem, dept } = await semesterDept(store, Number(section.semester_id));
  allowedDept(actor, dept);
  const term = await store.get('terms', Number(section.term_id));
  if (!term) throw notFound();
  await assertTermSemester(store, Number(section.term_id), Number(section.semester_id), false);
  const on = date ?? new Date().toISOString().slice(0, 10);
  const termVersions = (await store.list('timetable_versions')).filter(v => Number(v.term_id) === Number(section.term_id));
  let version: Row | null = null;
  if (versionId != null) {
    version = termVersions.find(v => Number(v.id) === versionId) ?? null;
    if (!version || (version.dept_id != null && Number(version.dept_id) !== dept)) throw notFound();
  } else {
    // The division's own department first; a historical term-wide version (dept_id null) only if the department has none.
    const published = termVersions.filter(v => v.status === 'PUBLISHED' && d10(v.effective_from)! <= on)
      .sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)));
    version = published.find(v => v.dept_id != null && Number(v.dept_id) === dept) ?? published.find(v => v.dept_id == null) ?? null;
  }
  const policy = dept == null ? null : await store.get('department_term_scheduling_policies', dept);
  const slotRows = (await store.list('time_slots')).filter(s => Number(s.term_id) === Number(section.term_id) && Number(s.dept_id) === dept);
  const workingDays = ((policy?.working_days as string[] | undefined) ?? []).filter(d => DAY_LABEL[d]);
  const dayOrder = Object.keys(DAY_LABEL);
  workingDays.sort((a, b) => dayOrder.indexOf(a) - dayOrder.indexOf(b));
  const columns = [...new Map(slotRows.map(s => [`${hm(s.start_time)}|${hm(s.end_time)}`, { start: hm(s.start_time), end: hm(s.end_time) }])).values()];
  const days = workingDays.map(day => ({ day, slots: slotRows.filter(s => String(s.day_name) === day).map(s => ({
    start: hm(s.start_time), end: hm(s.end_time), kind: String(s.slot_type) as 'TEACHING' | 'LUNCH' | 'BREAK', label: s.label == null ? null : String(s.label),
  })) }));

  const subjects = new Map((await store.list('subjects')).map(s => [Number(s.id), s]));
  const profiles = new Map((await store.list('faculty_profiles')).map(p => [Number(p.id), p]));
  const rooms = new Map((await store.list('rooms')).map(r => [Number(r.id), r]));
  const rows = version ? (await store.list('timetable_sessions')).filter(s => Number(s.version_id) === Number(version!.id) && Number(s.section_id) === sectionId) : [];
  // One cell per class meeting: sessions of the same subject and part at the same time are merged (teachers joined).
  const byMeeting = new Map<string, GridSession>();
  for (const s of rows) {
    const sub = subjects.get(Number(s.subject_id));
    const key = `${s.day_name}|${hm(s.start_time)}|${s.subject_id}|${s.component}`;
    const teacher = String(profiles.get(Number(s.faculty_id))?.name ?? '');
    const existing = byMeeting.get(key);
    if (existing) { if (teacher && !existing.teachers.includes(teacher)) existing.teachers.push(teacher); continue; }
    byMeeting.set(key, { day: String(s.day_name), start: hm(s.start_time), end: hm(s.end_time), code: String(sub?.course_code ?? ''),
      short: String(sub?.short_name ?? sub?.course_name ?? ''), component: String(s.component), teachers: teacher ? [teacher] : [],
      room: String(rooms.get(Number(s.room_id))?.room_code ?? '') });
  }
  const sessions = [...byMeeting.values()];

  // Legend in curriculum order, with every teacher who takes the subject in this division.
  const lines = (await store.list('curriculum_lines')).filter(l => Number(l.semester_id) === Number(section.semester_id));
  const orderOf = (subjectId: number) => {
    const line = lines.find(l => Number(l.subject_id) === subjectId);
    return line?.serial_no == null ? 999 : Number(line.serial_no);
  };
  const subjectIds = [...new Set(rows.map(s => Number(s.subject_id)))].sort((a, b) => orderOf(a) - orderOf(b) ||
    String(subjects.get(a)?.course_code ?? '').localeCompare(String(subjects.get(b)?.course_code ?? '')));
  const legend: LegendRow[] = subjectIds.map(id => {
    const line = lines.find(l => Number(l.subject_id) === id);
    const sub = subjects.get(id);
    const faculty = [...new Set(rows.filter(s => Number(s.subject_id) === id).map(s => String(profiles.get(Number(s.faculty_id))?.name ?? '')).filter(Boolean))];
    return { code: String(line?.course_code ?? sub?.course_code ?? ''), name: String(line?.course_name ?? sub?.course_name ?? ''), faculty };
  });

  // Lecture hall: the division's home room in force on the date, if one is recorded.
  const home = (await store.list('section_room_assignments')).filter(a => Number(a.section_id) === sectionId && a.purpose === 'HOME_ROOM' &&
    (!a.effective_from || d10(a.effective_from)! <= on) && (!a.effective_to || d10(a.effective_to)! >= on))
    .sort((a, b) => String(b.effective_from ?? '').localeCompare(String(a.effective_from ?? '')))[0];
  const deptRow = dept == null ? null : await store.get('departments', dept);
  const scheme = await store.get('curriculum_schemes', Number(sem.scheme_id));
  const program = scheme ? await store.get('programs', Number(scheme.program_id)) : null;
  const degreeRaw = program?.degree_label ? String(program.degree_label).trim() : '';
  const year = await store.get('academic_years', Number(term.year_id));
  const yearLabel = String(year?.label ?? '').replace(/\s*-\s*/, ' - ');

  return renderClassTimetable({
    departmentName: titleCase(String(deptRow?.name ?? '')),
    semesterLabel: ROMAN[Number(sem.semester_no)] ?? String(sem.semester_no),
    degree: degreeRaw ? (degreeRaw.endsWith('.') ? degreeRaw : `${degreeRaw}.`) : null,
    division: String(section.section_name),
    parity: String(term.parity),
    yearLabel,
    lectureHall: home ? String(rooms.get(Number(home.room_id))?.room_code ?? '') || null : null,
    effectiveFrom: version ? d10(version.effective_from) : null,
    status: version ? String(version.status) : null,
    versionNo: version ? Number(version.version_no) : null,
    columns, days, sessions, legend,
  });
}

/** "computer science and engineering" -> "Computer Science and Engineering" (small words stay lower case). */
function titleCase(s: string): string {
  const small = new Set(['and', 'of', 'the', 'for', 'in', 'on', '&']);
  return s.split(/\s+/).filter(Boolean).map((w, i) => (i > 0 && small.has(w.toLowerCase())) ? w.toLowerCase()
    : (w === w.toLowerCase() ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
}

/** Subject allotment for a semester: L-T-P hours from the components, and the teachers per division. */
export async function allotment(store: Store, actor: PublicUser, termId: number, semesterId: number): Promise<string> {
  if (actor.role === 'STUDENT' || actor.role === 'FACULTY') throw new HttpError(403, 'FORBIDDEN', 'Reports are for the coordinator and administrator');
  const { sem, dept } = await semesterDept(store, semesterId);
  allowedDept(actor, dept);
  const term = await store.get('terms', termId);
  if (!term) throw notFound();
  await assertTermSemester(store, termId, semesterId);
  const lines = (await store.list('curriculum_lines')).filter(l => Number(l.semester_id) === semesterId && l.is_active);
  const comps = await store.list('subject_components');
  const audiences = await store.list('offering_audiences');
  const offerings = new Map((await store.list('course_offerings')).map(o => [Number(o.id), o]));
  const live = (await store.list('faculty_assignments')).filter(a => Number(a.term_id) === termId && a.status !== 'SUPERSEDED');
  const profiles = new Map((await store.list('faculty_profiles')).map(p => [Number(p.id), p]));
  const sections = (await store.list('sections')).filter(s => Number(s.term_id) === termId && Number(s.semester_id) === semesterId).sort((a, b) => String(a.section_name).localeCompare(String(b.section_name)));
  const rows = lines.map(l => {
    const mine = comps.filter(c => Number(c.curriculum_line_id) === Number(l.id));
    const hours = (t: string) => mine.filter(c => c.component_type === t).reduce((a, c) => a + Number(c.weekly_hours), 0);
    const staff = sections.map(sec => {
      const names = live.filter(a => {
        const aud = audiences.find(x => Number(x.id) === Number(a.audience_id));
        if (!aud || Number(aud.section_id) !== Number(sec.id)) return false;
        const off = offerings.get(Number(aud.offering_id));
        return off && mine.some(c => Number(c.id) === Number(off.component_id));
      }).map(a => profiles.get(Number(a.faculty_id))?.name ?? '');
      return `${esc(sec.section_name)}: ${esc([...new Set(names)].join(', '))}`;
    });
    return [esc(l.course_code), esc(l.course_name), esc(l.category ?? ''), esc(l.printed_structure ?? ''),
      `${hours('THEORY') + hours('TUTORIAL')}`, `${hours('LAB') + hours('PROJECT')}`, esc(l.credits ?? ''), staff.join('<br>')];
  });
  const body = `<h1>Subject Allotment â€” ${esc(ROMAN[Number(sem.semester_no)] ?? sem.semester_no)} Semester</h1>
<div class="meta"><div><b>Term:</b> ${esc(term.parity)} Semester ${esc(d10(term.start_date))} to ${esc(d10(term.end_date))}</div></div>
${table(['Code', 'Course', 'Category', 'L-T-P (printed)', 'Hours/week (theory)', 'Hours/week (practical)', 'Credits', 'Staff by division'], rows, [1, 7])}
<div class="footer">Hours/week are from the entered components. Printed L-T-P is kept as printed.</div>`;
  return page('Subject allotment', body);
}

/** Curriculum structure for one semester: the printed table with totals. */
export async function curriculum(store: Store, actor: PublicUser, semesterId: number): Promise<string> {
  if (actor.role === 'STUDENT' || actor.role === 'FACULTY') throw new HttpError(403, 'FORBIDDEN', 'Reports are for the coordinator and administrator');
  const { sem, dept } = await semesterDept(store, semesterId);
  allowedDept(actor, dept);
  const lines = (await store.list('curriculum_lines')).filter(l => Number(l.semester_id) === semesterId && l.is_active)
    .sort((a, b) => Number(a.serial_no ?? 999) - Number(b.serial_no ?? 999));
  const lt = (s: string | null) => (s ?? '0-0-0').split('-').map(x => Number(x) || 0);
  let L = 0, T = 0, P = 0, credits = 0;
  const rows = lines.map((l, i) => {
    const [a, b, c] = lt(l.printed_structure);
    L += a; T += b; P += c; credits += Number(l.credits ?? 0);
    return [String(l.serial_no ?? i + 1), esc(l.course_code), esc(l.course_name), esc(l.category ?? ''), esc(l.printed_structure ?? ''),
      esc(l.credits ?? ''), esc(l.elective_group ?? '')];
  });
  rows.push(['', '', '<b>TOTAL</b>', '', `<b>${L}-${T}-${P}</b>`, `<b>${Math.round(credits * 100) / 100}</b>`, '']);
  const body = `<h1>Curriculum structure â€” Semester ${esc(ROMAN[Number(sem.semester_no)] ?? sem.semester_no)}</h1>
${table(['No', 'Code', 'Course', 'Category', 'L-T-P', 'Credits', 'Elective group'], rows, [2])}
<div class="footer">Figures are as printed in the curriculum. Verification status is shown in the system.</div>`;
  return page('Curriculum', body);
}

/** Faculty workload for the department in an academic year. */
export async function facultyWorkload(store: Store, actor: PublicUser, yearId: number, deptId: number | null): Promise<string> {
  if (actor.role === 'STUDENT' || actor.role === 'FACULTY') throw new HttpError(403, 'FORBIDDEN', 'Reports are for the coordinator and administrator');
  const dept = scoped(actor) ? actor.department_id : deptId;
  if (dept == null) throw new HttpError(422, 'VALIDATION', 'Choose a department');
  const year = await store.get('academic_years', yearId);
  if (!year) throw notFound();
  const termIds = new Set((await store.list('terms')).filter(t => Number(t.year_id) === yearId).map(t => Number(t.id)));
  const profiles = (await store.list('faculty_profiles')).filter(p => Number(p.dept_id) === dept);
  const duties = await store.list('faculty_duties');
  const dutyTypes = new Map((await store.list('duty_types')).map(d => [Number(d.id), d]));
  const teaching = (await store.list('faculty_assignments')).filter(a => termIds.has(Number(a.term_id)) && a.status !== 'SUPERSEDED');
  const rules = await store.list('workload_rules');
  const rows = profiles.map(p => {
    const id = Number(p.id);
    const teach = sumWeeklyHours(teaching.filter(a => Number(a.faculty_id) === id).map(a => ({ weekly_hours: Number(a.weekly_hours) })));
    const mine = duties.filter(d => Number(d.faculty_id) === id && Number(d.year_id) === yearId);
    const dutyHrs = sumWeeklyHours(mine.map(d => ({ weekly_hours: Number(d.weekly_hours) })));
    const total = Math.round((teach + dutyHrs) * 100) / 100;
    const rule = p.designation_id == null ? null : rules.find(r => Number(r.designation_id) === Number(p.designation_id) && Number(r.year_id) === yearId) ?? null;
    const verdict = classifyWeeklyLoad(total, rule ? { max_weekly_hours: rule.max_weekly_hours == null ? null : Number(rule.max_weekly_hours), tolerance_hours: rule.tolerance_hours == null ? null : Number(rule.tolerance_hours) } : null, null).verdict;
    const dutyText = mine.map(d => `${esc(dutyTypes.get(Number(d.duty_type_id))?.name ?? '')} ${Number(d.weekly_hours)}h`).join('; ');
    return [esc(p.name), esc(p.staff_code ?? ''), `${teach}`, dutyText, `${dutyHrs}`, `<b>${total}</b>`,
      rule?.max_weekly_hours == null ? 'â€”' : `${Number(rule.max_weekly_hours)} (+${Number(rule.tolerance_hours ?? 0)})`, esc(verdict)];
  });
  const body = `<h1>Faculty workload â€” ${esc(year.label)}</h1>
${table(['Name', 'Staff code', 'Teaching h/week', 'Duties', 'Duty h/week', 'Total h/week', 'Limit (tolerance)', 'Status'], rows, [0, 3])}
<div class="footer">Teaching hours are from the allocation. The total is partial until every teaching assignment is entered.</div>`;
  return page('Faculty workload', body);
}
