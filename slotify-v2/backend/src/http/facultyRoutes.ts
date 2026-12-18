import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Store } from '../index.js';
import { requirePermission, AuthedRequest } from './middleware.js';
import { HttpError, notFound } from './errors.js';
import * as f from '../faculty/service.js';
import { DAYS } from '../academic/timePolicy.js';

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
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const time = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Use HH:MM');
const day = z.enum(DAYS);
const hours = z.number().min(0).max(80);

const schemas = {
  designation: z.object({ code: z.string().min(2).max(30), name: z.string().min(2).max(80) }).strict(),
  designationPatch: z.object({ name: z.string().min(2).max(80).optional(), is_active: z.boolean().optional() }).strict(),
  profile: z.object({
    dept_id: z.number().int().positive(), name: z.string().min(2).max(120), short_name: z.string().max(60).nullable().optional(),
    staff_code: z.string().max(40).nullable().optional(), email: z.string().email().max(254).nullable().optional(),
    designation_id: z.number().int().positive().nullable().optional(), teaching_role: z.enum(['PRIMARY', 'TEACHING_ASSISTANT']).nullable().optional(),
  }).strict(),
  profilePatch: z.object({
    name: z.string().min(2).max(120).optional(), short_name: z.string().max(60).nullable().optional(),
    staff_code: z.string().max(40).nullable().optional(), email: z.string().email().max(254).nullable().optional(),
    designation_id: z.number().int().positive().nullable().optional(),
    teaching_role: z.enum(['PRIMARY', 'TEACHING_ASSISTANT']).nullable().optional(), is_active: z.boolean().optional(),
  }).strict(),
  link: z.object({ user_id: z.number().int().positive().nullable() }).strict(),
  service: z.object({ faculty_id: z.number().int().positive(), status: z.enum(['IN_SERVICE', 'ON_LEAVE', 'RELIEVED']),
    effective_from: date, effective_to: date.nullable().optional(), reason: z.string().max(255).nullable().optional() }).strict(),
  engagement: z.object({ faculty_id: z.number().int().positive(), min_weekly_hours: hours.nullable().optional(), max_weekly_hours: hours.nullable().optional(),
    max_teaching_days: z.number().int().nullable().optional(), morning_until: time.nullable().optional(), effective_from: date.nullable().optional(), effective_to: date.nullable().optional(),
    reason: z.string().max(255).nullable().optional() }).strict(),
  rule: z.object({ designation_id: z.number().int().positive(), year_id: z.number().int().positive(),
    max_weekly_hours: hours.nullable(), tolerance_hours: z.number().min(0).max(10).nullable(), status: z.enum(['VERIFIED', 'UNCONFIRMED']) }).strict(),
  rulePatch: z.object({ max_weekly_hours: hours.nullable().optional(), tolerance_hours: z.number().min(0).max(10).nullable().optional(),
    status: z.enum(['VERIFIED', 'UNCONFIRMED']).optional() }).strict().refine(value => Object.keys(value).length > 0, 'At least one field is required'),
  dutyType: z.object({ code: z.string().min(2).max(40), name: z.string().min(2).max(120) }).strict(),
  duty: z.object({ faculty_id: z.number().int().positive(), year_id: z.number().int().positive(), duty_type_id: z.number().int().positive(),
    weekly_hours: hours, note: z.string().max(255).nullable().optional() }).strict(),
  correction: z.object({ term_id: z.number().int().positive(), day_name: day, start_time: time, end_time: time,
    status: z.enum(['AVAILABLE', 'UNAVAILABLE']), reason: z.string().min(3).max(255) }).strict(),
};

export function facultyRouter(store: Store): Router {
  const r = Router();
  const read = requirePermission(store, 'academic.read');
  const manage = requirePermission(store, 'faculty.manage');

  r.get('/me', read, wrap(req => f.getMyProfile(store, req.auth!.user)));
  r.get('/me/workload', read, wrap(async req => {
    const profile = await f.getMyProfile(store, req.auth!.user);
    return f.workloadView(store, req.auth!.user, Number(profile.id), pid(String(req.query.year_id ?? '')));
  }));
  r.get('/me/assignments', read, wrap(req => f.myAssignments(store, req.auth!.user, pid(String(req.query.term_id ?? '')))));
  r.get('/me/schedule', read, wrap(req => {
    const from = typeof req.query.from === 'string' ? req.query.from : '';
    const to = typeof req.query.to === 'string' ? req.query.to : '';
    return f.myPublishedSchedule(store, req.auth!.user, pid(String(req.query.term_id ?? '')), from, to);
  }));

  r.get('/designations', read, wrap(() => f.listDesignations(store)));
  r.post('/designations', manage, wrap(req => f.createDesignation(store, req.auth!.user, parse(schemas.designation, req.body))));
  r.patch('/designations/:id', manage, wrap(req => f.updateDesignation(store, req.auth!.user, pid(req.params.id), parse(schemas.designationPatch, req.body))));
  r.delete('/designations/:id', manage, wrap(async req => { await f.deleteDesignation(store, req.auth!.user, pid(req.params.id)); return null; }));

  r.get('/profiles', read, wrap(req => f.listProfiles(store, req.auth!.user)));
  r.post('/profiles', manage, wrap(req => f.createProfile(store, req.auth!.user, parse(schemas.profile, req.body))));
  r.get('/profiles/:id', read, wrap(req => f.getProfile(store, req.auth!.user, pid(req.params.id))));
  r.patch('/profiles/:id', manage, wrap(req => f.updateProfile(store, req.auth!.user, pid(req.params.id), parse(schemas.profilePatch, req.body))));
  r.delete('/profiles/:id', manage, wrap(async req => { await f.deleteProfile(store, req.auth!.user, pid(req.params.id)); return null; }));
  r.put('/profiles/:id/login', manage, wrap(req => f.linkLogin(store, req.auth!.user, pid(req.params.id), parse(schemas.link, req.body).user_id)));

  r.get('/profiles/:id/service', read, wrap(req => f.listService(store, req.auth!.user, pid(req.params.id))));
  r.post('/service', manage, wrap(req => f.addService(store, req.auth!.user, parse(schemas.service, req.body))));

  r.get('/profiles/:id/engagements', read, wrap(req => f.listEngagements(store, req.auth!.user, pid(req.params.id))));
  r.post('/engagements', manage, wrap(req => f.addEngagement(store, req.auth!.user, parse(schemas.engagement, req.body))));

  r.get('/workload-rules', read, wrap(req => f.listWorkloadRules(store, pid(String(req.query.year_id ?? '')))));
  r.put('/workload-rules', manage, wrap(req => f.setWorkloadRule(store, req.auth!.user, parse(schemas.rule, req.body))));
  r.patch('/workload-rules/:id', manage, wrap(req => f.updateWorkloadRule(store, req.auth!.user, pid(req.params.id), parse(schemas.rulePatch, req.body))));

  r.get('/duty-types', read, wrap(() => f.listDutyTypes(store)));
  r.post('/duty-types', manage, wrap(req => f.createDutyType(store, req.auth!.user, parse(schemas.dutyType, req.body))));

  r.get('/profiles/:id/duties', read, wrap(req => f.listDuties(store, req.auth!.user, pid(req.params.id),
    req.query.year_id ? pid(String(req.query.year_id)) : undefined)));
  r.post('/duties', manage, wrap(req => f.addDuty(store, req.auth!.user, parse(schemas.duty, req.body))));
  r.delete('/duties/:id', manage, wrap(async req => { await f.removeDuty(store, req.auth!.user, pid(req.params.id)); return null; }));

  r.get('/profiles/:id/availability', read, wrap(req => f.getAvailability(store, req.auth!.user, pid(req.params.id), pid(String(req.query.term_id ?? '')))));
  r.post('/profiles/:id/availability/corrections', manage, wrap(req =>
    f.correctAvailability(store, req.auth!.user, pid(req.params.id), parse(schemas.correction, req.body))));

  r.get('/profiles/:id/workload', read, wrap(req => f.workloadView(store, req.auth!.user, pid(req.params.id), pid(String(req.query.year_id ?? '')))));
  return r;
}
