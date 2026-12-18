import { Store, Row, StoreTx } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, notFound, forbidden } from '../http/errors.js';
import { toHttp } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { toMinutes, hhmm, DepartmentTimePolicy, departmentPolicyProblems, generateDepartmentSlots, normalizePolicy, saturdayCutoff, dayEndFor,
  blockedWindowsFor, MORNING_BREAK_MINUTES, LUNCH_MINUTES } from './timePolicy.js';
import { parityForSemester, semesterMatchesParity, semestersForParity, TermParity } from './semesterMapping.js';
import { referenceLabels } from '../store/references.js';

const check = (ok: boolean, msg: string) => { if (!ok) throw new HttpError(422, 'VALIDATION', msg); };
/** The data model's ceiling for semester numbers. A programme may set a lower limit of its own. */
export const MAX_SEMESTER_NO = 12;
export const CURRENT_SEMESTER_NUMBERS = [3, 4, 5, 6, 7, 8] as const;
export const isCurrentSemesterNumber = (value: number | string | null | undefined): boolean => {
  const n = Number(value);
  return Number.isInteger(n) && CURRENT_SEMESTER_NUMBERS.includes(n as (typeof CURRENT_SEMESTER_NUMBERS)[number]);
};
export { TERM_SEMESTER_MAPPING, semestersForParity } from './semesterMapping.js';

export async function assertTermSemester(store: Store | StoreTx, termId: number, semesterId: number, requireActiveLink = true) {
  const term = await store.get('terms', termId);
  const semester = await store.get('semesters', semesterId);
  if (!term || !semester) throw new HttpError(422, 'REFERENCE', 'Term or semester does not exist');
  const year = await store.get('academic_years', Number(term.year_id));
  if (term.is_active === false || year?.is_active === false) throw new HttpError(422, 'INACTIVE', 'The selected term or academic year is inactive');
  const scheme = await store.get('curriculum_schemes', Number(semester.scheme_id));
  const program = scheme && await store.get('programs', Number(scheme.program_id));
  if (semester.is_active === false || scheme?.is_active === false || program?.is_active === false) {
    throw new HttpError(422, 'INACTIVE', 'The selected programme, scheme or semester is inactive');
  }
  if (!semesterMatchesParity(Number(semester.semester_no), term.parity as TermParity)) {
    throw new HttpError(422, 'PARITY_MISMATCH', `Semester ${semester.semester_no} is not included in ${term.parity} terms`);
  }
  const link = (await store.list('term_program_semesters'))
    .find(row => Number(row.term_id) === termId && Number(row.semester_id) === semesterId);
  if (!link) throw new HttpError(422, 'NOT_IN_TERM', 'This semester is not part of the selected term');
  if (requireActiveLink && !link.is_active) throw new HttpError(422, 'LINK_INACTIVE', 'This semester is switched off for the term');
  return { term, semester, link };
}

export async function assertActiveTerm(store: Store | StoreTx, termId: number) {
  const term = await store.get('terms', termId);
  if (!term) throw notFound();
  const year = await store.get('academic_years', Number(term.year_id));
  if (term.is_active === false || year?.is_active === false) {
    throw new HttpError(409, 'INACTIVE', `Term ${term.parity} or its academic year is inactive`);
  }
  return term;
}

/**
 * Hooks that refuse to rebuild time slots while something uses them. Later phases (sessions, Phase 10)
 * register a guard here; a guard returns a message when rebuilding would break that use.
 */
const slotUsageGuards: Array<(termId: number) => Promise<string | null>> = [];
export function registerSlotUsageGuard(guard: (termId: number) => Promise<string | null>): () => void {
  slotUsageGuards.push(guard);
  return () => { const i = slotUsageGuards.indexOf(guard); if (i >= 0) slotUsageGuards.splice(i, 1); };
}
const isoDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const scoped = (u: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(u.role);

/** Department a semester belongs to: semester -> scheme -> programme -> department. */
export function deptOfSemester(all: { schemes: Row[]; programs: Row[] }, semesterSchemeId: number): number | null {
  const scheme = all.schemes.find(s => Number(s.id) === semesterSchemeId);
  const program = scheme && all.programs.find(p => Number(p.id) === Number(scheme.program_id));
  return program ? Number(program.dept_id) : null;
}

/** Scoped users may act only inside their own department; others get "not found" (Amendment 13 R3). */
export function assertDept(actor: PublicUser, deptId: number | null) {
  if (!scoped(actor)) return;
  if (deptId == null || deptId !== actor.department_id) throw notFound();
}

async function snapshot(store: Store) {
  return {
    programs: await store.list('programs'),
    schemes: await store.list('curriculum_schemes'),
    semesters: await store.list('semesters'),
    links: await store.list('term_program_semesters'),
    sections: await store.list('sections'),
  };
}

// ---------- Programmes ----------
export async function listPrograms(store: Store, actor: PublicUser): Promise<Row[]> {
  const departments = new Map((await store.list('departments')).map(dept => [Number(dept.id), dept]));
  return (await store.list('programs')).map((program): Row => ({ ...program,
    is_active: program.is_active !== false && departments.get(Number(program.dept_id))?.is_active !== false }))
    .filter(p => !scoped(actor) || Number(p.dept_id) === actor.department_id)
    .sort((a, b) => String(a.program_code).localeCompare(String(b.program_code)));
}

export async function createProgram(store: Store, actor: PublicUser, input: {
  dept_id: number; program_code: string; program_name: string; degree_label?: string | null; course_level?: string | null; max_semesters?: number | null;
}): Promise<Row> {
  assertDept(actor, input.dept_id);
  check(/^[A-Za-z0-9._-]{1,30}$/.test(input.program_code.trim()), 'Programme code: letters, digits, dot, dash or underscore');
  check(input.max_semesters == null || (Number.isInteger(input.max_semesters) && input.max_semesters >= 1 && input.max_semesters <= MAX_SEMESTER_NO),
    `Largest semester must be a whole number from 1 to ${MAX_SEMESTER_NO}`);
  try {
    return await store.transaction(async StoreTx => {
      const dept = await StoreTx.get('departments', input.dept_id);
      if (!dept) throw new HttpError(422, 'REFERENCE', 'Department does not exist');
      if (!dept.is_active) throw new HttpError(422, 'INACTIVE', 'That department is inactive');
      const code = input.program_code.trim().toUpperCase();
      if ((await StoreTx.list('programs')).some(p => Number(p.dept_id) === input.dept_id && p.program_code === code)) {
        throw new HttpError(409, 'DUPLICATE', `Programme ${code} already exists in this department`);
      }
      const row = await StoreTx.insert('programs', { ...input, program_code: code, program_name: input.program_name.trim(), is_active: true });
      await audit(StoreTx, actor.id, 'PROGRAM_CREATED', 'programs', row.id, { program_code: code });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function updateProgram(store: Store, actor: PublicUser, id: number, patch: {
  dept_id?: number; program_code?: string; program_name?: string; degree_label?: string | null; course_level?: string | null;
  is_active?: boolean; max_semesters?: number | null;
}): Promise<Row> {
  const current = await store.get('programs', id);
  if (!current) throw notFound();
  assertDept(actor, Number(current.dept_id));
  const deptId = patch.dept_id ?? Number(current.dept_id);
  const code = patch.program_code?.trim().toUpperCase() ?? String(current.program_code);
  check(/^[A-Z0-9._-]{1,30}$/.test(code), 'Programme code: letters, digits, dot, dash or underscore');
  assertDept(actor, deptId);
  check(patch.max_semesters == null || (Number.isInteger(patch.max_semesters) && patch.max_semesters >= 1 && patch.max_semesters <= MAX_SEMESTER_NO),
    `Largest semester must be a whole number from 1 to ${MAX_SEMESTER_NO}`);
  try {
    return await store.transaction(async StoreTx => {
      const dept = await StoreTx.get('departments', deptId);
      if (!dept) throw new HttpError(422, 'REFERENCE', 'Department does not exist');
      if ((patch.dept_id !== undefined || patch.is_active === true) && !dept.is_active) {
        throw new HttpError(422, 'INACTIVE', 'That department is inactive');
      }
      if ((await StoreTx.list('programs')).some(program => Number(program.id) !== id &&
        Number(program.dept_id) === deptId && String(program.program_code).toUpperCase() === code)) {
        throw new HttpError(409, 'DUPLICATE', `Programme ${code} already exists in this department`);
      }
      if (patch.max_semesters != null) {
        const schemeIds = (await StoreTx.list('curriculum_schemes')).filter(sc => Number(sc.program_id) === id).map(sc => Number(sc.id));
        const highest = Math.max(0, ...(await StoreTx.list('semesters')).filter(se => schemeIds.includes(Number(se.scheme_id))).map(se => Number(se.semester_no)));
        if (highest > patch.max_semesters) {
          throw new HttpError(409, 'IN_USE', `Semester ${highest} already exists for this programme; the limit cannot be below it`);
        }
      }
      const row = await StoreTx.update('programs', id, { ...patch, dept_id: deptId, program_code: code });
      await audit(StoreTx, actor.id, 'PROGRAM_UPDATED', 'programs', id, { ...patch, dept_id: deptId, program_code: code });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Curriculum schemes and semesters ----------
export async function listSchemes(store: Store, actor: PublicUser): Promise<Row[]> {
  const all = await snapshot(store);
  return all.schemes.map((scheme): Row => {
    const program = all.programs.find(p => Number(p.id) === Number(scheme.program_id));
    return { ...scheme, is_active: scheme.is_active !== false && program?.is_active !== false };
  }).filter(s => {
    const p = all.programs.find(x => Number(x.id) === Number(s.program_id));
    return !scoped(actor) || (p && Number(p.dept_id) === actor.department_id);
  });
}

export async function createScheme(store: Store, actor: PublicUser, input: {
  program_id: number; scheme_code: string; effective_from: string; effective_to?: string | null; notation?: 'CREDIT_UNITS' | 'HOURS' | null;
}): Promise<Row> {
  check(isoDate(input.effective_from) && (!input.effective_to || isoDate(input.effective_to)), 'Dates must be YYYY-MM-DD');
  check(!input.effective_to || input.effective_to >= input.effective_from, 'End date cannot be before start date');
  try {
    return await store.transaction(async StoreTx => {
      const program = await StoreTx.get('programs', input.program_id);
      if (!program) throw new HttpError(422, 'REFERENCE', 'Programme does not exist');
      assertDept(actor, Number(program.dept_id));
      const to = input.effective_to ?? null;
      const code = input.scheme_code.trim();
      const mine = (await StoreTx.list('curriculum_schemes')).filter(s => Number(s.program_id) === input.program_id);
      if (mine.some(s => s.scheme_code === code)) throw new HttpError(409, 'DUPLICATE', `Scheme ${code} already exists for this programme`);
      const overlap = mine.find(s => (!s.effective_to || s.effective_to >= input.effective_from) && (!to || s.effective_from <= to));
      if (overlap) throw new HttpError(409, 'PERIOD_OVERLAP', `Scheme ${overlap.scheme_code} overlaps these dates for this programme`);
      const row = await StoreTx.insert('curriculum_schemes', { ...input, scheme_code: code, effective_to: to, notation: input.notation ?? null });
      await audit(StoreTx, actor.id, 'SCHEME_CREATED', 'curriculum_schemes', row.id, { scheme_code: row.scheme_code });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function updateScheme(store: Store, actor: PublicUser, id: number, patch: {
  program_id?: number; scheme_code?: string; effective_from?: string; effective_to?: string | null;
  is_active?: boolean; notation?: 'CREDIT_UNITS' | 'HOURS' | null;
}): Promise<Row> {
  const current = await store.get('curriculum_schemes', id);
  if (!current) throw notFound();
  const program = await store.get('programs', Number(current.program_id));
  assertDept(actor, Number(program?.dept_id));
  const programId = patch.program_id ?? Number(current.program_id);
  const targetProgram = await store.get('programs', programId);
  if (!targetProgram) throw new HttpError(422, 'REFERENCE', 'Programme does not exist');
  assertDept(actor, Number(targetProgram.dept_id));
  const code = patch.scheme_code?.trim() ?? String(current.scheme_code);
  const from = patch.effective_from ?? String(current.effective_from);
  const to = patch.effective_to !== undefined ? patch.effective_to : (current.effective_to ? String(current.effective_to) : null);
  check(isoDate(from) && (!to || isoDate(to)), 'Dates must be YYYY-MM-DD');
  check(!to || to >= from, 'End date cannot be before start date');
  try {
    return await store.transaction(async StoreTx => {
      if ((patch.program_id !== undefined || patch.is_active === true) && !targetProgram.is_active) {
        throw new HttpError(422, 'INACTIVE', 'That programme is inactive');
      }
      const others = (await StoreTx.list('curriculum_schemes')).filter(sc => Number(sc.program_id) === programId && Number(sc.id) !== id);
      if (others.some(sc => String(sc.scheme_code).toUpperCase() === code.toUpperCase())) {
        throw new HttpError(409, 'DUPLICATE', `Scheme ${code} already exists for this programme`);
      }
      const overlap = others.find(sc => (!sc.effective_to || String(sc.effective_to) >= from) && (!to || String(sc.effective_from) <= to));
      if (overlap) throw new HttpError(409, 'PERIOD_OVERLAP', `Scheme ${overlap.scheme_code} overlaps these dates for this programme`);
      const row = await StoreTx.update('curriculum_schemes', id, { ...patch, program_id: programId, scheme_code: code, effective_from: from, effective_to: to });
      await audit(StoreTx, actor.id, 'SCHEME_UPDATED', 'curriculum_schemes', id, { ...patch, program_id: programId, scheme_code: code });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function listSemesters(store: Store, actor: PublicUser): Promise<Row[]> {
  const all = await snapshot(store);
  return all.semesters.map((semester): Row => {
    const scheme = all.schemes.find(row => Number(row.id) === Number(semester.scheme_id));
    const program = scheme && all.programs.find(row => Number(row.id) === Number(scheme.program_id));
    return { ...semester, is_active: semester.is_active !== false && scheme?.is_active !== false && program?.is_active !== false };
  })
    .filter(s => isCurrentSemesterNumber(s.semester_no))
    .filter(s => !scoped(actor) || deptOfSemester(all, Number(s.scheme_id)) === actor.department_id)
    .sort((a, b) => Number(a.semester_no) - Number(b.semester_no));
}

export async function updateSemester(store: Store, actor: PublicUser, id: number, patch: {
  scheme_id?: number; semester_no?: number; parity?: 'ODD' | 'EVEN' | null; is_active?: boolean;
}): Promise<Row> {
  const current = await store.get('semesters', id);
  if (!current) throw notFound();
  const all = await snapshot(store);
  assertDept(actor, deptOfSemester(all, Number(current.scheme_id)));
  const schemeId = patch.scheme_id ?? Number(current.scheme_id);
  const semesterNo = patch.semester_no ?? Number(current.semester_no);
  check(isCurrentSemesterNumber(semesterNo), `Semester number must be one of ${CURRENT_SEMESTER_NUMBERS.join(', ')}`);
  const expectedParity = parityForSemester(semesterNo);
  if (patch.parity != null && patch.parity !== expectedParity) {
    throw new HttpError(422, 'PARITY_MISMATCH', `Semester ${semesterNo} belongs to ${expectedParity} terms`);
  }
  const scheme = await store.get('curriculum_schemes', schemeId);
  if (!scheme) throw new HttpError(422, 'REFERENCE', 'Curriculum scheme does not exist');
  const program = await store.get('programs', Number(scheme.program_id));
  assertDept(actor, Number(program?.dept_id));
  if ((patch.scheme_id !== undefined || patch.is_active === true) && (!scheme.is_active || !program?.is_active)) {
    throw new HttpError(422, 'INACTIVE', 'Activate the programme and curriculum scheme before using this semester');
  }
  try {
    return await store.transaction(async StoreTx => {
      if (program?.max_semesters != null && semesterNo > Number(program.max_semesters)) {
        throw new HttpError(422, 'SEMESTER_ABOVE_LIMIT', `This programme runs up to semester ${program.max_semesters}`);
      }
      if ((await StoreTx.list('semesters')).some(semester => Number(semester.id) !== id &&
        Number(semester.scheme_id) === schemeId && Number(semester.semester_no) === semesterNo)) {
        throw new HttpError(409, 'DUPLICATE', `Semester ${semesterNo} already exists in this scheme`);
      }
      for (const link of (await StoreTx.list('term_program_semesters')).filter(item => Number(item.semester_id) === id && item.is_active)) {
        const term = await StoreTx.get('terms', Number(link.term_id));
        if (term && (!semesterMatchesParity(semesterNo, term.parity as TermParity) ||
          (patch.parity != null && patch.parity !== term.parity))) {
          throw new HttpError(409, 'IN_USE', `Semester ${semesterNo} is linked to a ${term.parity} term`);
        }
      }
      const row = await StoreTx.update('semesters', id, { ...patch, scheme_id: schemeId, semester_no: semesterNo });
      await audit(StoreTx, actor.id, 'SEMESTER_UPDATED', 'semesters', id, { ...patch, scheme_id: schemeId, semester_no: semesterNo });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function createSemester(store: Store, actor: PublicUser, input: {
  scheme_id: number; semester_no: number; parity?: 'ODD' | 'EVEN' | null;
}): Promise<Row> {
  check(Number.isInteger(input.semester_no) && isCurrentSemesterNumber(input.semester_no),
    `Semester number must be one of ${CURRENT_SEMESTER_NUMBERS.join(', ')}`);
  const expectedParity = parityForSemester(input.semester_no);
  if (input.parity != null && input.parity !== expectedParity) {
    throw new HttpError(422, 'PARITY_MISMATCH', `Semester ${input.semester_no} belongs to ${expectedParity} terms`);
  }
  try {
    return await store.transaction(async StoreTx => {
      const scheme = await StoreTx.get('curriculum_schemes', input.scheme_id);
      if (!scheme) throw new HttpError(422, 'REFERENCE', 'Curriculum scheme does not exist');
      const program = await StoreTx.get('programs', Number(scheme.program_id));
      assertDept(actor, Number(program?.dept_id));
      if (program?.max_semesters != null && input.semester_no > Number(program.max_semesters)) {
        throw new HttpError(422, 'SEMESTER_ABOVE_LIMIT', `This programme runs up to semester ${program.max_semesters}`);
      }
      if ((await StoreTx.list('semesters')).some(s => Number(s.scheme_id) === input.scheme_id && Number(s.semester_no) === input.semester_no)) {
        throw new HttpError(409, 'DUPLICATE', `Semester ${input.semester_no} already exists in this scheme`);
      }
      const row = await StoreTx.insert('semesters', { ...input, parity: input.parity ?? null });
      await audit(StoreTx, actor.id, 'SEMESTER_CREATED', 'semesters', row.id, { semester_no: input.semester_no });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Semesters in a term ----------
export async function listTermSemesters(store: Store, actor: PublicUser, termId?: number): Promise<Row[]> {
  const all = await snapshot(store);
  const supportedSemIds = new Set(all.semesters
    .filter(s => isCurrentSemesterNumber(s.semester_no))
    .map(s => Number(s.id)));
  const years = new Map((await store.list('academic_years')).map(year => [Number(year.id), year]));
  const termById = new Map((await store.list('terms')).map(term => [Number(term.id), term]));
  return all.links.filter(l => supportedSemIds.has(Number(l.semester_id)) &&
    (() => {
      const term = termById.get(Number(l.term_id));
      const semester = all.semesters.find(s => Number(s.id) === Number(l.semester_id));
      return !!term && !!semester && semesterMatchesParity(Number(semester.semester_no), term.parity as TermParity);
    })() &&
    (termId == null || Number(l.term_id) === termId) &&
    (!scoped(actor) || deptOfSemester(all, Number(all.semesters.find(s => Number(s.id) === Number(l.semester_id))?.scheme_id)) === actor.department_id))
    .map((link): Row => {
      const term = termById.get(Number(link.term_id));
      const year = term && years.get(Number(term.year_id));
      const semester = all.semesters.find(row => Number(row.id) === Number(link.semester_id));
      const scheme = semester && all.schemes.find(row => Number(row.id) === Number(semester.scheme_id));
      const program = scheme && all.programs.find(row => Number(row.id) === Number(scheme.program_id));
      return { ...link, is_active: link.is_active !== false && term?.is_active !== false && year?.is_active !== false &&
        semester?.is_active !== false && scheme?.is_active !== false && program?.is_active !== false };
    });
}

/** Automatically links every active, effective curriculum semester allowed by a term's parity. */
export async function configureTermSemesters(store: Store, actor: PublicUser, termId: number): Promise<Row[]> {
  return store.transaction(async StoreTx => {
    const term = await StoreTx.get('terms', termId);
    if (!term) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
    const year = await StoreTx.get('academic_years', Number(term.year_id));
    if (term.is_active === false || year?.is_active === false) throw new HttpError(422, 'INACTIVE', 'The selected term or academic year is inactive');
    const semesterNos = semestersForParity(term.parity as TermParity);
    const schemes = await StoreTx.list('curriculum_schemes');
    const programs = await StoreTx.list('programs');
    const semesters = await StoreTx.list('semesters');
    const candidates = semesters.filter(semester => semester.is_active !== false &&
      semesterNos.includes(Number(semester.semester_no)) &&
      semesterMatchesParity(Number(semester.semester_no), term.parity as TermParity));
    const configured: Row[] = [];
    const deptIds = new Set<number>();
    for (const semester of candidates) {
      const scheme = schemes.find(row => Number(row.id) === Number(semester.scheme_id));
      const program = scheme && programs.find(row => Number(row.id) === Number(scheme.program_id));
      if (!scheme || !program || scheme.is_active === false || program.is_active === false) continue;
      const termStart = String(term.start_date).slice(0, 10), termEnd = String(term.end_date).slice(0, 10);
      if (String(scheme.effective_from).slice(0, 10) > termEnd ||
        (scheme.effective_to && String(scheme.effective_to).slice(0, 10) < termStart)) continue;
      const deptId = Number(program.dept_id);
      assertDept(actor, deptId);
      deptIds.add(deptId);
      let link = (await StoreTx.list('term_program_semesters')).find(row =>
        Number(row.term_id) === termId && Number(row.semester_id) === Number(semester.id));
      if (link) {
        if (!link.is_active) link = await StoreTx.update('term_program_semesters', link.id, { is_active: true });
      } else {
        link = await StoreTx.insert('term_program_semesters', { term_id: termId, semester_id: Number(semester.id),
          planned_division_count: null, is_active: true });
        await audit(StoreTx, actor.id, 'TERM_SEMESTER_LINKED', 'term_program_semesters', link.id,
          { term_id: termId, semester_id: Number(semester.id), automatic: true });
      }
      configured.push(link);
    }
    for (const deptId of deptIds) {
      const policy = await StoreTx.get('department_term_scheduling_policies', deptId);
      const hasGrid = (await StoreTx.list('time_slots')).some(slot => Number(slot.term_id) === termId && Number(slot.dept_id) === deptId);
      if (policy && !hasGrid) {
        const built = generateDepartmentSlots({ day_start: String(policy.day_start), latest_end: String(policy.latest_end),
          period_minutes: Number(policy.period_minutes), working_days: policy.working_days,
          unavailable_windows: policy.unavailable_windows });
        await writeDepartmentSlots(StoreTx, termId, deptId, built.slots);
      }
    }
    await audit(StoreTx, actor.id, 'TERM_SEMESTERS_CONFIGURED', 'terms', termId,
      { parity: term.parity, semester_numbers: [...semesterNos], linked_semester_ids: configured.map(row => Number(row.semester_id)) });
    return configured;
  });
}

/**
 * Brings a semester into a term. The semester's parity rule (if set) must match the term.
 * The planned number of divisions is a plan; it is compared with the real divisions in checks.
 */
export async function linkSemesterToTerm(store: Store, actor: PublicUser, input: {
  term_id: number; semester_id: number; planned_division_count?: number | null;
}): Promise<Row> {
  check(input.planned_division_count == null || (Number.isInteger(input.planned_division_count) && input.planned_division_count >= 0 && input.planned_division_count <= 50),
    'Planned divisions must be a whole number from 0 to 50');
  const semester = await store.get('semesters', input.semester_id);
  const scheme = semester && await store.get('curriculum_schemes', Number(semester.scheme_id));
  const program = scheme && await store.get('programs', Number(scheme.program_id));
  const deptId = program ? Number(program.dept_id) : null;
  const policy = deptId == null ? null : await store.get('department_term_scheduling_policies', deptId);
  const hasGrid = deptId != null && (await store.list('time_slots')).some(slot =>
    Number(slot.term_id) === input.term_id && Number(slot.dept_id) === deptId);
  if (policy && !hasGrid) {
    for (const guard of slotUsageGuards) {
      const blocked = await guard(input.term_id);
      if (blocked) throw new HttpError(409, 'SLOTS_IN_USE', blocked);
    }
  }
  try {
    return await store.transaction(async StoreTx => {
      const term = await StoreTx.get('terms', input.term_id);
      const semester = await StoreTx.get('semesters', input.semester_id);
      if (!term) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
      const year = await StoreTx.get('academic_years', Number(term.year_id));
      if (term.is_active === false || year?.is_active === false) throw new HttpError(422, 'INACTIVE', 'The selected term or academic year is inactive');
      if (!semester) throw new HttpError(422, 'REFERENCE', 'Semester does not exist');
      if (!isCurrentSemesterNumber(Number(semester.semester_no))) {
        throw new HttpError(422, 'UNSUPPORTED_SEMESTER', `Semester number must be one of ${CURRENT_SEMESTER_NUMBERS.join(', ')}`);
      }
      const scheme = await StoreTx.get('curriculum_schemes', Number(semester.scheme_id));
      const program = scheme && await StoreTx.get('programs', Number(scheme.program_id));
      assertDept(actor, Number(program?.dept_id));
      if (semester.is_active === false) throw new HttpError(422, 'INACTIVE', 'That semester is inactive');
      if (scheme?.is_active === false) throw new HttpError(422, 'INACTIVE', 'That curriculum scheme is inactive');
      const termStart = String(term.start_date).slice(0, 10), termEnd = String(term.end_date).slice(0, 10);
      const schemeFrom = String(scheme?.effective_from).slice(0, 10);
      const schemeTo = scheme?.effective_to ? String(scheme.effective_to).slice(0, 10) : null;
      if (schemeFrom > termEnd || (schemeTo && schemeTo < termStart)) {
        throw new HttpError(422, 'SCHEME_NOT_VALID_FOR_TERM', `Scheme ${scheme?.scheme_code} is not in effect during this term (${termStart} to ${termEnd})`);
      }
      if (semester.parity && semester.parity !== term.parity) {
        throw new HttpError(422, 'PARITY_MISMATCH', `This semester runs in ${semester.parity} terms; the selected term is ${term.parity}`);
      }
      if (!semesterMatchesParity(Number(semester.semester_no), term.parity as TermParity)) {
        throw new HttpError(422, 'PARITY_MISMATCH', `Semester ${semester.semester_no} is not included in ${term.parity} terms`);
      }
      if ((await StoreTx.list('term_program_semesters')).some(l => Number(l.term_id) === input.term_id && Number(l.semester_id) === input.semester_id)) {
        throw new HttpError(409, 'DUPLICATE', 'This semester is already part of the term');
      }
      const row = await StoreTx.insert('term_program_semesters', { term_id: input.term_id, semester_id: input.semester_id,
        planned_division_count: input.planned_division_count ?? null, is_active: true });
      await audit(StoreTx, actor.id, 'TERM_SEMESTER_LINKED', 'term_program_semesters', row.id, { term_id: input.term_id, semester_id: input.semester_id });
      if (deptId != null && policy && !hasGrid) {
        const built = generateDepartmentSlots({
          day_start: String(policy.day_start), latest_end: String(policy.latest_end), period_minutes: Number(policy.period_minutes),
          working_days: policy.working_days, unavailable_windows: policy.unavailable_windows,
        });
        await writeDepartmentSlots(StoreTx, input.term_id, deptId, built.slots);
      }
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function updateTermSemester(store: Store, actor: PublicUser, id: number, patch: {
  planned_division_count?: number | null; is_active?: boolean;
}): Promise<Row> {
  check(patch.planned_division_count == null || (Number.isInteger(patch.planned_division_count) && patch.planned_division_count >= 0),
    'Planned divisions must be a whole number');
  const link = await store.get('term_program_semesters', id);
  if (!link) throw notFound();
  const all = await snapshot(store);
  assertDept(actor, deptOfSemester(all, Number(all.semesters.find(s => Number(s.id) === Number(link.semester_id))?.scheme_id)));
  if (patch.is_active === true) await assertTermSemester(store, Number(link.term_id), Number(link.semester_id), false);
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.update('term_program_semesters', id, patch);
      await audit(StoreTx, actor.id, 'TERM_SEMESTER_UPDATED', 'term_program_semesters', id, patch as Record<string, unknown>);
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Division categories (college-wide) ----------
export const listCategories = (store: Store) => store.list('division_categories');

export async function createCategory(store: Store, actor: PublicUser, input: {
  category_code: string; category_name: string; allotment_note_label?: string | null;
}): Promise<Row> {
  const code = input.category_code.trim().toUpperCase();
  check(/^[A-Z0-9_]{2,30}$/.test(code), 'Category code: capital letters, digits or underscore');
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.insert('division_categories', { ...input, category_code: code, category_name: input.category_name.trim(), is_active: true });
      await audit(StoreTx, actor.id, 'DIVISION_CATEGORY_CREATED', 'division_categories', row.id, { category_code: code });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function updateCategory(store: Store, actor: PublicUser, id: number, patch: {
  category_name?: string; allotment_note_label?: string | null; is_active?: boolean;
}): Promise<Row> {
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.update('division_categories', id, {
        ...patch, ...(patch.category_name !== undefined ? { category_name: patch.category_name.trim() } : {}),
      });
      await audit(StoreTx, actor.id, 'DIVISION_CATEGORY_UPDATED', 'division_categories', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Divisions and batches ----------
export async function listSections(store: Store, actor: PublicUser, filter: { term_id?: number; semester_id?: number }): Promise<Row[]> {
  const all = await snapshot(store);
  const years = new Map((await store.list('academic_years')).map(year => [Number(year.id), year]));
  const terms = new Map((await store.list('terms')).map(term => [Number(term.id), term]));
  const links = new Set(all.links
    .map(link => `${Number(link.term_id)}:${Number(link.semester_id)}`));
  const supportedSemIds = new Set(all.semesters
    .filter(s => isCurrentSemesterNumber(s.semester_no))
    .map(s => Number(s.id)));
  return all.sections.filter(s =>
    supportedSemIds.has(Number(s.semester_id)) &&
    links.has(`${Number(s.term_id)}:${Number(s.semester_id)}`) &&
    (() => {
      const term = terms.get(Number(s.term_id));
      const semester = all.semesters.find(row => Number(row.id) === Number(s.semester_id));
      return !!term && !!semester && semesterMatchesParity(Number(semester.semester_no), term.parity as TermParity);
    })() &&
    (filter.term_id == null || Number(s.term_id) === filter.term_id) &&
    (filter.semester_id == null || Number(s.semester_id) === filter.semester_id) &&
    (!scoped(actor) || deptOfSemester(all, Number(all.semesters.find(x => Number(x.id) === Number(s.semester_id))?.scheme_id)) === actor.department_id))
    .map((section): Row => {
      const term = terms.get(Number(section.term_id));
      const year = term && years.get(Number(term.year_id));
      const semester = all.semesters.find(row => Number(row.id) === Number(section.semester_id));
      const scheme = semester && all.schemes.find(row => Number(row.id) === Number(semester.scheme_id));
      const program = scheme && all.programs.find(row => Number(row.id) === Number(scheme.program_id));
      const link = all.links.find(row => Number(row.term_id) === Number(section.term_id) && Number(row.semester_id) === Number(section.semester_id));
      return { ...section, is_active: section.is_active !== false && term?.is_active !== false && year?.is_active !== false &&
        semester?.is_active !== false && scheme?.is_active !== false && program?.is_active !== false && link?.is_active !== false };
    })
    .sort((a, b) => String(a.section_name).localeCompare(String(b.section_name)));
}

export async function createSection(store: Store, actor: PublicUser, input: {
  term_id: number; semester_id: number; section_name: string; division_category_id?: number | null; strength?: number | null;
}): Promise<Row> {
  const name = input.section_name.trim().toUpperCase();
  check(/^[A-Z0-9]{1,10}$/.test(name), 'Division name: letters or digits, up to 10 characters');
  check(input.strength == null || (Number.isInteger(input.strength) && input.strength >= 0), 'Strength must be a whole number');
  try {
    return await store.transaction(async StoreTx => {
      const { semester } = await assertTermSemester(StoreTx, input.term_id, input.semester_id);
      const scheme = await StoreTx.get('curriculum_schemes', Number(semester.scheme_id));
      const program = await StoreTx.get('programs', Number(scheme?.program_id));
      assertDept(actor, Number(program?.dept_id));
      if (input.division_category_id != null) {
        const cat = await StoreTx.get('division_categories', input.division_category_id);
        if (!cat) throw new HttpError(422, 'REFERENCE', 'Division category does not exist');
        if (!cat.is_active) throw new HttpError(422, 'INACTIVE', 'That division category is inactive');
      }
      if ((await StoreTx.list('sections')).some(s => Number(s.term_id) === input.term_id && Number(s.semester_id) === input.semester_id && s.section_name === name)) {
        throw new HttpError(409, 'DUPLICATE', `Division ${name} already exists for this semester in this term`);
      }
      const row = await StoreTx.insert('sections', { ...input, section_name: name, division_category_id: input.division_category_id ?? null,
        strength: input.strength ?? null, is_active: true });
      await audit(StoreTx, actor.id, 'DIVISION_CREATED', 'sections', row.id, { section_name: name });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function updateSection(store: Store, actor: PublicUser, id: number, patch: {
  term_id?: number; semester_id?: number; section_name?: string; division_category_id?: number | null; strength?: number | null; is_active?: boolean;
}): Promise<Row> {
  const current = await store.get('sections', id);
  if (!current) throw notFound();
  const all = await snapshot(store);
  assertDept(actor, deptOfSemester(all, Number(all.semesters.find(s => Number(s.id) === Number(current.semester_id))?.scheme_id)));
  const termId = patch.term_id ?? Number(current.term_id);
  const semesterId = patch.semester_id ?? Number(current.semester_id);
  const moving = termId !== Number(current.term_id) || semesterId !== Number(current.semester_id);
  const name = patch.section_name !== undefined ? patch.section_name.trim().toUpperCase() : undefined;
  if (name !== undefined) check(/^[A-Z0-9]{1,10}$/.test(name), 'Division name: letters or digits, up to 10 characters');
  check(patch.strength == null || (Number.isInteger(patch.strength) && patch.strength >= 0), 'Strength must be a whole number');
  try {
    return await store.transaction(async StoreTx => {
      if (moving) {
        const refs = await referenceLabels(StoreTx, 'sections', id);
        if (refs.length) throw new HttpError(409, 'IN_USE', `Cannot move division ${current.section_name}; used by ${refs.join(', ')}`);
      }
      if (moving || patch.is_active === true) {
        const { semester } = await assertTermSemester(StoreTx, termId, semesterId);
        const targetScheme = await StoreTx.get('curriculum_schemes', Number(semester.scheme_id));
        const targetProgram = targetScheme && await StoreTx.get('programs', Number(targetScheme.program_id));
        assertDept(actor, Number(targetProgram?.dept_id));
      }
      if (patch.division_category_id != null && patch.division_category_id !== current.division_category_id) {
        const category = await StoreTx.get('division_categories', patch.division_category_id);
        if (!category) throw new HttpError(422, 'REFERENCE', 'Division category does not exist');
        if (!category.is_active) throw new HttpError(422, 'INACTIVE', 'That division category is inactive');
      }
      const nextName = name ?? String(current.section_name);
      if ((await StoreTx.list('sections')).some(s => Number(s.id) !== id && Number(s.term_id) === termId &&
        Number(s.semester_id) === semesterId && s.section_name === nextName)) {
        throw new HttpError(409, 'DUPLICATE', `Division ${nextName} already exists for this semester in this term`);
      }
      const row = await StoreTx.update('sections', id, { ...patch, term_id: termId, semester_id: semesterId, section_name: nextName });
      await audit(StoreTx, actor.id, 'DIVISION_UPDATED', 'sections', id, { ...patch, term_id: termId, semester_id: semesterId, section_name: nextName });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function listBatches(store: Store, actor: PublicUser, sectionId?: number): Promise<Row[]> {
  throw new HttpError(422, 'BATCHES_DISABLED', 'Batch-based division splitting is disabled; all classes run as whole divisions');
}

export async function createBatch(store: Store, actor: PublicUser, input: { section_id: number; batch_name: string; strength?: number | null }): Promise<Row> {
  throw new HttpError(422, 'BATCHES_DISABLED', 'Batch-based division splitting is disabled; all classes run as whole divisions');
}

/** Check department membership in a term through its active semester links or divisions. */
async function departmentInTerm(store: Store | StoreTx, deptId: number, termId: number): Promise<boolean> {
  const schemes = await store.list('curriculum_schemes');
  const programs = await store.list('programs');
  const semesters = await store.list('semesters');
  const semIds = new Set<number>();
  for (const l of await store.list('term_program_semesters')) if (Number(l.term_id) === termId && l.is_active) semIds.add(Number(l.semester_id));
  for (const sec of await store.list('sections')) if (Number(sec.term_id) === termId && sec.is_active) semIds.add(Number(sec.semester_id));
  return semesters.some(se => semIds.has(Number(se.id)) && deptOfSemester({ schemes, programs }, Number(se.scheme_id)) === deptId);
}

/** Times the department derives from its policy, shown so nobody has to work them out. */
export function derivedTiming(policy: Row) {
  const start = String(policy.day_start).slice(0, 5);
  const mb = policy.morning_break_start ? String(policy.morning_break_start).slice(0, 5) : null;
  const lunch = policy.lunch_start ? String(policy.lunch_start).slice(0, 5) : null;
  const workingDays = (policy.working_days as string[]) ?? [];
  return {
    morning_break_end: mb ? hhmm(toMinutes(mb) + MORNING_BREAK_MINUTES) : null,
    lunch_end: lunch ? hhmm(toMinutes(lunch) + LUNCH_MINUTES) : null,
    saturday_cutoff: saturdayCutoff(start),
    saturday_is_working_day: workingDays.includes('SAT'),
    saturday_end: workingDays.includes('SAT') ? dayEndFor({ day_start: start, latest_end: String(policy.latest_end) }, 'SAT') : null,
    structured_breaks: !!(mb || lunch),
    morning_break_minutes: MORNING_BREAK_MINUTES,
    lunch_minutes: LUNCH_MINUTES,
  };
}

export async function getDepartmentPolicy(store: Store, actor: PublicUser, deptId: number) {
  if (!(await store.get('departments', deptId))) throw notFound();
  assertDept(actor, deptId);
  const row = (await store.list('department_term_scheduling_policies')).find(p => Number(p.dept_id) === deptId) ?? null;
  return row ? { ...row, derived: derivedTiming(row) } as Row : null;
}

export async function previewDepartmentGrid(store: Store, actor: PublicUser, deptId: number) {
  assertDept(actor, deptId);
  if (!(await store.get('departments', deptId))) throw notFound();
  const policy = await getDepartmentPolicy(store, actor, deptId);
  if (!policy) throw new HttpError(422, 'POLICY_MISSING', 'Set this department\'s time rules before previewing its grid');
  const built = generateDepartmentSlots({
    day_start: String(policy.day_start), latest_end: String(policy.latest_end), period_minutes: Number(policy.period_minutes),
    working_days: policy.working_days, unavailable_windows: policy.unavailable_windows,
  });
  return {
    slots: built.slots.map(slot => ({
      day_name: slot.day_name, start_time: slot.start, end_time: slot.end, slot_type: slot.slot_type, label: slot.label ?? null,
    })),
    warnings: built.warnings,
    derived: policy.derived,
  };
}

export async function setDepartmentPolicy(store: Store, actor: PublicUser, deptId: number, raw: DepartmentTimePolicy): Promise<Row> {
  assertDept(actor, deptId);
  // Structured breaks: only start times are accepted; the end times are always derived (30 and 60 minutes).
  const problems = departmentPolicyProblems(raw);
  const input = problems.length ? raw : normalizePolicy(raw);
  if (!problems.length) problems.push(...departmentPolicyProblems(input));
  if (problems.length) throw new HttpError(422, 'VALIDATION', problems.join('; '));
  const termIds: number[] = [];
  for (const term of await store.list('terms')) {
    if (await departmentInTerm(store, deptId, Number(term.id))) termIds.push(Number(term.id));
  }
  for (const termId of termIds) {
    for (const guard of slotUsageGuards) {
      const blocked = await guard(termId);
      if (blocked) throw new HttpError(409, 'SLOTS_IN_USE', blocked);
    }
  }
  const built = generateDepartmentSlots(input);
  try {
    return await store.transaction(async StoreTx => {
      if (!(await StoreTx.get('departments', deptId))) throw new HttpError(404, 'NOT_FOUND', 'Department not found');
      const existing = await StoreTx.get('department_term_scheduling_policies', deptId);
      const stored = { ...input, morning_break_start: input.morning_break_start ?? null, lunch_start: input.lunch_start ?? null };
      const row = existing
        ? await StoreTx.update('department_term_scheduling_policies', deptId, stored)
        : await StoreTx.insert('department_term_scheduling_policies', { dept_id: deptId, ...stored });
      await audit(StoreTx, actor.id, 'DEPARTMENT_POLICY_SET', 'department_term_scheduling_policies', row.id, {
        dept_id: deptId, day_start: input.day_start, latest_end: input.latest_end,
        morning_break_start: stored.morning_break_start, lunch_start: stored.lunch_start,
        saturday_cutoff: saturdayCutoff(input.day_start) });
      for (const termId of termIds) {
        await writeDepartmentSlots(StoreTx, termId, deptId, built.slots);
      }
      return { ...row, derived: derivedTiming(row) } as Row;
    });
  } catch (e) { throw toHttp(e); }
}

async function writeDepartmentSlots(StoreTx: StoreTx, termId: number, deptId: number, slots: ReturnType<typeof generateDepartmentSlots>['slots']) {
  for (const old of (await StoreTx.list('time_slots')).filter(s => Number(s.term_id) === termId && Number(s.dept_id) === deptId)) {
    await StoreTx.remove('time_slots', old.id);
  }
  for (const slot of slots) {
    await StoreTx.insert('time_slots', {
      term_id: termId, dept_id: deptId, day_name: slot.day_name, start_time: slot.start, end_time: slot.end,
      slot_type: slot.slot_type, label: slot.label ?? null,
    });
  }
}

export async function listDepartmentSlots(store: Store, actor: PublicUser, deptId: number, termId: number): Promise<Row[]> {
  assertDept(actor, deptId);
  if (!(await departmentInTerm(store, deptId, termId))) throw notFound();
  return (await store.list('time_slots')).filter(s => Number(s.term_id) === termId && Number(s.dept_id) === deptId)
    .sort((a, b) => String(a.day_name).localeCompare(String(b.day_name)) || toMinutes(String(a.start_time)) - toMinutes(String(b.start_time)));
}

export async function regenerateDepartmentSlots(store: Store, actor: PublicUser, deptId: number, termId: number): Promise<{ slots: Row[]; warnings: string[] }> {
  assertDept(actor, deptId);
  for (const guard of slotUsageGuards) {
    const blocked = await guard(termId);
    if (blocked) throw new HttpError(409, 'SLOTS_IN_USE', blocked);
  }
  try {
    return await store.transaction(async StoreTx => {
      if (!(await StoreTx.get('terms', termId)) || !(await departmentInTerm(StoreTx, deptId, termId))) throw new HttpError(404, 'NOT_FOUND', 'Department or term not found');
      const p = await StoreTx.get('department_term_scheduling_policies', deptId);
      if (!p) throw new HttpError(422, 'POLICY_MISSING', 'Set this department\'s time rules before generating periods');
      const built = generateDepartmentSlots({ day_start: String(p.day_start), latest_end: String(p.latest_end), period_minutes: Number(p.period_minutes),
        working_days: p.working_days, unavailable_windows: p.unavailable_windows });
      const rows: Row[] = [];
      await writeDepartmentSlots(StoreTx, termId, deptId, built.slots);
      rows.push(...(await StoreTx.list('time_slots')).filter(s => Number(s.term_id) === termId && Number(s.dept_id) === deptId));
      await audit(StoreTx, actor.id, 'DEPARTMENT_TIME_SLOTS_GENERATED', 'time_slots', termId, { dept_id: deptId, count: rows.length, warnings: built.warnings });
      return { slots: rows, warnings: built.warnings };
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Checks (feed the readiness report in Phase 9) ----------
export async function structureChecks(store: Store, actor: PublicUser, termId: number) {
  const issues: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; code: string; message: string }> = [];
  const links = await listTermSemesters(store, actor, termId);
  const sections = await listSections(store, actor, { term_id: termId });
  const all = await snapshot(store);
  for (const l of links) {
    if (l.planned_division_count == null) continue;
    const semester = all.semesters.find(s => Number(s.id) === Number(l.semester_id));
    const active = sections.filter(s => Number(s.semester_id) === Number(l.semester_id) && s.is_active).length;
    if (active !== Number(l.planned_division_count)) {
      issues.push({ severity: 'WARNING', code: 'DIVISION_COUNT_DIFFERS_FROM_PLAN',
        message: `Semester ${semester?.semester_no}: planned ${l.planned_division_count} division(s), ${active} active` });
    }
  }
  for (const s of sections) {
    if (s.division_category_id == null) issues.push({ severity: 'INFO', code: 'DIVISION_WITHOUT_CATEGORY', message: `Division ${s.section_name} has no category` });
  }
  const departmentIds = new Set<number>();
  const programs = new Map(all.programs.map(p => [Number(p.id), p]));
  const schemes = new Map(all.schemes.map(s => [Number(s.id), s]));
  const semesters = new Map(all.semesters.map(s => [Number(s.id), s]));
  const addDepartment = (semesterId: number) => {
    const semester = semesters.get(semesterId);
    const scheme = semester ? schemes.get(Number(semester.scheme_id)) : null;
    const program = scheme ? programs.get(Number(scheme.program_id)) : null;
    if (program) departmentIds.add(Number(program.dept_id));
  };
  for (const link of links) addDepartment(Number(link.semester_id));
  for (const section of sections) addDepartment(Number(section.semester_id));
  if (scoped(actor) && actor.department_id != null) departmentIds.add(Number(actor.department_id));
  const timeSlots = (await store.list('time_slots')).filter(slot => Number(slot.term_id) === termId);
  for (const deptId of departmentIds) {
    const policy = await store.get('department_term_scheduling_policies', deptId);
    const label = `Department ${deptId}`;
    if (!policy) {
      issues.push({ severity: 'ERROR', code: 'POLICY_MISSING', message: `${label} has no time policy` });
    } else if (!(policy.working_days as string[]).length) {
      issues.push({ severity: 'ERROR', code: 'NO_TEACHING_DAYS', message: `${label} has no teaching days configured` });
    }
    const slots = timeSlots.filter(slot => Number(slot.dept_id) === deptId);
    if (!slots.length) {
      issues.push({ severity: 'ERROR', code: 'SLOTS_MISSING', message: `Time slots have not been generated for ${label} in this term` });
      continue;
    }
    if (!policy) continue;
    const built = Math.min(...slots.map(slot => Date.parse(String(slot.created_at))));
    if (Date.parse(String(policy.updated_at)) > built) {
      issues.push({ severity: 'WARNING', code: 'SLOTS_OUT_OF_DATE', message: `${label} time rules changed after its slots were generated; regenerate the slots` });
    }
  }
  return issues;
}

/**
 * Department timing checks for readiness (Phase 9): a valid policy, periods that respect the morning break, lunch
 * and Saturday cutoff, and a Saturday that can hold teaching when it is a working day.
 */
export async function departmentTimingChecks(store: Store, actor: PublicUser, termId: number) {
  const issues: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; code: string; message: string }> = [];
  const all = await snapshot(store);
  const deptIds = new Set<number>();
  for (const link of all.links.filter(l => Number(l.term_id) === termId && l.is_active)) {
    const sem = all.semesters.find(x => Number(x.id) === Number(link.semester_id));
    const d = sem ? deptOfSemester(all, Number(sem.scheme_id)) : null;
    if (d != null) deptIds.add(d);
  }
  if (scoped(actor)) {
    for (const d of [...deptIds]) if (d !== actor.department_id) deptIds.delete(d);
    if (actor.department_id != null) deptIds.add(Number(actor.department_id));
  }
  const slots = (await store.list('time_slots')).filter(x => Number(x.term_id) === termId);
  for (const deptId of [...deptIds].sort((a, b) => a - b)) {
    const policy = await store.get('department_term_scheduling_policies', deptId);
    if (!policy) continue; // reported by the term-structure rule
    const dept = await store.get('departments', deptId);
    const label = String(dept?.code ?? `Department ${deptId}`);
    const p = policy as unknown as DepartmentTimePolicy;
    const problems = departmentPolicyProblems(p);
    for (const message of problems) issues.push({ severity: 'ERROR', code: 'TIMING_INVALID', message: `${label}: ${message}` });
    if (problems.length) continue;
    if (!p.morning_break_start && !p.lunch_start) {
      const days = (p.working_days ?? []).filter(d => d !== 'SAT');
      const noLunch = days.filter(d => !(p.unavailable_windows ?? []).some(w => w.day_name === d && w.kind === 'LUNCH'));
      if (noLunch.length) issues.push({ severity: 'WARNING', code: 'TIMING_NO_LUNCH',
        message: `${label}: no lunch break is configured on ${noLunch.join(', ')}; set the morning break and lunch start times` });
    }
    const built = generateDepartmentSlots(p);
    for (const w of built.warnings) issues.push({ severity: 'WARNING', code: 'TIMING_UNUSABLE_GAP', message: `${label}: ${w}` });
    if ((p.working_days ?? []).includes('SAT')) {
      const satEnd = dayEndFor(p, 'SAT');
      if (!built.slots.some(x => x.day_name === 'SAT' && x.slot_type === 'TEACHING')) {
        issues.push({ severity: 'ERROR', code: 'SATURDAY_NO_PERIODS',
          message: `${label}: Saturday is a working day but no teaching period fits before its cutoff of ${satEnd}` });
      }
    }
    const rows = slots.filter(x => Number(x.dept_id) === deptId && x.slot_type === 'TEACHING');
    for (const day of p.working_days ?? []) {
      const end = toMinutes(dayEndFor(p, day));
      const breaks = blockedWindowsFor(p, day);
      for (const r of rows.filter(x => String(x.day_name) === day)) {
        const a = toMinutes(String(r.start_time)), b = toMinutes(String(r.end_time));
        if (b > end) issues.push({ severity: 'ERROR', code: day === 'SAT' ? 'SATURDAY_CUTOFF_VIOLATED' : 'PERIOD_AFTER_DAY_END',
          message: `${label}: the ${day} period ${hhmm(a)}-${hhmm(b)} runs past ${hhmm(end)}${day === 'SAT' ? ' (Saturday cutoff)' : ''}; regenerate the periods` });
        const clash = breaks.find(w => a < toMinutes(w.end) && toMinutes(w.start) < b);
        if (clash) issues.push({ severity: 'ERROR', code: 'PERIOD_OVERLAPS_BREAK',
          message: `${label}: the ${day} period ${hhmm(a)}-${hhmm(b)} overlaps the ${clash.label.toLowerCase()} (${clash.start}-${clash.end}); regenerate the periods` });
      }
    }
  }
  return issues;
}

export { forbidden };
