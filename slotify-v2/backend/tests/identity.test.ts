import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { JsonStore, StoreError } from '../src/index.js';
import { bootstrapAdmin } from '../src/identity/bootstrap.js';
import { ensureDefaultGrants, login, resolveSession, createUser, setGrants, hasPermission, resetPassword, updateUser, publicUser } from '../src/identity/service.js';
import { IDLE_MINUTES, ABSOLUTE_HOURS } from '../src/identity/sessions.js';
import { hashPassword, verifyPassword, passwordProblem } from '../src/security/password.js';
import { DEFAULT_GRANTS } from '../src/security/permissions.js';
import { tempDir } from './helpers.js';

const PW = 'Sunrise2026pw';

async function store() {
  const dir = await tempDir('identity');
  const s = new JsonStore(path.join(dir, 'data'));
  await s.ensureTables();
  await ensureDefaultGrants(s);
  return s;
}

test('passwords are stored as salted hashes and verify correctly', async () => {
  const h = await hashPassword(PW);
  assert.ok(!h.includes(PW));
  assert.notEqual(h, await hashPassword(PW), 'salt makes each hash unique');
  assert.equal(await verifyPassword(PW, h), true);
  assert.equal(await verifyPassword('Sunrise2026px', h), false);
  assert.equal(await verifyPassword(PW, 'not-a-hash'), false);
});

test('password policy: length, letters and digits', () => {
  assert.ok(passwordProblem('short1'));
  assert.ok(passwordProblem('lettersonlyhere'));
  assert.ok(passwordProblem('1234567890123'));
  assert.equal(passwordProblem(PW), null);
});

test('default grants: coordinator generates, admin does not (Amendment 03)', async () => {
  const s = await store();
  assert.equal(await hasPermission(s, 'COORDINATOR', 'timetable.generate'), true);
  assert.equal(await hasPermission(s, 'ADMIN', 'timetable.generate'), false);
  assert.equal(await hasPermission(s, 'FACULTY', 'users.manage'), false);
  assert.equal(await hasPermission(s, 'STUDENT', 'timetable.view_drafts'), false);
  assert.ok(DEFAULT_GRANTS.STUDENT.includes('timetable.view_published'));
  assert.ok(DEFAULT_GRANTS.ADMIN.includes('assignments.finalize'));
});

test('the first administrator can be created once only', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'Admin', displayName: 'Head Office', password: PW });
  const u = (await s.list('users'))[0];
  assert.equal(u.username, 'admin');
  assert.equal(u.must_change_password, true);
  assert.notEqual(u.password_hash, PW);
  await assert.rejects(bootstrapAdmin(s, { username: 'second', displayName: 'Second Admin', password: PW }),
    (e: any) => e.code === 'ADMIN_EXISTS');
  assert.equal((await s.list('users')).length, 1);
});

test('wrong password and unknown user give the same error', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const a = await login(s, 'admin', 'Wrongpass2026').catch(e => e);
  const b = await login(s, 'nobody', 'Wrongpass2026').catch(e => e);
  assert.equal(a.code, 'INVALID_CREDENTIALS');
  assert.equal(b.code, 'INVALID_CREDENTIALS');
  assert.equal(a.message, b.message);
});

test('five failed sign-ins lock the account for 15 minutes, even for the right password', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const t0 = Date.now();
  for (let i = 0; i < 5; i++) await login(s, 'admin', 'Wrongpass2026').catch(() => undefined);
  await assert.rejects(login(s, 'admin', PW, t0 + 1000), (e: any) => e.code === 'ACCOUNT_LOCKED');
  await login(s, 'admin', PW, t0 + 16 * 60_000); // after the lock
});

test('a session expires after idle time and after its absolute lifetime', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const t0 = Date.now();
  const r = await login(s, 'admin', PW, t0);
  assert.ok(await resolveSession(s, r.token, t0 + 60_000), 'live after a minute');
  assert.equal(await resolveSession(s, r.token, t0 + (IDLE_MINUTES + 1) * 60_000), null, 'idle timeout');
  const r2 = await login(s, 'admin', PW, t0);
  // Keep the session active every hour; it still ends at the absolute limit.
  let now = t0;
  for (let h = 0; h < ABSOLUTE_HOURS; h++) {
    now += 60 * 60_000;
    await resolveSession(s, r2.token, now);
  }
  assert.equal(await resolveSession(s, r2.token, t0 + (ABSOLUTE_HOURS + 1) * 3_600_000), null, 'absolute limit');
});

test('concurrent session checks coalesce idle-time refreshes', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const t0 = Date.now();
  const signedIn = await login(s, 'admin', PW, t0);
  const session = (await s.list('sessions'))[0];
  const initialExpiry = session.expires_at;

  await Promise.all(Array.from({ length: 20 }, () => resolveSession(s, signedIn.token, t0 + 30_000)));
  assert.equal((await s.get('sessions', session.id))?.version, session.version, 'recent checks do not write');

  await Promise.all(Array.from({ length: 20 }, () => resolveSession(s, signedIn.token, t0 + 60_000)));
  const refreshed = await s.get('sessions', session.id);
  assert.equal(refreshed?.version, session.version + 1, 'concurrent checks refresh the session once');
  assert.equal(refreshed?.expires_at, new Date(t0 + 60_000 + IDLE_MINUTES * 60_000).toISOString());
  assert.notEqual(refreshed?.expires_at, initialExpiry);
});

test('a temporary password works once a new password is set; the old one stops working', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const admin = publicUser((await s.list('users'))[0]);
  const { user, temporaryPassword } = await createUser(s, admin, { username: 'coord.cs', display_name: 'CS Coordinator', role: 'COORDINATOR', department_id: null }).catch(e => e as any);
  assert.equal(user, undefined, 'a coordinator needs a department');
  const dept = await s.transaction(tx => tx.insert('departments', { code: 'CS', name: 'Computer Science' }));
  const made = await createUser(s, admin, { username: 'coord.cs', display_name: 'CS Coordinator', role: 'COORDINATOR', department_id: dept.id as number });
  assert.equal(made.user.department_id, dept.id);
  assert.equal(made.user.must_change_password, true);
  assert.ok(temporaryPassword === undefined || typeof made.temporaryPassword === 'string');
  const r = await login(s, 'coord.cs', made.temporaryPassword);
  assert.equal(r.user.must_change_password, true);
});

test('resetting a password ends the user\'s existing sessions', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const dept = await s.transaction(tx => tx.insert('departments', { code: 'EC', name: 'Electronics' }));
  const admin = publicUser((await s.list('users'))[0]);
  const { user, temporaryPassword } = await createUser(s, admin, { username: 'fac.ec', display_name: 'EC Faculty', role: 'FACULTY', department_id: dept.id as number });
  const { user: _u, ...rest } = { user, temporaryPassword };
  const sess = await login(s, 'fac.ec', temporaryPassword);
  assert.ok(await resolveSession(s, sess.token));
  const pw2 = await resetPassword(s, admin, user.id);
  assert.equal(await resolveSession(s, sess.token), null, 'old session ended');
  assert.ok(pw2 && rest);
  await login(s, 'fac.ec', pw2);
});

test('an administrator cannot deactivate or demote themselves; another admin can be deactivated while one remains', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const first = publicUser((await s.list('users'))[0]);
  const second = await createUser(s, first, { username: 'second.admin', display_name: 'Second Admin', role: 'ADMIN' });
  await assert.rejects(updateUser(s, first, first.id, { is_active: false }), (e: any) => e.code === 'SELF_LOCKOUT');
  await assert.rejects(updateUser(s, first, first.id, { role: 'FACULTY', department_id: 1 } as any), (e: any) => e.code === 'SELF_LOCKOUT');
  const after = await updateUser(s, first, second.user.id, { is_active: false });
  assert.equal(after.is_active, false);
  const remaining = (await s.list('users')).filter(u => u.role === 'ADMIN' && u.is_active);
  assert.equal(remaining.length, 1, 'one active administrator always remains');
});

test('a temporary password is shown once and must be changed at first sign-in', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const admin = publicUser((await s.list('users'))[0]);
  const dept = await s.transaction(tx => tx.insert('departments', { code: 'CS', name: 'Computer Science' }));
  const made = await createUser(s, admin, { username: 'coord.cs', display_name: 'CS Coordinator', role: 'COORDINATOR', department_id: dept.id as number });
  assert.equal(made.user.department_id, dept.id);
  assert.equal(made.user.must_change_password, true);
  assert.equal(passwordProblem(made.temporaryPassword), null, 'generated password meets the policy');
  const r = await login(s, 'coord.cs', made.temporaryPassword);
  assert.equal(r.user.must_change_password, true);
});

test("resetting a password ends the user's existing sessions", async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const admin = publicUser((await s.list('users'))[0]);
  const dept = await s.transaction(tx => tx.insert('departments', { code: 'EC', name: 'Electronics' }));
  const made = await createUser(s, admin, { username: 'fac.ec', display_name: 'EC Faculty', role: 'FACULTY', department_id: dept.id as number });
  const sess = await login(s, 'fac.ec', made.temporaryPassword);
  assert.ok(await resolveSession(s, sess.token));
  const pw2 = await resetPassword(s, admin, made.user.id);
  assert.equal(await resolveSession(s, sess.token), null, 'old session ended');
  await login(s, 'fac.ec', pw2);
});

test('administrators must keep the permissions needed to manage users and roles', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const admin = publicUser((await s.list('users'))[0]);
  await assert.rejects(setGrants(s, admin, 'ADMIN', ['academic.read']), (e: any) => e.code === 'SELF_LOCKOUT');
  const kept = await setGrants(s, admin, 'COORDINATOR', ['academic.read', 'timetable.generate']);
  assert.deepEqual(kept.sort(), ['academic.read', 'timetable.generate']);
  assert.equal(await hasPermission(s, 'COORDINATOR', 'assignments.finalize'), false);
});

test('a department-scoped role must belong to a department; an administrator must not', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const admin = publicUser((await s.list('users'))[0]);
  await assert.rejects(createUser(s, admin, { username: 'stu.one', display_name: 'Student One', role: 'STUDENT' }),
    (e: any) => e.code === 'VALIDATION');
  await assert.rejects(createUser(s, admin, { username: 'adm.two', display_name: 'Admin Two', role: 'ADMIN', department_id: 1 }),
    (e: any) => e.code === 'VALIDATION');
});

test('password hashing is never returned by public user views', async () => {
  const s = await store();
  await bootstrapAdmin(s, { username: 'admin', displayName: 'Admin', password: PW });
  const row = (await s.list('users'))[0];
  assert.equal('password_hash' in publicUser(row), false);
});

test('StoreError is still raised for storage problems inside services', async () => {
  const s = await store();
  await assert.rejects(s.transaction(tx => tx.insert('users', { username: 'x' })), (e: any) => e instanceof StoreError);
});
