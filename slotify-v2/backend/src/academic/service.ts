import { Store, Row } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError } from '../http/errors.js';
import { toHttp } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { configureTermSemesters } from './structure.js';
import { semesterMatchesParity, TermParity } from './semesterMapping.js';

const isoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const check = (ok: boolean, msg: string) => { if (!ok) throw new HttpError(422, 'VALIDATION', msg); };

// ---------- Departments ----------
export async function listDepartments(store: Store, actor: PublicUser): Promise<Row[]> {
  const all = await store.list('departments');
  const visible = DEPARTMENT_SCOPED_ROLES.includes(actor.role)
    ? all.filter(d => Number(d.id) === actor.department_id) : all;
  return visible.sort((a, b) => String(a.code).localeCompare(String(b.code)));
}

export async function createDepartment(store: Store, actor: PublicUser, input: { code: string; name: string }): Promise<Row> {
  check(/^[A-Z0-9]{2,20}$/.test(input.code.trim().toUpperCase()), 'Department code: 2 to 20 letters or digits');
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.insert('departments', { code: input.code.trim().toUpperCase(), name: input.name.trim(), is_active: true });
      await audit(StoreTx, actor.id, 'DEPARTMENT_CREATED', 'departments', row.id, { code: row.code });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

/** Departments are deactivated, never deleted, so history stays readable. */
export async function updateDepartment(store: Store, actor: PublicUser, id: number,
  patch: { code?: string; name?: string; is_active?: boolean }): Promise<Row> {
  const code = patch.code?.trim().toUpperCase();
  if (code !== undefined) check(/^[A-Z0-9]{2,20}$/.test(code), 'Department code: 2 to 20 letters or digits');
  try {
    return await store.transaction(async StoreTx => {
      if (code !== undefined && (await StoreTx.list('departments')).some(dept => Number(dept.id) !== id && dept.code === code)) {
        throw new HttpError(409, 'DUPLICATE', `Department code ${code} already exists`);
      }
      const row = await StoreTx.update('departments', id, {
        ...(code !== undefined ? { code } : {}),
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(patch.is_active !== undefined ? { is_active: patch.is_active } : {}),
      });
      await audit(StoreTx, actor.id, 'DEPARTMENT_UPDATED', 'departments', id, patch as Record<string, unknown>);
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Academic years ----------
export async function listYears(store: Store): Promise<Row[]> {
  return (await store.list('academic_years')).map(year => ({ ...year, is_active: year.is_active !== false }));
}

export async function createYear(store: Store, actor: PublicUser, input: { label: string; start_date: string; end_date: string }): Promise<Row> {
  const label = input.label.trim();
  check(/^\d{4}-\d{2}$/.test(label) || /^\d{4}-\d{4}$/.test(label), 'Year label looks like 2026-27');
  check(isoDate(input.start_date) && isoDate(input.end_date), 'Dates must be YYYY-MM-DD');
  check(input.end_date >= input.start_date, 'End date cannot be before start date');
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.insert('academic_years', { ...input, label });
      await audit(StoreTx, actor.id, 'YEAR_CREATED', 'academic_years', row.id, { label });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function updateYear(store: Store, actor: PublicUser, id: number, patch: {
  label?: string; start_date?: string; end_date?: string; is_active?: boolean;
}): Promise<Row> {
  const current = await store.get('academic_years', id);
  if (!current) throw new HttpError(404, 'NOT_FOUND', 'Academic year not found');
  const label = patch.label?.trim() ?? String(current.label);
  const start = patch.start_date ?? String(current.start_date);
  const end = patch.end_date ?? String(current.end_date);
  check(/^\d{4}-\d{2}$/.test(label) || /^\d{4}-\d{4}$/.test(label), 'Year label looks like 2026-27');
  check(isoDate(start) && isoDate(end), 'Dates must be YYYY-MM-DD');
  check(end >= start, 'End date cannot be before start date');
  try {
    return await store.transaction(async StoreTx => {
      const duplicate = (await StoreTx.list('academic_years')).find(year => Number(year.id) !== id && year.label === label);
      if (duplicate) throw new HttpError(409, 'DUPLICATE', `Academic year ${label} already exists`);
      const terms = (await StoreTx.list('terms')).filter(term => Number(term.year_id) === id);
      const outside = terms.find(term => String(term.start_date) < start || String(term.end_date) > end);
      if (outside) throw new HttpError(409, 'IN_USE', `Term ${outside.parity} (${outside.start_date} to ${outside.end_date}) must fit inside the academic year`);
      const row = await StoreTx.update('academic_years', id, { ...patch, label, start_date: start, end_date: end });
      await audit(StoreTx, actor.id, 'YEAR_UPDATED', 'academic_years', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Terms ----------
export async function listTerms(store: Store): Promise<Row[]> {
  const years = new Map((await store.list('academic_years')).map(year => [Number(year.id), year]));
  return (await store.list('terms')).map(term => ({
    ...term, is_active: term.is_active !== false && years.get(Number(term.year_id))?.is_active !== false,
  }));
}

export async function createTerm(store: Store, actor: PublicUser, input: {
  year_id: number; parity: 'ODD' | 'EVEN'; start_date: string; end_date: string;
}): Promise<Row> {
  check(isoDate(input.start_date) && isoDate(input.end_date), 'Dates must be YYYY-MM-DD');
  check(input.end_date >= input.start_date, 'End date cannot be before start date');
  try {
    const term = await store.transaction(async StoreTx => {
      const year = await StoreTx.get('academic_years', input.year_id);
      if (!year) throw new HttpError(422, 'REFERENCE', 'Academic year does not exist');
      check(input.start_date >= String(year.start_date).slice(0, 10) && input.end_date <= String(year.end_date).slice(0, 10),
        'A term must fall inside its academic year');
      const dup = (await StoreTx.list('terms')).find(t => Number(t.year_id) === input.year_id && t.parity === input.parity);
      if (dup) throw new HttpError(409, 'DUPLICATE', `${input.parity} term already exists for this year`);
      const row = await StoreTx.insert('terms', input);
      await audit(StoreTx, actor.id, 'TERM_CREATED', 'terms', row.id, { year_id: input.year_id, parity: input.parity });
      return row;
    });
    await configureTermSemesters(store, actor, Number(term.id));
    return term;
  } catch (e) { throw toHttp(e); }
}

export async function updateTerm(store: Store, actor: PublicUser, id: number, patch: {
  year_id?: number; parity?: 'ODD' | 'EVEN'; start_date?: string; end_date?: string; is_active?: boolean;
}): Promise<Row> {
  const current = await store.get('terms', id);
  if (!current) throw new HttpError(404, 'NOT_FOUND', 'Term not found');
  const yearId = patch.year_id ?? Number(current.year_id);
  const parity = patch.parity ?? current.parity;
  const start = patch.start_date ?? String(current.start_date);
  const end = patch.end_date ?? String(current.end_date);
  check(isoDate(start) && isoDate(end), 'Dates must be YYYY-MM-DD');
  check(end >= start, 'End date cannot be before start date');
  try {
    return await store.transaction(async StoreTx => {
      const year = await StoreTx.get('academic_years', yearId);
      if (!year) throw new HttpError(422, 'REFERENCE', 'Academic year does not exist');
      if (patch.is_active === true && !year.is_active) throw new HttpError(422, 'INACTIVE', 'Activate the academic year before activating this term');
      check(start >= String(year.start_date).slice(0, 10) && end <= String(year.end_date).slice(0, 10),
        'A term must fall inside its academic year');
      const duplicate = (await StoreTx.list('terms')).find(term => Number(term.id) !== id &&
        Number(term.year_id) === yearId && term.parity === parity);
      if (duplicate) throw new HttpError(409, 'DUPLICATE', `${parity} term already exists for this year`);
      const links = (await StoreTx.list('term_program_semesters')).filter(link => Number(link.term_id) === id && link.is_active);
      for (const link of links) {
        const semester = await StoreTx.get('semesters', Number(link.semester_id));
        if (semester && !semesterMatchesParity(Number(semester.semester_no), parity as TermParity)) {
          throw new HttpError(409, 'IN_USE', `Semester ${semester.semester_no} is linked to this term and does not match ${parity} parity`);
        }
      }
      const row = await StoreTx.update('terms', id, { ...patch, year_id: yearId, parity, start_date: start, end_date: end });
      await audit(StoreTx, actor.id, 'TERM_UPDATED', 'terms', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}
