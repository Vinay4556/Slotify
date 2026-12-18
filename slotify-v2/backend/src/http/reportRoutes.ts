import { Router, Request, Response, NextFunction } from 'express';
import { Store } from '../index.js';
import { requirePermission, AuthedRequest } from './middleware.js';
import { HttpError, notFound } from './errors.js';
import * as rep from '../reports/service.js';

const html = (fn: (req: AuthedRequest) => Promise<string>) =>
  (req: Request, res: Response, next: NextFunction) => fn(req as AuthedRequest).then(out => {
    res.type('text/html; charset=utf-8').send(out);
  }).catch(next);
const num = (raw: unknown): number => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(422, 'VALIDATION', 'A whole-number id is required');
  return n;
};

export function reportRouter(store: Store): Router {
  const r = Router();
  const gen = requirePermission(store, 'reports.generate');
  r.get('/class-timetable', gen, html(req => rep.classTimetable(store, req.auth!.user, num(req.query.section_id),
    typeof req.query.date === 'string' ? req.query.date : null,
    req.query.version_id == null || req.query.version_id === '' ? null : num(req.query.version_id))));
  r.get('/allotment', gen, html(req => rep.allotment(store, req.auth!.user, num(req.query.term_id), num(req.query.semester_id))));
  r.get('/curriculum', gen, html(req => rep.curriculum(store, req.auth!.user, num(req.query.semester_id))));
  r.get('/faculty-workload', gen, html(req => rep.facultyWorkload(store, req.auth!.user, num(req.query.year_id),
    req.query.dept_id ? num(req.query.dept_id) : null)));
  void notFound;
  return r;
}
