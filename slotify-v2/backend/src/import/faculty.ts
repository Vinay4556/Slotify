/** Faculty sheet matching and row-level validation. */
import { norm } from './mapping.js';

export const FACULTY_FIELDS = ['name', 'short_name', 'staff_code', 'designation_code', 'email'] as const;
export type FacultyField = (typeof FACULTY_FIELDS)[number];
export const REQUIRED_FACULTY_FIELDS: FacultyField[] = ['name', 'staff_code', 'designation_code', 'email'];

const SYNONYMS: Record<FacultyField, string[]> = {
  name: ['name', 'facultyname', 'staffname', 'fullname'],
  short_name: ['shortname', 'short', 'display', 'initials'],
  staff_code: ['staffcode', 'code', 'empcode', 'employeeid', 'staffid'],
  designation_code: ['designation', 'designationcode', 'post', 'rank', 'category'],
  email: ['email', 'collegeemail', 'collegeemailid', 'emailid', 'institutionalemail'],
};

export function suggestFacultyMapping(headers: string[]): { mapping: { columns: Record<string, string> }; unrecognized: string[]; missingRequired: FacultyField[] } {
  const columns: Record<string, string> = {};
  const taken = new Set<FacultyField>();
  headers.forEach((h, i) => {
    const key = norm(h);
    if (!key) return;
    for (const field of FACULTY_FIELDS) {
      if (taken.has(field)) continue;
      if (SYNONYMS[field].includes(key)) { columns[String(i)] = field; taken.add(field); return; }
    }
  });
  return {
    mapping: { columns },
    unrecognized: headers.filter((h, i) => h.trim() && !columns[String(i)]),
    missingRequired: REQUIRED_FACULTY_FIELDS.filter(f => !taken.has(f)),
  };
}

export function validateFacultyMapping(mapping: { columns: Record<string, string> }, headers: string[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [idx, field] of Object.entries(mapping.columns)) {
    if (Number(idx) < 0 || Number(idx) >= headers.length) problems.push(`Column ${idx} does not exist`);
    if (!(FACULTY_FIELDS as readonly string[]).includes(field)) problems.push(`Unknown field ${field}`);
    if (seen.has(field)) problems.push(`Two columns are matched to ${field}`);
    seen.add(field);
  }
  for (const f of REQUIRED_FACULTY_FIELDS) if (!seen.has(f)) problems.push(`Required field ${f} is not matched to a column`);
  return problems;
}

export interface FacultyValues {
  name: string; short_name: string | null; staff_code: string; designation_id: number; email: string;
}

export interface FacultyLookup {
  deptId: number;
  profiles: Array<{
    id: number; version: number; dept_id: number; name: string; short_name: string | null;
    staff_code: string | null; designation_id: number | null; email: string | null; user_id: number | null;
  }>;
  designations: Array<{ id: number; code: string; name: string; is_active: boolean }>;
  users: Array<{ id: number; username: string; role: string; department_id: number | null }>;
}

export interface FacultyPreview {
  new: Array<{ row: number; name: string; values: FacultyValues }>;
  changed: Array<{ row: number; name: string; values: FacultyValues; existing_id: number; existing_version: number; changes: Array<{ field: string; from: unknown; to: unknown }> }>;
  same: Array<{ row: number; name: string; existing_id: number }>;
  problems: Array<{ row: number; name: string | null; message: string }>;
  not_in_file: Array<{ id: number; name: string }>;
  counts: { new: number; changed: number; same: number; problems: number };
}

export function buildFacultyPreview(dataRows: string[][], mapping: { columns: Record<string, string> }, lookup: FacultyLookup): FacultyPreview {
  const colOf = (field: FacultyField) => Object.entries(mapping.columns).find(([, f]) => f === field)?.[0];
  const get = (r: string[], field: FacultyField) => { const c = colOf(field); return c == null ? '' : (r[Number(c)] ?? '').trim(); };
  const out: FacultyPreview = { new: [], changed: [], same: [], problems: [], not_in_file: [],
    counts: { new: 0, changed: 0, same: 0, problems: 0 } };
  const seenCodes = new Map<string, number>();
  const seenEmails = new Map<string, number>();
  const matched = new Set<number>();

  dataRows.forEach((r, i) => {
    const row = i + 2;
    const name = get(r, 'name');
    if (!name) { out.problems.push({ row, name: null, message: 'Name is empty' }); return; }
    const code = get(r, 'staff_code');
    if (!code) { out.problems.push({ row, name, message: 'Staff code is empty' }); return; }
    if (name.length > 120) { out.problems.push({ row, name, message: 'Name must be 120 characters or fewer' }); return; }
    if (code.length > 40) { out.problems.push({ row, name, message: 'Staff code must be 40 characters or fewer' }); return; }
    const shortName = get(r, 'short_name') || null;
    if (shortName && shortName.length > 60) { out.problems.push({ row, name, message: 'Short name must be 60 characters or fewer' }); return; }
    const email = get(r, 'email').toLowerCase();
    if (!emailPattern.test(email)) {
      out.problems.push({ row, name, message: 'College email must be a valid address ending in @kletech.ac.in' });
      return;
    }
    const codeKey = code.toUpperCase();
    if (seenCodes.has(codeKey)) {
      out.problems.push({ row, name, message: `Staff code ${code} is listed twice (also on row ${seenCodes.get(codeKey)})` });
      return;
    }
    if (seenEmails.has(email)) {
      out.problems.push({ row, name, message: `Email ${email} is listed twice (also on row ${seenEmails.get(email)})` });
      return;
    }
    const desText = get(r, 'designation_code');
    if (!desText) { out.problems.push({ row, name, message: 'Designation is empty' }); return; }
    const designation = lookup.designations.find(x => norm(x.code) === norm(desText) || norm(x.name) === norm(desText));
    if (!designation || !designation.is_active) {
      out.problems.push({ row, name, message: `Designation "${desText}" is not set up; add it first` });
      return;
    }
    seenCodes.set(codeKey, row);
    seenEmails.set(email, row);
    const values: FacultyValues = { name, short_name: shortName, staff_code: code, designation_id: designation.id, email };

    const byEmail = lookup.profiles.find(p => p.email?.toLowerCase() === email);
    const byCode = lookup.profiles.find(p => p.staff_code?.toUpperCase() === codeKey);
    if (byEmail && byCode && byEmail.id !== byCode.id) {
      out.problems.push({ row, name, message: 'Email and staff code belong to different faculty profiles' });
      return;
    }
    const existing = byEmail ?? byCode ?? lookup.profiles.find(p => p.dept_id === lookup.deptId &&
      norm(p.name) === norm(name) && !matched.has(p.id));
    if (existing && existing.dept_id !== lookup.deptId) {
      out.problems.push({ row, name, message: 'Staff code or email is already used by another department' });
      return;
    }
    const linkedUser = existing?.user_id == null ? undefined : lookup.users.find(u => u.id === existing.user_id);
    if (existing?.user_id != null && (!linkedUser || linkedUser.role !== 'FACULTY' || linkedUser.department_id !== existing.dept_id)) {
      out.problems.push({ row, name, message: 'The existing faculty profile has an invalid linked login; resolve it before importing' });
      return;
    }
    const emailUser = lookup.users.find(u => u.username.toLowerCase() === email);
    if (emailUser && (emailUser.role !== 'FACULTY' || emailUser.department_id !== lookup.deptId ||
      (existing?.user_id != null && emailUser.id !== existing.user_id))) {
      out.problems.push({ row, name, message: 'This email is already used by another login account' });
      return;
    }
    if (emailUser && lookup.profiles.some(p => p.user_id === emailUser.id && p.id !== existing?.id)) {
      out.problems.push({ row, name, message: 'This login is already linked to another faculty profile' });
      return;
    }
    if (!existing) { out.new.push({ row, name, values }); return; }
    matched.add(existing.id);
    const changes: Array<{ field: string; from: unknown; to: unknown }> = [];
    for (const f of ['name', 'short_name', 'staff_code', 'designation_id', 'email'] as const) {
      const a = JSON.stringify((existing as unknown as Record<string, unknown>)[f] ?? null);
      const b = JSON.stringify(values[f] ?? null);
      if (a !== b) changes.push({ field: f, from: (existing as unknown as Record<string, unknown>)[f] ?? null, to: values[f] ?? null });
    }
    if (!existing.user_id) changes.push({ field: 'login', from: null, to: email });
    else if (linkedUser?.username.toLowerCase() !== email) changes.push({ field: 'login', from: linkedUser?.username ?? null, to: email });
    if (changes.length === 0) out.same.push({ row, name, existing_id: existing.id });
    else out.changed.push({ row, name, values, existing_id: existing.id, existing_version: existing.version, changes });
  });

  out.not_in_file = lookup.profiles.filter(p => p.dept_id === lookup.deptId && !matched.has(p.id)).map(p => ({ id: p.id, name: p.name }));
  out.counts = { new: out.new.length, changed: out.changed.length, same: out.same.length, problems: out.problems.length };
  return out;
}

const emailPattern = /^(?=.{1,254}$)(?=.{1,64}@)[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@kletech\.ac\.in$/i;
