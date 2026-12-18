import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs/promises';
import { freshApp, signIn, ADMIN_PASSWORD, Client } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');
const fixture = () => fs.readFile(path.join(here, 'fixtures', 'students_TEST_ONLY.csv'));

async function world() {
  const app = await freshApp('stuimp');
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
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coord.temporaryPassword);
  return { ...app, admin, cs, term, sem, coordC };
}
const upload = (w: any, content: string | Buffer) => w.admin.post('/api/import/students/uploads', { filename: 'students.csv', term_id: w.term.id, semester_id: w.sem.id, content_base64: b64(content) });

test('the student list is read; divisions are matched to the semester; an unknown division is a problem', async () => {
  const w = await world();
  const d = (await upload(w, await fixture())).body.data;
  assert.equal(d.preview.counts.new, 4);
  assert.equal(d.preview.counts.problems, 0);
  const bad = (await upload(w, 'Roll No,Student Name,Division\nTESTCS2699,Test Student 99,Z\n')).body.data;
  assert.match(bad.preview.problems[0].message, /Division "Z" does not exist/);
  await w.close();
});

test('student imports require a semester belonging to the selected odd or even term', async () => {
  const w = await world();
  try {
  const even = (await w.admin.post('/api/academic/terms', {
    year_id: (await w.admin.get('/api/academic/years')).body.data[0].id,
    parity: 'EVEN', start_date: '2027-01-01', end_date: '2027-06-30',
  })).body.data;
  const scheme = (await w.admin.get('/api/academic/schemes')).body.data[0];
  const sem4 = (await w.admin.post('/api/academic/semesters', { scheme_id: scheme.id, semester_no: 4 })).body.data;
  const configured = await w.admin.post(`/api/academic/terms/${even.id}/configure-semesters`, {});
  assert.equal(configured.status, 200, JSON.stringify(configured.body));
  const section = await w.admin.post('/api/academic/sections', {
    term_id: even.id, semester_id: sem4.id, section_name: 'A', strength: 2,
  });
  assert.equal(section.status, 200, JSON.stringify(section.body));

  const wrongOddScope = await w.admin.post('/api/import/students/uploads', {
    filename: 'students.csv', term_id: w.term.id, semester_id: sem4.id, content_base64: b64(await fixture()),
  });
  const wrongEvenScope = await w.admin.post('/api/import/students/uploads', {
    filename: 'students.csv', term_id: even.id, semester_id: w.sem.id, content_base64: b64(await fixture()),
  });
  assert.equal(wrongOddScope.body.error.code, 'PARITY_MISMATCH');
  assert.equal(wrongEvenScope.body.error.code, 'PARITY_MISMATCH');

  const valid = await w.admin.post('/api/import/students/uploads', {
    filename: 'students.csv', term_id: even.id, semester_id: sem4.id, content_base64: b64(await fixture()),
  });
  assert.equal(valid.status, 200, JSON.stringify(valid.body));
  assert.equal(valid.body.data.term_id, even.id);
  assert.equal(valid.body.data.semester_id, sem4.id);
  } finally { await w.close(); }
});

test('approval creates profiles and accounts with NO password; a student cannot sign in until activating', async () => {
  const w = await world();
  const d = (await upload(w, await fixture())).body.data;
  const a = await w.admin.post(`/api/import/students/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal(a.body.data.created, 4);
  assert.equal(a.body.data.accounts_created, 4);
  assert.equal(a.body.data.passwords_set_by_admin, 0);
  const c = new Client(w.base);
  const r = await c.post('/api/auth/login', { username: 'testcs2601', password: 'Anything2026' });
  assert.equal(r.body.error.code, 'ACTIVATION_REQUIRED');
  await w.close();
});

test('the student activates the account with the roll number and sets the password; then signs in', async () => {
  const w = await world();
  const d = (await upload(w, await fixture())).body.data;
  await w.admin.post(`/api/import/students/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const c = new Client(w.base);
  const act = await c.post('/api/auth/activate', { username: 'TESTCS2601', password: 'MyChoice2026' });
  assert.equal(act.status, 200, JSON.stringify(act.body));
  const again = await c.post('/api/auth/activate', { username: 'testcs2601', password: 'Other2026pw' });
  assert.equal(again.status, 404, 'an activated account cannot be activated again');
  const login = await new Client(w.base).post('/api/auth/login', { username: 'testcs2601', password: 'MyChoice2026' });
  assert.equal(login.status, 200);
  assert.equal(login.body.data.user.role, 'STUDENT');
  await w.close();
});

test('a weak password is refused at activation', async () => {
  const w = await world();
  const d = (await upload(w, await fixture())).body.data;
  await w.admin.post(`/api/import/students/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const r = await new Client(w.base).post('/api/auth/activate', { username: 'testcs2602', password: 'short' });
  assert.equal(r.body.error.code, 'WEAK_PASSWORD');
  await w.close();
});

test('the same list again changes nothing; a changed name is applied only on approval; nobody is deleted', async () => {
  const w = await world();
  const d = (await upload(w, await fixture())).body.data;
  await w.admin.post(`/api/import/students/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const same = (await upload(w, await fixture())).body.data;
  assert.equal(same.preview.counts.same, 4);
  const edited = (await fixture()).toString().replace('TESTCS2602,Test Student 02,A', 'TESTCS2602,Test Student Two,B');
  const ch = (await upload(w, edited)).body.data;
  const c = ch.preview.changed[0];
  assert.equal(c.roll_no, 'TESTCS2602');
  await w.admin.post(`/api/import/students/uploads/${ch.id}/apply`, { create_new: false, change_ids: [c.existing_id] });
  const profiles = (await w.admin.get('/api/import/students/uploads/' + ch.id)).body.data;
  assert.equal(profiles.status, 'APPLIED');
  const partial = await upload(w, 'Roll No,Student Name,Division\nTESTCS2601,Test Student 01,A\n');
  assert.equal(partial.body.data.preview.not_in_file.length, 3, 'missing students are listed, not removed');
  await w.close();
});

test('only the administrator imports the student list; an applied list cannot be applied again', async () => {
  const w = await world();
  const denied = await w.coordC.post('/api/import/students/uploads', { filename: 's.csv', term_id: w.term.id, semester_id: w.sem.id, content_base64: b64(await fixture()) });
  assert.equal(denied.status, 403);
  const d = (await upload(w, await fixture())).body.data;
  await w.admin.post(`/api/import/students/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal((await w.admin.post(`/api/import/students/uploads/${d.id}/apply`, { create_new: true, change_ids: [] })).body.error.code, 'ALREADY_APPLIED');
  await w.close();
});
