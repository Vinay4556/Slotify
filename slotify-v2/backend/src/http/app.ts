import fs from 'node:fs';
import path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import { z, ZodError } from 'zod';
import { Store, StoreError } from '../index.js';
import { authenticate, passwordChangeGate, requirePermission, AuthedRequest, COOKIE, readCookie } from './middleware.js';
import { HttpError, forbidden, notFound } from './errors.js';
import * as identity from '../identity/service.js';
import * as faculty from '../faculty/service.js';
import { readContext, writeContext } from '../identity/context.js';
import * as academic from '../academic/service.js';
import { ROLES, PERMISSIONS, DEPARTMENT_SCOPED_ROLES, Role } from '../security/permissions.js';
import { PASSWORD_MAX_LENGTH } from '../security/password.js';
import { academicRouter } from './academicRoutes.js';
import { roomRouter } from './roomRoutes.js';
import { importRouter } from './importRoutes.js';
import { facultyRouter } from './facultyRoutes.js';
import { curriculumRouter } from './curriculumRoutes.js';
import * as pref from '../preferences/service.js';
import * as elig from '../preferences/eligibility.js';
import { allocationRouter } from './allocationRoutes.js';
import * as ready from '../readiness/service.js';
import { timetableRouter } from './timetableRoutes.js';
import * as notes from '../timetable/publish.js';
import { reportRouter } from './reportRoutes.js';
import { listAuditEntries } from '../audit/audit.js';
import { z as zz } from 'zod';

/** webDir: the built screens (frontend/dist). When set, they are served from the same address as the API. */
export interface AppOptions { secureCookies?: boolean; webDir?: string }

const wrap = (fn: (req: AuthedRequest, res: Response) => Promise<unknown> | unknown) =>
  (req: Request, res: Response, next: NextFunction) => Promise.resolve(fn(req as AuthedRequest, res)).then(out => {
    if (out !== undefined) res.json({ data: out });
  }).catch(next);

const id = (raw: string): number => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(404, 'NOT_FOUND', 'Not found');
  return n;
};

const schemas = {
  login: z.object({ username: z.string().min(1).max(254), password: z.string().min(1).max(PASSWORD_MAX_LENGTH) }).strict(),
  changePassword: z.object({ current_password: z.string().min(1).max(PASSWORD_MAX_LENGTH), new_password: z.string().min(1).max(PASSWORD_MAX_LENGTH) }).strict(),
  context: z.object({
    year_id: z.number().int().positive().nullable().optional(),
    term_id: z.number().int().positive().nullable().optional(),
    department_id: z.number().int().positive().nullable().optional(),
    semester_id: z.number().int().positive().nullable().optional(),
    section_id: z.number().int().positive().nullable().optional(),
  }).strict(),
  department: z.object({ code: z.string().min(2).max(20), name: z.string().min(2).max(150) }).strict(),
  departmentPatch: z.object({ code: z.string().min(2).max(20).optional(), name: z.string().min(2).max(150).optional(), is_active: z.boolean().optional() }).strict(),
  year: z.object({ label: z.string().min(4).max(20), start_date: z.string(), end_date: z.string() }).strict(),
  yearPatch: z.object({ label: z.string().min(4).max(20).optional(), start_date: z.string().optional(), end_date: z.string().optional(), is_active: z.boolean().optional() }).strict(),
  term: z.object({ year_id: z.number().int().positive(), parity: z.enum(['ODD', 'EVEN']), start_date: z.string(), end_date: z.string() }).strict(),
  termPatch: z.object({ year_id: z.number().int().positive().optional(), parity: z.enum(['ODD', 'EVEN']).optional(),
    start_date: z.string().optional(), end_date: z.string().optional(), is_active: z.boolean().optional() }).strict(),
  userCreate: z.object({
    username: z.string().min(3).max(254), display_name: z.string().min(2).max(120),
    role: z.enum(ROLES), department_id: z.number().int().positive().nullable().optional(),
  }).strict(),
  userPatch: z.object({
    display_name: z.string().min(2).max(120).optional(), role: z.enum(ROLES).optional(),
    department_id: z.number().int().positive().nullable().optional(), is_active: z.boolean().optional(),
  }).strict(),
  grants: z.object({ permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length) }).strict(),
};

const parse = <T>(schema: z.ZodType<T>, body: unknown): T => {
  const r = schema.safeParse(body ?? {});
  if (!r.success) {
    throw new HttpError(422, 'VALIDATION', r.error.issues.map(i => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  }
  return r.data;
};

export function createApp(store: Store, opts: AppOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  // Import uploads carry their own, larger body limit (see importRoutes); everything else is capped at 100 kB.
  const smallJson = express.json({ limit: '100kb' });
  app.use((req, res, next) => (req.path.startsWith('/api/import') ? next() : smallJson(req, res, next)));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const auth = authenticate(store);
  const gate = passwordChangeGate(['/auth/me', '/auth/change-password', '/auth/logout']);
  const can = (p: Parameters<typeof requirePermission>[1]) => requirePermission(store, p);
  const secure = opts.secureCookies ?? process.env.NODE_ENV === 'production';

  app.get('/api/health', (_req, res) => { res.json({ data: { ok: true } }); });

  // ----- auth -----
  app.post('/api/auth/login', wrap(async (req, res) => {
    const body = parse(schemas.login, req.body);
    const result = await identity.login(store, body.username, body.password);
    res.cookie(COOKIE, result.token, { httpOnly: true, sameSite: 'strict', secure, path: '/' });
    return { user: result.user, expires_at: result.expiresAt };
  }));

  app.post('/api/auth/activate', wrap(async req => {
    const body = z.object({ username: z.string().min(1).max(100), password: z.string().min(1).max(PASSWORD_MAX_LENGTH) }).strict().parse(req.body);
    return { user: await identity.activateAccount(store, body.username, body.password) };
  }));

  app.post('/api/auth/logout', auth, wrap(async (req, res) => {
    await identity.logout(store, req.auth!.token, req.auth!.user.id);
    res.clearCookie(COOKIE, { path: '/' });
    return { signed_out: true };
  }));

  app.get('/api/auth/me', auth, wrap(async req => {
    const permissions = await identity.getGrants(store);
    return { user: req.auth!.user, permissions: permissions[req.auth!.user.role] };
  }));

  app.post('/api/auth/change-password', auth, wrap(async (req, res) => {
    const body = parse(schemas.changePassword, req.body);
    await identity.changeOwnPassword(store, req.auth!.user, body.current_password, body.new_password, req.auth!.token);
    return { changed: true };
  }));

  // Everything below needs a signed-in user who has finished any forced password change.
  app.use('/api', auth, gate);

  // ----- academic context -----
  app.get('/api/context', wrap(async req => readContext(store, req.auth!.user, req.auth!.session)));

  app.put('/api/context', wrap(async req => {
    const body = parse(schemas.context, req.body);
    const next = await writeContext(store, req.auth!.user, Number(req.auth!.session.id), body);
    return readContext(store, req.auth!.user, { ...req.auth!.session, ...next });
  }));

  // ----- academic structure -----
  app.get('/api/academic/departments', can('academic.read'), wrap(async req =>
    academic.listDepartments(store, req.auth!.user)));
  app.post('/api/academic/departments', can('academic.write'), wrap(async (req, res) => {
    res.status(201);
    return academic.createDepartment(store, req.auth!.user, parse(schemas.department, req.body));
  }));
  app.patch('/api/academic/departments/:id', can('academic.write'), wrap(async req =>
    academic.updateDepartment(store, req.auth!.user, id(req.params.id), parse(schemas.departmentPatch, req.body))));

  app.get('/api/academic/years', can('academic.read'), wrap(async () => academic.listYears(store)));
  app.post('/api/academic/years', can('academic.write'), wrap(async (req, res) => {
    res.status(201);
    return academic.createYear(store, req.auth!.user, parse(schemas.year, req.body));
  }));
  app.patch('/api/academic/years/:id', can('academic.write'), wrap(async req =>
    academic.updateYear(store, req.auth!.user, id(req.params.id), parse(schemas.yearPatch, req.body))));

  app.get('/api/academic/terms', can('academic.read'), wrap(async () => academic.listTerms(store)));
  app.post('/api/academic/terms', can('academic.write'), wrap(async (req, res) => {
    res.status(201);
    return academic.createTerm(store, req.auth!.user, parse(schemas.term, req.body));
  }));
  app.patch('/api/academic/terms/:id', can('academic.write'), wrap(async req =>
    academic.updateTerm(store, req.auth!.user, id(req.params.id), parse(schemas.termPatch, req.body))));

  // ----- administration: users -----
  app.get('/api/admin/users', can('users.manage'), wrap(async () => identity.listUsers(store)));
  app.get('/api/admin/faculty-accounts', can('users.manage'), wrap(async req =>
    faculty.listAdminFacultyAccounts(store, req.auth!.user)));
  app.post('/api/admin/faculty-accounts/:facultyId/provision', can('users.manage'), wrap(async req =>
    faculty.provisionFacultyProfileLogin(store, req.auth!.user, id(req.params.facultyId))));
  app.post('/api/admin/faculty-accounts/:facultyId/reset-password', can('users.manage'), wrap(async req => ({
    temporary_password: await faculty.resetFacultyAccountPassword(store, req.auth!.user, id(req.params.facultyId)),
    note: 'Shown once. The faculty member must set a new password at next sign-in.',
  })));
  app.patch('/api/admin/faculty-accounts/:facultyId', can('users.manage'), wrap(async req =>
    faculty.setFacultyAccountActive(store, req.auth!.user, id(req.params.facultyId),
      parse(z.object({ is_active: z.boolean() }).strict(), req.body).is_active)));
  app.get('/api/admin/audit', can('audit.view'), wrap(async req => {
    const query = z.object({
      before_id: z.coerce.number().int().positive().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
      q: z.string().max(120).optional(),
    }).safeParse(req.query);
    if (!query.success) throw new HttpError(422, 'VALIDATION', query.error.issues.map(i => i.message).join('; '));
    return listAuditEntries(store, {
      beforeId: query.data.before_id,
      limit: query.data.limit,
      query: query.data.q,
    });
  }));
  app.post('/api/admin/users', can('users.manage'), wrap(async (req, res) => {
    res.status(201);
    return identity.createUser(store, req.auth!.user, parse(schemas.userCreate, req.body));
  }));
  app.patch('/api/admin/users/:id', can('users.manage'), wrap(async req =>
    identity.updateUser(store, req.auth!.user, id(req.params.id), parse(schemas.userPatch, req.body))));
  app.post('/api/admin/users/:id/reset-password', can('users.manage'), wrap(async req => {
    const pw = await identity.resetPassword(store, req.auth!.user, id(req.params.id));
    return { temporary_password: pw, note: 'Shown once. The user must set a new password at next sign-in.' };
  }));

  // ----- administration: role permissions -----
  app.get('/api/admin/roles', can('roles.manage'), wrap(async () => ({
    grants: await identity.getGrants(store), catalogue: PERMISSIONS, roles: ROLES,
  })));
  app.put('/api/admin/roles/:role', can('roles.manage'), wrap(async req => {
    const role = z.enum(ROLES).safeParse(req.params.role);
    if (!role.success) throw notFound();
    const body = parse(schemas.grants, req.body);
    return { role: role.data, permissions: await identity.setGrants(store, req.auth!.user, role.data as Role, body.permissions) };
  }));

  app.use('/api/academic', academicRouter(store));
  app.use('/api/rooms', roomRouter(store));
  app.use('/api/import', importRouter(store));
  app.use('/api/faculty', facultyRouter(store));
  app.use('/api/curriculum', curriculumRouter(store));

  app.use('/api/allocation', allocationRouter(store));
  app.use('/api/timetable', timetableRouter(store));
  app.get('/api/notifications', wrap(req => notes.myNotifications(store, req.auth!.user)));
  app.use('/api/reports', reportRouter(store));
  app.get('/api/readiness/terms/:termId', requirePermission(store, 'assignments.manage'), wrap(req => ready.readiness(store, req.auth!.user, Number(req.params.termId))));

  // ----- faculty preferences (Amendment 24) -----
  const prefRead = requirePermission(store, 'academic.read');
  app.get('/api/preferences/terms/:termId/rules', prefRead, wrap(req => pref.getRules(store, Number(req.params.termId))));
  app.put('/api/preferences/terms/:termId/rules', requirePermission(store, 'academic.write'), wrap(req => pref.setRules(store, req.auth!.user, Number(req.params.termId),
    zz.object({ max_faculty_per_subject: zz.number().int(), max_picks_per_faculty: zz.number().int().nullable().optional() }).strict().parse(req.body))));
  app.get('/api/preferences/terms/:termId/options', requirePermission(store, 'preferences.submit'), wrap(req => pref.listOptionsForMe(store, req.auth!.user, Number(req.params.termId))));
  app.get('/api/preferences/terms/:termId/mine-status', requirePermission(store, 'preferences.submit'), wrap(req => pref.getMineStatus(store, req.auth!.user, Number(req.params.termId))));
  // Subject information form: any number of current subjects, a separate future-interest list, and confirmation.
  // Earlier clients may still send ranked `picks`.
  const subjectRef = { subject_id: zz.number().int().positive(), semester_id: zz.number().int().positive() };
  const formBody = zz.object({
    picks: zz.array(zz.object({ rank: zz.number().int(), ...subjectRef }).strict()).max(100).optional(),
    current_subjects: zz.array(zz.object({ ...subjectRef, preferred: zz.boolean().optional() }).strict()).max(100).optional(),
    future_subjects: zz.array(zz.object(subjectRef).strict()).max(100).optional(),
    confirmed: zz.boolean().optional(),
  }).strict();
  app.put('/api/preferences/terms/:termId/draft', requirePermission(store, 'preferences.submit'), wrap(req =>
    pref.saveDraft(store, req.auth!.user, Number(req.params.termId), formBody.parse(req.body))));
  app.post('/api/preferences/terms/:termId/submit', requirePermission(store, 'preferences.submit'), wrap(req =>
    pref.submitDraft(store, req.auth!.user, Number(req.params.termId), formBody.parse(req.body))));
  app.put('/api/preferences/terms/:termId/mine', requirePermission(store, 'preferences.submit'), wrap(req =>
    pref.submitMine(store, req.auth!.user, Number(req.params.termId), formBody.parse(req.body))));
  app.get('/api/preferences/terms/:termId/my-task', requirePermission(store, 'preferences.submit'), wrap(req =>
    pref.getMyFormTask(store, req.auth!.user, Number(req.params.termId))));

  // Coordinator review of faculty subject eligibility (department-scoped in the service).
  const optDept = (q: Request['query']) => q.department_id == null ? undefined : id(String(q.department_id));
  app.get('/api/preferences/terms/:termId/eligibility', requirePermission(store, 'preferences.review'), wrap(req =>
    elig.eligibilityOverview(store, req.auth!.user, Number(req.params.termId), optDept(req.query))));
  app.post('/api/preferences/terms/:termId/eligibility/decisions', requirePermission(store, 'preferences.review'), wrap(req => {
    const b = zz.object({ faculty_id: zz.number().int().positive(), decisions: zz.array(zz.object({ ...subjectRef,
      decision: zz.enum(['APPROVE', 'REJECT']), remarks: zz.string().max(500).nullable().optional() }).strict()).min(1).max(100) }).strict().parse(req.body);
    return elig.decide(store, req.auth!.user, Number(req.params.termId), b.faculty_id, b.decisions);
  }));
  app.post('/api/preferences/terms/:termId/eligibility/future-approvals', requirePermission(store, 'preferences.review'), wrap(req =>
    elig.approveFutureInterest(store, req.auth!.user, Number(req.params.termId), zz.object({ faculty_id: zz.number().int().positive(),
      ...subjectRef, remarks: zz.string().min(3).max(500) }).strict().parse(req.body))));
  app.get('/api/preferences/terms/:termId/form-period', requirePermission(store, 'academic.read'), wrap(req =>
    elig.readFormPeriod(store, req.auth!.user, Number(req.params.termId), optDept(req.query))));
  app.put('/api/preferences/terms/:termId/form-period', requirePermission(store, 'preferences.review'), wrap(req =>
    elig.setFormPeriod(store, req.auth!.user, Number(req.params.termId), zz.object({ status: zz.enum(['OPEN', 'CLOSED']),
      department_id: zz.number().int().positive().nullable().optional(), note: zz.string().max(500).nullable().optional() }).strict().parse(req.body))));
  const preferenceFilters = (query: Request['query']) => {
    const parsed = zz.object({
      year_id: zz.coerce.number().int().positive().optional(),
      semester_id: zz.coerce.number().int().positive().optional(),
      status: zz.enum(['DRAFT', 'SUBMITTED', 'ACCEPTED', 'RETURNED']).optional(),
    }).safeParse(query);
    if (!parsed.success) throw new HttpError(422, 'VALIDATION', parsed.error.issues.map(i => i.message).join('; '));
    return { yearId: parsed.data.year_id, semesterId: parsed.data.semester_id, status: parsed.data.status };
  };
  app.get('/api/preferences/terms/:termId/submissions', requirePermission(store, 'preferences.review'), wrap(req =>
    pref.listSubmissions(store, req.auth!.user, Number(req.params.termId), preferenceFilters(req.query))));
  app.get('/api/preferences/terms/:termId/history', requirePermission(store, 'preferences.review'), wrap(req => {
    const facultyId = req.query.faculty_id == null ? undefined : id(String(req.query.faculty_id));
    return pref.listSubmissionHistory(store, req.auth!.user, Number(req.params.termId), facultyId);
  }));
  app.get('/api/preferences/terms/:termId/accepted', requirePermission(store, 'preferences.review'), wrap(req =>
    pref.listAcceptedPreferences(store, req.auth!.user, Number(req.params.termId))));
  app.post('/api/preferences/terms/:termId/review', requirePermission(store, 'preferences.review'), wrap(req => {
    const b = zz.object({ faculty_id: zz.number().int().positive(), decision: zz.enum(['ACCEPT', 'RETURN']), remarks: zz.string().max(500).nullable().optional() }).strict().parse(req.body);
    return pref.reviewSubmission(store, req.auth!.user, Number(req.params.termId), b.faculty_id, b.decision, b.remarks ?? null);
  }));

  app.use('/api', (_req, _res, next) => next(notFound('No such endpoint')));

  // ----- the screens -----
  // Served from the same address as the API, so the sign-in cookie (same-site only) always applies.
  // Any address that is not an API call opens the app, which then shows the right page.
  if (opts.webDir && fs.existsSync(path.join(opts.webDir, 'index.html'))) {
    const webDir = path.resolve(opts.webDir);
    app.use(express.static(webDir, { index: false, maxAge: '1h', dotfiles: 'ignore' }));
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(webDir, 'index.html'));
    });
  }

  // ----- errors -----
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      return res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (err instanceof ZodError) {
      return res.status(422).json({ error: { code: 'VALIDATION', message: err.message } });
    }
    if (err instanceof StoreError) {
      const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'VALIDATION' || err.code === 'REFERENCE' ? 422 : 409;
      return res.status(status).json({ error: { code: err.code, message: err.message } });
    }
    if (err instanceof SyntaxError && 'body' in (err as object)) {
      return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Request body is not valid JSON' } });
    }
    console.error(err);
    return res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong. Please try again.' } });
  });

  return app;
}
export { forbidden, DEPARTMENT_SCOPED_ROLES, readCookie };
