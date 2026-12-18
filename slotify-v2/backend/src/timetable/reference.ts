import { Store } from '../index.js';
import { audit } from '../audit/audit.js';
import { forbidden, HttpError, notFound } from '../http/errors.js';
import type { PublicUser } from '../identity/service.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { deptOfSemester } from '../academic/structure.js';

export interface ReferenceTimetableEntry {
  semester_no: number;
  division: string;
  day_name: string;
  start_time: string;
  end_time: string;
  subject_code: string;
  subject_name: string;
  faculty_names: string;
  room_label: string;
  component: 'THEORY' | 'LAB' | 'PROJECT' | 'OTHER';
  batch_label: string | null;
}

export interface ReferenceTimetableInput {
  term_id: number;
  dept_id: number;
  title: string;
  source_filename: string;
  entries: ReferenceTimetableEntry[];
}

const scoped = (actor: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(actor.role);

function assertDepartment(actor: PublicUser, deptId: number) {
  if (scoped(actor) && actor.department_id !== deptId) throw notFound();
  if (actor.role !== 'ADMIN' && actor.role !== 'COORDINATOR') throw forbidden();
}

async function validateDivisions(store: Store, termId: number, deptId: number, entries: ReferenceTimetableEntry[]) {
  const [sections, semesters, schemes, programs] = await Promise.all([
    store.list('sections'), store.list('semesters'), store.list('curriculum_schemes'), store.list('programs'),
  ]);
  const departments = { schemes, programs };
  for (const entry of entries) {
    const section = sections.find(s => s.is_active && Number(s.term_id) === termId && String(s.section_name).toUpperCase() === entry.division &&
      semesters.some(sem => Number(sem.id) === Number(s.semester_id) && Number(sem.semester_no) === entry.semester_no &&
        deptOfSemester(departments, Number(sem.scheme_id)) === deptId));
    if (!section) {
      throw new HttpError(422, 'REFERENCE_DIVISION_NOT_FOUND',
        `Semester ${entry.semester_no} Division ${entry.division} is not configured for this term and department`);
    }
  }
}

export async function createReferenceTimetable(store: Store, actor: PublicUser, input: ReferenceTimetableInput) {
  assertDepartment(actor, input.dept_id);
  if (!(await store.get('terms', input.term_id))) throw notFound();
  await validateDivisions(store, input.term_id, input.dept_id, input.entries);
  return store.transaction(async StoreTx => {
    const saved = await StoreTx.insert('reference_timetable_imports', {
      term_id: input.term_id,
      dept_id: input.dept_id,
      title: input.title.trim(),
      source_filename: input.source_filename.trim(),
      entry_count: input.entries.length,
      entries: input.entries,
      created_by: actor.id,
    });
    await audit(StoreTx, actor.id, 'REFERENCE_TIMETABLE_IMPORTED', 'reference_timetable_imports', saved.id, {
      term_id: input.term_id, dept_id: input.dept_id, title: input.title.trim(), entry_count: input.entries.length,
    });
    return saved;
  });
}

export async function listReferenceTimetables(store: Store, actor: PublicUser, termId: number, deptId?: number) {
  if (!(await store.get('terms', termId))) throw notFound();
  if (scoped(actor)) {
    if (actor.department_id == null || (deptId != null && deptId !== actor.department_id)) throw notFound();
    deptId = actor.department_id;
  }
  return (await store.list('reference_timetable_imports'))
    .filter(row => Number(row.term_id) === termId && (deptId == null || Number(row.dept_id) === deptId))
    .sort((a, b) => Number(b.id) - Number(a.id));
}
