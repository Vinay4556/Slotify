import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, Client, signIn, ADMIN_PASSWORD } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');

async function world() {
  const app = await freshApp('facimp');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'Computer Science' })).body.data;
  await admin.post('/api/faculty/designations', { code: 'ASSOC_PROF', name: 'Associate Professor' });
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coord.temporaryPassword);
  return { ...app, admin, cs, coordC };
}
const upload = (w: any, content: string | Buffer, name = 'faculty.csv') =>
  w.admin.post('/api/import/faculty/uploads', { filename: name, dept_id: w.cs.id, content_base64: b64(content) });
const fixture = () => fs.readFile(path.join(here, 'fixtures', 'faculty_sem5B_UNVERIFIED.csv'));

test('the faculty sheet maps required columns and validates institutional emails', async () => {
  const w = await world();
  const r = await upload(w, await fixture());
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.preview.counts.new, 15);
  assert.equal(r.body.data.preview.counts.problems, 0);
  assert.deepEqual(r.body.data.missing_required, []);
  await w.close();
});

test('apply creates linked faculty accounts with hashed forced-change credentials', async () => {
  const w = await world();
  const d = (await upload(w, await fixture())).body.data;
  const a = await w.admin.post(`/api/import/faculty/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal(a.body.data.created, 15);
  assert.equal(a.body.data.logins_created, 15);
  assert.equal(a.body.data.row_errors.length, 0);
  const profiles = (await w.admin.get('/api/faculty/profiles')).body.data;
  assert.equal(profiles.length, 15);
  assert.ok(profiles.every((p: any) => p.user_id !== null && p.email.endsWith('@kletech.ac.in')));
  const users = (await w.admin.get('/api/admin/users')).body.data.filter((u: any) => u.role === 'FACULTY');
  assert.equal(users.length, 15);
  assert.ok(users.every((u: any) => u.username.endsWith('@kletech.ac.in') && u.must_change_password));
  const stored = await w.store.get('users', users[0].id);
  assert.ok(String(stored?.password_hash).startsWith('scrypt$'));
  assert.equal(JSON.stringify(a.body).includes('temporary_password'), false);
  await w.close();
});

test('admin can issue a one-time credential and the faculty member must change it', async () => {
  const w = await world();
  try {
    const d = (await upload(w, await fixture())).body.data;
    await w.admin.post(`/api/import/faculty/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
    const profile = (await w.admin.get('/api/faculty/profiles')).body.data[0];
    const reset = await w.admin.post(`/api/admin/users/${profile.user_id}/reset-password`);
    assert.equal(reset.status, 200);
    const temporaryPassword = reset.body.data.temporary_password;
    const faculty = new Client(w.base);
    const login = await faculty.post('/api/auth/login', { username: profile.email, password: temporaryPassword });
    assert.equal(login.status, 200);
    assert.equal(login.body.data.user.must_change_password, true);
    const changed = await faculty.post('/api/auth/change-password', {
      current_password: temporaryPassword, new_password: 'FacultyChanged2026',
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.data.changed, true);
    assert.equal((await w.store.get('users', profile.user_id))?.must_change_password, false);
  } finally { await w.close(); }
});

test('the same list again changes nothing', async () => {
  const w = await world();
  const d = (await upload(w, await fixture())).body.data;
  await w.admin.post(`/api/import/faculty/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const again = (await upload(w, await fixture())).body.data;
  assert.equal(again.preview.counts.new, 0);
  assert.equal(again.preview.counts.same, 15);
  await w.close();
});

test('re-import updates the matched profile and linked login without creating duplicates', async () => {
  const w = await world();
  const d = (await upload(w, await fixture())).body.data;
  await w.admin.post(`/api/import/faculty/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const edited = (await fixture()).toString().replace('S-05,Sushmita P,Associate Professor,sushmita.p@kletech.ac.in',
    'S-05,Sushmita P,Associate Professor,sushmita.p2@kletech.ac.in');
  const ch = (await upload(w, edited)).body.data;
  const c = ch.preview.changed.find((row: any) => row.name === 'Sushmita P');
  assert.equal(c.name, 'Sushmita P');
  assert.ok(c.changes.some((x: any) => x.field === 'email'));
  const updated = await w.admin.post(`/api/import/faculty/uploads/${ch.id}/apply`, { create_new: true, change_ids: [c.existing_id] });
  assert.equal(updated.body.data.updated, 1);
  assert.equal(updated.body.data.created, 0);
  const sushmita = (await w.admin.get('/api/faculty/profiles')).body.data.find((p: any) => p.name === 'Sushmita P');
  assert.equal(sushmita.staff_code, 'S-05');
  assert.equal(sushmita.email, 'sushmita.p2@kletech.ac.in');
  const linked = (await w.admin.get('/api/admin/users')).body.data.find((u: any) => u.id === sushmita.user_id);
  assert.equal(linked.username, 'sushmita.p2@kletech.ac.in');
  assert.equal((await w.admin.get('/api/admin/users')).body.data.filter((u: any) => u.role === 'FACULTY').length, 15);
  await w.close();
});

test('an unknown designation or a repeated staff code is a problem row; good rows still apply', async () => {
  const w = await world();
  try {
    const text = 'Staff Code,Faculty Name,Designation,College Email ID\n' +
      'G-1,Good Person,Associate Professor,good@kletech.ac.in\n' +
      'G-2,Bad Designation,PROFESSOR_OF_NOTHING,bad@kletech.ac.in\n' +
      'G-3,Twin One,Associate Professor,twin1@kletech.ac.in\n' +
      'G-3,Twin Two,Associate Professor,twin2@kletech.ac.in\n' +
      'G-4,Wrong Domain,Associate Professor,wrong@gmail.com\n';
    const d = (await upload(w, text)).body.data;
    const msgs = d.preview.problems.map((p: any) => `${p.row}:${p.message}`).join(' | ');
    assert.ok(msgs.includes('3:Designation "PROFESSOR_OF_NOTHING" is not set up'), msgs);
    assert.ok(msgs.includes('5:Staff code G-3 is listed twice'), msgs);
    assert.ok(msgs.includes('6:College email must be a valid address'), msgs);
    const r = await w.admin.post(`/api/import/faculty/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
    assert.equal(r.body.data.created, 2, JSON.stringify(r.body));
    assert.equal(r.body.data.problems_skipped, 3, JSON.stringify(r.body));
  } finally { await w.close(); }
});

test('duplicate institutional emails are reported as row problems', async () => {
  const w = await world();
  const text = 'Staff Code,Faculty Name,Designation,College Email ID\n' +
    'E-1,First Person,Associate Professor,same@kletech.ac.in\n' +
    'E-2,Second Person,Associate Professor,same@kletech.ac.in\n';
  const d = (await upload(w, text)).body.data;
  assert.equal(d.preview.counts.new, 1);
  assert.ok(d.preview.problems.some((p: any) => p.row === 3 && p.message.includes('listed twice')));
  const applied = await w.admin.post(`/api/import/faculty/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal(applied.body.data.created, 1);
  assert.equal(applied.body.data.problems_skipped, 1);
  await w.close();
});

test('staff codes and email addresses owned by another department cannot be re-imported', async () => {
  const w = await world();
  try {
    const otherDept = (await w.admin.post('/api/academic/departments', { code: 'EC', name: 'Electronics' })).body.data;
    const designation = (await w.admin.get('/api/faculty/designations')).body.data[0];
    await w.store.transaction(tx => tx.insert('faculty_profiles', {
      dept_id: otherDept.id, name: 'Other Department Faculty', short_name: null, staff_code: 'GLOBAL-1',
      designation_id: designation.id, email: 'global@kletech.ac.in', user_id: null, is_active: true,
    }));
    const text = 'name,short_name,staff_code,designation_code,email\n' +
      'Code Collision,,GLOBAL-1,ASSOC_PROF,code-collision@kletech.ac.in\n' +
      'Email Collision,,GLOBAL-2,ASSOC_PROF,global@kletech.ac.in\n';
    const d = (await upload(w, text)).body.data;
    assert.equal(d.preview.counts.new, 0);
    assert.equal(d.preview.counts.problems, 2);
    assert.ok(d.preview.problems.every((problem: any) => /another department/.test(problem.message)));
    const applied = await w.admin.post(`/api/import/faculty/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
    assert.equal(applied.body.data.created, 0);
    assert.equal((await w.admin.get('/api/faculty/profiles')).body.data.length, 1);
  } finally { await w.close(); }
});

test('missing and non-institutional emails are rejected without creating faculty or login records', async () => {
  const w = await world();
  try {
    const text = 'name,short_name,staff_code,designation_code,email\n' +
      'No Email,NE,E-1,ASSOC_PROF,\n' +
      'Wrong Domain,WD,E-2,ASSOC_PROF,wrong@example.com\n';
    const d = (await upload(w, text)).body.data;
    assert.equal(d.preview.counts.new, 0);
    assert.equal(d.preview.counts.problems, 2);
    assert.ok(d.preview.problems.some((problem: any) => problem.row === 2 && /valid address ending in @kletech\.ac\.in/.test(problem.message)));
    assert.ok(d.preview.problems.some((problem: any) => problem.row === 3 && /valid address ending in @kletech\.ac\.in/.test(problem.message)));
    const applied = await w.admin.post(`/api/import/faculty/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
    assert.equal(applied.body.data.created, 0);
    assert.equal((await w.admin.get('/api/faculty/profiles')).body.data.length, 0);
    assert.equal((await w.admin.get('/api/admin/users')).body.data.filter((user: any) => user.role === 'FACULTY').length, 0);
  } finally { await w.close(); }
});

test('admin can view, provision, activate and reset a faculty test account without exposing hashes', async () => {
  const w = await world();
  try {
    const designation = (await w.admin.get('/api/faculty/designations')).body.data[0];
    const profile = await w.store.transaction(tx => tx.insert('faculty_profiles', {
      dept_id: w.cs.id, name: 'Unlinked Faculty', short_name: 'UF', staff_code: 'U-1',
      designation_id: designation.id, email: 'unlinked@kletech.ac.in', user_id: null, is_active: true,
    }));

    const before = await w.admin.get('/api/admin/faculty-accounts');
    assert.equal(before.status, 200);
    assert.equal(before.body.data[0].account_status, 'NOT_PROVISIONED');
    assert.equal(JSON.stringify(before.body).includes('password_hash'), false);
    assert.equal((await w.coordC.get('/api/admin/faculty-accounts')).status, 403);
    assert.equal((await w.coordC.patch(`/api/admin/faculty-accounts/${profile.id}`, { is_active: false })).status, 403);

    const provisioned = await w.admin.post(`/api/admin/faculty-accounts/${profile.id}/provision`, {});
    assert.equal(provisioned.status, 200, JSON.stringify(provisioned.body));
    assert.equal(provisioned.body.data.account_status, 'PASSWORD_SETUP_REQUIRED');
    const storedProfile = await w.store.get('faculty_profiles', Number(profile.id));
    assert.equal(storedProfile?.user_id, provisioned.body.data.user_id);
    const storedUser = await w.store.get('users', Number(provisioned.body.data.user_id));
    assert.equal(storedUser?.role, 'FACULTY');
    assert.equal(storedUser?.department_id, w.cs.id);
    assert.ok(String(storedUser?.password_hash).startsWith('scrypt$'));
    assert.equal((await w.admin.post(`/api/admin/faculty-accounts/${profile.id}/provision`, {})).body.error.code, 'ALREADY_LINKED');

    const reset = await w.admin.post(`/api/admin/faculty-accounts/${profile.id}/reset-password`, {});
    assert.equal(reset.status, 200);
    assert.ok(reset.body.data.temporary_password);
    const faculty = new Client(w.base);
    const login = await faculty.post('/api/auth/login', {
      username: 'unlinked@kletech.ac.in', password: reset.body.data.temporary_password,
    });
    assert.equal(login.status, 200, JSON.stringify(login.body));
    assert.equal(login.body.data.user.must_change_password, true);

    await w.admin.patch(`/api/admin/faculty-accounts/${profile.id}`, { is_active: false });
    const disabled = await w.admin.get('/api/admin/faculty-accounts');
    assert.equal(disabled.body.data[0].account_status, 'DISABLED');
    await w.admin.patch(`/api/admin/faculty-accounts/${profile.id}`, { is_active: true });
    const enabled = await w.admin.get('/api/admin/faculty-accounts');
    assert.equal(enabled.body.data[0].account_active, true);
  } finally { await w.close(); }
});

test('a conflict during apply is reported per row while other rows still save', async () => {
  const w = await world();
  try {
    const text = 'Staff Code,Faculty Name,Designation,College Email ID\n' +
      'C-1,Conflicted Person,Associate Professor,conflict@kletech.ac.in\n' +
      'C-2,Good Person,Associate Professor,good2@kletech.ac.in\n';
    const d = (await upload(w, text)).body.data;
    const transaction = w.store.transaction.bind(w.store);
    let transactionCalls = 0;
    let injected = false;
    w.store.transaction = async <T>(work: (tx: any) => T | Promise<T>): Promise<T> => {
      if (transactionCalls++ === 0 && !injected) {
        injected = true;
        await transaction(tx => tx.insert('users', {
          username: 'conflict@kletech.ac.in', display_name: 'Existing Student', role: 'STUDENT',
          password_hash: null, department_id: null, is_active: true,
        }));
      }
      return transaction(work);
    };
    const applied = await w.admin.post(`/api/import/faculty/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
    assert.equal(applied.body.data.created, 1, JSON.stringify(applied.body));
    assert.equal(applied.body.data.row_errors.length, 1);
    assert.equal(applied.body.data.row_errors[0].row, 2);
    assert.match(applied.body.data.row_errors[0].message, /another login account/);
    const profiles = (await w.admin.get('/api/faculty/profiles')).body.data;
    assert.equal(profiles.length, 1);
    assert.equal(profiles[0].email, 'good2@kletech.ac.in', 'the failed row leaves no orphaned profile');
    const users = (await w.admin.get('/api/admin/users')).body.data;
    assert.equal(users.filter((user: any) => user.role === 'FACULTY').length, 1, 'the failed row leaves no orphaned account');
  } finally { await w.close(); }
});

test('a profile missing from the new list is kept, never deleted', async () => {
  const w = await world();
  const d = (await upload(w, await fixture())).body.data;
  await w.admin.post(`/api/import/faculty/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  const partial = 'Staff Code,Faculty Name,Designation,College Email ID\nS-01,Neha Nimbalkar,Associate Professor,neha.nimbalkar@kletech.ac.in\n';
  const p = (await upload(w, partial)).body.data;
  assert.equal(p.preview.not_in_file.length, 14);
  await w.admin.post(`/api/import/faculty/uploads/${p.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal((await w.admin.get('/api/faculty/profiles')).body.data.length, 15);
  await w.close();
});

test('only the administrator imports the faculty list', async () => {
  const w = await world();
  const r = await w.coordC.post('/api/import/faculty/uploads', { filename: 'f.csv', dept_id: w.cs.id, content_base64: b64(await fixture()) });
  assert.equal(r.status, 403);
  await w.close();
});
