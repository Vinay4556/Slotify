import test from 'node:test';
import assert from 'node:assert/strict';
import { renderClassTimetable, clockLabel, wefLabel, sessionTitle, ClassTimetableModel } from '../src/reports/classTimetable.js';
import { twoDepartments, saveDraft, publishVersion } from './support/twoDepartments.js';

const DAYS = ['MON', 'TUE', 'WED'];
const grid = (extraSat = false): Pick<ClassTimetableModel, 'columns' | 'days'> => {
  const teach = [['08:00', '09:00'], ['09:00', '10:00'], ['10:00', '11:00'], ['13:30', '14:30'], ['14:30', '15:30']];
  const columns = [...teach, ['12:45', '13:30']].map(([start, end]) => ({ start, end }));
  const days = [...DAYS, ...(extraSat ? ['SAT'] : [])].map(day => ({ day, slots: [
    ...teach.map(([start, end]) => ({ start, end, kind: 'TEACHING' as const, label: null })),
    { start: '12:45', end: '13:30', kind: 'LUNCH' as const, label: 'Lunch' },
  ] }));
  return { columns, days };
};
const base = (over: Partial<ClassTimetableModel> = {}): ClassTimetableModel => ({
  departmentName: 'Computer Science and Engineering', semesterLabel: 'III', degree: 'B.E.', division: 'C', parity: 'ODD', yearLabel: '2026 - 27',
  lectureHall: 'MB105', effectiveFrom: '2026-09-07', status: 'PUBLISHED', versionNo: 2, ...grid(), sessions: [], legend: [], ...over,
});

test('layout: clock labels, w.e.f. wording and cell titles follow the official sheet', () => {
  assert.equal(clockLabel('08:00'), '08.00');
  assert.equal(clockLabel('13:30'), '01.30');
  assert.equal(clockLabel('12:30'), '12.30');
  assert.equal(wefLabel('2026-09-07'), '7<sup>th</sup> September 2026');
  assert.equal(wefLabel('2026-09-01'), '1<sup>st</sup> September 2026');
  assert.equal(wefLabel('2026-09-12'), '12<sup>th</sup> September 2026');
  assert.equal(wefLabel('2026-09-22'), '22<sup>nd</sup> September 2026');
  assert.equal(sessionTitle({ code: '26EMAB228', short: 'DMS', component: 'TUTORIAL' }), '26EMAB228 – DMS-T');
  assert.equal(sessionTitle({ code: '26ECSC209', short: 'OSPP', component: 'LAB' }), '26ECSC209 – OSPP Lab');
  assert.equal(sessionTitle({ code: '26ECSC205', short: 'Algorithms Lab', component: 'LAB' }), '26ECSC205 – Algorithms Lab');
  assert.equal(sessionTitle({ code: '26ECSC204', short: 'SE', component: 'THEORY' }), '26ECSC204 – SE');
});

test('layout: the header carries the class, term, lecture hall and effective date from the model', () => {
  const h = renderClassTimetable(base());
  assert.ok(h.includes('Department of Computer Science and Engineering'));
  assert.ok(h.includes('Class: III Semester, B.E. - C DIV.'));
  assert.ok(h.includes('ODD Semester: 2026 - 27'));
  assert.ok(h.includes('Lecture Hall No. MB105'));
  assert.ok(h.includes('w.e.f. 7<sup>th</sup> September 2026'));
});

test('layout: a multi-period session spans its periods, and the lunch column is one merged cell for every day', () => {
  const h = renderClassTimetable(base({ sessions: [
    { day: 'WED', start: '13:30', end: '15:30', code: 'X205', short: 'Algorithms Lab', component: 'LAB', teachers: ['A', 'B'], room: 'Lab 1' },
    { day: 'MON', start: '08:00', end: '09:00', code: 'X204', short: 'SE', component: 'THEORY', teachers: ['C'], room: 'MB105' },
  ] }));
  assert.ok(h.includes('<td class="cell block" colspan="2">X205 – Algorithms Lab<br>A / B<br><span class="room">Lab 1</span></td>'), h);
  assert.ok(h.includes('<td class="gap" rowspan="3"><span>LUNCH (45 Mins)</span></td>'));
  assert.equal((h.match(/class="gap" rowspan/g) ?? []).length, 1, 'drawn once');
  // The class in the lecture hall does not repeat the room; the lab in another room shows it.
  assert.ok(h.includes('X204 – SE<br>C</td>'));
  // Every row fills every period column: 5 periods per day, the lab counting as 2.
  const wed = h.split('<th scope="row">Wed</th>')[1].split('</tr>')[0];
  const cols = (wed.match(/<td class="cell(?: block)?"(?: colspan="(\d+)")?/g) ?? []).reduce((n, t) => n + Number(/colspan="(\d+)"/.exec(t)?.[1] ?? 1), 0);
  assert.equal(cols, 5);
});

test('layout: a day without the lunch window (e.g. a short Saturday) is not merged with the others', () => {
  const g = grid(true);
  g.days[3].slots = g.days[3].slots.filter(s => s.kind === 'TEACHING' && s.start < '12:00');
  const h = renderClassTimetable(base({ ...g }));
  assert.ok(!h.includes('rowspan="4"'), 'lunch is not merged when Saturday has no lunch');
  assert.ok(h.includes('<th scope="row">Sat</th>'));
  assert.ok(h.includes('<td class="gapcell">Lunch</td>'), 'weekday lunch drawn per day instead');
});

test('layout: the legend lists code, subject and every teacher, split into two columns', () => {
  const legend = ['A', 'B', 'C', 'D', 'E'].map(x => ({ code: `C${x}`, name: `Subject ${x}`, faculty: [`T${x}1`, `T${x}2`] }));
  const h = renderClassTimetable(base({ legend }));
  assert.equal((h.match(/<table class="legend">/g) ?? []).length, 2);
  assert.ok(h.includes('<td>CA</td><td>Subject A</td><td>TA1 / TA2</td>'));
});

test('layout: a version that is not published is marked as a draft and has no w.e.f. date', () => {
  const h = renderClassTimetable(base({ status: 'APPROVED', effectiveFrom: null, versionNo: 4 }));
  assert.ok(h.includes('Draft for review: version 4 is approved, not published.'));
  assert.ok(h.includes('w.e.f. not published'));
  const none = renderClassTimetable(base({ status: null, effectiveFrom: null, versionNo: null }));
  assert.ok(none.includes('No published timetable applies on this date.'));
});

test('layout: names are escaped', () => {
  const h = renderClassTimetable(base({ departmentName: '<script>x</script>', sessions: [
    { day: 'MON', start: '08:00', end: '09:00', code: '<b>', short: 'S&T', component: 'THEORY', teachers: ['"Q"'], room: '' },
  ] }));
  assert.ok(!h.includes('<script>x</script>'));
  assert.ok(h.includes('&lt;b&gt; – S&amp;T<br>&quot;Q&quot;'));
});

test('report: each division shows its own department’s published timetable, not another department’s', async () => {
  const w = await twoDepartments({ sharedRooms: 2, label: 'rep-dept' });
  const cs = await saveDraft(w.cs.coord, w.term.id);
  await publishVersion(w, w.cs.coord, cs.version_id);
  const ec = await saveDraft(w.ec.coord, w.term.id);
  // EC published later with a later date: the term's latest published version belongs to EC.
  await w.ec.coord.post(`/api/timetable/versions/${ec.version_id}/submit`);
  await w.admin.post(`/api/timetable/versions/${ec.version_id}/review`, { decision: 'APPROVE' });
  assert.equal((await w.admin.post(`/api/timetable/versions/${ec.version_id}/publish`, { effective_from: '2026-07-15' })).status, 200);
  const h = (await w.cs.coord.get(`/api/reports/class-timetable?section_id=${w.cs.section.id}&date=2026-08-01`)).body as string;
  assert.ok(h.includes('CS501'), 'CS division shows the CS timetable');
  assert.ok(!h.includes('EC501'), 'and nothing from the EC timetable');
  assert.ok(h.includes('w.e.f. 1<sup>st</sup> July 2026'), 'with the CS effective date');
});

test('report: a draft version prints in the same layout for its own department only', async () => {
  const w = await twoDepartments({ sharedRooms: 2, label: 'rep-draft' });
  const cs = await saveDraft(w.cs.coord, w.term.id);
  const own = await w.cs.coord.get(`/api/reports/class-timetable?section_id=${w.cs.section.id}&version_id=${cs.version_id}`);
  assert.equal(own.status, 200);
  assert.ok((own.body as string).includes('Draft for review: version 1 is draft, not published.'));
  assert.ok((own.body as string).includes('CS501'));
  // EC cannot print the CS division, nor a CS version through an EC division.
  assert.equal((await w.ec.coord.get(`/api/reports/class-timetable?section_id=${w.cs.section.id}&version_id=${cs.version_id}`)).status, 404);
  assert.equal((await w.ec.coord.get(`/api/reports/class-timetable?section_id=${w.ec.section.id}&version_id=${cs.version_id}`)).status, 404);
  // Without a version, the unpublished draft is not shown.
  const def = (await w.cs.coord.get(`/api/reports/class-timetable?section_id=${w.cs.section.id}&date=2026-08-01`)).body as string;
  assert.ok(def.includes('No published timetable applies on this date.'));
});
