import { Store, Row } from '../index.js';
import { referenceLabels } from '../store/references.js';
import { audit } from '../audit/audit.js';
import { HttpError, notFound, forbidden } from '../http/errors.js';
import { provisionFacultyLogin, toHttp, resetPassword, updateUser as updateLogin } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { DAYS, toMinutes } from '../academic/timePolicy.js';
import { serviceStateOn, classifyWeeklyLoad, checkTeachingDays, sumWeeklyHours, effectiveWindows, Window } from './rules.js';
import { publishedView } from '../timetable/publish.js';

const check = (ok: boolean, msg: string) => { if (!ok) throw new HttpError(422, 'VALIDATION', msg); };
const isoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const validScheduleDate = (s: string) => isoDate(s) && new Date(`${s}T00:00:00.000Z`).toISOString().slice(0, 10) === s;

const d10 = (v: unknown) => (v == null ? null : String(v).slice(0, 10));

/** Coordinators see all; administrators see their department; faculty see only their own profile. */
export function profileVisible(actor: PublicUser, profile: Row): boolean {
  if (actor.role === 'ADMIN') return true;
  if (actor.role === 'COORDINATOR') return Number(profile.dept_id) === actor.department_id;
  if (actor.role === 'FACULTY') return Number(profile.user_id) === actor.id;
  return false;
}
function requireVisible(actor: PublicUser, profile: Row | null): Row {
  if (!profile || !profileVisible(actor, profile)) throw notFound();
  return profile;
}
/** Changing faculty records: coordinator, or an administrator (when granted) within their own department. */
function requireWritable(actor: PublicUser, profile: Row): void {
  if (actor.role === 'ADMIN') return;
  if (actor.role === 'COORDINATOR' && Number(profile.dept_id) === actor.department_id) return;
  throw notFound();
}

// ---------- Designations ----------
export const listDesignations = (store: Store) => store.list('designations');
export async function createDesignation(store: Store, actor: PublicUser, input: { code: string; name: string }): Promise<Row> {
  const code = input.code.trim().toUpperCase();
  check(/^[A-Z0-9_]{2,30}$/.test(code), 'Designation code: capital letters, digits or underscore');
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.insert('designations', { code, name: input.name.trim(), is_active: true });
      await audit(StoreTx, actor.id, 'DESIGNATION_CREATED', 'designations', row.id, { code });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}
export async function updateDesignation(store: Store, actor: PublicUser, id: number, patch: { name?: string; is_active?: boolean }): Promise<Row> {
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.update('designations', id, { ...patch, ...(patch.name ? { name: patch.name.trim() } : {}) });
      await audit(StoreTx, actor.id, 'DESIGNATION_UPDATED', 'designations', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}
export async function deleteDesignation(store: Store, actor: PublicUser, id: number): Promise<void> {
  try {
    await store.transaction(async StoreTx => {
      const designation = await StoreTx.get('designations', id);
      if (!designation) throw notFound();
      const references = await referenceLabels(StoreTx, 'designations', id);
      if (references.length) {
        throw new HttpError(409, 'IN_USE', `Cannot delete ${designation.name}; used by ${references.join(', ')}. Deactivate it instead.`);
      }
      await audit(StoreTx, actor.id, 'DESIGNATION_DELETED', 'designations', id, { code: designation.code });
      await StoreTx.remove('designations', id);
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Faculty profiles ----------
export async function listProfiles(store: Store, actor: PublicUser): Promise<Row[]> {
  return (await store.list('faculty_profiles')).filter(p => profileVisible(actor, p))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

export async function listAdminFacultyAccounts(store: Store, actor: PublicUser) {
  if (actor.role !== 'ADMIN') throw forbidden('Only a coordinator can manage faculty accounts');
  const [profiles, users, departments, designations] = await Promise.all([
    store.list('faculty_profiles'), store.list('users'), store.list('departments'), store.list('designations'),
  ]);
  const usersById = new Map(users.map(user => [Number(user.id), user]));
  return profiles.sort((a, b) => String(a.name).localeCompare(String(b.name))).map(profile => {
    const user = profile.user_id == null ? null : usersById.get(Number(profile.user_id)) ?? null;
    const validLink = user?.role === 'FACULTY' && Number(user.department_id) === Number(profile.dept_id);
    const accountStatus = !user ? 'NOT_PROVISIONED'
      : !validLink ? 'INVALID_LINK'
      : !user.is_active ? 'DISABLED'
      : user.must_change_password ? 'PASSWORD_SETUP_REQUIRED'
      : 'READY';
    return {
      faculty_id: Number(profile.id), name: profile.name, short_name: profile.short_name ?? null,
      staff_code: profile.staff_code ?? null, email: profile.email ?? null, is_active: !!profile.is_active,
      department_id: Number(profile.dept_id),
      department_code: departments.find(dept => Number(dept.id) === Number(profile.dept_id))?.code ?? null,
      designation: designations.find(item => Number(item.id) === Number(profile.designation_id))?.name ?? null,
      user_id: user ? Number(user.id) : null, username: user?.username ?? null,
      account_active: user ? !!user.is_active : null,
      must_change_password: user ? !!user.must_change_password : null,
      account_status: accountStatus,
    };
  });
}

/** Provision or link one faculty login. Credentials are never returned by this operation. */
export async function provisionFacultyProfileLogin(store: Store, actor: PublicUser, profileId: number) {
  if (actor.role !== 'ADMIN') throw forbidden('Only a coordinator can provision faculty accounts');
  try {
    return await store.transaction(async StoreTx => {
      const profile = await StoreTx.get('faculty_profiles', profileId);
      if (!profile) throw notFound();
      if (!profile.is_active) throw new HttpError(409, 'INACTIVE', 'Activate the faculty profile before provisioning its account');
      if (profile.user_id != null) throw new HttpError(409, 'ALREADY_LINKED', 'This faculty profile already has a login account');
      if (!profile.email) throw new HttpError(422, 'EMAIL_REQUIRED', 'Add an institutional email before provisioning an account');

      const users = await StoreTx.list('users');
      const existing = users.find(user => String(user.username).toLowerCase() === String(profile.email).toLowerCase());
      let user: Row;
      if (existing) {
        if (existing.role !== 'FACULTY' || Number(existing.department_id) !== Number(profile.dept_id)) {
          throw new HttpError(409, 'LOGIN_CONFLICT', 'The email is already used by an account outside this faculty department');
        }
        if ((await StoreTx.list('faculty_profiles')).some(other => Number(other.id) !== profileId && Number(other.user_id) === Number(existing.id))) {
          throw new HttpError(409, 'LOGIN_LINKED', 'The existing account is already linked to another faculty profile');
        }
        user = existing;
      } else {
        user = await provisionFacultyLogin(StoreTx, actor, {
          email: String(profile.email), display_name: String(profile.name), department_id: Number(profile.dept_id),
        });
      }

      await StoreTx.update('faculty_profiles', profileId, { user_id: Number(user.id) });
      await audit(StoreTx, actor.id, 'FACULTY_LOGIN_LINKED', 'faculty_profiles', profileId, { user_id: Number(user.id), provisioned_by_admin: true });
      return {
        faculty_id: Number(profileId), user_id: Number(user.id), username: String(user.username),
        account_status: user.must_change_password ? 'PASSWORD_SETUP_REQUIRED' : user.is_active ? 'READY' : 'DISABLED',
      };
    });
  } catch (e) { throw toHttp(e); }
}

export async function resetFacultyAccountPassword(store: Store, actor: PublicUser, profileId: number): Promise<string> {
  if (actor.role !== 'ADMIN') throw forbidden('Only a coordinator can issue faculty test credentials');
  const profile = await store.get('faculty_profiles', profileId);
  if (!profile || profile.user_id == null) throw notFound();
  const user = await store.get('users', Number(profile.user_id));
  if (!user || user.role !== 'FACULTY' || Number(user.department_id) !== Number(profile.dept_id)) {
    throw new HttpError(409, 'INVALID_LINK', 'This faculty profile does not have a valid linked faculty account');
  }
  const password = await resetPassword(store, actor, Number(user.id));
  await store.transaction(StoreTx => audit(StoreTx, actor.id, 'FACULTY_TEST_CREDENTIAL_ISSUED', 'faculty_profiles', profileId, { user_id: Number(user.id) }));
  return password;
}

export async function setFacultyAccountActive(store: Store, actor: PublicUser, profileId: number, isActive: boolean) {
  if (actor.role !== 'ADMIN') throw forbidden('Only a coordinator can manage faculty accounts');
  const profile = await store.get('faculty_profiles', profileId);
  if (!profile || profile.user_id == null) throw notFound();
  const user = await store.get('users', Number(profile.user_id));
  if (!user || user.role !== 'FACULTY' || Number(user.department_id) !== Number(profile.dept_id)) {
    throw new HttpError(409, 'INVALID_LINK', 'This faculty profile does not have a valid linked faculty account');
  }
  const updated = await updateLogin(store, actor, Number(user.id), { is_active: isActive });
  return { faculty_id: Number(profileId), user_id: updated.id, account_active: updated.is_active };
}

export async function getProfile(store: Store, actor: PublicUser, id: number): Promise<Row> {
  return requireVisible(actor, await store.get('faculty_profiles', id));
}
export async function getMyProfile(store: Store, actor: PublicUser): Promise<Row> {
  if (actor.role !== 'FACULTY') throw forbidden('This profile view is for faculty accounts');
  const profile = (await store.list('faculty_profiles')).find(p => Number(p.user_id) === actor.id);
  return requireVisible(actor, profile ?? null);
}
export async function createProfile(store: Store, actor: PublicUser, input: {
  dept_id: number; name: string; short_name?: string | null; staff_code?: string | null; email?: string | null; designation_id?: number | null; teaching_role?: 'PRIMARY' | 'TEACHING_ASSISTANT' | null;
}): Promise<Row> {
  if (actor.role !== 'ADMIN' && (actor.role !== 'COORDINATOR' || input.dept_id !== actor.department_id)) throw notFound();
  check(input.name.trim().length >= 2, 'Name is required');
  try {
    return await store.transaction(async StoreTx => {
      const dept = await StoreTx.get('departments', input.dept_id);
      if (!dept) throw new HttpError(422, 'REFERENCE', 'Department does not exist');
      if (!dept.is_active) throw new HttpError(422, 'INACTIVE', 'That department is inactive');
      if (input.designation_id != null) {
        const designation = await StoreTx.get('designations', input.designation_id);
        if (!designation) throw new HttpError(422, 'REFERENCE', 'Designation does not exist');
        if (!designation.is_active) throw new HttpError(422, 'INACTIVE', 'That designation is inactive');
      }
      const row = await StoreTx.insert('faculty_profiles', {
        dept_id: input.dept_id, name: input.name.trim(), short_name: input.short_name?.trim() || null,
        staff_code: input.staff_code?.trim() || null, email: input.email?.trim().toLowerCase() || null,
        designation_id: input.designation_id ?? null, teaching_role: input.teaching_role ?? null, user_id: null, is_active: true,
      });
      await audit(StoreTx, actor.id, 'FACULTY_CREATED', 'faculty_profiles', row.id, { name: row.name });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}
export async function updateProfile(store: Store, actor: PublicUser, id: number, patch: {
  name?: string; short_name?: string | null; staff_code?: string | null; email?: string | null; designation_id?: number | null; teaching_role?: 'PRIMARY' | 'TEACHING_ASSISTANT' | null; is_active?: boolean;
}): Promise<Row> {
  const current = await store.get('faculty_profiles', id);
  if (!current) throw notFound();
  requireWritable(actor, current);
  try {
    return await store.transaction(async StoreTx => {
      if (patch.designation_id != null && Number(patch.designation_id) !== Number(current.designation_id)) {
        const designation = await StoreTx.get('designations', patch.designation_id);
        if (!designation) throw new HttpError(422, 'REFERENCE', 'Designation does not exist');
        if (!designation.is_active) throw new HttpError(422, 'INACTIVE', 'That designation is inactive');
      }
      const normalized = {
        ...patch,
        ...(patch.name ? { name: patch.name.trim() } : {}),
        ...(patch.email !== undefined ? { email: patch.email?.trim().toLowerCase() || null } : {}),
      };
      const row = await StoreTx.update('faculty_profiles', id, normalized);
      if (patch.is_active === false && current.user_id != null) {
        for (const session of await StoreTx.list('sessions')) {
          if (Number(session.user_id) === Number(current.user_id)) await StoreTx.remove('sessions', session.id);
        }
      }
      await audit(StoreTx, actor.id, 'FACULTY_UPDATED', 'faculty_profiles', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}
export async function deleteProfile(store: Store, actor: PublicUser, id: number): Promise<void> {
  const current = await store.get('faculty_profiles', id);
  if (!current) throw notFound();
  requireWritable(actor, current);
  try {
    await store.transaction(async StoreTx => {
      const profile = await StoreTx.get('faculty_profiles', id);
      if (!profile) throw notFound();
      const references = await referenceLabels(StoreTx, 'faculty_profiles', id);
      if (profile.user_id != null) references.unshift('linked login account');
      if (references.length) {
        throw new HttpError(409, 'IN_USE', `Cannot delete ${profile.name}; used by ${references.join(', ')}. Deactivate the faculty profile instead.`);
      }
      await audit(StoreTx, actor.id, 'FACULTY_DELETED', 'faculty_profiles', id, { name: profile.name });
      await StoreTx.remove('faculty_profiles', id);
    });
  } catch (e) { throw toHttp(e); }
}

/** Linking a login is explicit and coordinator-only. The login must be a faculty account of the same department. */
export async function linkLogin(store: Store, actor: PublicUser, profileId: number, userId: number | null): Promise<Row> {
  if (actor.role !== 'ADMIN') throw forbidden('Only the coordinator links faculty logins');
  try {
    return await store.transaction(async StoreTx => {
      const profile = await StoreTx.get('faculty_profiles', profileId);
      if (!profile) throw notFound();
      if (userId == null) {
        await audit(StoreTx, actor.id, 'FACULTY_LOGIN_UNLINKED', 'faculty_profiles', profileId, { user_id: profile.user_id });
        return StoreTx.update('faculty_profiles', profileId, { user_id: null });
      }
      const user = await StoreTx.get('users', userId);
      if (!user) throw new HttpError(422, 'REFERENCE', 'User does not exist');
      if (user.role !== 'FACULTY') throw new HttpError(422, 'WRONG_ROLE', 'Only a faculty login can be linked to a faculty profile');
      if (Number(user.department_id) !== Number(profile.dept_id)) throw new HttpError(422, 'WRONG_DEPARTMENT', 'The login belongs to a different department');
      if (!user.is_active) throw new HttpError(422, 'INACTIVE', 'That login is inactive');
      if ((await StoreTx.list('faculty_profiles')).some(p => Number(p.user_id) === userId && Number(p.id) !== profileId)) {
        throw new HttpError(409, 'DUPLICATE', 'That login is already linked to another faculty profile');
      }
      await audit(StoreTx, actor.id, 'FACULTY_LOGIN_LINKED', 'faculty_profiles', profileId, { user_id: userId });
      return StoreTx.update('faculty_profiles', profileId, { user_id: userId });
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Service periods ----------
export async function listService(store: Store, actor: PublicUser, profileId: number): Promise<Row[]> {
  requireVisible(actor, await store.get('faculty_profiles', profileId));
  return (await store.list('faculty_service_periods')).filter(p => Number(p.faculty_id) === profileId)
    .sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)));
}
export async function addService(store: Store, actor: PublicUser, input: {
  faculty_id: number; status: 'IN_SERVICE' | 'ON_LEAVE' | 'RELIEVED'; effective_from: string; effective_to?: string | null; reason?: string | null;
}): Promise<Row> {
  check(isoDate(input.effective_from) && (!input.effective_to || isoDate(input.effective_to)), 'Dates must be YYYY-MM-DD');
  check(!input.effective_to || input.effective_to >= input.effective_from, 'End date cannot be before start date');
  try {
    return await store.transaction(async StoreTx => {
      const profile = await StoreTx.get('faculty_profiles', input.faculty_id);
      if (!profile) throw notFound();
      requireWritable(actor, profile);
      const to = input.effective_to ?? null;
      const clash = (await StoreTx.list('faculty_service_periods')).find(p => Number(p.faculty_id) === input.faculty_id && p.status === input.status &&
        (!p.effective_to || d10(p.effective_to)! >= input.effective_from) && (!to || d10(p.effective_from)! <= to));
      if (clash) throw new HttpError(409, 'PERIOD_OVERLAP', `A ${input.status.replace(/_/g, ' ').toLowerCase()} period overlaps these dates`);
      const row = await StoreTx.insert('faculty_service_periods', { ...input, effective_to: to, reason: input.reason ?? null });
      await audit(StoreTx, actor.id, 'FACULTY_SERVICE_ADDED', 'faculty_service_periods', row.id, { faculty_id: input.faculty_id, status: input.status });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Engagement terms (guest lecturers and other arrangements) ----------
export async function listEngagements(store: Store, actor: PublicUser, profileId: number): Promise<Row[]> {
  requireVisible(actor, await store.get('faculty_profiles', profileId));
  return (await store.list('faculty_engagements')).filter(e => Number(e.faculty_id) === profileId);
}
export async function addEngagement(store: Store, actor: PublicUser, input: {
  faculty_id: number; min_weekly_hours?: number | null; max_weekly_hours?: number | null; max_teaching_days?: number | null; morning_until?: string | null;
  effective_from?: string | null; effective_to?: string | null; reason?: string | null;
}): Promise<Row> {
  check(input.min_weekly_hours == null || input.min_weekly_hours >= 0, 'Minimum hours cannot be negative');
  check(input.max_weekly_hours == null || input.max_weekly_hours >= 0, 'Maximum hours cannot be negative');
  check(input.min_weekly_hours == null || input.max_weekly_hours == null || input.min_weekly_hours <= input.max_weekly_hours,
    'Minimum hours cannot be above the maximum');
  check(input.max_teaching_days == null || (Number.isInteger(input.max_teaching_days) && input.max_teaching_days >= 1 && input.max_teaching_days <= 7),
    'Teaching days must be a whole number from 1 to 7');
  try {
    return await store.transaction(async StoreTx => {
      const profile = await StoreTx.get('faculty_profiles', input.faculty_id);
      if (!profile) throw notFound();
      requireWritable(actor, profile);
      const row = await StoreTx.insert('faculty_engagements', { ...input, morning_until: input.morning_until ?? null, min_weekly_hours: input.min_weekly_hours ?? null,
        max_weekly_hours: input.max_weekly_hours ?? null, max_teaching_days: input.max_teaching_days ?? null,
        effective_from: input.effective_from ?? null, effective_to: input.effective_to ?? null, reason: input.reason ?? null });
      await audit(StoreTx, actor.id, 'ENGAGEMENT_ADDED', 'faculty_engagements', row.id, { faculty_id: input.faculty_id });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Workload rules (per designation, per academic year) ----------
export async function setWorkloadRule(store: Store, actor: PublicUser, input: {
  designation_id: number; year_id: number; max_weekly_hours: number | null; tolerance_hours: number | null; status: 'VERIFIED' | 'UNCONFIRMED';
}): Promise<Row> {
  if (actor.role !== 'ADMIN') throw forbidden('Only the coordinator sets workload rules');
  check(input.max_weekly_hours == null || (input.max_weekly_hours >= 0 && input.max_weekly_hours <= 80), 'Weekly limit must be between 0 and 80 hours');
  check(input.tolerance_hours == null || (input.tolerance_hours >= 0 && input.tolerance_hours <= 10), 'Tolerance must be between 0 and 10 hours');
  try {
    return await store.transaction(async StoreTx => {
      if (!(await StoreTx.get('designations', input.designation_id))) throw new HttpError(422, 'REFERENCE', 'Designation does not exist');
      if (!(await StoreTx.get('academic_years', input.year_id))) throw new HttpError(422, 'REFERENCE', 'Academic year does not exist');
      const existing = (await StoreTx.list('workload_rules')).find(r => Number(r.designation_id) === input.designation_id && Number(r.year_id) === input.year_id);
      const row = existing
        ? await StoreTx.update('workload_rules', existing.id, { ...input })
        : await StoreTx.insert('workload_rules', { ...input });
      await audit(StoreTx, actor.id, 'WORKLOAD_RULE_SET', 'workload_rules', row.id, { ...input });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}
export async function updateWorkloadRule(store: Store, actor: PublicUser, id: number, patch: {
  max_weekly_hours?: number | null; tolerance_hours?: number | null; status?: 'VERIFIED' | 'UNCONFIRMED';
}): Promise<Row> {
  if (actor.role !== 'ADMIN') throw forbidden('Only the coordinator sets workload rules');
  check(patch.max_weekly_hours === undefined || patch.max_weekly_hours == null || (patch.max_weekly_hours >= 0 && patch.max_weekly_hours <= 80),
    'Weekly limit must be between 0 and 80 hours');
  check(patch.tolerance_hours === undefined || patch.tolerance_hours == null || (patch.tolerance_hours >= 0 && patch.tolerance_hours <= 10),
    'Tolerance must be between 0 and 10 hours');
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.update('workload_rules', id, patch);
      await audit(StoreTx, actor.id, 'WORKLOAD_RULE_UPDATED', 'workload_rules', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}
export const listWorkloadRules = (store: Store, yearId: number) =>
  store.list('workload_rules').then(rows => rows.filter(r => Number(r.year_id) === yearId));

// ---------- Duty types and duties ----------
export async function createDutyType(store: Store, actor: PublicUser, input: { code: string; name: string }): Promise<Row> {
  if (actor.role !== 'ADMIN') throw forbidden('Only the coordinator defines duty types');
  const code = input.code.trim().toUpperCase();
  check(/^[A-Z0-9_]{2,40}$/.test(code), 'Duty code: capital letters, digits or underscore');
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.insert('duty_types', { code, name: input.name.trim(), is_active: true });
      await audit(StoreTx, actor.id, 'DUTY_TYPE_CREATED', 'duty_types', row.id, { code });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}
export const listDutyTypes = (store: Store) => store.list('duty_types');

export async function listDuties(store: Store, actor: PublicUser, profileId: number, yearId?: number): Promise<Row[]> {
  requireVisible(actor, await store.get('faculty_profiles', profileId));
  return (await store.list('faculty_duties')).filter(d => Number(d.faculty_id) === profileId && (yearId == null || Number(d.year_id) === yearId));
}
export async function addDuty(store: Store, actor: PublicUser, input: {
  faculty_id: number; year_id: number; duty_type_id: number; weekly_hours: number; note?: string | null;
}): Promise<Row> {
  check(input.weekly_hours >= 0 && input.weekly_hours <= 80, 'Weekly hours must be between 0 and 80');
  try {
    return await store.transaction(async StoreTx => {
      const profile = await StoreTx.get('faculty_profiles', input.faculty_id);
      if (!profile) throw notFound();
      requireWritable(actor, profile);
      if (!(await StoreTx.get('duty_types', input.duty_type_id))) throw new HttpError(422, 'REFERENCE', 'Duty type does not exist');
      const row = await StoreTx.insert('faculty_duties', { ...input, note: input.note ?? null });
      await audit(StoreTx, actor.id, 'DUTY_ADDED', 'faculty_duties', row.id, { faculty_id: input.faculty_id, weekly_hours: input.weekly_hours });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}
export async function removeDuty(store: Store, actor: PublicUser, id: number): Promise<void> {
  try {
    await store.transaction(async StoreTx => {
      const duty = await StoreTx.get('faculty_duties', id);
      if (!duty) throw notFound();
      const profile = await StoreTx.get('faculty_profiles', Number(duty.faculty_id));
      if (!profile) throw notFound();
      requireWritable(actor, profile);
      await StoreTx.remove('faculty_duties', id);
      await audit(StoreTx, actor.id, 'DUTY_REMOVED', 'faculty_duties', id, null);
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Availability ----------
function toWindow(w: Row): Window {
  return { day_name: w.day_name, start_time: String(w.start_time).slice(0, 5), end_time: String(w.end_time).slice(0, 5), status: w.status, source: w.source };
}

export async function getAvailability(store: Store, actor: PublicUser, profileId: number, termId: number) {
  requireVisible(actor, await store.get('faculty_profiles', profileId));
  const rows = (await store.list('faculty_availability')).filter(a => Number(a.faculty_id) === profileId && Number(a.term_id) === termId);
  return { entries: rows, effective: effectiveWindows(rows.map(toWindow)) };
}

/** The coordinator corrects one window, with a reason. The correction is kept as a separate, visible record. */
export async function correctAvailability(store: Store, actor: PublicUser, profileId: number, input: {
  term_id: number; day_name: string; start_time: string; end_time: string; status: 'AVAILABLE' | 'UNAVAILABLE'; reason: string;
}): Promise<Row> {
  if (actor.role !== 'ADMIN') throw forbidden('Only the coordinator corrects availability');
  check(input.reason.trim().length >= 3, 'Give a reason for the correction');
  check(DAYS.includes(input.day_name as (typeof DAYS)[number]), 'Choose a valid day');
  check(toMinutes(input.start_time) < toMinutes(input.end_time), 'Start must be before end');
  try {
    return await store.transaction(async StoreTx => {
      if (!(await StoreTx.get('faculty_profiles', profileId))) throw notFound();
      const row = await StoreTx.insert('faculty_availability', { faculty_id: profileId, term_id: input.term_id, day_name: input.day_name,
        start_time: input.start_time, end_time: input.end_time, status: input.status, source: 'ADMIN_CORRECTED', reason: input.reason.trim() });
      await audit(StoreTx, actor.id, 'AVAILABILITY_CORRECTED', 'faculty_availability', row.id, { faculty_id: profileId, reason: input.reason.trim() });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Workload view ----------
/**
 * Weekly load for one faculty member in one academic year. Duties and non-superseded assignments count;
 * draft assignments are identified so the displayed total is understood as provisional.
 */
export async function workloadView(store: Store, actor: PublicUser, profileId: number, yearId: number) {
  const profile = requireVisible(actor, await store.get('faculty_profiles', profileId));
  const duties = (await store.list('faculty_duties')).filter(d => Number(d.faculty_id) === profileId && Number(d.year_id) === yearId);
  const dutyTypes = new Map((await store.list('duty_types')).map(t => [Number(t.id), t]));
  const rules = (await store.list('workload_rules')).filter(r => Number(r.year_id) === yearId);
  const rule = profile.designation_id == null ? null : rules.find(r => Number(r.designation_id) === Number(profile.designation_id)) ?? null;
  const year = await store.get('academic_years', yearId);
  if (!year) throw new HttpError(422, 'REFERENCE', 'Academic year does not exist');
  const engagements = (await store.list('faculty_engagements')).filter(e => Number(e.faculty_id) === profileId &&
    (e.effective_from == null || d10(e.effective_from)! <= d10(year.end_date)!) &&
    (e.effective_to == null || d10(e.effective_to)! >= d10(year.start_date)!))
    .sort((a, b) => String(b.effective_from ?? '').localeCompare(String(a.effective_from ?? '')));
  const engagement = engagements[0] ?? null;
  const dutyHours = sumWeeklyHours(duties.map(d => ({ weekly_hours: Number(d.weekly_hours) })));
  const termIds = new Set((await store.list('terms')).filter(t => Number(t.year_id) === yearId).map(t => Number(t.id)));
  const assignments = (await store.list('faculty_assignments')).filter(a => Number(a.faculty_id) === profileId &&
    termIds.has(Number(a.term_id)) && a.status !== 'SUPERSEDED');
  const teachingHours = sumWeeklyHours(assignments.map(a => ({ weekly_hours: Number(a.weekly_hours) })));
  const totalHours = sumWeeklyHours([{ weekly_hours: dutyHours }, { weekly_hours: teachingHours }]);
  const result = classifyWeeklyLoad(totalHours, rule ? { max_weekly_hours: rule.max_weekly_hours == null ? null : Number(rule.max_weekly_hours), tolerance_hours: rule.tolerance_hours == null ? null : Number(rule.tolerance_hours) } : null,
    engagement ? { min_weekly_hours: engagement.min_weekly_hours == null ? null : Number(engagement.min_weekly_hours), max_weekly_hours: engagement.max_weekly_hours == null ? null : Number(engagement.max_weekly_hours), max_teaching_days: engagement.max_teaching_days == null ? null : Number(engagement.max_teaching_days) } : null);
  const days = checkTeachingDays([], engagement?.max_teaching_days == null ? null : Number(engagement.max_teaching_days));
  return {
    faculty_id: profileId,
    year_id: yearId,
    duties: duties.map(d => ({ id: Number(d.id), duty: dutyTypes.get(Number(d.duty_type_id))?.name ?? '?', weekly_hours: Number(d.weekly_hours) })),
    duty_hours: dutyHours,
    teaching_hours: teachingHours,
    teaching_assignments: assignments.length,
    weekly_hours_total: totalHours,
    teaching_pending: assignments.some(a => a.status === 'DRAFT')
      ? 'Teaching load includes draft assignments and may change before allocation is finalized.'
      : 'Teaching load reflects non-superseded assignments for terms in this academic year.',
    result,
    teaching_days: days,
    rule_status: rule?.status ?? null,
  };
}

/** Current, non-superseded teaching assignments for the signed-in faculty member. */
export async function myAssignments(store: Store, actor: PublicUser, termId: number) {
  const profile = await getMyProfile(store, actor);
  if (!(await store.get('terms', termId))) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  const [assignments, audiences, offerings, components, lines, sections, batches, semesters] = await Promise.all([
    store.list('faculty_assignments'), store.list('offering_audiences'), store.list('course_offerings'),
    store.list('subject_components'), store.list('curriculum_lines'),
    store.list('sections'), store.list('batches'), store.list('semesters'),
  ]);
  const audienceById = new Map(audiences.map(a => [Number(a.id), a]));
  const offeringById = new Map(offerings.map(o => [Number(o.id), o]));
  const componentById = new Map(components.map(c => [Number(c.id), c]));
  const lineById = new Map(lines.map(l => [Number(l.id), l]));
  const sectionById = new Map(sections.map(s => [Number(s.id), s]));
  const batchById = new Map(batches.map(b => [Number(b.id), b]));
  const semesterById = new Map(semesters.map(s => [Number(s.id), s]));

  return assignments.filter(a => Number(a.faculty_id) === Number(profile.id) &&
    Number(a.term_id) === termId && a.status !== 'SUPERSEDED')
    .map(a => {
      const audience = audienceById.get(Number(a.audience_id));
      const offering = audience && offeringById.get(Number(audience.offering_id));
      const component = offering && componentById.get(Number(offering.component_id));
      const line = component && lineById.get(Number(component.curriculum_line_id));
      const section = audience && sectionById.get(Number(audience.section_id));
      const semester = line && semesterById.get(Number(line.semester_id));
      return {
        assignment_id: Number(a.id),
        status: String(a.status),
        role: String(a.role),
        component: String(component?.component_type ?? ''),
        weekly_hours: Number(a.weekly_hours),
        effective_from: d10(a.effective_from),
        effective_to: d10(a.effective_to),
        course_code: String(line?.course_code ?? ''),
        course_name: String(line?.course_name ?? ''),
        semester_no: semester ? Number(semester.semester_no) : null,
        division: String(section?.section_name ?? ''),
        batch: audience?.batch_id == null ? null : String(batchById.get(Number(audience.batch_id))?.batch_name ?? ''),
      };
    })
    .sort((a, b) => (a.semester_no ?? 0) - (b.semester_no ?? 0) ||
      a.division.localeCompare(b.division) || a.course_code.localeCompare(b.course_code));
}

/** Published sessions for the authenticated faculty member across a bounded date range. */
export async function myPublishedSchedule(store: Store, actor: PublicUser, termId: number, from: string, to: string) {
  await getMyProfile(store, actor);
  const term = await store.get('terms', termId);
  if (!term) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
  if (!validScheduleDate(from) || !validScheduleDate(to) || to < from) throw new HttpError(422, 'DATE_RANGE', 'Provide a valid date range');
  const fromMs = Date.parse(`${from}T00:00:00Z`);
  const toMs = Date.parse(`${to}T00:00:00Z`);
  const dayCount = Math.floor((toMs - fromMs) / 86_400_000) + 1;
  if (dayCount > 7) throw new HttpError(422, 'DATE_RANGE', 'A published schedule request may cover at most seven days');
  const dayNames = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const sessions: Array<Record<string, unknown>> = [];
  const versionIds = new Set<number>();
  const termStart = d10(term.start_date)!;
  const termEnd = d10(term.end_date)!;
  for (let offset = 0; offset < dayCount; offset++) {
    const date = new Date(fromMs + offset * 86_400_000).toISOString().slice(0, 10);
    if (date < termStart || date > termEnd) continue;
    const view = await publishedView(store, actor, termId, date);
    for (const versionId of view.version_ids) versionIds.add(Number(versionId));
    for (const session of view.sessions) {
      if (session.day_name !== dayNames[new Date(`${date}T00:00:00Z`).getUTCDay()]) continue;
      const start = toMinutes(session.start_time);
      const end = toMinutes(session.end_time);
      sessions.push({
        ...session,
        date,
        session_type: session.component === 'LAB' || session.component === 'PROJECT' ? 'PRACTICAL'
          : session.component === 'THEORY' || session.component === 'TUTORIAL' ? 'LECTURE' : 'OTHER',
        duration_minutes: Math.max(0, end - start),
      });
    }
  }
  const versions = await store.list('timetable_versions');
  const selectedVersions = versions.filter(version => versionIds.has(Number(version.id)));
  const editedSessionKeys = new Set<string>();
  for (const version of selectedVersions) {
    const edits = Array.isArray(version.edit_log) ? version.edit_log as Array<{ session_key?: string | null; op?: string }> : [];
    for (const edit of edits) {
      if (edit.session_key && (edit.op === 'ADD' || edit.op === 'MOVE')) editedSessionKeys.add(edit.session_key);
    }
  }
  for (const session of sessions) session.changed = editedSessionKeys.has(String(session.session_key));
  return {
    term_id: termId,
    from,
    to,
    version_ids: [...versionIds],
    updated_at: selectedVersions.map(version => String(version.published_at ?? ''))
      .filter(Boolean).sort().slice(-1)[0] ?? null,
    sessions: sessions.sort((a, b) => String(a.date).localeCompare(String(b.date)) ||
      String(a.start_time).localeCompare(String(b.start_time))),
  };
}

export { serviceStateOn };
