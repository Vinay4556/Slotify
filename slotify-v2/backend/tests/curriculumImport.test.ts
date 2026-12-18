import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';
import { parseCsv } from '../src/import/read.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');

async function world(notation: 'CREDIT_UNITS' | 'HOURS' | null = 'CREDIT_UNITS') {
  const app = await freshApp('curimp');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'Computer Science' })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01', effective_to: '2025-06-30', notation: notation ?? undefined })).body.data;
  const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 5 })).body.data;
  const sch25 = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS25', effective_from: '2025-07-01', effective_to: '2029-06-30', notation: 'CREDIT_UNITS' })).body.data;
  const sem25 = (await admin.post('/api/academic/semesters', { scheme_id: sch25.id, semester_no: 5 })).body.data;
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coord.temporaryPassword);
  return { ...app, admin, cs, sem, sem25, coordC };
}

const semV = () => fs.readFile(path.join(here, 'fixtures', 'semV_curriculum_UNVERIFIED.csv'));
const upload = (w: any, semesterId: number, content: string | Buffer, name = 'semV.csv', printed_notation: 'CREDIT_UNITS' | 'HOURS' = 'CREDIT_UNITS') =>
  w.admin.post('/api/import/curriculum/uploads', { filename: name, semester_id: semesterId, content_base64: b64(content), printed_notation });

test('the Semester V sheet is read; known headings are matched; the rest are listed as not used', async () => {
  const w = await world();
  const r = await upload(w, w.sem.id, await semV());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const d = r.body.data;
  assert.deepEqual(d.missing_required, []);
  assert.ok(d.unrecognized_columns.includes('contact_hours') && d.unrecognized_columns.includes('isa'));
  assert.equal(d.preview.counts.new, 8);
  assert.equal(d.preview.counts.problems, 0, JSON.stringify(d.preview.problems));
  await w.close();
});

test('approval adds the lines to this year as UNVERIFIED; subjects join the department catalogue; no components are invented', async () => {
  const w = await world();
  const d = (await upload(w, w.sem.id, await semV())).body.data;
  const a = await w.admin.post(`/api/import/curriculum/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal(a.body.data.lines_created, 8);
  assert.equal(a.body.data.subjects_created, 8);
  const lines = (await w.admin.get(`/api/curriculum/semesters/${w.sem.id}/lines`)).body.data;
  assert.equal(lines.length, 8);
  assert.ok(lines.every((l: any) => l.verification === 'UNVERIFIED'));
  const comps = (await w.admin.get(`/api/curriculum/lines/${lines[0].id}/components`)).body.data;
  assert.equal(comps.length, 0, 'hours are entered separately');
  const usable = (await w.admin.get(`/api/curriculum/lines/${lines[0].id}/usable`)).body.data;
  assert.equal(usable.usable, false);
  await w.close();
});

test('uploading the same sheet again changes nothing', async () => {
  const w = await world();
  const d = (await upload(w, w.sem.id, await semV())).body.data;
  await w.admin.post(`/api/import/curriculum/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const again = (await upload(w, w.sem.id, await semV())).body.data;
  assert.equal(again.preview.counts.new, 0);
  assert.equal(again.preview.counts.changed, 0);
  assert.equal(again.preview.counts.same, 8);
  await w.close();
});

test('a changed value is shown with old and new values and changes only when approved; the subject catalogue is not changed', async () => {
  const w = await world();
  const d = (await upload(w, w.sem.id, await semV())).body.data;
  await w.admin.post(`/api/import/curriculum/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const edited = (await semV()).toString().replace('25ECSC304,Cryptography and Network Security,PC,3-0-1,4', '25ECSC304,Cryptography and Network Security,PC,3-0-1,3');
  const changed = (await upload(w, w.sem.id, edited)).body.data;
  const c = changed.preview.changed[0];
  assert.equal(c.code, '25ECSC304');
  assert.deepEqual(c.changes.map((x: any) => x.field), ['credits']);
  assert.equal(c.changes[0].from, 4);
  assert.equal(c.changes[0].to, 3);
  const before = (await w.admin.get(`/api/curriculum/semesters/${w.sem.id}/lines`)).body.data.find((l: any) => l.course_code === '25ECSC304');
  assert.equal(before.credits, 4, 'not changed yet');
  await w.admin.post(`/api/import/curriculum/uploads/${changed.id}/apply`, { create_new: false, change_ids: [c.existing_id] });
  const after = (await w.admin.get(`/api/curriculum/semesters/${w.sem.id}/lines`)).body.data.find((l: any) => l.course_code === '25ECSC304');
  assert.equal(after.credits, 3);
  assert.equal(after.verification, 'UNVERIFIED');
  await w.close();
});

test('a line edited after the preview blocks the approval; nothing is saved from it', async () => {
  const w = await world();
  const d = (await upload(w, w.sem.id, await semV())).body.data;
  await w.admin.post(`/api/import/curriculum/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const edited = (await semV()).toString().replace('25ECSC304,Cryptography and Network Security,PC,3-0-1,4', '25ECSC304,Cryptography and Network Security,PC,3-0-1,3');
  const changed = (await upload(w, w.sem.id, edited)).body.data;
  const line = (await w.admin.get(`/api/curriculum/semesters/${w.sem.id}/lines`)).body.data.find((l: any) => l.course_code === '25ECSC304');
  await w.admin.patch(`/api/curriculum/lines/${line.id}`, { course_name: 'Cryptography (edited by hand)' });
  const r = await w.admin.post(`/api/import/curriculum/uploads/${changed.id}/apply`, { create_new: false, change_ids: [line.id] });
  assert.equal(r.body.error.code, 'CONFLICT');
  const now = (await w.admin.get(`/api/curriculum/semesters/${w.sem.id}/lines`)).body.data.find((l: any) => l.course_code === '25ECSC304');
  assert.equal(now.credits, 4, 'the old value is kept');
  assert.equal(now.course_name, 'Cryptography (edited by hand)');
  await w.close();
});

test('bad rows are reported with their row numbers and never created; good rows still apply', async () => {
  const w = await world();
  const text = 'serial,course_code,course_name,category,printed_structure,credits\n' +
    '1,25ECSC304,Cryptography and Network Security,PC,3-0-1,4\n' +
    '2,,No Code,PC,3-0-1,4\n' +
    '3,25ECSC312,Wireless and Mobile Networks,PC,3-0-1,abc\n' +
    '4,25ECSC304,Cryptography again,PC,3-0-1,4\n' +
    '5,26ECSC313,Microcontroller & Embedded Systems,PC,3-0-1,4\n';
  const d = (await upload(w, w.sem.id, text)).body.data;
  assert.equal(d.preview.counts.new, 2);
  const msgs = d.preview.problems.map((p: any) => `${p.row}:${p.message}`).join(' | ');
  assert.ok(msgs.includes('3:Course code is empty'), msgs);
  assert.ok(msgs.includes('4:Credits "abc"'), msgs);
  assert.ok(msgs.includes('5:Course 25ECSC304 is listed twice'), msgs);
  const r = await w.admin.post(`/api/import/curriculum/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal(r.body.data.lines_created, 2);
  assert.equal(r.body.data.problems_skipped, 3);
  await w.close();
});

test('a scheme without a recorded notation refuses the upload', async () => {
  const w = await world(null);
  const r = await upload(w, w.sem.id, await semV());
  assert.equal(r.body.error.code, 'SCHEME_NOTATION_UNSET');
  await w.close();
});

test('lines missing from the new sheet are kept, never removed', async () => {
  const w = await world();
  const d = (await upload(w, w.sem.id, await semV())).body.data;
  await w.admin.post(`/api/import/curriculum/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const partial = 'serial,course_code,course_name,category,printed_structure,credits\n1,25ECSC304,Cryptography and Network Security,PC,3-0-1,4\n';
  const p = (await upload(w, w.sem.id, partial)).body.data;
  assert.equal(p.preview.not_in_file.length, 7);
  await w.admin.post(`/api/import/curriculum/uploads/${p.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal((await w.admin.get(`/api/curriculum/semesters/${w.sem.id}/lines`)).body.data.length, 8);
  await w.close();
});

test('a new year\'s sheet creates its own lines and leaves last year untouched', async () => {
  const w = await world();
  const d = (await upload(w, w.sem.id, await semV())).body.data;
  await w.admin.post(`/api/import/curriculum/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const next = (await upload(w, w.sem25.id, await semV())).body.data;
  assert.equal(next.preview.counts.new, 8, 'the new year has its own lines');
  await w.admin.post(`/api/import/curriculum/uploads/${next.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal((await w.admin.get(`/api/curriculum/semesters/${w.sem.id}/lines`)).body.data.length, 8);
  assert.equal((await w.admin.get(`/api/curriculum/semesters/${w.sem25.id}/lines`)).body.data.length, 8);
  await w.close();
});

test('an upload can be applied only once; only the administrator uploads', async () => {
  const w = await world();
  const d = (await upload(w, w.sem.id, await semV())).body.data;
  await w.admin.post(`/api/import/curriculum/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal((await w.admin.post(`/api/import/curriculum/uploads/${d.id}/apply`, { create_new: true, change_ids: [] })).body.error.code, 'ALREADY_APPLIED');
  const denied = await w.coordC.post('/api/import/curriculum/uploads', { filename: 'semV.csv', semester_id: w.sem.id, content_base64: b64(await semV()) });
  assert.equal(denied.status, 403);
  await w.close();
});

test('an hours-per-week allotment is refused as a curriculum of a credit-unit scheme', async () => {
  const w = await world('CREDIT_UNITS');
  const allotment = await fs.readFile(path.join(here, 'fixtures', 'semV_allotment_2026_27_UNVERIFIED.csv'));
  const r = await upload(w, w.sem.id, allotment, 'allotment.csv', 'HOURS');
  assert.equal(r.body.error.code, 'NOTATION_MISMATCH');
  assert.match(r.body.error.message, /prints credit units; this sheet prints hours/);
  await w.close();
});

test('a sheet that declares the notation the scheme prints is accepted', async () => {
  const w = await world('CREDIT_UNITS');
  const r = await upload(w, w.sem.id, await semV(), 'semV.csv', 'CREDIT_UNITS');
  assert.equal(r.status, 200);
  await w.close();
});

test('checking the Semester V allotment against the curriculum: the real differences are listed, not hidden', async () => {
  const curr = parseCsv((await semV()).toString());
  const allot = parseCsv(await fs.readFile(path.join(here, 'fixtures', 'semV_allotment_2026_27_UNVERIFIED.csv'), 'utf8'));
  const cCodes = new Set(curr.slice(1).map(r => r[1]));
  const aCodes = new Set(allot.slice(1).map(r => r[1]));
  const bothSides = [...cCodes].filter(c => aCodes.has(c)).sort();
  const onlyCurriculum = [...cCodes].filter(c => !aCodes.has(c)).sort();
  const onlyAllotment = [...aCodes].filter(c => !cCodes.has(c)).sort();
  assert.deepEqual(bothSides, ['25ECSC304', '26ECSC313', 'XXECSE3XX']);
  assert.deepEqual(onlyAllotment, ['15ECSW301', '25ECSC309', '25ECSC310', '26ECSC312']);
  assert.deepEqual(onlyCurriculum, ['23EHSA303', '25ECSC312', '25ECSW301', '26ECP309', '26ECSC309']);
  // Hours are only comparable when the two sheets print the same notation. They print different
  // notations here (credit units vs hours per week), so a hours comparison is not valid as it stands.
  const sameCode = curr.find(r => r[1] === '26ECSC313');
  const allotSame = allot.find(r => r[1] === '26ECSC313');
  assert.notEqual(sameCode![4], allotSame![3], 'the printed figures differ, but the notations differ too, so this is not an error by itself');
});

test('a file that is not a sheet is refused before anything is read', async () => {
  const w = await world();
  const r = await upload(w, w.sem.id, 'hello', 'curriculum.pdf');
  assert.equal(r.body.error.code, 'UNSUPPORTED_TYPE');
  await w.close();
});
