import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Store } from '../index.js';
import { requirePermission, AuthedRequest } from './middleware.js';
import { HttpError, notFound } from './errors.js';
import * as tt from '../timetable/service.js';
import * as ed from '../timetable/edit.js';
import * as pub from '../timetable/publish.js';
import * as reference from '../timetable/reference.js';
import { readContext } from '../identity/context.js';
import { generateTimetableWorkbook } from '../reports/excel.js';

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

export function timetableRouter(store: Store): Router {
  const r = Router();
  const generate = requirePermission(store, 'timetable.generate');
  const viewDrafts = requirePermission(store, 'timetable.view_drafts');
  const viewPublished = requirePermission(store, 'timetable.view_published');

  // Dry run by default: the result is shown but not saved. save: true stores a draft version.
  r.post('/terms/:termId/generate', generate, wrap(async req => {
    const context = await readContext(store, req.auth!.user, req.auth!.session);
    return tt.generate(store, req.auth!.user, pid(req.params.termId),
      { save: parse(z.object({ save: z.boolean().optional() }).strict(), req.body).save ?? false },
      context.context.department_id);
  }));
  r.get('/terms/:termId/versions', viewPublished, wrap(req => tt.listVersions(store, req.auth!.user, pid(req.params.termId))));
  r.get('/versions/:id/sessions', viewDrafts, wrap(req => tt.versionSessions(store, req.auth!.user, pid(req.params.id))));
  r.get('/references', viewDrafts, wrap(req => {
    const q = z.object({ term_id: z.coerce.number().int().positive(), dept_id: z.coerce.number().int().positive().optional() })
      .safeParse(req.query);
    if (!q.success) throw new HttpError(422, 'VALIDATION', q.error.issues.map(i => i.message).join('; '));
    return reference.listReferenceTimetables(store, req.auth!.user, q.data.term_id, q.data.dept_id);
  }));
  const referenceEntry = z.object({
    semester_no: z.number().int().min(1).max(12),
    division: z.string().trim().regex(/^[A-Z]$/, 'Use one uppercase division letter'),
    day_name: z.enum(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']),
    start_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    end_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
    subject_code: z.string().trim().min(1).max(50),
    subject_name: z.string().trim().min(1).max(140),
    faculty_names: z.string().trim().min(1).max(300),
    room_label: z.string().trim().min(1).max(100),
    component: z.enum(['THEORY', 'LAB', 'PROJECT', 'OTHER']),
    batch_label: z.string().trim().max(100).nullable(),
  }).strict().refine(row => row.start_time < row.end_time, { message: 'End time must be after start time' });
  const referenceImport = z.object({
    term_id: z.number().int().positive(),
    dept_id: z.number().int().positive(),
    title: z.string().trim().min(3).max(160),
    source_filename: z.string().trim().min(1).max(200),
    entries: z.array(referenceEntry).min(1).max(500),
  }).strict();
  r.post('/references', generate, wrap(req => reference.createReferenceTimetable(store, req.auth!.user, parse(referenceImport, req.body))));

  // Changes to a draft: each is checked against the hard rules before it is accepted, and saved as a new version.
  const change = z.object({
    op: z.enum(['MOVE', 'REMOVE', 'ADD']), session_key: z.string().max(120).optional(),
    day_name: z.enum(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']).optional(),
    start_time: z.string().regex(/^\d{2}:\d{2}$/).optional(), end_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    room_id: z.number().int().positive().optional(), faculty_id: z.number().int().positive().optional(),
    section_id: z.number().int().positive().optional(), batch_id: z.number().int().positive().nullable().optional(),
    subject_id: z.number().int().positive().optional(), component: z.enum(['THEORY', 'TUTORIAL', 'LAB', 'PROJECT', 'OTHER']).optional(),
    reason: z.string().max(255),
  }).strict();
  r.post('/versions/:id/edits', generate, wrap(req => ed.editVersion(store, req.auth!.user, pid(req.params.id), parse(change, req.body))));
  r.get('/versions/:id/validation', viewDrafts, wrap(req => ed.validateVersion(store, req.auth!.user, pid(req.params.id))));
  r.post('/versions/:id/submit', generate, wrap(req => pub.submit(store, req.auth!.user, pid(req.params.id))));
  const approve = requirePermission(store, 'timetable.approve');
  const publish = requirePermission(store, 'timetable.publish');
  r.post('/versions/:id/review', approve, wrap(req => {
    const b = parse(z.object({ decision: z.enum(['APPROVE', 'RETURN']), remarks: z.string().max(500).nullable().optional() }).strict(), req.body);
    return pub.review(store, req.auth!.user, pid(req.params.id), b.decision, b.remarks ?? null);
  }));
  r.post('/versions/:id/publish', publish, wrap(req => {
    const b = parse(z.object({
      effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
      demo_override_reason: z.string().trim().min(10).max(500).optional(),
    }).strict(), req.body);
    return pub.publish(store, req.auth!.user, pid(req.params.id), b.effective_from, b.demo_override_reason);
  }));
  r.get('/terms/:id/published', viewPublished, wrap(req => pub.publishedView(store, req.auth!.user, pid(req.params.id),
    typeof req.query.date === 'string' ? req.query.date : null)));
  r.get('/compare', viewDrafts, wrap(req => ed.compareVersions(store, req.auth!.user, pid(String(req.query.a ?? '')), pid(String(req.query.b ?? '')))));
  
  // Excel export: applies same authorization as /versions/:id/sessions
  r.get('/versions/:id/export/excel', viewDrafts, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const versionId = pid(req.params.id);
      const data = await tt.getVersionExportData(store, (req as AuthedRequest).auth!.user, versionId);
      const buffer = generateTimetableWorkbook(data);
      
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="timetable_v${versionId}.xlsx"`);
      res.send(buffer);
    } catch (err) {
      next(err);
    }
  });
  
  return r;
}
