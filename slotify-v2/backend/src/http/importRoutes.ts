import express, { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Store } from '../index.js';
import { requirePermission, AuthedRequest } from './middleware.js';
import type { Permission } from '../security/permissions.js';
import { HttpError, notFound } from './errors.js';
import * as imp from '../import/service.js';
import * as cur from '../import/curriculumService.js';
import * as fac from '../import/facultyService.js';
import * as stu from '../import/studentService.js';
import * as sub from '../import/subjectService.js';
import * as el from '../import/electiveService.js';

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
  const res = schema.safeParse(body ?? {});
  if (!res.success) throw new HttpError(422, 'VALIDATION', res.error.issues.map(i => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return res.data;
};

const upload = z.object({ filename: z.string().min(1).max(200), content_base64: z.string().min(1), sheet_name: z.string().max(120).optional(),
  dept_id: z.number().int().positive().nullable().optional() }).strict();

export function importRouter(store: Store): Router {
  const router = Router();
  // Each import category needs the same permission as entering that data by hand, plus users.manage where
  // the import creates sign-in accounts. Every import service also requires the ADMIN role (unchanged).
  const need = (...permissions: Permission[]) => permissions.map(p => requirePermission(store, p));
  const roomsImport = need('rooms.manage');                      // rooms, home-room suggestions, room mapping templates
  const facultyImport = need('faculty.manage', 'users.manage');  // faculty profiles + linked Faculty logins
  const curriculumImport = need('academic.write');               // subject catalogue, curriculum, elective choices
  const studentImport = need('academic.write', 'users.manage');  // student profiles + student logins
  // Uploads are larger than ordinary requests; the file itself is capped in the reader (5 MB).
  const big = express.json({ limit: '8mb' });
  // Every import route parses its own body (the global 100 kB limit skips /api/import).
  router.use(big);

  router.post('/rooms/uploads', roomsImport, wrap(req => {
    const b = parse(upload, req.body);
    return imp.createRoomUpload(store, req.auth!.user, { filename: b.filename, contentBase64: b.content_base64, sheetName: b.sheet_name, deptId: b.dept_id ?? null });
  }));
  router.get('/rooms/uploads/:id', roomsImport, wrap(req => imp.getUpload(store, req.auth!.user, pid(req.params.id))));
  router.put('/rooms/uploads/:id/mapping', roomsImport, wrap(req => imp.setMapping(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ columns: z.record(z.string(), z.string()), save_template: z.boolean().optional() }).strict(), req.body))));
  router.post('/rooms/uploads/:id/apply', roomsImport, wrap(req => imp.applyRoomUpload(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ create_new: z.boolean(), change_ids: z.array(z.number().int().positive()).max(2000) }).strict(), req.body))));
  router.get('/rooms/mapping-templates', roomsImport, wrap(req => imp.listTemplates(store, req.auth!.user)));

  router.post('/curriculum/uploads', curriculumImport, wrap(req => {
    const b = parse(upload.extend({ semester_id: z.number().int().positive(), printed_notation: z.enum(['CREDIT_UNITS', 'HOURS']) }).strict(), req.body);
    return cur.createCurriculumUpload(store, req.auth!.user, { filename: b.filename, contentBase64: b.content_base64, sheetName: b.sheet_name,
      semesterId: b.semester_id, printedNotation: b.printed_notation });
  }));
  router.post('/faculty/uploads', facultyImport, wrap(req => {
    const b = parse(upload.extend({ dept_id: z.number().int().positive() }).strict(), req.body);
    return fac.createFacultyUpload(store, req.auth!.user, { filename: b.filename, contentBase64: b.content_base64, sheetName: b.sheet_name, deptId: b.dept_id });
  }));
  router.get('/faculty/uploads/:id', facultyImport, wrap(req => fac.getFacultyUpload(store, req.auth!.user, pid(req.params.id))));
  router.put('/faculty/uploads/:id/mapping', facultyImport, wrap(req => fac.setFacultyMapping(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ columns: z.record(z.string(), z.string()), save_template: z.boolean().optional() }).strict(), req.body))));
  router.post('/faculty/uploads/:id/apply', facultyImport, wrap(req => fac.applyFacultyUpload(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ create_new: z.boolean(), change_ids: z.array(z.number().int().positive()).max(2000) }).strict(), req.body))));
  router.post('/students/uploads', studentImport, wrap(req => {
    const b = parse(upload.extend({ term_id: z.number().int().positive(), semester_id: z.number().int().positive() }).strict(), req.body);
    return stu.createStudentUpload(store, req.auth!.user, { filename: b.filename, contentBase64: b.content_base64, sheetName: b.sheet_name, termId: b.term_id, semesterId: b.semester_id });
  }));
  router.get('/students/uploads/:id', studentImport, wrap(req => stu.getStudentUpload(store, req.auth!.user, pid(req.params.id))));
  router.put('/students/uploads/:id/mapping', studentImport, wrap(req => stu.setStudentMapping(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ columns: z.record(z.string(), z.string()), save_template: z.boolean().optional() }).strict(), req.body))));
  router.post('/students/uploads/:id/apply', studentImport, wrap(req => stu.applyStudentUpload(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ create_new: z.boolean(), change_ids: z.array(z.number().int().positive()).max(2000) }).strict(), req.body))));
  router.post('/subjects/uploads', curriculumImport, wrap(req => {
    const b = parse(upload.extend({ dept_id: z.number().int().positive() }).strict(), req.body);
    return sub.createSubjectUpload(store, req.auth!.user, { filename: b.filename, contentBase64: b.content_base64, sheetName: b.sheet_name, deptId: b.dept_id });
  }));
  router.get('/subjects/uploads/:id', curriculumImport, wrap(req => sub.getSubjectUpload(store, req.auth!.user, pid(req.params.id))));
  router.put('/subjects/uploads/:id/mapping', curriculumImport, wrap(req => sub.setSubjectMapping(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ columns: z.record(z.string(), z.string()), save_template: z.boolean().optional() }).strict(), req.body))));
  router.post('/subjects/uploads/:id/apply', curriculumImport, wrap(req => sub.applySubjectUpload(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ create_new: z.boolean(), change_ids: z.array(z.number().int().positive()).max(2000) }).strict(), req.body))));
  router.post('/electives/uploads', curriculumImport, wrap(req => {
    const b = parse(upload.extend({ term_id: z.number().int().positive(), semester_id: z.number().int().positive() }).strict(), req.body);
    return el.createChoiceUpload(store, req.auth!.user, { filename: b.filename, contentBase64: b.content_base64, sheetName: b.sheet_name, termId: b.term_id, semesterId: b.semester_id });
  }));
  router.get('/electives/uploads/:id', curriculumImport, wrap(req => el.getChoiceUpload(store, req.auth!.user, pid(req.params.id))));
  router.put('/electives/uploads/:id/mapping', curriculumImport, wrap(req => el.setChoiceMapping(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ columns: z.record(z.string(), z.string()), save_template: z.boolean().optional() }).strict(), req.body))));
  router.post('/electives/uploads/:id/apply', curriculumImport, wrap(req => el.applyChoiceUpload(store, req.auth!.user, pid(req.params.id))));
  router.get('/curriculum/uploads/:id', curriculumImport, wrap(req => cur.getCurriculumUpload(store, req.auth!.user, pid(req.params.id))));
  router.put('/curriculum/uploads/:id/mapping', curriculumImport, wrap(req => cur.setCurriculumMapping(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ columns: z.record(z.string(), z.string()), save_template: z.boolean().optional() }).strict(), req.body))));
  router.post('/curriculum/uploads/:id/apply', curriculumImport, wrap(req => cur.applyCurriculumUpload(store, req.auth!.user, pid(req.params.id),
    parse(z.object({ create_new: z.boolean(), change_ids: z.array(z.number().int().positive()).max(2000) }).strict(), req.body))));

  router.post('/timetable/suggest-home-rooms', roomsImport, wrap(req => {
    const b = parse(upload.extend({ term_id: z.number().int().positive(), semester_id: z.number().int().positive() }).strict(), req.body);
    return imp.suggestTimetableHomeRooms(store, req.auth!.user, { term_id: b.term_id, semester_id: b.semester_id,
      filename: b.filename, contentBase64: b.content_base64 });
  }));
  router.post('/timetable/confirm-home-rooms', roomsImport, wrap(req => imp.confirmTimetableHomeRooms(store, req.auth!.user,
    parse(z.object({ term_id: z.number().int().positive(),
      accepted: z.array(z.object({ section_id: z.number().int().positive(), room_id: z.number().int().positive() })).max(500) }).strict(), req.body))));
  return router;
}
