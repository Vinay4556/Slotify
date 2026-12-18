import test from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, Client, signIn, ADMIN_PASSWORD } from './helpers.js';

/** Sets up: admin, two departments, one active year and term, a coordinator and a faculty member in dept 1. */
async function world() {
  const app = await freshApp();
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'cs', name: 'Computer Science' })).body.data;
  const ec = (await admin.post('/api/academic/departments', { code: 'ec', name: 'Electronics' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS Coordinator', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const fac = (await admin.post('/api/admin/users', { username: 'fac.cs', display_name: 'CS Faculty', role: 'FACULTY', department_id: cs.id })).body.data;
  const coordClient = await signIn(app.base, 'coord.cs', coord.temporaryPassword);
  const facClient = await signIn(app.base, 'fac.cs', fac.temporaryPassword);
  return { ...app, admin, cs, ec, year, term, coordClient, facClient, coord, fac };
}

test('sign-in sets an HttpOnly, SameSite=Strict session cookie and never returns a password', async () => {
  const app = await freshApp();
  const c = new Client(app.base);
  const r = await c.post('/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD });
  assert.equal(r.status, 200);
  assert.match(r.setCookie ?? '', /slotify_session=.+HttpOnly/i);
  assert.match(r.setCookie ?? '', /SameSite=Strict/i);
  assert.equal(JSON.stringify(r.body).includes('password_hash'), false);
  assert.equal(r.body.data.user.must_change_password, true);
  await app.close();
});

test('wrong credentials and unknown users receive the same response', async () => {
  const app = await freshApp();
  const c = new Client(app.base);
  const a = await c.post('/api/auth/login', { username: 'admin', password: 'Wrongpass2026' });
  const b = await c.post('/api/auth/login', { username: 'ghost', password: 'Wrongpass2026' });
  assert.equal(a.status, 401);
  assert.equal(b.status, 401);
  assert.equal(a.body.error.message, b.body.error.message);
  await app.close();
});

test('protected routes refuse callers without a valid session', async () => {
  const app = await freshApp();
  const c = new Client(app.base);
  assert.equal((await c.get('/api/academic/departments')).status, 401);
  assert.equal((await c.get('/api/auth/me')).status, 401);
  c.cookie = 'slotify_session=forged-token';
  assert.equal((await c.get('/api/admin/users')).status, 401);
  await app.close();
});

test('a user with a forced password change can only change the password or sign out', async () => {
  const app = await freshApp();
  const c = new Client(app.base);
  await c.post('/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD });
  const blocked = await c.get('/api/admin/users');
  assert.equal(blocked.status, 403);
  assert.equal(blocked.body.error.code, 'PASSWORD_CHANGE_REQUIRED');
  assert.equal((await c.get('/api/auth/me')).status, 200);
  assert.equal((await c.post('/api/auth/change-password', { current_password: ADMIN_PASSWORD, new_password: 'short' })).status, 422);
  assert.equal((await c.post('/api/auth/change-password', { current_password: 'Wrongpass2026', new_password: 'Changed2026pw' })).status, 400);
  assert.equal((await c.post('/api/auth/change-password', { current_password: ADMIN_PASSWORD, new_password: 'Changed2026pw' })).status, 200);
  assert.equal((await c.get('/api/admin/users')).status, 200);
  await app.close();
});

test('changing the password ends the other sessions of the same user', async () => {
  const app = await freshApp();
  const other = new Client(app.base);
  await other.post('/api/auth/login', { username: 'admin', password: ADMIN_PASSWORD });
  assert.equal((await other.get('/api/auth/me')).status, 200);
  // This session changes the password, which must end the other one.
  const changer = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  assert.equal((await changer.get('/api/auth/me')).status, 200);
  assert.equal((await other.get('/api/auth/me')).status, 401, 'the other session ended');
  await app.close();
});

test('logout ends the session immediately', async () => {
  const app = await freshApp();
  const c = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  assert.equal((await c.post('/api/auth/logout')).status, 200);
  assert.equal((await c.get('/api/auth/me')).status, 401);
  await app.close();
});

test('an administrator creates a coordinator; the coordinator sees only their own department', async () => {
  const w = await world();
  const list = await w.coordClient.get('/api/academic/departments');
  assert.equal(list.status, 200);
  assert.deepEqual(list.body.data.map((d: any) => d.code), ['CS']);
  assert.equal((await w.coordClient.post('/api/academic/departments', { code: 'ME', name: 'Mechanical' })).status, 403);
  await w.close();
});

test('department data cannot be reached through the context of another department', async () => {
  const w = await world();
  const context = await w.coordClient.get('/api/context');
  assert.equal(context.body.data.department_locked, true);
  assert.equal(context.body.data.context.department_id, w.cs.id);
  const r = await w.coordClient.put('/api/context', { department_id: w.ec.id });
  assert.equal(r.status, 403);
  const own = await w.coordClient.put('/api/context', { department_id: w.cs.id, year_id: w.year.id, term_id: w.term.id });
  assert.equal(own.status, 200);
  assert.equal(own.body.data.department.code, 'CS');
  await w.close();
});

test('the academic context validates year, term and department', async () => {
  const w = await world();
  const otherYear = (await w.admin.post('/api/academic/years', { label: '2025-26', start_date: '2025-07-01', end_date: '2026-06-30' })).body.data;
  const bad = await w.admin.put('/api/context', { year_id: otherYear.id, term_id: w.term.id });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error.code, 'CONTEXT_MISMATCH');
  const ok = await w.admin.put('/api/context', { year_id: w.year.id, term_id: w.term.id, department_id: w.cs.id });
  assert.equal(ok.body.data.term.id, w.term.id);
  // Changing the year clears a term that no longer belongs to it.
  const changed = await w.admin.put('/api/context', { year_id: otherYear.id });
  assert.equal(changed.body.data.term, null);
  assert.equal(changed.body.data.year.id, otherYear.id);
  await w.close();
});

test('an inactive department cannot be chosen for the context', async () => {
  const w = await world();
  await w.admin.patch(`/api/academic/departments/${w.ec.id}`, { is_active: false });
  const r = await w.admin.put('/api/context', { department_id: w.ec.id });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.code, 'INACTIVE');
  await w.close();
});

test('audit log is administrator-only, searchable, and paginated', async () => {
  const w = await world();
  await w.admin.post('/api/academic/departments', { code: 'ME', name: 'Mechanical' });
  const first = await w.admin.get('/api/admin/audit?limit=1');
  assert.equal(first.status, 200);
  assert.equal(first.body.data.entries.length, 1);
  assert.ok(first.body.data.next_before_id);
  const filtered = await w.admin.get('/api/admin/audit?q=DEPARTMENT_CREATED');
  assert.equal(filtered.status, 200);
  assert.ok(filtered.body.data.entries.some((entry: any) => entry.action === 'DEPARTMENT_CREATED'));
  assert.equal((await w.coordClient.get('/api/admin/audit')).status, 403);
  assert.equal((await w.admin.get('/api/admin/audit?limit=101')).status, 422);
  await w.close();
});

test('a term must sit inside its academic year and be unique per parity', async () => {
  const w = await world();
  const outside = await w.admin.post('/api/academic/terms', { year_id: w.year.id, parity: 'EVEN', start_date: '2025-01-01', end_date: '2025-06-30' });
  assert.equal(outside.status, 422);
  const dup = await w.admin.post('/api/academic/terms', { year_id: w.year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' });
  assert.equal(dup.status, 409);
  await w.close();
});

test('faculty cannot manage users, roles or academic data', async () => {
  const w = await world();
  assert.equal((await w.facClient.get('/api/admin/users')).status, 403);
  assert.equal((await w.facClient.get('/api/admin/roles')).status, 403);
  assert.equal((await w.facClient.post('/api/academic/years', { label: '2030-31', start_date: '2030-07-01', end_date: '2031-06-30' })).status, 403);
  assert.equal((await w.facClient.get('/api/academic/years')).status, 200, 'faculty may read academic years (academic.read)');
  await w.close();
});

test('the coordinator cannot generate permissions for others; only admins manage roles', async () => {
  const w = await world();
  assert.equal((await w.coordClient.get('/api/admin/roles')).status, 403);
  const grants = await w.admin.get('/api/admin/roles');
  assert.equal(grants.status, 200);
  assert.ok(grants.body.data.grants.COORDINATOR.includes('timetable.generate'));
  assert.ok(!grants.body.data.grants.ADMIN.includes('timetable.generate'));
  await w.close();
});

test('an administrator can change role grants, but not remove what administrators need', async () => {
  const w = await world();
  const bad = await w.admin.put('/api/admin/roles/ADMIN', { permissions: ['academic.read'] });
  assert.equal(bad.status, 422);
  const ok = await w.admin.put('/api/admin/roles/FACULTY', { permissions: ['academic.read', 'preferences.submit', 'timetable.view_published'] });
  assert.equal(ok.status, 200);
  assert.equal((await w.facClient.get('/api/admin/users')).status, 403);
  const invalid = await w.admin.put('/api/admin/roles/FACULTY', { permissions: ['make.coffee'] });
  assert.equal(invalid.status, 422);
  await w.close();
});

test('a reset password is returned once and forces a change at next sign-in', async () => {
  const w = await world();
  const reset = await w.admin.post(`/api/admin/users/${w.fac.user.id}/reset-password`);
  assert.equal(reset.status, 200);
  const tmp = reset.body.data.temporary_password;
  assert.ok(tmp);
  const again = await w.admin.get('/api/admin/users');
  assert.equal(JSON.stringify(again.body).includes(tmp), false, 'the password is not shown again');
  const c = new Client(w.base);
  const login = await c.post('/api/auth/login', { username: 'fac.cs', password: tmp });
  assert.equal(login.body.data.user.must_change_password, true);
  await w.close();
});

test('an administrator cannot reset their own password here or deactivate themselves', async () => {
  const w = await world();
  const me = (await w.admin.get('/api/auth/me')).body.data.user;
  assert.equal((await w.admin.post(`/api/admin/users/${me.id}/reset-password`)).status, 422);
  assert.equal((await w.admin.patch(`/api/admin/users/${me.id}`, { is_active: false })).status, 422);
  await w.close();
});

test('bad input is rejected with a readable list of problems and unknown fields are refused', async () => {
  const w = await world();
  const r = await w.admin.post('/api/academic/departments', { code: '', name: 'x', extra: true });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.code, 'VALIDATION');
  const bad = await w.admin.post('/api/admin/users', { username: 'ab', display_name: 'X', role: 'WIZARD' });
  assert.equal(bad.status, 422);
  await w.close();
});

test('a malformed JSON body gets a clear 400, and unknown endpoints are 404', async () => {
  const w = await world();
  const res = await fetch(`${w.base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  assert.equal(res.status, 400);
  assert.equal((await w.admin.get('/api/does-not-exist')).status, 404);
  await w.close();
});

test('responses are not cached and do not leak the password hash', async () => {
  const w = await world();
  const res = await w.admin.call('GET', '/api/admin/users');
  assert.equal(JSON.stringify(res.body).includes('password_hash'), false);
  const raw = await fetch(`${w.base}/api/health`);
  assert.equal(raw.headers.get('cache-control'), 'no-store');
  assert.equal(raw.headers.get('x-content-type-options'), 'nosniff');
  await w.close();
});
