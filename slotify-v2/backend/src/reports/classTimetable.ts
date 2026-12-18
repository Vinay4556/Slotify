/**
 * Class timetable in the institution's official layout (one division, one page, A4 landscape):
 *   header (university, campus, department), "Tentative Time-Table", class line, lecture hall, term and w.e.f. date;
 *   a grid with days as rows and the department's periods as columns, a merged lunch column, and multi-period
 *   sessions (labs, project blocks) spanning their periods; then a two-column legend of code, subject and faculty.
 *
 * Pure: everything comes from the model built by the report service, so the same layout is used for every
 * department, semester and division. Nothing here knows any subject, room or department by name.
 * Every text value is escaped.
 */
import { esc } from './html.js';

/** Institution details printed in the header. One place, so a deployment changes them here only. */
export const INSTITUTION = {
  name: 'KLE Technological University',
  tagline: 'Creating Value, Leveraging Knowledge',
  campus: 'Dr. M. S. Sheshgiri Campus, Belagavi',
};

export type ColumnKind = 'TEACHING' | 'LUNCH' | 'BREAK';
export interface TimeColumn { start: string; end: string }
/** Per day, what each column holds. A day that does not have a column simply leaves it empty. */
export interface DayGrid { day: string; slots: Array<{ start: string; end: string; kind: ColumnKind; label: string | null }> }
export interface GridSession {
  day: string; start: string; end: string;
  code: string; short: string; component: string; teachers: string[]; room: string;
}
export interface LegendRow { code: string; name: string; faculty: string[] }
export interface ClassTimetableModel {
  departmentName: string;
  semesterLabel: string;            // e.g. "III"
  degree: string | null;            // e.g. "B.E."
  division: string;                 // e.g. "C"
  parity: string;                   // "ODD" | "EVEN"
  yearLabel: string;                // e.g. "2026 - 27"
  lectureHall: string | null;       // the division's home room, if recorded
  effectiveFrom: string | null;     // YYYY-MM-DD of the published version, null when not published
  status: string | null;            // version status; null when no version applies
  versionNo: number | null;
  columns: TimeColumn[];
  days: DayGrid[];
  sessions: GridSession[];
  legend: LegendRow[];
}

const DAY_LABEL: Record<string, string> = { MON: 'Mon', TUE: 'Tue', WED: 'Wed', THU: 'Thu', FRI: 'Fri', SAT: 'Sat', SUN: 'Sun' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** "13:30" -> "01.30", as printed on the official sheet (12-hour clock, no am/pm). */
export function clockLabel(t: string): string {
  let h = Number(t.slice(0, 2));
  if (h > 12) h -= 12;
  return `${String(h).padStart(2, '0')}.${t.slice(3, 5)}`;
}

/** "2026-09-07" -> "7<sup>th</sup> September 2026". */
export function wefLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const suffix = d % 100 >= 11 && d % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[d % 10] ?? 'th';
  return `${d}<sup>${suffix}</sup> ${MONTHS[m - 1]} ${y}`;
}

/** The cell's first line: "CODE – SHORT", with "-T" for a tutorial and " Lab" for a practical part of a theory subject. */
export function sessionTitle(s: Pick<GridSession, 'code' | 'short' | 'component'>): string {
  let name = s.short;
  if (s.component === 'TUTORIAL') name = `${name}-T`;
  else if (s.component === 'LAB' && !/lab/i.test(name)) name = `${name} Lab`;
  return `${s.code} – ${name}`;
}

export function renderClassTimetable(m: ClassTimetableModel): string {
  const columns = [...m.columns].sort((a, b) => toMin(a.start) - toMin(b.start));
  const kindOf = (day: DayGrid, c: TimeColumn) => day.slots.find(s => s.start === c.start && s.end === c.end) ?? null;
  // A lunch or break window that every working day shares is drawn once, as one merged vertical cell.
  const merged = new Set(columns.map((c, i) => ({ c, i })).filter(({ c }) => m.days.length > 0 &&
    m.days.every(d => { const k = kindOf(d, c)?.kind; return k === 'LUNCH' || k === 'BREAK'; })).map(x => x.i));

  const head = columns.map((c, i) => merged.has(i)
    ? '<th class="gap" scope="col"></th>'
    : `<th scope="col">${clockLabel(c.start)} – ${clockLabel(c.end)}</th>`).join('');

  const rows = m.days.map((day, rowIndex) => {
    const cells: string[] = [];
    let i = 0;
    while (i < columns.length) {
      const c = columns[i];
      const slot = kindOf(day, c);
      if (merged.has(i)) {
        if (rowIndex === 0) {
          const label = slot?.label ?? (slot?.kind === 'LUNCH' ? 'Lunch' : 'Break');
          const mins = toMin(c.end) - toMin(c.start);
          const text = slot?.kind === 'LUNCH' ? `${label.toUpperCase().startsWith('LUNCH') ? 'LUNCH' : label} (${mins} Mins)` : label;
          cells.push(`<td class="gap" rowspan="${m.days.length}"><span>${esc(text)}</span></td>`);
        }
        i++; continue;
      }
      if (!slot || slot.kind !== 'TEACHING') {
        cells.push(slot ? `<td class="gapcell">${esc(slot.label ?? (slot.kind === 'LUNCH' ? 'Lunch' : 'Break'))}</td>` : '<td class="empty"></td>');
        i++; continue;
      }
      const here = m.sessions.filter(s => s.day === day.day && s.start === c.start);
      if (here.length === 0) { cells.push('<td class="cell"></td>'); i++; continue; }
      // Span every following teaching period that the longest session here still covers.
      const end = here.reduce((a, s) => (toMin(s.end) > toMin(a) ? s.end : a), here[0].end);
      let span = 1;
      for (let j = i + 1; j < columns.length; j++) {
        const next = kindOf(day, columns[j]);
        if (merged.has(j) || !next || next.kind !== 'TEACHING' || toMin(columns[j].end) > toMin(end)) break;
        span++;
      }
      const body = here.map(s => {
        const room = s.room && s.room !== m.lectureHall ? `<br><span class="room">${esc(s.room)}</span>` : '';
        return `${esc(sessionTitle(s))}<br>${esc(s.teachers.join(' / '))}${room}`;
      }).join('<hr>');
      cells.push(`<td class="cell${span > 1 ? ' block' : ''}"${span > 1 ? ` colspan="${span}"` : ''}>${body}</td>`);
      i += span;
    }
    return `<tr><th scope="row">${esc(DAY_LABEL[day.day] ?? day.day)}</th>${cells.join('')}</tr>`;
  }).join('');

  const half = Math.ceil(m.legend.length / 2);
  const legendTable = (items: LegendRow[]) => `<table class="legend"><thead><tr><th>CODE</th><th>SUBJECT NAME</th><th>FACULTY</th></tr></thead><tbody>${
    items.map(l => `<tr><td>${esc(l.code)}</td><td>${esc(l.name)}</td><td>${esc(l.faculty.join(' / '))}</td></tr>`).join('')}</tbody></table>`;

  const published = m.status === 'PUBLISHED';
  const notice = m.status == null
    ? '<p class="notice">No published timetable applies on this date.</p>'
    : published ? '' : `<p class="notice">Draft for review: version ${esc(m.versionNo ?? '')} is ${esc(String(m.status).toLowerCase())}, not published.</p>`;
  const wef = published && m.effectiveFrom ? `w.e.f. ${wefLabel(m.effectiveFrom)}` : 'w.e.f. not published';
  const cls = `Class: ${esc(m.semesterLabel)} Semester, ${m.degree ? `${esc(m.degree)} - ` : ''}${esc(m.division)} DIV.`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Time-Table ${esc(m.semesterLabel)} Semester ${esc(m.division)} Division</title>
<style>
@page { size: A4 landscape; margin: 10mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: Calibri, Carlito, "Segoe UI", Arial, sans-serif; font-size: 12px; color: #000; background: #fff; }
.sheet { max-width: 1120px; margin: 0 auto; padding: 14px 18px; }
.brand { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 2px solid #7a7a7a; padding-bottom: 6px; flex-wrap: wrap; }
.uni .name { font-family: Georgia, "Times New Roman", serif; font-weight: 700; font-size: 26px; line-height: 1.05; }
.uni .name::before { content: ""; display: inline-block; width: 12px; height: 26px; background: #b5121b; margin-right: 8px; vertical-align: -4px; }
.uni .tag { font-size: 10px; color: #444; margin-left: 20px; }
.uni .campus { font-size: 12px; margin-top: 4px; }
.dept { font-variant: small-caps; font-size: 17px; letter-spacing: .03em; }
h1 { text-align: center; font-size: 17px; font-weight: 400; margin: 10px 0 6px; }
.notice { text-align: center; margin: 0 0 6px; font-weight: 700; color: #9c0006; }
.meta { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-weight: 700; line-height: 1.45; margin-bottom: 4px; }
.meta .right { text-align: right; }
table.grid { border-collapse: collapse; width: 100%; table-layout: fixed; }
.grid th, .grid td { border: 1px solid #000; padding: 3px 4px; text-align: center; vertical-align: middle; line-height: 1.3; }
.grid thead th { font-weight: 700; white-space: nowrap; font-size: 11.5px; }
.grid th[scope="row"], .grid thead th:first-child { width: 48px; font-weight: 700; text-align: left; }
.grid td.cell { height: 54px; font-size: 11.5px; }
.grid td.block { background: #fafafa; }
.grid td.empty { background: #f4f4f4; }
.grid .gap { width: 26px; padding: 0; }
.grid td.gap span { writing-mode: vertical-rl; transform: rotate(180deg); font-weight: 700; letter-spacing: .15em; font-size: 10.5px; }
.grid td.gapcell { font-size: 10.5px; font-weight: 700; }
.grid hr { border: 0; border-top: 1px dashed #777; margin: 3px 0; }
.room { font-size: 11px; }
.legends { display: flex; gap: 32px; flex-wrap: wrap; margin-top: 10px; }
table.legend { border-collapse: collapse; flex: 1 1 380px; }
.legend th { text-align: left; font-size: 12px; padding: 1px 10px 2px 0; }
.legend td { padding: 0 10px 1px 0; vertical-align: top; }
.footer { margin-top: 8px; font-size: 10px; color: #444; }
</style></head><body><div class="sheet">
<header class="brand">
  <div class="uni"><div class="name">${esc(INSTITUTION.name)}</div><div class="tag">${esc(INSTITUTION.tagline)}</div><div class="campus">${esc(INSTITUTION.campus)}</div></div>
  <div class="dept">Department of ${esc(m.departmentName)}</div>
</header>
<h1>TENTATIVE TIME-TABLE</h1>
${notice}
<div class="meta"><div>${cls}<br>${esc(m.parity)} Semester: ${esc(m.yearLabel)}</div>
<div class="right">Lecture Hall No. ${esc(m.lectureHall ?? '—')}<br>${wef}</div></div>
<table class="grid"><thead><tr><th scope="col">Time</th>${head}</tr></thead><tbody>${rows}</tbody></table>
<div class="legends">${legendTable(m.legend.slice(0, half))}${m.legend.length > half ? legendTable(m.legend.slice(half)) : ''}</div>
<div class="footer">Generated by the timetable system. A room is shown in a cell only when it differs from the lecture hall.</div>
</div></body></html>`;
}
