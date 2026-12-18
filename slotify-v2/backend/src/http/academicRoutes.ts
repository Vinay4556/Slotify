import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Store } from '../index.js';
import { requirePermission, requireAnyPermission, AuthedRequest } from './middleware.js';
import { HttpError } from './errors.js';
import * as s from '../academic/structure.js';
import { DAYS, DepartmentTimePolicy } from '../academic/timePolicy.js';

const wrap = (fn: (req: AuthedRequest) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req as AuthedRequest)).then(out => {
    if (out !== undefined) res.json({ data: out });
    else res.status(204).end();
  }).catch(next);

const pid = (raw: string): number => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'NOT_FOUND', 'Not found');
  return n;
};
const optQuery = (v: unknown): number | undefined => (v === undefined || v === '' ? undefined : pid(String(v)));
const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(422, 'VALIDATION', r.error.issues.map(i => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
};

const time = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Use HH:MM');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const day = z.enum(DAYS);
const optId = z.number().int().positive().nullable().optional();

const schemas = {
  program: z.object({
    dept_id: z.number().int().positive(), program_code: z.string().min(1).max(30), program_name: z.string().min(2).max(150),
    degree_label: z.string().max(20).nullable().optional(), course_level: z.string().max(10).nullable().optional(),
    max_semesters: z.number().int().min(1).max(12).nullable().optional(),
  }).strict(),
  programPatch: z.object({
    dept_id: z.number().int().positive().optional(), program_code: z.string().min(1).max(30).optional(),
    program_name: z.string().min(2).max(150).optional(), degree_label: z.string().max(20).nullable().optional(),
    course_level: z.string().max(10).nullable().optional(), is_active: z.boolean().optional(),
    max_semesters: z.number().int().min(1).max(12).nullable().optional(),
  }).strict(),
  schemePatch: z.object({
    program_id: z.number().int().positive().optional(), scheme_code: z.string().min(2).max(30).optional(),
    effective_from: date.optional(), effective_to: date.nullable().optional(), is_active: z.boolean().optional(),
    notation: z.enum(['CREDIT_UNITS', 'HOURS']).nullable().optional(),
  }).strict(),
  semesterPatch: z.object({ scheme_id: z.number().int().positive().optional(), semester_no: z.number().int().optional(),
    parity: z.enum(['ODD', 'EVEN']).nullable().optional(), is_active: z.boolean().optional() }).strict(),
  categoryPatch: z.object({
    category_name: z.string().min(2).max(80).optional(), allotment_note_label: z.string().max(60).nullable().optional(),
    is_active: z.boolean().optional(),
  }).strict(),
  scheme: z.object({ program_id: z.number().int().positive(), scheme_code: z.string().min(2).max(30), effective_from: date, effective_to: date.nullable().optional(),
    notation: z.enum(['CREDIT_UNITS', 'HOURS']).nullable().optional() }).strict(),
  semester: z.object({ scheme_id: z.number().int().positive(), semester_no: z.number().int(), parity: z.enum(['ODD', 'EVEN']).nullable().optional() }).strict(),
  link: z.object({ term_id: z.number().int().positive(), semester_id: z.number().int().positive(), planned_division_count: z.number().int().nullable().optional() }).strict(),
  linkPatch: z.object({ planned_division_count: z.number().int().nullable().optional(), is_active: z.boolean().optional() }).strict(),
  category: z.object({ category_code: z.string().min(2).max(30), category_name: z.string().min(2).max(80), allotment_note_label: z.string().max(60).nullable().optional() }).strict(),
  section: z.object({
    term_id: z.number().int().positive(), semester_id: z.number().int().positive(), section_name: z.string().min(1).max(10),
    division_category_id: optId, strength: z.number().int().nullable().optional(),
  }).strict(),
  sectionPatch: z.object({
    term_id: z.number().int().positive().optional(), semester_id: z.number().int().positive().optional(),
    section_name: z.string().min(1).max(10).optional(), division_category_id: optId,
    strength: z.number().int().nullable().optional(), is_active: z.boolean().optional(),
  }).strict(),
  batch: z.object({ section_id: z.number().int().positive(), batch_name: z.string().min(1).max(10), strength: z.number().int().nullable().optional() }).strict(),
  departmentPolicy: z.object({
    day_start: time, latest_end: time, period_minutes: z.number().int().min(15).max(120).refine(n => n % 15 === 0), working_days: z.array(day).min(1).max(7),
    unavailable_windows: z.array(z.object({ day_name: day, start: time, end: time, label: z.string().min(1).max(40), kind: z.enum(['BREAK', 'LUNCH']) }).strict()).max(28).default([]),
    /** Structured breaks: start times only. When given, the stored windows are derived (30 and 60 minutes). */
    morning_break_start: time.nullable().optional(),
    lunch_start: time.nullable().optional(),
  }).strict(),
};

export function academicRouter(store: Store): Router {
  const r = Router();
  const read = requirePermission(store, 'academic.read');
  const write = requirePermission(store, 'academic.write');

  r.get('/programs', read, wrap(req => s.listPrograms(store, req.auth!.user)));
  r.post('/programs', write, wrap(async (req, res?: unknown) => s.createProgram(store, req.auth!.user, parse(schemas.program, req.body))));
  r.patch('/programs/:id', write, wrap(req => s.updateProgram(store, req.auth!.user, pid(req.params.id), parse(schemas.programPatch, req.body))));

  r.get('/schemes', read, wrap(req => s.listSchemes(store, req.auth!.user)));
  r.post('/schemes', write, wrap(req => s.createScheme(store, req.auth!.user, parse(schemas.scheme, req.body))));
  r.patch('/schemes/:id', write, wrap(req => s.updateScheme(store, req.auth!.user, pid(req.params.id), parse(schemas.schemePatch, req.body))));

  r.get('/semesters', read, wrap(req => s.listSemesters(store, req.auth!.user)));
  r.post('/semesters', write, wrap(req => s.createSemester(store, req.auth!.user, parse(schemas.semester, req.body))));
  r.patch('/semesters/:id', write, wrap(req => s.updateSemester(store, req.auth!.user, pid(req.params.id), parse(schemas.semesterPatch, req.body))));

  r.get('/term-semesters', read, wrap(req => s.listTermSemesters(store, req.auth!.user, optQuery(req.query.term_id))));
  r.post('/term-semesters', write, wrap(req => s.linkSemesterToTerm(store, req.auth!.user, parse(schemas.link, req.body))));
  r.patch('/term-semesters/:id', write, wrap(req => s.updateTermSemester(store, req.auth!.user, pid(req.params.id), parse(schemas.linkPatch, req.body))));
  r.post('/terms/:id/configure-semesters', write, wrap(req => s.configureTermSemesters(store, req.auth!.user, pid(req.params.id))));

  r.get('/categories', read, wrap(() => s.listCategories(store)));
  r.post('/categories', write, wrap(req => s.createCategory(store, req.auth!.user, parse(schemas.category, req.body))));
  r.patch('/categories/:id', write, wrap(req => s.updateCategory(store, req.auth!.user, pid(req.params.id), parse(schemas.categoryPatch, req.body))));

  r.get('/sections', read, wrap(req => s.listSections(store, req.auth!.user, {
    term_id: optQuery(req.query.term_id), semester_id: optQuery(req.query.semester_id),
  })));
  r.post('/sections', write, wrap(req => s.createSection(store, req.auth!.user, parse(schemas.section, req.body))));
  r.patch('/sections/:id', write, wrap(req => s.updateSection(store, req.auth!.user, pid(req.params.id), parse(schemas.sectionPatch, req.body))));

  // Batch-based division splitting is deliberately disabled for this department; legacy records remain in storage only.

  // Department time rules apply to every linked semester and division in that department.
  r.get('/departments/:deptId/time-policy', read, wrap(req => s.getDepartmentPolicy(store, req.auth!.user, pid(req.params.deptId))));
  r.put('/departments/:deptId/time-policy', requireAnyPermission(store, ['academic.write', 'timing.manage']), wrap(req => s.setDepartmentPolicy(store, req.auth!.user, pid(req.params.deptId), parse(schemas.departmentPolicy, req.body) as DepartmentTimePolicy)));
  r.get('/departments/:deptId/time-grid', read, wrap(req => s.previewDepartmentGrid(store, req.auth!.user, pid(req.params.deptId))));
  r.get('/departments/:deptId/terms/:termId/slots', read, wrap(req => s.listDepartmentSlots(store, req.auth!.user, pid(req.params.deptId), pid(req.params.termId))));
  r.post('/departments/:deptId/terms/:termId/slots/generate', write, wrap(req => s.regenerateDepartmentSlots(store, req.auth!.user, pid(req.params.deptId), pid(req.params.termId))));

  r.get('/checks/:termId', read, wrap(req => s.structureChecks(store, req.auth!.user, pid(req.params.termId))));
  return r;
}
