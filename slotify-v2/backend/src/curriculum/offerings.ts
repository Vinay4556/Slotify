import { Store, Row } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, notFound } from '../http/errors.js';
import { toHttp } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { assertTermSemester, deptOfSemester } from '../academic/structure.js';
import { referenceLabels } from '../store/references.js';

const scoped = (u: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(u.role);
const check = (ok: boolean, msg: string) => { if (!ok) throw new HttpError(422, 'VALIDATION', msg); };

interface Ctx { component: Row; line: Row; semesterId: number; deptId: number | null }

/** Walks component -> curriculum line -> semester -> scheme -> programme -> department. */
async function contextOfComponent(store: Store, componentId: number): Promise<Ctx | null> {
  const component = await store.get('subject_components', componentId);
  if (!component) return null;
  const line = await store.get('curriculum_lines', Number(component.curriculum_line_id));
  if (!line) return null;
  const deptId = deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') },
    Number((await store.get('semesters', Number(line.semester_id)))?.scheme_id));
  return { component, line, semesterId: Number(line.semester_id), deptId };
}

async function requireDept(actor: PublicUser, deptId: number | null) {
  if (scoped(actor) && deptId !== actor.department_id) throw notFound();
}

// ---------- Offerings: which parts of a subject run in a term ----------
export async function listOfferings(store: Store, actor: PublicUser, termId: number): Promise<Row[]> {
  const out: Row[] = [];
  for (const o of (await store.list('course_offerings')).filter(x => Number(x.term_id) === termId)) {
    const ctx = await contextOfComponent(store, Number(o.component_id));
    if (ctx && (!scoped(actor) || ctx.deptId === actor.department_id)) out.push(o);
  }
  return out;
}

export async function createOffering(store: Store, actor: PublicUser, input: { term_id: number; component_id: number }): Promise<Row> {
  try {
    return await store.transaction(async StoreTx => {
      const ctx = await contextOfComponent(store, input.component_id);
      if (!ctx) throw new HttpError(422, 'REFERENCE', 'Component does not exist');
      await requireDept(actor, ctx.deptId);
      await assertTermSemester(StoreTx, input.term_id, ctx.semesterId);
      if (ctx.line.is_active === false) throw new HttpError(422, 'INACTIVE', 'That curriculum line is inactive');
      if ((await StoreTx.get('subjects', Number(ctx.line.subject_id)))?.is_active === false) throw new HttpError(422, 'INACTIVE', 'That subject is inactive');
      if ((await StoreTx.list('course_offerings')).some(o => Number(o.term_id) === input.term_id && Number(o.component_id) === input.component_id)) {
        throw new HttpError(409, 'DUPLICATE', 'This component is already offered in this term');
      }
      const row = await StoreTx.insert('course_offerings', { term_id: input.term_id, component_id: input.component_id, status: 'ACTIVE' });
      await audit(StoreTx, actor.id, 'OFFERING_CREATED', 'course_offerings', row.id, { term_id: input.term_id, component_id: input.component_id });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function cancelOffering(store: Store, actor: PublicUser, id: number): Promise<Row> {
  return updateOfferingStatus(store, actor, id, 'CANCELLED');
}

export async function updateOfferingStatus(store: Store, actor: PublicUser, id: number, status: 'ACTIVE' | 'CANCELLED'): Promise<Row> {
  const o = await store.get('course_offerings', id);
  if (!o) throw notFound();
  const ctx = await contextOfComponent(store, Number(o.component_id));
  await requireDept(actor, ctx?.deptId ?? null);
  try {
    return await store.transaction(async StoreTx => {
      if (status === 'ACTIVE') {
        if (!ctx || ctx.line.is_active === false || (await StoreTx.get('subjects', Number(ctx.line.subject_id)))?.is_active === false) {
          throw new HttpError(422, 'INACTIVE', 'Activate the subject and curriculum line before activating this offering');
        }
        await assertTermSemester(StoreTx, Number(o.term_id), ctx.semesterId);
      }
      const row = await StoreTx.update('course_offerings', id, { status });
      await audit(StoreTx, actor.id, status === 'ACTIVE' ? 'OFFERING_ACTIVATED' : 'OFFERING_CANCELLED', 'course_offerings', id, { status });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Audiences: which divisions and batches take an offering ----------
export async function listAudiences(store: Store, actor: PublicUser, offeringId: number): Promise<Row[]> {
  const o = await store.get('course_offerings', offeringId);
  if (!o) throw notFound();
  const ctx = await contextOfComponent(store, Number(o.component_id));
  await requireDept(actor, ctx?.deptId ?? null);
  return (await store.list('offering_audiences')).filter(a => Number(a.offering_id) === offeringId);
}

export async function addAudience(store: Store, actor: PublicUser, input: { offering_id: number; section_id: number; batch_id?: number | null }): Promise<Row> {
  if (input.batch_id != null) {
    throw new HttpError(422, 'BATCHES_DISABLED', 'Batch-based sections are not used in this department; all classes run at division level');
  }
  try {
    return await store.transaction(async StoreTx => {
      const o = await StoreTx.get('course_offerings', input.offering_id);
      if (!o) throw notFound();
      const ctx = await contextOfComponent(store, Number(o.component_id));
      await requireDept(actor, ctx?.deptId ?? null);
      if (o.status !== 'ACTIVE') throw new HttpError(422, 'CANCELLED', 'This offering is cancelled');
      const section = await StoreTx.get('sections', input.section_id);
      if (!section) throw new HttpError(422, 'REFERENCE', 'Division does not exist');
      if (Number(section.term_id) !== Number(o.term_id)) throw new HttpError(422, 'WRONG_TERM', 'That division belongs to a different term');
      await assertTermSemester(StoreTx, Number(o.term_id), ctx!.semesterId);
      if (Number(section.semester_id) !== ctx!.semesterId) throw new HttpError(422, 'WRONG_SEMESTER', 'That division is in a different semester from this subject');
      if (ctx!.component.batch_mode !== 'NONE') {
        throw new HttpError(422, 'BATCHES_DISABLED', 'Batch-based components are not used in this department; all classes run as whole divisions');
      }
      if ((await StoreTx.list('offering_audiences')).some(a => Number(a.offering_id) === input.offering_id && Number(a.section_id) === input.section_id &&
        (a.batch_id ?? null) === null)) {
        throw new HttpError(409, 'DUPLICATE', 'This division already takes this offering');
      }
      const row = await StoreTx.insert('offering_audiences', { offering_id: input.offering_id, section_id: input.section_id, batch_id: null });
      await audit(StoreTx, actor.id, 'AUDIENCE_ADDED', 'offering_audiences', row.id, { offering_id: input.offering_id, section_id: input.section_id });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function removeAudience(store: Store, actor: PublicUser, id: number): Promise<void> {
  const a = await store.get('offering_audiences', id);
  if (!a) throw notFound();
  const o = await store.get('course_offerings', Number(a.offering_id));
  const ctx = o ? await contextOfComponent(store, Number(o.component_id)) : null;
  await requireDept(actor, ctx?.deptId ?? null);
  try {
    await store.transaction(async StoreTx => {
      await StoreTx.remove('offering_audiences', id);
      await audit(StoreTx, actor.id, 'AUDIENCE_REMOVED', 'offering_audiences', id, null);
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Elective options per term (the real choices behind a placeholder slot) ----------
export async function listElectiveOptions(store: Store, actor: PublicUser, termId: number, semesterId: number): Promise<Row[]> {
  const sem = await store.get('semesters', semesterId);
  if (!sem) throw notFound();
  await assertTermSemester(store, termId, semesterId);
  const deptId = deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') }, Number(sem.scheme_id));
  await requireDept(actor, deptId);
  return (await store.list('elective_options')).filter(e => Number(e.term_id) === termId && Number(e.semester_id) === semesterId);
}

/** An option must match a placeholder elective slot of the semester and be a subject of the same department. */
export async function addElectiveOption(store: Store, actor: PublicUser, input: {
  term_id: number; semester_id: number; elective_group: string; subject_id: number; seats?: number | null;
}): Promise<Row> {
  const group = input.elective_group.trim().toUpperCase();
  check(input.seats == null || (Number.isInteger(input.seats) && input.seats >= 0), 'Seats must be a whole number, zero or more');
  try {
    return await store.transaction(async StoreTx => {
      const sem = await StoreTx.get('semesters', input.semester_id);
      if (!sem) throw new HttpError(422, 'REFERENCE', 'Semester does not exist');
      const deptId = deptOfSemester({ schemes: await StoreTx.list('curriculum_schemes'), programs: await StoreTx.list('programs') }, Number(sem.scheme_id));
      await requireDept(actor, deptId);
      await assertTermSemester(StoreTx, input.term_id, input.semester_id);
      const slot = (await StoreTx.list('curriculum_lines')).some(l => Number(l.semester_id) === input.semester_id && String(l.elective_group ?? '') === group);
      if (!slot) throw new HttpError(422, 'NO_SUCH_SLOT', `Semester has no elective slot called ${group} in its curriculum`);
      const subject = await StoreTx.get('subjects', input.subject_id);
      if (!subject || Number(subject.dept_id) !== deptId) throw new HttpError(422, 'WRONG_DEPARTMENT', 'That subject belongs to a different department');
      if ((await StoreTx.list('elective_options')).some(e => Number(e.term_id) === input.term_id && Number(e.semester_id) === input.semester_id &&
        e.elective_group === group && Number(e.subject_id) === input.subject_id)) {
        throw new HttpError(409, 'DUPLICATE', 'This option is already listed for this slot');
      }
      const row = await StoreTx.insert('elective_options', { term_id: input.term_id, semester_id: input.semester_id, elective_group: group,
        subject_id: input.subject_id, seats: input.seats ?? null, is_active: true });
      await audit(StoreTx, actor.id, 'ELECTIVE_OPTION_ADDED', 'elective_options', row.id, { group, subject_id: input.subject_id });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function setElectiveSeats(store: Store, actor: PublicUser, id: number, seats: number | null): Promise<Row> {
  check(seats == null || (Number.isInteger(seats) && seats >= 0), 'Seats must be a whole number, zero or more');
  const e = await store.get('elective_options', id);
  if (!e) throw notFound();
  const sem = await store.get('semesters', Number(e.semester_id));
  const deptId = sem ? deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') }, Number(sem.scheme_id)) : null;
  await requireDept(actor, deptId);
  try {
    return await store.transaction(async StoreTx => {
      const row = await StoreTx.update('elective_options', id, { seats });
      await audit(StoreTx, actor.id, 'ELECTIVE_SEATS_SET', 'elective_options', id, { seats });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function updateElectiveOption(store: Store, actor: PublicUser, id: number, patch: {
  elective_group?: string; subject_id?: number; seats?: number | null; is_active?: boolean;
}): Promise<Row> {
  const option = await store.get('elective_options', id);
  if (!option) throw notFound();
  const semesterId = Number(option.semester_id);
  const termId = Number(option.term_id);
  const sem = await store.get('semesters', semesterId);
  const deptId = sem ? deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') }, Number(sem.scheme_id)) : null;
  await requireDept(actor, deptId);
  const group = patch.elective_group?.trim().toUpperCase();
  const subjectId = patch.subject_id ?? Number(option.subject_id);
  const seats = patch.seats;
  check(seats === undefined || seats === null || (Number.isInteger(seats) && seats >= 0), 'Seats must be a whole number, zero or more');
  try {
    return await store.transaction(async StoreTx => {
      if (patch.is_active === false && Object.keys(patch).length === 1) {
        const row = await StoreTx.update('elective_options', id, { is_active: false });
        await audit(StoreTx, actor.id, 'ELECTIVE_OPTION_UPDATED', 'elective_options', id, { is_active: false });
        return row;
      }
      const nextGroup = group ?? String(option.elective_group);
      const groupChanged = nextGroup !== String(option.elective_group);
      if (patch.is_active === true) await assertTermSemester(StoreTx, termId, semesterId);
      if ((groupChanged || patch.is_active === true) && !(await StoreTx.list('curriculum_lines')).some(line => Number(line.semester_id) === semesterId &&
        line.is_active !== false && String(line.elective_group ?? '') === nextGroup)) {
        throw new HttpError(422, 'NO_SUCH_SLOT', `Semester has no active elective slot called ${nextGroup}`);
      }
      const subject = await StoreTx.get('subjects', subjectId);
      if (!subject || Number(subject.dept_id) !== deptId) throw new HttpError(422, 'WRONG_DEPARTMENT', 'That subject belongs to a different department');
      if (subject.is_active === false && (subjectId !== Number(option.subject_id) || patch.is_active === true)) {
        throw new HttpError(422, 'INACTIVE', 'That subject is inactive');
      }
      if ((await StoreTx.list('elective_options')).some(row => Number(row.id) !== id && Number(row.term_id) === termId &&
        Number(row.semester_id) === semesterId && row.elective_group === nextGroup && Number(row.subject_id) === subjectId)) {
        throw new HttpError(409, 'DUPLICATE', 'This option is already listed for this slot');
      }
      const next: Record<string, unknown> = { ...patch };
      if (group !== undefined) next.elective_group = group;
      const row = await StoreTx.update('elective_options', id, next);
      await audit(StoreTx, actor.id, 'ELECTIVE_OPTION_UPDATED', 'elective_options', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function removeElectiveOption(store: Store, actor: PublicUser, id: number): Promise<void> {
  const option = await store.get('elective_options', id);
  if (!option) throw notFound();
  const sem = await store.get('semesters', Number(option.semester_id));
  const deptId = sem ? deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') }, Number(sem.scheme_id)) : null;
  await requireDept(actor, deptId);
  const uses = await referenceLabels(store, 'elective_options', id);
  if (uses.length) throw new HttpError(409, 'IN_USE', `Cannot delete elective option ${option.elective_group}; used by ${uses.join(', ')}. Deactivate it instead.`);
  try {
    await store.transaction(async StoreTx => {
      await StoreTx.remove('elective_options', id);
      await audit(StoreTx, actor.id, 'ELECTIVE_OPTION_DELETED', 'elective_options', id, { elective_group: option.elective_group });
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Checks for a term ----------
export async function offeringChecks(store: Store, actor: PublicUser, termId: number) {
  const out: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; code: string; message: string }> = [];
  const offerings = await listOfferings(store, actor, termId);
  const audiences = await store.list('offering_audiences');
  for (const o of offerings.filter(x => x.status === 'ACTIVE')) {
    const ctx = await contextOfComponent(store, Number(o.component_id));
    const mine = audiences.filter(a => Number(a.offering_id) === Number(o.id));
    if (ctx && (ctx.component.batch_mode !== 'NONE' || Number(ctx.component.batches_per_division ?? 1) !== 1)) {
      out.push({ severity: 'ERROR', code: 'BATCHES_DISABLED',
        message: `Offering ${o.id} uses a batch-based component; all classes must run as whole divisions` });
    }
    if (mine.some(a => a.batch_id != null)) {
      out.push({ severity: 'ERROR', code: 'BATCHES_DISABLED',
        message: `Offering ${o.id} has a batch audience; all classes must run as whole divisions` });
    }
    if (mine.length === 0) {
      out.push({ severity: 'WARNING', code: 'OFFERING_HAS_NO_AUDIENCE', message: `Offering ${o.id} has no division taking it yet` });
    }
  }
  const sections = (await store.list('sections')).filter(s => Number(s.term_id) === termId && s.is_active);
  const links = (await store.list('term_program_semesters')).filter(l => Number(l.term_id) === termId && l.is_active);
  const options = await store.list('elective_options');
  for (const link of links) {
    const semId = Number(link.semester_id);
    if (scoped(actor)) {
      const sem = await store.get('semesters', semId);
      const dept = sem ? deptOfSemester({ schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') }, Number(sem.scheme_id)) : null;
      if (dept !== actor.department_id) continue;
    }
    const mySections = sections.filter(s => Number(s.semester_id) === semId);
    const groups = new Set((await store.list('curriculum_lines')).filter(l => Number(l.semester_id) === semId && l.elective_group)
      .map(l => String(l.elective_group)));
    for (const g of groups) {
      const opts = options.filter(e => Number(e.term_id) === termId && Number(e.semester_id) === semId && e.elective_group === g && e.is_active);
      if (opts.length < 2) out.push({ severity: 'WARNING', code: 'ELECTIVE_SLOT_FEW_OPTIONS', message: `Slot ${g} has ${opts.length} option(s); a choice needs at least two` });
      if (opts.some(e => e.seats == null)) {
        out.push({ severity: 'ERROR', code: 'ELECTIVE_SEATS_MISSING', message: `Slot ${g}: seats are not entered for every option` });
        continue;
      }
      const cohort = mySections.reduce((a, s) => a + (s.strength == null ? 0 : Number(s.strength)), 0);
      const unknown = mySections.some(s => s.strength == null);
      const seats = opts.reduce((a, e) => a + Number(e.seats), 0);
      if (unknown) out.push({ severity: 'WARNING', code: 'COHORT_UNKNOWN', message: `Slot ${g}: some divisions have no strength entered, so seats cannot be checked` });
      else if (seats < cohort) out.push({ severity: 'ERROR', code: 'ELECTIVE_SEATS_SHORT', message: `Slot ${g}: ${seats} seats for ${cohort} students` });
    }
  }
  return out;
}
