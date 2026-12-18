import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');
const studentsFile = () => fs.readFile(path.join(here, 'fixtures', 'students_TEST_ONLY.csv'));

const RESPONSES = [
  'timestamp,roll,choice',
  '2026-08-01 10:01:00,TESTCS2602,CS-OPT1',
  '2026-08-01 10:00:00,TESTCS2601,CS-OPT1',
  '2026-08-01 10:02:00,TESTCS2603,CS-OPT1',
  '2026-08-01 10:03:00,TESTCS2601,CS-OPT2',
  '2026-08-01 10:04:00,TESTCS2604,CS-OPT2',
  '2026-08-01 10:05:00,TESTCS9999,CS-OPT2',
].join('\n');

async function world() {
  const app = await freshApp('elect');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
  const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 5 })).body.data;
  await admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
  await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'A', strength: 2 });
  await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'B', strength: 2 });
  // Students of this semester (test data), activated by the student list import.
  const st = (await admin.post('/api/import/students/uploads', { filename: 'st.csv', term_id: term.id, semester_id: sem.id, content_base64: b64(await studentsFile()) })).body.data;
  await admin.post(`/api/import/students/uploads/${st.id}/apply`, { create_new: true, change_ids: [] });
  // The placeholder slot in the curriculum, and two real options with seats.
  const slotSubj = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: 'XXECSE3XX', course_name: 'Professional Elective-1' })).body.data;
  await admin.post('/api/curriculum/lines', { semester_id: sem.id, subject_id: slotSubj.id, elective_group: 'PE1' });
  const o1 = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: 'CS-OPT1', course_name: 'Cyber Security' })).body.data;
  const o2 = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: 'CS-OPT2', course_name: 'Edge Computing' })).body.data;
  const e1 = (await admin.post('/api/curriculum/elective-options', { term_id: term.id, semester_id: sem.id, elective_group: 'PE1', subject_id: o1.id, seats: 2 })).body.data;
  const e2 = (await admin.post('/api/curriculum/elective-options', { term_id: term.id, semester_id: sem.id, elective_group: 'PE1', subject_id: o2.id, seats: 3 })).body.data;
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coord.temporaryPassword);
  return { ...app, admin, cs, term, sem, e1, e2, coordC };
}
const upload = (w: any, content: string) => w.admin.post('/api/import/electives/uploads', { filename: 'form.csv', term_id: w.term.id, semester_id: w.sem.id, content_base64: b64(content) });

test('the form responses are read; full options, duplicates and unknown students are reported', async () => {
  const w = await world();
  const d = (await upload(w, RESPONSES)).body.data;
  assert.equal(d.preview.counts.assigned, 3);
  assert.equal(d.preview.counts.full, 1);
  assert.equal(d.preview.counts.duplicate, 1);
  assert.equal(d.preview.counts.problems, 1);
  assert.match(d.preview.problems[0].message, /TESTCS9999/);
  await w.close();
});

test('the first response by time takes the seat, even when it appears later in the file', async () => {
  const w = await world();
  const d = (await upload(w, RESPONSES)).body.data;
  const opt1 = d.preview.assigned.filter((a: any) => a.option_code === 'CS-OPT1').map((a: any) => a.roll_no).sort();
  assert.deepEqual(opt1, ['TESTCS2601', 'TESTCS2602']);
  assert.ok(d.preview.full.some((f: any) => f.roll_no === 'TESTCS2603'), 'the third to CS-OPT1 finds it full');
  await w.close();
});

test('approval records the assignments once; a full option sends the student back to choose', async () => {
  const w = await world();
  const d = (await upload(w, RESPONSES)).body.data;
  const r = await w.admin.post(`/api/import/electives/uploads/${d.id}/apply`);
  assert.equal(r.body.data.recorded, 3);
  assert.equal(r.body.data.full_asked_to_choose_again, 1);
  assert.equal((await w.admin.post(`/api/import/electives/uploads/${d.id}/apply`)).body.error.code, 'ALREADY_APPLIED');
  const opts = (await w.admin.get(`/api/curriculum/elective-options?term_id=${w.term.id}&semester_id=${w.sem.id}`)).body.data;
  assert.ok(opts.length === 2);
  await w.close();
});

test('the student who was asked to choose again can choose an open option in a later upload', async () => {
  const w = await world();
  const d = (await upload(w, RESPONSES)).body.data;
  await w.admin.post(`/api/import/electives/uploads/${d.id}/apply`);
  const again = (await upload(w, 'timestamp,roll,choice\n2026-08-02 09:00:00,TESTCS2603,CS-OPT2\n')).body.data;
  assert.equal(again.preview.counts.assigned, 1);
  const r = await w.admin.post(`/api/import/electives/uploads/${again.id}/apply`);
  assert.equal(r.body.data.recorded, 1);
  await w.close();
});

test('a choice made from a second slot is not mixed up; the same option name cannot be guessed across slots', async () => {
  const w = await world();
  const d = (await upload(w, 'timestamp,roll,choice,group\n2026-08-01 10:00:00,TESTCS2601,CS-OPT1,PE9\n')).body.data;
  assert.equal(d.preview.counts.assigned, 0);
  assert.match(d.preview.problems[0].message, /not offered/);
  await w.close();
});

test('seats left are shown after the approval; the approval is refused if seats changed after the preview', async () => {
  const w = await world();
  const d = (await upload(w, RESPONSES)).body.data;
  const other = (await upload(w, 'timestamp,roll,choice\n2026-08-01 08:00:00,TESTCS2604,CS-OPT1\n')).body.data;
  await w.admin.post(`/api/import/electives/uploads/${other.id}/apply`);
  const stale = await w.admin.post(`/api/import/electives/uploads/${d.id}/apply`);
  assert.equal(stale.body.error.code, 'CHANGED_SINCE_PREVIEW');
  await w.close();
});

test('only the administrator imports elective choices', async () => {
  const w = await world();
  const r = await w.coordC.post('/api/import/electives/uploads', { filename: 'f.csv', term_id: w.term.id, semester_id: w.sem.id, content_base64: b64(RESPONSES) });
  assert.equal(r.status, 403);
  await w.close();
});
