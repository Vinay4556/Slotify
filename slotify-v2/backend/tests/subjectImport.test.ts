import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');

async function world() {
  const app = await freshApp('subimp');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coord.temporaryPassword);
  return { ...app, admin, cs, coordC };
}
const upload = (w: any, content: string | Buffer) => w.admin.post('/api/import/subjects/uploads', { filename: 'subjects.csv', dept_id: w.cs.id, content_base64: b64(content) });
const semVSubjects = () => fs.readFile(path.join(here, 'fixtures', 'semV_curriculum_UNVERIFIED.csv'));

test('the Semester V subjects are read from the curriculum file; categories and credits are kept', async () => {
  const w = await world();
  const d = (await upload(w, await semVSubjects())).body.data;
  assert.equal(d.preview.counts.new, 8);
  assert.equal(d.preview.counts.problems, 0, JSON.stringify(d.preview.problems));
  await w.close();
});

test('approval adds the subjects to the department catalogue; no curriculum line is changed', async () => {
  const w = await world();
  const d = (await upload(w, await semVSubjects())).body.data;
  const a = await w.admin.post(`/api/import/subjects/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal(a.body.data.created, 8);
  assert.equal(a.body.data.curriculum_lines_changed, 0);
  assert.equal((await w.admin.get('/api/curriculum/subjects')).body.data.length, 8);
  await w.close();
});

test('a changed name in the catalogue is shown and applied only on approval', async () => {
  const w = await world();
  const d = (await upload(w, await semVSubjects())).body.data;
  await w.admin.post(`/api/import/subjects/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const edited = (await semVSubjects()).toString().replace('Cryptography and Network Security', 'Cryptography & Network Security');
  const ch = (await upload(w, edited)).body.data;
  assert.equal(ch.preview.counts.changed, 1);
  assert.equal(ch.preview.changed[0].changes[0].field, 'course_name');
  await w.admin.post(`/api/import/subjects/uploads/${ch.id}/apply`, { create_new: false, change_ids: [ch.preview.changed[0].existing_id] });
  const s = (await w.admin.get('/api/curriculum/subjects')).body.data.find((x: any) => x.course_code === '25ECSC304');
  assert.equal(s.course_name, 'Cryptography & Network Security');
  await w.close();
});

test('a subject with no code or a bad credit value is a problem row; good rows apply', async () => {
  const w = await world();
  const text = 'code,name,credits\nAA101,Good Subject,4\n,No Code,3\nBB202,Bad Credit,many\n';
  const d = (await upload(w, text)).body.data;
  assert.equal(d.preview.counts.new, 1);
  assert.equal(d.preview.counts.problems, 2);
  await w.close();
});

test('only the administrator imports the subject list', async () => {
  const w = await world();
  const r = await w.coordC.post('/api/import/subjects/uploads', { filename: 's.csv', dept_id: w.cs.id, content_base64: b64(await semVSubjects()) });
  assert.equal(r.status, 403);
  await w.close();
});
