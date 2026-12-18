import { randomBytes } from 'node:crypto';
import { Store, Row, StoreError, StoreTx } from '../index.js';
import { audit } from '../audit/audit.js';
import { hashPassword, verifyPassword, passwordProblem } from '../security/password.js';
import { createSession, isSessionLive, refreshedExpiry, sha256, shouldRefreshSession } from './sessions.js';
import { DEFAULT_GRANTS, DEPARTMENT_SCOPED_ROLES, PERMISSIONS, Permission, ROLES, ROLE_LABELS, Role } from '../security/permissions.js';
import { HttpError } from '../http/errors.js';

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

export interface PublicUser {
  id: number; username: string; display_name: string; role: Role;
  department_id: number | null; is_active: boolean; must_change_password: boolean;
}

export const publicUser = (u: Row): PublicUser => ({
  id: Number(u.id), username: u.username, display_name: u.display_name, role: u.role,
  department_id: u.department_id ?? null, is_active: !!u.is_active, must_change_password: !!u.must_change_password,
});

/** A temporary password that meets the policy. Shown to the coordinator once; never stored in clear. */
export function temporaryPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  for (;;) {
    const bytes = randomBytes(12);
    const pw = Array.from(bytes, b => chars[b % chars.length]).join('');
    if (!passwordProblem(pw)) return pw;
  }
}

const usernameOk = (u: string) => /^[a-z0-9._-]{3,60}$/.test(u);
const facultyEmailOk = (u: string) => /^(?=.{1,254}$)(?=.{1,64}@)[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@kletech\.ac\.in$/i.test(u);

/** Makes sure the default role grants exist. Runs once when the grants table is empty. */
/** The permission catalogue as it was before room management. Used only to upgrade older installations. */
export const PERMISSIONS_BEFORE_ROOMS: readonly string[] = PERMISSIONS.filter(p => p !== 'rooms.manage');

export async function ensureDefaultGrants(store: Store): Promise<void> {
  // A permission is "seeded" once it has received its defaults. Seeding is remembered in
  // permission_catalogue, so a coordinator who later removes a permission from every role is not
  // overridden at the next start. An installation that predates the catalogue table counts the
  // permissions it already has as seeded; only permissions it has never seen receive defaults.
  const catalogue = await store.list('permission_catalogue');
  const seeded = new Set(catalogue.map(r => String(r.permission)));
  if (catalogue.length === 0) {
    const grants = await store.list('role_permissions');
    if (grants.length > 0) {
      // Upgrade from the version before the catalogue table: everything in the earlier catalogue
      // was already seeded (granted, or deliberately removed by a coordinator).
      for (const p of PERMISSIONS_BEFORE_ROOMS) seeded.add(p);
      for (const g of grants) seeded.add(String(g.permission));
    }
  }
  const missing = PERMISSIONS.filter(p => !seeded.has(p));
  if (missing.length === 0 && catalogue.length === PERMISSIONS.length) return;
  await store.transaction(async StoreTx => {
    for (const role of ROLES) {
      for (const permission of missing) {
        if (DEFAULT_GRANTS[role].includes(permission)) {
          await StoreTx.insert('role_permissions', { role, permission, granted: true });
        }
      }
    }
    for (const permission of PERMISSIONS) {
      if (!(await StoreTx.list('permission_catalogue')).some(r => r.permission === permission)) {
        await StoreTx.insert('permission_catalogue', { permission });
      }
    }
    if (missing.length) await audit(StoreTx, null, 'DEFAULT_GRANTS_SEEDED', 'role_permissions', 'defaults', { permissions: missing });
  });
}

// ---------- Login and sessions ----------

export interface LoginResult { token: string; user: PublicUser; expiresAt: string }

export async function login(store: Store, usernameInput: string, password: string, nowMs = Date.now()): Promise<LoginResult> {
  const username = usernameInput.trim().toLowerCase();
  const generic = () => new HttpError(401, 'INVALID_CREDENTIALS', 'Username or password is incorrect');
  const user = (await store.list('users')).find(u => u.username === username) ?? null;
  if (!user) {
    // Same amount of work as a real check, so timing does not reveal whether the username exists.
    await hashPassword(password);
    throw generic();
  }
  if (user.locked_until && Date.parse(user.locked_until) > nowMs) {
    throw new HttpError(423, 'ACCOUNT_LOCKED', 'This account is temporarily locked after failed sign-ins. Try again later.',
      { until: user.locked_until });
  }
  if (!user.password_hash) {
    throw new HttpError(403, 'ACTIVATION_REQUIRED', 'This account has not been activated yet. Activate it with your roll number and choose a password.');
  }
  const ok = await verifyPassword(password, user.password_hash);
  const profile = user.role === 'FACULTY'
    ? (await store.list('faculty_profiles')).find(item => Number(item.user_id) === Number(user.id))
    : null;
  const inactiveProfile = profile != null && !profile.is_active;
  if (!user.is_active || inactiveProfile || !ok) {
    await store.transaction(async StoreTx => {
      const fresh = await StoreTx.get('users', user.id) as Row;
      const failed = Number(fresh.failed_logins ?? 0) + 1;
      const lock = failed >= MAX_FAILED_LOGINS;
      await StoreTx.update('users', user.id, {
        failed_logins: lock ? 0 : failed,
        locked_until: lock ? new Date(nowMs + LOCK_MINUTES * 60_000).toISOString() : null,
      });
      await audit(StoreTx, null, 'LOGIN_FAILED', 'users', user.id, { reason: !user.is_active || inactiveProfile ? 'inactive' : 'password' });
    });
    throw generic();
  }
  return store.transaction(async StoreTx => {
    await StoreTx.update('users', user.id, { failed_logins: 0, locked_until: null, last_login_at: new Date(nowMs).toISOString() });
    const uid = Number(user.id);
    const { token, row } = await createSession(StoreTx, uid, nowMs);
    await audit(StoreTx, uid, 'LOGIN_SUCCESS', 'users', uid, null);
    return { token, user: publicUser(await StoreTx.get('users', uid) as Row), expiresAt: row.expires_at };
  });
}

/**
 * First sign-in for a student account created from a list: the student chooses the password. Only
 * works for an account that has no password yet; once set, this route does nothing.
 */
export async function activateAccount(store: Store, usernameInput: string, password: string): Promise<PublicUser> {
  const username = usernameInput.trim().toLowerCase();
  const user = (await store.list('users')).find(u => u.username === username) ?? null;
  if (!user || user.role !== 'STUDENT' || !user.is_active || user.password_hash) {
    throw new HttpError(404, 'NOT_AVAILABLE', 'This account cannot be activated. Check the roll number, or ask the college office.');
  }
  const problem = passwordProblem(password);
  if (problem) throw new HttpError(422, 'WEAK_PASSWORD', problem);
  const hash = await hashPassword(password);
  return store.transaction(async StoreTx => {
    const row = await StoreTx.update('users', user.id, { password_hash: hash, must_change_password: false });
    await audit(StoreTx, Number(user.id), 'ACCOUNT_ACTIVATED', 'users', user.id, null);
    return publicUser(row);
  });
}

export async function logout(store: Store, token: string, actorId: number): Promise<void> {
  const hash = sha256(token);
  await store.transaction(async StoreTx => {
    const s = (await StoreTx.list('sessions')).find(r => r.token_hash === hash);
    if (!s) return;
    await StoreTx.remove('sessions', s.id);
    await audit(StoreTx, actorId, 'LOGOUT', 'sessions', s.id, null);
  });
}

/** Resolves a session token to its user. Expired sessions are removed and idle time is refreshed periodically. */
export async function resolveSession(store: Store, token: string, nowMs = Date.now()): Promise<{ user: PublicUser; session: Row } | null> {
  const hash = sha256(token);
  const s = (await store.list('sessions')).find(r => r.token_hash === hash);
  if (!s) return null;
  if (!isSessionLive(s, nowMs)) {
    await store.transaction(StoreTx => StoreTx.remove('sessions', s.id as number)).catch(() => undefined);
    return null;
  }
  const user = await store.get('users', Number(s.user_id));
  if (!user || !user.is_active) return null;
  if (user.role === 'FACULTY') {
    const profile = (await store.list('faculty_profiles')).find(item => Number(item.user_id) === Number(user.id));
    if (profile && !profile.is_active) return null;
  }
  if (!shouldRefreshSession(s, nowMs)) return { user: publicUser(user), session: s };
  const refreshed = await store.transaction(async StoreTx => {
    const current = await StoreTx.get('sessions', s.id as number);
    if (!current || !isSessionLive(current, nowMs)) return null;
    if (!shouldRefreshSession(current, nowMs)) return current;
    return StoreTx.update('sessions', current.id, { expires_at: refreshedExpiry(current, nowMs) });
  });
  return refreshed ? { user: publicUser(user), session: refreshed } : null;
}

export async function revokeUserSessions(StoreTx: StoreTx, userId: number): Promise<number> {
  const mine = (await StoreTx.list('sessions')).filter(s => s.user_id === userId);
  for (const s of mine) await StoreTx.remove('sessions', s.id);
  return mine.length;
}

// ---------- Password changes ----------

export async function changeOwnPassword(store: Store, actor: PublicUser, current: string, next: string, keepToken: string): Promise<void> {
  const row = await store.get('users', actor.id);
  if (!row || !(await verifyPassword(current, row.password_hash))) {
    throw new HttpError(400, 'WRONG_PASSWORD', 'Current password is incorrect');
  }
  const problem = passwordProblem(next);
  if (problem) throw new HttpError(422, 'WEAK_PASSWORD', problem);
  if (next === current) throw new HttpError(422, 'WEAK_PASSWORD', 'The new password must be different from the current one');
  const hash = await hashPassword(next);
  await store.transaction(async StoreTx => {
    await StoreTx.update('users', actor.id, { password_hash: hash, must_change_password: false });
    // Other sessions of this user end; the session that changed the password stays.
    const others = (await StoreTx.list('sessions')).filter(s => s.user_id === actor.id && s.token_hash !== sha256(keepToken));
    for (const s of others) await StoreTx.remove('sessions', s.id);
    await audit(StoreTx, actor.id, 'PASSWORD_CHANGED', 'users', actor.id, { other_sessions_ended: others.length });
  });
}

// ---------- User administration ----------

export async function listUsers(store: Store): Promise<PublicUser[]> {
  return (await store.list('users')).map(publicUser).sort((a, b) => a.username.localeCompare(b.username));
}

export async function createUser(store: Store, actor: PublicUser, input: {
  username: string; display_name: string; role: Role; department_id?: number | null;
}): Promise<{ user: PublicUser; temporaryPassword: string }> {
  const username = input.username.trim().toLowerCase();
  if (!usernameOk(username) && !(input.role === 'FACULTY' && facultyEmailOk(username))) {
    throw new HttpError(422, 'VALIDATION', 'Use a username with 3 to 60 letters, digits, dot, dash or underscore; faculty may use an @kletech.ac.in email');
  }
  const needsDept = DEPARTMENT_SCOPED_ROLES.includes(input.role);
  if (needsDept && !input.department_id) throw new HttpError(422, 'VALIDATION', `The ${ROLE_LABELS[input.role].toLowerCase()} must belong to a department`);
  if (!needsDept && input.department_id) throw new HttpError(422, 'VALIDATION', 'A coordinator is not tied to one department');
  const pw = temporaryPassword();
  const hash = await hashPassword(pw);
  try {
    const row = await store.transaction(async StoreTx => {
      if (input.department_id) await requireActiveDepartment(StoreTx, input.department_id);
      const created = await StoreTx.insert('users', {
        username, display_name: input.display_name.trim(), role: input.role,
        password_hash: hash, must_change_password: true, is_active: true,
        department_id: needsDept ? input.department_id : null,
      });
      await audit(StoreTx, actor.id, 'USER_CREATED', 'users', created.id, { username, role: input.role });
      return created;
    });
    return { user: publicUser(row), temporaryPassword: pw };
  } catch (e) {
    throw toHttp(e);
  }
}

/** Creates an imported faculty login with an unrevealed, hashed credential. Coordinator reset is required before sign-in. */
export async function provisionFacultyLogin(StoreTx: StoreTx, actor: PublicUser, input: {
  email: string; display_name: string; department_id: number;
}): Promise<Row> {
  const username = input.email.trim().toLowerCase();
  if (!facultyEmailOk(username)) throw new HttpError(422, 'VALIDATION', 'Faculty login must use an @kletech.ac.in email');
  if ((await StoreTx.list('users')).some(u => String(u.username).toLowerCase() === username)) {
    throw new HttpError(409, 'DUPLICATE_EMAIL', 'This email is already used by a login account');
  }
  await requireActiveDepartment(StoreTx, input.department_id);
  const hash = await hashPassword(temporaryPassword());
  const user = await StoreTx.insert('users', {
    username, display_name: input.display_name.trim(), role: 'FACULTY',
    password_hash: hash, must_change_password: true, is_active: true, department_id: input.department_id,
  });
  await audit(StoreTx, actor.id, 'FACULTY_ACCOUNT_CREATED', 'users', user.id, { username, department_id: input.department_id });
  return user;
}

export async function updateUser(store: Store, actor: PublicUser, id: number, patch: {
  display_name?: string; role?: Role; department_id?: number | null; is_active?: boolean;
}): Promise<PublicUser> {
  if (id === actor.id && (patch.is_active === false || (patch.role && patch.role !== 'ADMIN'))) {
    throw new HttpError(422, 'SELF_LOCKOUT', 'You cannot deactivate yourself or remove your own coordinator role');
  }
  try {
    const row = await store.transaction(async StoreTx => {
      const current = await StoreTx.get('users', id);
      if (!current) throw new HttpError(404, 'NOT_FOUND', 'User not found');
      const role = (patch.role ?? current.role) as Role;
      const dept = patch.department_id !== undefined ? patch.department_id : current.department_id;
      const needsDept = DEPARTMENT_SCOPED_ROLES.includes(role);
      if (needsDept && !dept) throw new HttpError(422, 'VALIDATION', `The ${ROLE_LABELS[role].toLowerCase()} must belong to a department`);
      if (!needsDept && dept) throw new HttpError(422, 'VALIDATION', 'A coordinator is not tied to one department');
      if (dept) await requireActiveDepartment(StoreTx, dept);
      const leavingAdmin = current.role === 'ADMIN' && current.is_active && (role !== 'ADMIN' || patch.is_active === false);
      if (leavingAdmin) {
        const others = (await StoreTx.list('users')).filter(u => u.role === 'ADMIN' && u.is_active && u.id !== id);
        if (others.length === 0) throw new HttpError(422, 'LAST_ADMIN', 'At least one active coordinator must remain');
      }
      const next = { ...patch, department_id: needsDept ? dept : null };
      const updated = await StoreTx.update('users', id, next);
      if (patch.is_active === false || (patch.role && patch.role !== current.role)) {
        await revokeUserSessions(StoreTx, id);
      }
      await audit(StoreTx, actor.id, 'USER_UPDATED', 'users', id, patch as Record<string, unknown>);
      return updated;
    });
    return publicUser(row);
  } catch (e) { throw toHttp(e); }
}

export async function resetPassword(store: Store, actor: PublicUser, id: number): Promise<string> {
  if (id === actor.id) throw new HttpError(422, 'SELF_RESET', 'Use Change password to change your own password');
  const pw = temporaryPassword();
  const hash = await hashPassword(pw);
  try {
    await store.transaction(async StoreTx => {
      await StoreTx.update('users', id, { password_hash: hash, must_change_password: true, failed_logins: 0, locked_until: null });
      const ended = await revokeUserSessions(StoreTx, id);
      await audit(StoreTx, actor.id, 'PASSWORD_RESET', 'users', id, { sessions_ended: ended });
    });
  } catch (e) { throw toHttp(e); }
  return pw;
}

async function requireActiveDepartment(StoreTx: StoreTx, id: number): Promise<void> {
  const d = await StoreTx.get('departments', id);
  if (!d) throw new HttpError(422, 'REFERENCE', 'Department does not exist');
  if (!d.is_active) throw new HttpError(422, 'INACTIVE', 'That department is inactive');
}

// ---------- Role permissions ----------

export async function getGrants(store: Store): Promise<Record<Role, Permission[]>> {
  const out = Object.fromEntries(ROLES.map(r => [r, [] as Permission[]])) as Record<Role, Permission[]>;
  for (const g of await store.list('role_permissions')) {
    if (g.granted) out[g.role as Role].push(g.permission as Permission);
  }
  return out;
}

export async function hasPermission(store: Store, role: Role, permission: Permission): Promise<boolean> {
  return (await store.list('role_permissions')).some(g => g.role === role && g.permission === permission && g.granted);
}

export async function setGrants(store: Store, actor: PublicUser, role: Role, permissions: Permission[]): Promise<Permission[]> {
  const unique = [...new Set(permissions)];
  const unknown = unique.filter(p => !(PERMISSIONS as readonly string[]).includes(p));
  if (unknown.length) throw new HttpError(422, 'VALIDATION', `Unknown permission(s): ${unknown.join(', ')}`);
  if (role === 'ADMIN') {
    for (const must of ['roles.manage', 'users.manage'] as Permission[]) {
      if (!unique.includes(must)) throw new HttpError(422, 'SELF_LOCKOUT', `Coordinators must keep ${must}`);
    }
  }
  await store.transaction(async StoreTx => {
    const current = (await StoreTx.list('role_permissions')).filter(g => g.role === role);
    for (const g of current) await StoreTx.remove('role_permissions', g.id);
    for (const p of unique) await StoreTx.insert('role_permissions', { role, permission: p, granted: true });
    await audit(StoreTx, actor.id, 'ROLE_GRANTS_CHANGED', 'role_permissions', role, { permissions: unique });
  });
  return unique;
}

function toHttp(e: unknown): unknown {
  if (e instanceof StoreError) {
    const map: Record<string, [number, string]> = {
      VALIDATION: [422, 'VALIDATION'], REFERENCE: [422, 'REFERENCE'], UNIQUE: [409, 'DUPLICATE'],
      REFERENCED: [409, 'IN_USE'], NOT_FOUND: [404, 'NOT_FOUND'], VERSION_CONFLICT: [409, 'CONFLICT'],
      COMMIT_FAILED: [500, 'SAVE_FAILED'], CORRUPT_FILE: [500, 'DATA_FILE_ERROR'],
    };
    const [status, code] = map[e.code] ?? [500, 'ERROR'];
    return new HttpError(status, code, e.message, e.details);
  }
  return e;
}
export { toHttp };
