import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Store } from '../index.js';
import { requirePermission, AuthedRequest } from './middleware.js';
import { HttpError, notFound } from './errors.js';
import * as c from '../curriculum/service.js';
import * as o from '../curriculum/offerings.js';

const wrap = (fn: (req: AuthedRequest) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req as AuthedRequest)).then(out => {
    res.json({ data: out ?? null });
  }).catch(next);
const pid = (raw: string): number => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw notFound();
  return n;
};
const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) throw new HttpError(422, 'VALIDATION', r.error.issues.map(i => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return r.data;
};

const schemas = {
  subject: z.object({ dept_id: z.number().int().positive(), course_code: z.string().min(2).max(30), course_name: z.string().min(2).max(200),
    short_name: z.string().max(30).nullable().optional(), category: z.string().max(30).nullable().optional(), credits: z.number().nullable().optional() }).strict(),
  subjectPatch: z.object({ dept_id: z.number().int().positive().optional(), course_code: z.string().min(2).max(30).optional(),
    course_name: z.string().min(2).max(200).optional(), short_name: z.string().max(30).nullable().optional(),
    category: z.string().max(30).nullable().optional(), credits: z.number().nullable().optional(), is_active: z.boolean().optional() }).strict(),
  line: z.object({ semester_id: z.number().int().positive(), subject_id: z.number().int().positive(),
    course_code: z.string().min(2).max(30).optional(), course_name: z.string().min(2).max(200).optional(),
    category: z.string().max(30).nullable().optional(), credits: z.number().min(0).max(99.9).nullable().optional(),
    serial_no: z.number().int().nullable().optional(), elective_group: z.string().max(30).nullable().optional(),
    printed_structure: z.string().max(120).nullable().optional() }).strict(),
  linePatch: z.object({ subject_id: z.number().int().positive().optional(), course_code: z.string().min(2).max(30).optional(), course_name: z.string().min(2).max(200).optional(),
    category: z.string().max(30).nullable().optional(), credits: z.number().min(0).max(99.9).nullable().optional(),
    serial_no: z.number().int().nullable().optional(), elective_group: z.string().max(30).nullable().optional(),
    printed_structure: z.string().max(120).nullable().optional(), verification: z.enum(['UNVERIFIED', 'VERIFIED']).optional(),
    is_active: z.boolean().optional() }).strict(),
  component: z.object({ curriculum_line_id: z.number().int().positive(), component_type: z.enum(['THEORY', 'TUTORIAL', 'LAB', 'PROJECT', 'OTHER']),
    weekly_hours: z.number().min(0).max(40), session_minutes: z.number().int().min(15).max(240), must_be_consecutive: z.boolean().optional(),
    required_room_type_id: z.number().int().positive().nullable().optional(), batch_mode: z.enum(['NONE', 'FULL_HOURS_EACH', 'HOURS_SPLIT']),
    batches_per_division: z.number().int().min(1).max(10).optional() }).strict(),
  componentPatch: z.object({ component_type: z.enum(['THEORY', 'TUTORIAL', 'LAB', 'PROJECT', 'OTHER']).optional(),
    weekly_hours: z.number().min(0).max(40).optional(), session_minutes: z.number().int().min(15).max(240).optional(),
    must_be_consecutive: z.boolean().optional(), required_room_type_id: z.number().int().positive().nullable().optional() }).strict(),
};

export function curriculumRouter(store: Store): Router {
  const r = Router();
  const read = requirePermission(store, 'academic.read');
  const write = requirePermission(store, 'academic.write');
  r.get('/subjects', read, wrap(req => c.listSubjects(store, req.auth!.user)));
  r.post('/subjects', write, wrap(req => c.createSubject(store, req.auth!.user, parse(schemas.subject, req.body))));
  r.patch('/subjects/:id', write, wrap(req => c.updateSubject(store, req.auth!.user, pid(req.params.id), parse(schemas.subjectPatch, req.body))));
  r.delete('/subjects/:id', write, wrap(async req => { await c.removeSubject(store, req.auth!.user, pid(req.params.id)); return null; }));
  r.get('/semesters/:id/lines', read, wrap(req => c.listCurriculum(store, req.auth!.user, pid(req.params.id))));
  r.post('/lines', write, wrap(req => c.addCurriculumLine(store, req.auth!.user, parse(schemas.line, req.body))));
  r.patch('/lines/:id', write, wrap(req => c.updateCurriculumLine(store, req.auth!.user, pid(req.params.id), parse(schemas.linePatch, req.body))));
  r.delete('/lines/:id', write, wrap(async req => { await c.removeCurriculumLine(store, req.auth!.user, pid(req.params.id)); return null; }));
  r.get('/lines/:id/usable', read, wrap(req => c.usableForTimetable(store, pid(req.params.id))));
  r.get('/lines/:id/components', read, wrap(req => c.listComponents(store, req.auth!.user, pid(req.params.id))));
  r.post('/components', write, wrap(req => c.addComponent(store, req.auth!.user, parse(schemas.component, req.body))));
  r.patch('/components/:id', write, wrap(req => c.updateComponent(store, req.auth!.user, pid(req.params.id), parse(schemas.componentPatch, req.body))));
  r.delete('/components/:id', write, wrap(async req => { await c.removeComponent(store, req.auth!.user, pid(req.params.id)); return null; }));
  r.get('/semesters/:id/suggested-components', read, wrap(req => c.suggestedComponents(store, req.auth!.user, pid(req.params.id))));
  r.post('/suggested-components/apply', write, wrap(req => c.applySuggestedComponents(store, req.auth!.user, parse(z.object({
    semester_id: z.number().int().positive(),
    curriculum_line_ids: z.array(z.number().int().positive()).min(1).max(100),
    replace: z.boolean().optional(),
    rule: z.object({ practical_hours_per_credit: z.number().min(0.25).max(6), class_minutes: z.number().int().min(15).max(240),
      practical_as_one_block: z.boolean() }).strict().optional(),
  }).strict(), req.body))));
  r.get('/semesters/:id/checks', read, wrap(req => c.curriculumChecks(store, req.auth!.user, pid(req.params.id))));

  r.get('/offerings', read, wrap(req => o.listOfferings(store, req.auth!.user, pid(String(req.query.term_id ?? '')))));
  r.post('/offerings', write, wrap(req => o.createOffering(store, req.auth!.user, parse(z.object({ term_id: z.number().int().positive(), component_id: z.number().int().positive() }).strict(), req.body))));
  r.patch('/offerings/:id/cancel', write, wrap(req => o.cancelOffering(store, req.auth!.user, pid(req.params.id))));
  r.patch('/offerings/:id/status', write, wrap(req => o.updateOfferingStatus(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ status: z.enum(['ACTIVE', 'CANCELLED']) }).strict(), req.body).status)));
  r.get('/offerings/:id/audiences', read, wrap(req => o.listAudiences(store, req.auth!.user, pid(req.params.id))));
  r.post('/audiences', write, wrap(req => o.addAudience(store, req.auth!.user, parse(z.object({ offering_id: z.number().int().positive(), section_id: z.number().int().positive(),
    batch_id: z.number().int().positive().nullable().optional() }).strict(), req.body))));
  r.delete('/audiences/:id', write, wrap(async req => { await o.removeAudience(store, req.auth!.user, pid(req.params.id)); return null; }));

  r.get('/elective-options', read, wrap(req => o.listElectiveOptions(store, req.auth!.user, pid(String(req.query.term_id ?? '')), pid(String(req.query.semester_id ?? '')))));
  r.post('/elective-options', write, wrap(req => o.addElectiveOption(store, req.auth!.user, parse(z.object({ term_id: z.number().int().positive(),
    semester_id: z.number().int().positive(), elective_group: z.string().min(1).max(30), subject_id: z.number().int().positive(),
    seats: z.number().int().min(0).nullable().optional() }).strict(), req.body))));
  r.patch('/elective-options/:id', write, wrap(req => o.setElectiveSeats(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ seats: z.number().int().min(0).nullable() }).strict(), req.body).seats)));
  r.patch('/elective-options/:id/details', write, wrap(req => o.updateElectiveOption(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ elective_group: z.string().min(1).max(30).optional(), subject_id: z.number().int().positive().optional(),
      seats: z.number().int().min(0).nullable().optional(), is_active: z.boolean().optional() }).strict(), req.body))));
  r.delete('/elective-options/:id', write, wrap(async req => { await o.removeElectiveOption(store, req.auth!.user, pid(req.params.id)); return null; }));
  r.get('/terms/:id/offering-checks', read, wrap(req => o.offeringChecks(store, req.auth!.user, pid(req.params.id))));
  return r;
}
