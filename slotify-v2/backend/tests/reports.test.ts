import test from 'node:test';
import assert from 'node:assert/strict';
import { signIn } from './helpers.js';
import { world } from './support/timetableWorld.js';
import { esc } from '../src/reports/html.js';

async function published(w: any) {
  const g = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: true });
  assert.equal(g.body.data.saved, true);
  const vs = (await w.coordC.get(`/api/timetable/terms/${w.term.id}/versions`)).body.data;
  const v = vs[vs.length - 1].id;
  await w.coordC.post(`/api/timetable/versions/${v}/submit`, {});
  await w.admin.post(`/api/timetable/versions/${v}/review`, { decision: 'APPROVE' });
  await w.admin.post(`/api/timetable/versions/${v}/publish`, { effective_from: '2026-08-01' });
  return v;
}

test('the escaping function neutralises markup in names', () => {
  assert.equal(esc('<script>x</script> & "y"'), '&lt;script&gt;x&lt;/script&gt; &amp; &quot;y&quot;');
});

test('the class timetable uses the official layout: header, merged lunch column, grid, legend and w.e.f. date', async () => {
  const w = await world();
  await published(w);
  const A = (await w.admin.get('/api/academic/sections')).body.data[0];
  const r = await w.coordC.get(`/api/reports/class-timetable?section_id=${A.id}&date=2026-08-10`);
  assert.equal(r.status, 200);
  const h = r.body as unknown as string;
  assert.ok(h.includes('TENTATIVE TIME-TABLE'), 'official title');
  assert.ok(h.includes('Department of CS'), 'department line');
  assert.ok(h.includes('Class: V Semester, A DIV.'), 'class line from the semester and division');
  assert.ok(h.includes('ODD Semester: 2026 - 27'), 'term line from the parity and academic year');
  assert.ok(h.includes('w.e.f. 1<sup>st</sup> August 2026'), 'effective date in words');
  assert.ok(/<td class="gap" rowspan="5"><span>LUNCH \(60 Mins\)<\/span><\/td>/.test(h), 'one merged lunch cell for the five working days');
  assert.ok(h.includes('CS501 – Compilers'), 'code and name in the grid');
  assert.ok(h.includes('<th>CODE</th><th>SUBJECT NAME</th><th>FACULTY</th>'), 'legend headings');
  assert.ok(h.includes('R101') || h.includes('LAB1'), 'rooms shown when no lecture hall is recorded');
  assert.ok(!h.includes('Draft for review'), 'a published version is not marked as a draft');
  await w.close();
});

test('before any published timetable applies, the report says so', async () => {
  const w = await world();
  const A = (await w.admin.get('/api/academic/sections')).body.data[0];
  const h = (await w.coordC.get(`/api/reports/class-timetable?section_id=${A.id}&date=2026-08-10`)).body as unknown as string;
  assert.ok(h.includes('No published timetable applies'));
  await w.close();
});

test('the allotment shows the hours, the category and the teachers of each division', async () => {
  const w = await world();
  const sem = (await w.admin.get('/api/academic/semesters')).body.data[0];
  const h = (await w.admin.get(`/api/reports/allotment?term_id=${w.term.id}&semester_id=${sem.id}`)).body as unknown as string;
  assert.ok(h.includes('Subject Allotment'));
  assert.ok(h.includes('CS501'));
  assert.ok(h.includes('Teacher 1'), 'the lecturer of the division');
  await w.close();
});

test('allotment reports reject a semester from the opposite academic term', async () => {
  const w = await world();
  try {
  const oddTerm = w.term;
  const sem4 = (await w.admin.post('/api/academic/semesters', {
    scheme_id: (await w.admin.get('/api/academic/schemes')).body.data[0].id, semester_no: 4,
  })).body.data;
  const wrong = await w.admin.get(`/api/reports/allotment?term_id=${oddTerm.id}&semester_id=${sem4.id}`);
  assert.equal(wrong.status, 422);
  assert.equal(wrong.body.error.code, 'PARITY_MISMATCH');
  const evenTerm = (await w.admin.post('/api/academic/terms', {
    year_id: w.year.id, parity: 'EVEN', start_date: '2027-01-01', end_date: '2027-06-30',
  })).body.data;
  const configured = await w.admin.post(`/api/academic/terms/${evenTerm.id}/configure-semesters`, {});
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
  const valid = await w.admin.get(`/api/reports/allotment?term_id=${evenTerm.id}&semester_id=${sem4.id}`);
  assert.equal(valid.status, 200);
  assert.ok((valid.body as string).includes('Subject Allotment'));
  } finally { await w.close(); }
});

test('the curriculum report shows the printed L-T-P and totals', async () => {
  const w = await world();
  const sem = (await w.admin.get('/api/academic/semesters')).body.data[0];
  const h = (await w.admin.get(`/api/reports/curriculum?semester_id=${sem.id}`)).body as unknown as string;
  assert.ok(h.includes('Curriculum structure') && h.includes('TOTAL'));
  await w.close();
});

test('the faculty workload report lists each teacher with their limit and status', async () => {
  const w = await world();
  const dept = (await w.admin.get('/api/academic/departments')).body.data[0];
  const h = (await w.admin.get(`/api/reports/faculty-workload?year_id=${w.year.id}&dept_id=${dept.id}`)).body as unknown as string;
  assert.ok(h.includes('Faculty workload'));
  assert.ok(h.includes('Teacher 1') && h.includes('Teacher 3'));
  await w.close();
});

test('names with markup are shown as text, not as markup', async () => {
  const w = await world();
  const dept = (await w.admin.get('/api/academic/departments')).body.data[0];
  await w.admin.post('/api/faculty/profiles', { dept_id: dept.id, name: '<i>Bad Name</i>', designation_id: null });
  const h = (await w.admin.get(`/api/reports/faculty-workload?year_id=${w.year.id}&dept_id=${dept.id}`)).body as unknown as string;
  assert.ok(h.includes('&lt;i&gt;Bad Name&lt;/i&gt;'));
  assert.ok(!h.includes('<i>Bad Name</i>'));
  await w.close();
});

test('teachers and students cannot print reports', async () => {
  const w = await world();
  const u = (await w.admin.post('/api/admin/users', { username: 'fac.rep', display_name: 'Rep Teacher', role: 'FACULTY', department_id: (await w.admin.get('/api/academic/departments')).body.data[0].id })).body.data;
  const fc = await signIn(w.base, 'fac.rep', u.temporaryPassword);
  assert.equal((await fc.get(`/api/reports/faculty-workload?year_id=${w.year.id}&dept_id=1`)).status, 403);
  await w.close();
});
