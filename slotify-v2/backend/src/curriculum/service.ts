import { Store, Row } from '../index.js';
import { audit } from '../audit/audit.js';
import { HttpError, notFound, forbidden } from '../http/errors.js';
import { toHttp } from '../identity/service.js';
import type { PublicUser } from '../identity/service.js';
import { DEPARTMENT_SCOPED_ROLES } from '../security/permissions.js';
import { planComponent, electiveGroupWarnings, ComponentInput } from './rules.js';
import { suggestComponents, DEFAULT_LTP_RULE, LtpRule, SuggestedComponent } from './ltp.js';
import { deptOfSemester } from '../academic/structure.js';
import { referenceLabels } from '../store/references.js';

const check = (ok: boolean, msg: string) => { if (!ok) throw new HttpError(422, 'VALIDATION', msg); };
const scoped = (u: PublicUser) => DEPARTMENT_SCOPED_ROLES.includes(u.role);

// ---------- Shared subject catalogue (defaults only; each year keeps its own copy) ----------
export async function listSubjects(store: Store, actor: PublicUser): Promise<Row[]> {
  return (await store.list('subjects')).filter(s => !scoped(actor) || Number(s.dept_id) === actor.department_id)
    .sort((a, b) => String(a.course_code).localeCompare(String(b.course_code)));
}

export async function updateSubject(store: Store, actor: PublicUser, id: number, patch: {
  dept_id?: number; course_code?: string; course_name?: string; short_name?: string | null;
  category?: string | null; credits?: number | null; is_active?: boolean;
}): Promise<Row> {
  const subject = await store.get('subjects', id);
  if (!subject || (scoped(actor) && Number(subject.dept_id) !== actor.department_id)) throw notFound();
  const deptId = patch.dept_id ?? Number(subject.dept_id);
  if (scoped(actor) && deptId !== actor.department_id) throw notFound();
  if (patch.dept_id !== undefined && deptId !== Number(subject.dept_id)) {
    const uses = await referenceLabels(store, 'subjects', id);
    if (uses.length) throw new HttpError(409, 'IN_USE', `Cannot move ${subject.course_code} to another department; used by ${uses.join(', ')}`);
  }
  const code = patch.course_code?.trim().toUpperCase();
  if (code != null) check(/^[A-Z0-9][A-Z0-9._-]{1,29}$/.test(code), 'Course code: letters and digits, up to 30 characters');
  if (patch.course_name != null) check(patch.course_name.trim().length >= 2, 'Course name is required');
  try {
    return await store.transaction(async StoreTx => {
      if (patch.dept_id !== undefined && deptId !== Number(subject.dept_id)) {
        const dept = await StoreTx.get('departments', deptId);
        if (!dept) throw new HttpError(422, 'REFERENCE', 'Department does not exist');
        if (dept.is_active === false) throw new HttpError(422, 'INACTIVE', 'That department is inactive');
      }
      const next = { ...patch, ...(code == null ? {} : { course_code: code }),
        ...(patch.course_name == null ? {} : { course_name: patch.course_name.trim() }),
        ...(patch.short_name === undefined ? {} : { short_name: patch.short_name?.trim() || null }),
        ...(patch.category === undefined ? {} : { category: patch.category?.trim() || null }) };
      const row = await StoreTx.update('subjects', id, next);
      await audit(StoreTx, actor.id, 'SUBJECT_UPDATED', 'subjects', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function removeSubject(store: Store, actor: PublicUser, id: number): Promise<void> {
  const subject = await store.get('subjects', id);
  if (!subject || (scoped(actor) && Number(subject.dept_id) !== actor.department_id)) throw notFound();
  const uses = await referenceLabels(store, 'subjects', id);
  if (uses.length) throw new HttpError(409, 'IN_USE', `Cannot delete ${subject.course_code}; used by ${uses.join(', ')}. Deactivate it instead.`);
  try {
    await store.transaction(async StoreTx => {
      await StoreTx.remove('subjects', id);
      await audit(StoreTx, actor.id, 'SUBJECT_DELETED', 'subjects', id, { course_code: subject.course_code });
    });
  } catch (e) { throw toHttp(e); }
}

export async function createSubject(store: Store, actor: PublicUser, input: {
  dept_id: number; course_code: string; course_name: string; short_name?: string | null; category?: string | null; credits?: number | null;
}): Promise<Row> {
  if (scoped(actor) && input.dept_id !== actor.department_id) throw notFound();
  const code = input.course_code.trim().toUpperCase();
  check(/^[A-Z0-9][A-Z0-9._-]{1,29}$/.test(code), 'Course code: letters and digits, up to 30 characters');
  check(input.course_name.trim().length >= 2, 'Course name is required');
  try {
    return await store.transaction(async StoreTx => {
      const dept = await StoreTx.get('departments', input.dept_id);
      if (!dept) throw new HttpError(422, 'REFERENCE', 'Department does not exist');
      if (!dept.is_active) throw new HttpError(422, 'INACTIVE', 'That department is inactive');
      const row = await StoreTx.insert('subjects', { dept_id: input.dept_id, course_code: code, course_name: input.course_name.trim(),
        short_name: input.short_name?.trim() || null, category: input.category?.trim() || null, credits: input.credits ?? null, is_active: true });
      await audit(StoreTx, actor.id, 'SUBJECT_CREATED', 'subjects', row.id, { course_code: code });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

async function subjectDept(store: Store, subjectId: number): Promise<number | null> {
  const s = await store.get('subjects', subjectId);
  return s ? Number(s.dept_id) : null;
}

// ---------- Scheme-level curriculum lines ----------
async function semesterDept(store: Store, semesterId: number): Promise<number | null> {
  const all = { schemes: await store.list('curriculum_schemes'), programs: await store.list('programs') };
  const sem = await store.get('semesters', semesterId);
  return sem ? deptOfSemester(all, Number(sem.scheme_id)) : null;
}

export async function listCurriculum(store: Store, actor: PublicUser, semesterId: number): Promise<Row[]> {
  const dept = await semesterDept(store, semesterId);
  if (dept == null || (scoped(actor) && dept !== actor.department_id)) throw notFound();
  return (await store.list('curriculum_lines')).filter(l => Number(l.semester_id) === semesterId)
    .sort((a, b) => Number(a.serial_no ?? 9999) - Number(b.serial_no ?? 9999));
}

/**
 * Adds a subject to a semester of one scheme. The name, category and credits are copied onto the line
 * (this year's own copy); the shared subject is only a default and is never changed by this action.
 */
export async function addCurriculumLine(store: Store, actor: PublicUser, input: {
  semester_id: number; subject_id: number; course_code?: string; course_name?: string; category?: string | null; credits?: number | null;
  serial_no?: number | null; elective_group?: string | null; printed_structure?: string | null;
}): Promise<Row> {
  const dept = await semesterDept(store, input.semester_id);
  if (dept == null || (scoped(actor) && dept !== actor.department_id)) throw notFound();
  if ((await subjectDept(store, input.subject_id)) !== dept) throw new HttpError(422, 'WRONG_DEPARTMENT', 'That subject belongs to a different department');
  const group = input.elective_group?.trim().toUpperCase() || null;
  check(group == null || /^[A-Z0-9_-]{1,30}$/.test(group), 'Elective group: letters, digits, dash or underscore');
  try {
    return await store.transaction(async StoreTx => {
      const subject = await StoreTx.get('subjects', input.subject_id);
      if (!subject) throw new HttpError(422, 'REFERENCE', 'Subject does not exist');
      if (subject.is_active === false) throw new HttpError(422, 'INACTIVE', 'That subject is inactive');
      if ((await StoreTx.list('curriculum_lines')).some(l => Number(l.semester_id) === input.semester_id && Number(l.subject_id) === input.subject_id)) {
        throw new HttpError(409, 'DUPLICATE', 'This subject is already in this semester');
      }
      const row = await StoreTx.insert('curriculum_lines', {
        semester_id: input.semester_id, subject_id: input.subject_id,
        course_code: (input.course_code ?? subject.course_code).trim().toUpperCase(),
        course_name: (input.course_name ?? subject.course_name).trim(),
        category: input.category ?? subject.category ?? null,
        credits: input.credits ?? (subject.credits == null ? null : Number(subject.credits)),
        serial_no: input.serial_no ?? null, elective_group: group,
        printed_structure: input.printed_structure?.trim() || null,
        verification: 'UNVERIFIED', is_active: true,
      });
      await audit(StoreTx, actor.id, 'CURRICULUM_LINE_ADDED', 'curriculum_lines', row.id, { semester_id: input.semester_id });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

/** Only the coordinator marks a line verified. Changes to a verified line return it to UNVERIFIED. */
export async function updateCurriculumLine(store: Store, actor: PublicUser, id: number, patch: {
  subject_id?: number; course_code?: string; course_name?: string; category?: string | null; credits?: number | null; serial_no?: number | null;
  elective_group?: string | null; printed_structure?: string | null; verification?: 'UNVERIFIED' | 'VERIFIED'; is_active?: boolean;
}): Promise<Row> {
  const line = await store.get('curriculum_lines', id);
  if (!line) throw notFound();
  const dept = await semesterDept(store, Number(line.semester_id));
  if (dept == null || (scoped(actor) && dept !== actor.department_id)) throw notFound();
  const replacementSubject = patch.subject_id === undefined || patch.subject_id === Number(line.subject_id)
    ? null : await store.get('subjects', patch.subject_id);
  if (patch.subject_id !== undefined && patch.subject_id !== Number(line.subject_id)) {
    if (!replacementSubject) throw new HttpError(422, 'REFERENCE', 'Subject does not exist');
    if (Number(replacementSubject.dept_id) !== dept) throw new HttpError(422, 'WRONG_DEPARTMENT', 'That subject belongs to a different department');
    if (replacementSubject.is_active === false) throw new HttpError(422, 'INACTIVE', 'That subject is inactive');
  }
  if (patch.verification === 'VERIFIED' && actor.role !== 'ADMIN') throw forbidden('Only the coordinator verifies curriculum values');
  const editsContent = ['subject_id', 'course_code', 'course_name', 'category', 'credits', 'printed_structure'].some(k => (patch as Record<string, unknown>)[k] !== undefined);
  try {
    return await store.transaction(async StoreTx => {
      const next: Record<string, unknown> = { ...patch };
      if (editsContent && patch.verification === undefined) next.verification = 'UNVERIFIED';
      if (replacementSubject) {
        next.subject_id = patch.subject_id;
        if (patch.course_code === undefined) next.course_code = replacementSubject.course_code;
        if (patch.course_name === undefined) next.course_name = replacementSubject.course_name;
        if (patch.category === undefined) next.category = replacementSubject.category ?? null;
        if (patch.credits === undefined) next.credits = replacementSubject.credits ?? null;
      }
      if (patch.course_code) next.course_code = patch.course_code.trim().toUpperCase();
      if (patch.course_name) next.course_name = patch.course_name.trim();
      const row = await StoreTx.update('curriculum_lines', id, next);
      await audit(StoreTx, actor.id, 'CURRICULUM_LINE_UPDATED', 'curriculum_lines', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function removeCurriculumLine(store: Store, actor: PublicUser, id: number): Promise<void> {
  const line = await store.get('curriculum_lines', id);
  if (!line) throw notFound();
  const dept = await semesterDept(store, Number(line.semester_id));
  if (dept == null || (scoped(actor) && dept !== actor.department_id)) throw notFound();
  const uses = await referenceLabels(store, 'curriculum_lines', id);
  if (uses.length) throw new HttpError(409, 'IN_USE', `Cannot delete ${line.course_code}; used by ${uses.join(', ')}. Deactivate it instead.`);
  try {
    await store.transaction(async StoreTx => {
      await StoreTx.remove('curriculum_lines', id);
      await audit(StoreTx, actor.id, 'CURRICULUM_LINE_DELETED', 'curriculum_lines', id, { course_code: line.course_code });
    });
  } catch (e) { throw toHttp(e); }
}

// ---------- Components of a curriculum line ----------
export async function listComponents(store: Store, actor: PublicUser, lineId: number): Promise<Row[]> {
  const line = await store.get('curriculum_lines', lineId);
  if (!line) throw notFound();
  const dept = await semesterDept(store, Number(line.semester_id));
  if (dept == null || (scoped(actor) && dept !== actor.department_id)) throw notFound();
  return (await store.list('subject_components')).filter(c => Number(c.curriculum_line_id) === lineId);
}

function componentInput(c: Record<string, unknown>): ComponentInput {
  return {
    component_type: c.component_type as ComponentInput['component_type'],
    weekly_hours: Number(c.weekly_hours),
    session_minutes: Number(c.session_minutes),
    batch_mode: c.batch_mode as ComponentInput['batch_mode'],
    batches_per_division: Number(c.batches_per_division ?? 1),
    required_room_type_id: c.required_room_type_id == null ? null : Number(c.required_room_type_id),
  };
}

/** Hours are always entered. They are never worked out from the printed L-T-P text. */
export async function addComponent(store: Store, actor: PublicUser, input: {
  curriculum_line_id: number; component_type: ComponentInput['component_type']; weekly_hours: number; session_minutes: number;
  must_be_consecutive?: boolean; required_room_type_id?: number | null; batch_mode: ComponentInput['batch_mode']; batches_per_division?: number;
}): Promise<{ component: Row; plan: ReturnType<typeof planComponent> }> {
  const line = await store.get('curriculum_lines', input.curriculum_line_id);
  if (!line) throw notFound();
  const dept = await semesterDept(store, Number(line.semester_id));
  if (dept == null || (scoped(actor) && dept !== actor.department_id)) throw notFound();
  if (input.batch_mode !== 'NONE' || (input.batches_per_division ?? 1) !== 1) {
    throw new HttpError(422, 'BATCHES_DISABLED', 'Batch-based components are not used in this department; all classes run as whole divisions');
  }
  const plan = planComponent(componentInput({ ...input, batches_per_division: input.batches_per_division ?? 1 }));
  const errors = plan.messages.filter(m => m.severity === 'ERROR');
  if (errors.length) throw new HttpError(422, 'VALIDATION', errors.map(e => e.message).join('; '));
  try {
    const component = await store.transaction(async StoreTx => {
      if (input.required_room_type_id != null && !(await StoreTx.get('room_types', input.required_room_type_id))) {
        throw new HttpError(422, 'REFERENCE', 'Room type does not exist');
      }
      const row = await StoreTx.insert('subject_components', { curriculum_line_id: input.curriculum_line_id, component_type: input.component_type,
        weekly_hours: input.weekly_hours, session_minutes: input.session_minutes, batch_mode: input.batch_mode,
        must_be_consecutive: input.must_be_consecutive ?? false, required_room_type_id: input.required_room_type_id ?? null,
        batches_per_division: input.batches_per_division ?? 1 });
      // Components change what the line means, so the line must be verified again.
      await StoreTx.update('curriculum_lines', input.curriculum_line_id, { verification: 'UNVERIFIED' });
      await audit(StoreTx, actor.id, 'COMPONENT_ADDED', 'subject_components', row.id, { curriculum_line_id: input.curriculum_line_id });
      return row;
    });
    return { component, plan };
  } catch (e) { throw toHttp(e); }
}

export async function updateComponent(store: Store, actor: PublicUser, id: number, patch: {
  component_type?: ComponentInput['component_type']; weekly_hours?: number; session_minutes?: number;
  must_be_consecutive?: boolean; required_room_type_id?: number | null;
}): Promise<Row> {
  const component = await store.get('subject_components', id);
  if (!component) throw notFound();
  const line = await store.get('curriculum_lines', Number(component.curriculum_line_id));
  const dept = line ? await semesterDept(store, Number(line.semester_id)) : null;
  if (dept == null || (scoped(actor) && dept !== actor.department_id)) throw notFound();
  const next = { ...component, ...patch };
  const plan = planComponent(componentInput(next));
  const errors = plan.messages.filter(m => m.severity === 'ERROR');
  if (errors.length) throw new HttpError(422, 'VALIDATION', errors.map(e => e.message).join('; '));
  try {
    return await store.transaction(async StoreTx => {
      if (patch.required_room_type_id != null && patch.required_room_type_id !== component.required_room_type_id) {
        const type = await StoreTx.get('room_types', patch.required_room_type_id);
        if (!type) throw new HttpError(422, 'REFERENCE', 'Room type does not exist');
        if (type.is_active === false) throw new HttpError(422, 'INACTIVE', 'That room type is inactive');
      }
      const row = await StoreTx.update('subject_components', id, patch);
      await StoreTx.update('curriculum_lines', Number(component.curriculum_line_id), { verification: 'UNVERIFIED' });
      await audit(StoreTx, actor.id, 'COMPONENT_UPDATED', 'subject_components', id, { ...patch });
      return row;
    });
  } catch (e) { throw toHttp(e); }
}

export async function removeComponent(store: Store, actor: PublicUser, id: number): Promise<void> {
  const comp = await store.get('subject_components', id);
  if (!comp) throw notFound();
  const line = await store.get('curriculum_lines', Number(comp.curriculum_line_id));
  const dept = line ? await semesterDept(store, Number(line.semester_id)) : null;
  if (dept == null || (scoped(actor) && dept !== actor.department_id)) throw notFound();
  try {
    await store.transaction(async StoreTx => {
      await StoreTx.remove('subject_components', id);
      await StoreTx.update('curriculum_lines', Number(comp.curriculum_line_id), { verification: 'UNVERIFIED' });
      await audit(StoreTx, actor.id, 'COMPONENT_REMOVED', 'subject_components', id, null);
    });
  } catch (e) { throw toHttp(e); }
}

/**
 * The gate the timetable generator must use: a line is usable only when a coordinator has verified
 * it and every component has entered hours. Returns the reasons it is not usable.
 */
export async function usableForTimetable(store: Store, lineId: number): Promise<{ usable: boolean; reasons: string[] }> {
  const line = await store.get('curriculum_lines', lineId);
  if (!line) return { usable: false, reasons: ['Curriculum line not found'] };
  const reasons: string[] = [];
  if (line.is_active === false) reasons.push('Curriculum line is inactive');
  const subject = await store.get('subjects', Number(line.subject_id));
  if (!subject || subject.is_active === false) reasons.push('Subject is inactive');
  if (line.verification !== 'VERIFIED') reasons.push('Curriculum values are not verified by the coordinator');
  const comps = (await store.list('subject_components')).filter(c => Number(c.curriculum_line_id) === lineId);
  if (comps.length === 0) reasons.push('No components with entered hours');
  for (const c of comps) if (!(Number(c.weekly_hours) > 0)) reasons.push(`Component ${c.component_type} has no entered hours`);
  return { usable: reasons.length === 0, reasons };
}

// ---------- Checks ----------
export async function curriculumChecks(store: Store, actor: PublicUser, semesterId: number) {
  const lines = await listCurriculum(store, actor, semesterId);
  const comps = await store.list('subject_components');
  const out: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; code: string; message: string }> = [];
  const codes = new Map<string, number>();
  for (const l of lines) {
    codes.set(String(l.course_code), (codes.get(String(l.course_code)) ?? 0) + 1);
    const mine = comps.filter(c => Number(c.curriculum_line_id) === Number(l.id));
    if (mine.length === 0) out.push({ severity: 'WARNING', code: 'SUBJECT_HAS_NO_COMPONENTS', message: `${l.course_code} has no components yet` });
    for (const c of mine) {
      if (c.batch_mode !== 'NONE' || Number(c.batches_per_division ?? 1) !== 1) {
        out.push({ severity: 'ERROR', code: 'BATCHES_DISABLED',
          message: `${l.course_code}: batch-based components are disabled; all classes must run as whole divisions` });
      }
      for (const m of planComponent(componentInput(c)).messages) {
        out.push({ severity: m.severity, code: m.code, message: `${l.course_code}: ${m.message}` });
      }
    }
    if (l.verification !== 'VERIFIED') out.push({ severity: 'INFO', code: 'NOT_VERIFIED', message: `${l.course_code} is not verified; the timetable will not use it` });
  }
  for (const [code, n] of codes) {
    if (n > 1) out.push({ severity: 'WARNING', code: 'DUPLICATE_CODE_IN_SEMESTER', message: `Course code ${code} appears ${n} times in this semester; check before approving` });
  }
  const groups = new Map<string, number>();
  for (const l of lines) if (l.elective_group) groups.set(String(l.elective_group), (groups.get(String(l.elective_group)) ?? 0) + 1);
  out.push(...electiveGroupWarnings(groups).map(w => ({ severity: 'WARNING' as const, ...w })));
  return out;
}

// ---------- Suggesting parts from the printed L-T-P ----------

/**
 * Reads the printed L-T-P of each subject in a semester and suggests its parts. Nothing is saved.
 * A subject that already has parts is shown as such, so existing hours are never quietly replaced.
 */
export async function suggestedComponents(store: Store, actor: PublicUser, semesterId: number, rule: LtpRule = DEFAULT_LTP_RULE) {
  const lines = await listCurriculum(store, actor, semesterId);
  const comps = await store.list('subject_components');
  return lines.map(l => {
    const mine = comps.filter(c => Number(c.curriculum_line_id) === Number(l.id));
    const reading = suggestComponents(l.printed_structure == null ? null : String(l.printed_structure), rule);
    return {
      curriculum_line_id: Number(l.id),
      course_code: String(l.course_code),
      course_name: String(l.course_name),
      printed_structure: l.printed_structure ?? null,
      has_components: mine.length > 0,
      existing: mine.map(c => ({ component_type: c.component_type, weekly_hours: Number(c.weekly_hours), session_minutes: Number(c.session_minutes) })),
      suggested: reading.components,
      notes: reading.notes,
    };
  });
}

/**
 * Saves the suggested parts for the chosen subjects. A subject that already has parts is skipped unless
 * `replace` is asked for, and then its parts are replaced in the same step. Each subject returns to
 * UNVERIFIED, because its hours have changed.
 */
export async function applySuggestedComponents(store: Store, actor: PublicUser, input: {
  semester_id: number; curriculum_line_ids: number[]; replace?: boolean; rule?: LtpRule;
}) {
  const rule = input.rule ?? DEFAULT_LTP_RULE;
  const all = await suggestedComponents(store, actor, input.semester_id, rule);
  const chosen = all.filter(x => input.curriculum_line_ids.includes(x.curriculum_line_id));
  const unknown = input.curriculum_line_ids.filter(id => !all.some(x => x.curriculum_line_id === id));
  if (unknown.length) throw new HttpError(422, 'NOT_IN_SEMESTER', 'Some subjects are not in this semester');
  const withNothing = chosen.filter(x => x.suggested.length === 0).map(x => x.course_code);
  if (withNothing.length) {
    throw new HttpError(422, 'NOTHING_TO_SUGGEST', `No hours can be read for ${withNothing.join(', ')}. Enter them by hand.`);
  }
  const blocked = chosen.filter(x => x.has_components && !input.replace).map(x => x.course_code);
  if (blocked.length) {
    throw new HttpError(409, 'ALREADY_HAS_PARTS', `${blocked.join(', ')} already has parts. Choose to replace them if that is intended.`);
  }
  try {
    return await store.transaction(async StoreTx => {
      let created = 0; let replaced = 0;
      for (const x of chosen) {
        if (x.has_components) {
          for (const old of (await StoreTx.list('subject_components')).filter(c => Number(c.curriculum_line_id) === x.curriculum_line_id)) {
            await StoreTx.remove('subject_components', old.id);
            replaced++;
          }
        }
        for (const c of x.suggested as SuggestedComponent[]) {
          await StoreTx.insert('subject_components', {
            curriculum_line_id: x.curriculum_line_id, component_type: c.component_type, weekly_hours: c.weekly_hours,
            session_minutes: c.session_minutes, batch_mode: 'NONE', must_be_consecutive: c.component_type === 'LAB',
            required_room_type_id: null, batches_per_division: 1,
          });
          created++;
        }
        await StoreTx.update('curriculum_lines', x.curriculum_line_id, { verification: 'UNVERIFIED' });
      }
      await audit(StoreTx, actor.id, 'COMPONENTS_SUGGESTED_APPLIED', 'curriculum_lines', input.semester_id,
        { subjects: chosen.map(x => x.course_code), created, replaced, rule });
      return { subjects: chosen.length, parts_created: created, parts_replaced: replaced,
        note: 'Labs have no room type and no batches yet: set those before generating a timetable.' };
    });
  } catch (e) { throw toHttp(e); }
}
