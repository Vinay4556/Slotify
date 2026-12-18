import { Store, Row, StoreTx } from '../index.js';
import { audit } from '../audit/audit.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { HttpError, forbidden } from '../http/errors.js';
import { assertTermSemester, isCurrentSemesterNumber } from '../academic/structure.js';
import { semesterMatchesParity, TermParity } from '../academic/semesterMapping.js';
import type { PublicUser } from './service.js';
import { sha256 } from './sessions.js';

/**
 * Academic context for one session: year, term, department (chosen once at the start, Amendment 05).
 * Rules: a term belongs to the chosen year; changing the year clears a term that no longer fits;
 * scoped roles are always pinned to their own department.
 */
export interface Context { year_id: number | null; term_id: number | null; department_id: number | null; semester_id: number | null; section_id: number | null }

export async function sessionFor(store: Store, token: string): Promise<Row | null> {
  const hash = sha256(token);
  return (await store.list('sessions')).find(s => s.token_hash === hash) ?? null;
}

export function contextOf(session: Row): Context {
  return {
    year_id: session.year_id == null ? null : Number(session.year_id),
    term_id: session.term_id == null ? null : Number(session.term_id),
    department_id: session.department_id == null ? null : Number(session.department_id),
    semester_id: session.semester_id == null ? null : Number(session.semester_id),
    section_id: session.section_id == null ? null : Number(session.section_id),
  };
}

export async function readContext(store: Store, actor: PublicUser, session: Row) {
  const ctx = contextOf(session);
  const allYears = await store.list('academic_years');
  const years = allYears.filter(year => year.is_active !== false);
  const allTerms = await store.list('terms');
  const terms = allTerms.filter(term => term.is_active !== false && allYears.some(year =>
    Number(year.id) === Number(term.year_id) && year.is_active !== false));
  const depts = (await store.list('departments'))
    .filter(d => actor.role === 'ADMIN' || Number(d.id) === actor.department_id);
  const scoped = DEPARTMENT_SCOPED_ROLES.includes(actor.role);
  const semesters = await store.list('semesters');
  const schemes = await store.list('curriculum_schemes');
  const programs = await store.list('programs');
  const links = await store.list('term_program_semesters');
  const sections = await store.list('sections');
  const deptOfSem = (semId: number) => {
    const sem = semesters.find(x => Number(x.id) === semId);
    const sch = sem && schemes.find(x => Number(x.id) === Number(sem.scheme_id));
    const prog = sch && programs.find(x => Number(x.id) === Number(sch.program_id));
    return prog ? Number(prog.dept_id) : null;
  };
  const termSemesters = links.filter(l => l.is_active && ctx.term_id != null && Number(l.term_id) === ctx.term_id)
    .map(l => semesters.find(x => Number(x.id) === Number(l.semester_id)))
    .filter((x): x is Row => !!x)
    .filter(s => s.is_active !== false && schemes.some(scheme => Number(scheme.id) === Number(s.scheme_id) && scheme.is_active !== false) &&
      programs.some(program => Number(program.id) === Number(schemes.find(scheme => Number(scheme.id) === Number(s.scheme_id))?.program_id) && program.is_active !== false))
    .filter(s => isCurrentSemesterNumber(Number(s.semester_no)))
    .filter(s => {
      const term = terms.find(t => Number(t.id) === ctx.term_id);
      return !!term && semesterMatchesParity(Number(s.semester_no), term.parity as TermParity);
    })
    .filter(s => actor.role === 'ADMIN' || deptOfSem(Number(s.id)) === actor.department_id)
    .filter(s => ctx.department_id == null || deptOfSem(Number(s.id)) === ctx.department_id);
  return {
    context: { ...ctx, department_id: scoped ? actor.department_id : ctx.department_id },
    department_locked: scoped,
    year: years.find(y => Number(y.id) === ctx.year_id) ?? null,
    term: terms.find(t => Number(t.id) === ctx.term_id) ?? null,
    department: depts.find(d => Number(d.id) === ctx.department_id) ?? null,
    semester: semesters.find(s => Number(s.id) === ctx.semester_id) ?? null,
    section: sections.find(s => Number(s.id) === ctx.section_id) ?? null,
    options: {
      years: years.map(y => ({ id: Number(y.id), label: y.label })),
      terms: terms.filter(t => ctx.year_id == null || Number(t.year_id) === ctx.year_id)
        .map(t => ({ id: Number(t.id), year_id: Number(t.year_id), parity: t.parity })),
      departments: depts.filter(d => d.is_active).map(d => ({ id: Number(d.id), code: d.code, name: d.name })),
      semesters: termSemesters.map(s => ({ id: Number(s.id), semester_no: Number(s.semester_no) })),
      sections: sections.filter(s => s.is_active !== false && ctx.term_id != null && Number(s.term_id) === ctx.term_id &&
        links.some(link => link.is_active && Number(link.term_id) === Number(s.term_id) && Number(link.semester_id) === Number(s.semester_id)) &&
        (ctx.semester_id == null || Number(s.semester_id) === ctx.semester_id) &&
        (actor.role === 'ADMIN' || deptOfSem(Number(s.semester_id)) === actor.department_id) &&
        (ctx.department_id == null || deptOfSem(Number(s.semester_id)) === ctx.department_id) &&
        isCurrentSemesterNumber(semesters.find(x => Number(x.id) === Number(s.semester_id))?.semester_no ?? null) &&
        semesterMatchesParity(Number(semesters.find(x => Number(x.id) === Number(s.semester_id))?.semester_no),
          terms.find(t => Number(t.id) === ctx.term_id)?.parity as TermParity))
        .map(s => ({ id: Number(s.id), semester_id: Number(s.semester_id), section_name: s.section_name })),
    },
  };
}

export interface ContextInput {
  year_id?: number | null; term_id?: number | null; department_id?: number | null;
  semester_id?: number | null; section_id?: number | null;
}

export async function writeContext(store: Store, actor: PublicUser, sessionId: number, input: ContextInput) {
  return store.transaction(async (StoreTx: StoreTx) => {
    const session = await StoreTx.get('sessions', sessionId);
    if (!session) throw new HttpError(401, 'UNAUTHENTICATED', 'Session ended; sign in again');
    const current = contextOf(session);
    const scoped = DEPARTMENT_SCOPED_ROLES.includes(actor.role);

    let department_id = input.department_id !== undefined ? input.department_id : current.department_id;
    if (scoped) {
      if (input.department_id !== undefined && input.department_id !== actor.department_id) {
        throw forbidden('You can only work within your own department');
      }
      department_id = actor.department_id;
    }
    if (department_id != null) {
      const dept = await StoreTx.get('departments', department_id);
      if (!dept) throw new HttpError(422, 'REFERENCE', 'Department does not exist');
      if (!dept.is_active) throw new HttpError(422, 'INACTIVE', 'That department is inactive');
    }

    let year_id = input.year_id !== undefined ? input.year_id : current.year_id;
    const yearChanged = year_id !== current.year_id;
    if (year_id != null) {
      const year = await StoreTx.get('academic_years', year_id!);
      if (!year) throw new HttpError(422, 'REFERENCE', 'Academic year does not exist');
      if (year.is_active === false) throw new HttpError(422, 'INACTIVE', 'That academic year is inactive');
    }
    let term_id = input.term_id !== undefined ? input.term_id : (yearChanged ? null : current.term_id);
    const termChanged = term_id !== current.term_id;
    if (term_id != null) {
      const term = await StoreTx.get('terms', term_id);
      if (!term) throw new HttpError(422, 'REFERENCE', 'Term does not exist');
      const year = await StoreTx.get('academic_years', Number(term.year_id));
      if (term.is_active === false || year?.is_active === false) throw new HttpError(422, 'INACTIVE', 'That term or academic year is inactive');
      if (year_id == null || Number(term.year_id) !== year_id) {
        throw new HttpError(422, 'CONTEXT_MISMATCH', 'That term does not belong to the selected academic year');
      }
    }

    // Semester must be part of the chosen term and belong to the chosen department.
    const departmentChanged = department_id !== current.department_id;
    let semester_id = input.semester_id !== undefined ? input.semester_id : (termChanged || departmentChanged ? null : current.semester_id);
    if (semester_id != null) {
      try {
        await assertTermSemester(StoreTx, Number(term_id), semester_id);
      } catch (error) {
        if (error instanceof HttpError) throw new HttpError(422, 'CONTEXT_MISMATCH', error.message);
        throw error;
      }
      const semester = await StoreTx.get('semesters', semester_id);
      if (!semester || !isCurrentSemesterNumber(Number(semester.semester_no))) {
        throw new HttpError(422, 'CONTEXT_MISMATCH', 'Only Semesters 3 to 8 are available in the current workflow');
      }
      const scheme = await StoreTx.get('curriculum_schemes', Number(semester.scheme_id));
      const program = await StoreTx.get('programs', Number(scheme?.program_id));
      if (department_id != null && Number(program?.dept_id) !== department_id) {
        throw new HttpError(422, 'CONTEXT_MISMATCH', 'That semester belongs to a different department');
      }
    }
    // Division must belong to the chosen term and semester. Changing the semester clears it.
    let section_id = input.section_id !== undefined ? input.section_id : (semester_id !== current.semester_id ? null : current.section_id);
    if (section_id != null) {
      const section = await StoreTx.get('sections', section_id);
      if (!section || Number(section.term_id) !== term_id || Number(section.semester_id) !== semester_id) {
        throw new HttpError(422, 'CONTEXT_MISMATCH', 'That division does not belong to the selected term and semester');
      }
    }

    const next = { year_id, term_id, department_id, semester_id, section_id };
    await StoreTx.update('sessions', sessionId, next);
    await audit(StoreTx, actor.id, 'CONTEXT_CHANGED', 'sessions', sessionId, next);
    return next;
  });
}
