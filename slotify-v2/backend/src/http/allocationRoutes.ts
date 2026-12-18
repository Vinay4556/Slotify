import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Store } from '../index.js';
import { requirePermission, AuthedRequest } from './middleware.js';
import { HttpError, notFound } from './errors.js';
import * as al from '../allocation/service.js';
import * as demand from '../allocation/demand.js';
import * as preview from '../allocation/preview.js';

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

export function allocationRouter(store: Store): Router {
  const r = Router();
  const manage = requirePermission(store, 'assignments.manage');
  const finalize = requirePermission(store, 'assignments.finalize');

  const readScope = (req: AuthedRequest) => ({
    departmentId: req.query.department_id == null ? undefined : pid(String(req.query.department_id)),
    semesterIds: req.query.semester_ids == null ? undefined : String(req.query.semester_ids).split(',').map(pid),
  });

  r.get('/terms/:termId/demand', manage, wrap(req => { const s = readScope(req); return demand.allocationDemand(store, req.auth!.user, pid(req.params.termId), s.departmentId, s.semesterIds); }));
  r.get('/terms/:termId/readiness', manage, wrap(req => { const s = readScope(req); return demand.allocationReadiness(store, req.auth!.user, pid(req.params.termId), s.departmentId, s.semesterIds); }));
  r.get('/terms/:termId/audiences/:audienceId/eligible-faculty', manage, wrap(req =>
    demand.eligibleFaculty(store, req.auth!.user, pid(req.params.termId), pid(req.params.audienceId),
      req.query.department_id == null ? undefined : pid(String(req.query.department_id)), req.query.admin_override === 'true')));

  r.post('/terms/:termId/previews', manage, wrap(req => preview.createPreview(store, req.auth!.user, pid(req.params.termId), parse(z.object({
    department_id: z.number().int().positive().optional(), semester_ids: z.array(z.number().int().positive()).optional(), audience_ids: z.array(z.number().int().positive()).optional(),
    admin_override: z.boolean().optional(), override_reason: z.string().max(255).optional(), search_budget: z.number().int().positive().max(2000000).optional(),
  }).strict(), req.body))));
  r.get('/terms/:termId/previews', manage, wrap(req => preview.listPreviews(store, req.auth!.user, pid(req.params.termId), req.query.department_id == null ? undefined : pid(String(req.query.department_id)))));
  r.get('/previews/:id', manage, wrap(req => preview.getPreview(store, req.auth!.user, pid(req.params.id))));
  r.get('/previews/:id/validation', manage, wrap(req => preview.validatePreview(store, req.auth!.user, pid(req.params.id))));
  r.post('/previews/:id/apply', manage, wrap(req => preview.applyPreview(store, req.auth!.user, pid(req.params.id), parse(z.object({
    replace_drafts: z.boolean().default(false), accept_suboptimal: z.boolean().default(false), accept_partial: z.boolean().default(false),
  }).strict(), req.body) as { replace_drafts: boolean; accept_suboptimal: boolean; accept_partial: boolean })));

  r.get('/terms/:termId/workload-summary', manage, wrap(req => al.workloadSummary(store, req.auth!.user, pid(req.params.termId),
    req.query.department_id == null ? undefined : pid(String(req.query.department_id)))));
  r.get('/terms/:termId/plan', manage, wrap(req => al.plan(store, req.auth!.user, pid(req.params.termId))));
  r.post('/assignments', manage, wrap(req => al.assign(store, req.auth!.user, parse(z.object({
    audience_id: z.number().int().positive(), faculty_id: z.number().int().positive(), override_reason: z.string().max(255).nullable().optional(),
    subject_limit_override_reason: z.string().max(255).nullable().optional(),
  }).strict(), req.body))));
  r.delete('/assignments/:id', manage, wrap(req => al.revoke(store, req.auth!.user, pid(req.params.id))));
  r.post('/assignments/:id/lock', manage, wrap(req => al.setAssignmentLock(store, req.auth!.user, pid(req.params.id), parse(z.object({
    locked: z.boolean(), reason: z.string().min(3).max(255),
  }).strict(), req.body))));
  r.post('/assignments/:id/replace', manage, wrap(req => al.replace(store, req.auth!.user, pid(req.params.id), parse(z.object({
    faculty_id: z.number().int().positive(), effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reason: z.string().min(3).max(255),
    subject_limit_override_reason: z.string().max(255).nullable().optional(),
  }).strict(), req.body))));
  r.post('/terms/:termId/finalize', finalize, wrap(req => al.finalize(store, req.auth!.user, pid(req.params.termId))));
  r.get('/faculty/:id/workload', manage, wrap(req => al.workloadView(store, req.auth!.user, pid(req.params.id), pid(String(req.query.year_id ?? '')))));
  return r;
}
