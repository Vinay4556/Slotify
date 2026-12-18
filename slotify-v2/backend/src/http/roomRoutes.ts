import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { Store } from '../index.js';
import { requirePermission, AuthedRequest } from './middleware.js';
import { HttpError, notFound } from './errors.js';
import * as r from '../rooms/service.js';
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
  const res = schema.safeParse(body ?? {});
  if (!res.success) throw new HttpError(422, 'VALIDATION', res.error.issues.map(i => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
  return res.data;
};
const time = z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Use HH:MM');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const day = z.enum(DAYS);
const STATUS = z.enum(['OUT_OF_SERVICE', 'UNDER_MAINTENANCE', 'RESERVED']);

const schemas = {
  roomType: z.object({ type_code: z.string().min(2).max(30), type_name: z.string().min(2).max(80), supports_practical: z.boolean().optional() }).strict(),
  roomTypePatch: z.object({ type_name: z.string().min(2).max(80).optional(), supports_practical: z.boolean().optional(), is_active: z.boolean().optional() }).strict(),
  room: z.object({
    room_code: z.string().min(1).max(30), room_name: z.string().max(120).nullable().optional(), room_type_id: z.number().int().positive(),
    capacity: z.number().int().nullable().optional(), batch_capacity: z.number().int().min(1).nullable().optional(), equipment: z.array(z.string().max(80)).max(50).nullable().optional(),
    location: z.string().max(150).nullable().optional(), owner_dept_id: z.number().int().positive().nullable().optional(),
  }).strict(),
  roomPatch: z.object({
    room_code: z.string().min(1).max(30).optional(), room_name: z.string().max(120).nullable().optional(), room_type_id: z.number().int().positive().optional(),
    capacity: z.number().int().nullable().optional(), batch_capacity: z.number().int().min(1).nullable().optional(), equipment: z.array(z.string().max(80)).max(50).nullable().optional(),
    location: z.string().max(150).nullable().optional(), owner_dept_id: z.number().int().positive().nullable().optional(),
    practical_approved: z.boolean().optional(), is_active: z.boolean().optional(),
  }).strict(),
  availability: z.object({
    term_id: z.number().int().positive(),
    windows: z.array(z.object({ day_name: day, start_time: time, end_time: time, status: z.enum(['AVAILABLE', 'UNAVAILABLE']) }).strict()).max(200),
  }).strict(),
  outage: z.object({ room_id: z.number().int().positive(), status: STATUS, effective_from: date, effective_to: date.nullable().optional(), reason: z.string().min(3).max(255) }).strict(),
  outagePatch: z.object({ effective_from: date.optional(), effective_to: date.nullable().optional(), reason: z.string().min(3).max(255).optional(), status: STATUS.optional() }).strict(),
  divisionRoom: z.object({
    section_id: z.number().int().positive(), room_id: z.number().int().positive(), purpose: z.enum(['HOME_ROOM', 'DEFAULT_LAB']),
    effective_from: date.nullable().optional(), effective_to: date.nullable().optional(), reason: z.string().max(255).nullable().optional(),
  }).strict(),
  divisionRoomPatch: z.object({
    room_id: z.number().int().positive().optional(), purpose: z.enum(['HOME_ROOM', 'DEFAULT_LAB']).optional(),
    effective_from: date.nullable().optional(), effective_to: date.nullable().optional(), reason: z.string().max(255).nullable().optional(),
  }).strict(),
  suitable: z.object({
    term_id: z.number().int().positive(), day: day, start: time, end: time, date: date.nullable().optional(),
    strength: z.number().int().nullable().optional(), practical: z.boolean().optional(), room_type_code: z.string().max(30).nullable().optional(),
    batches: z.number().int().min(1).max(20).nullable().optional(),
  }).strict(),
};

export function roomRouter(store: Store): Router {
  const router = Router();
  const read = requirePermission(store, 'academic.read');
  const manage = requirePermission(store, 'rooms.manage');

  router.get('/room-types', read, wrap(() => r.listRoomTypes(store)));
  router.post('/room-types', manage, wrap(req => r.createRoomType(store, req.auth!.user, parse(schemas.roomType, req.body))));
  router.patch('/room-types/:id', manage, wrap(req => r.updateRoomType(store, req.auth!.user, pid(req.params.id), parse(schemas.roomTypePatch, req.body))));
  router.delete('/room-types/:id', manage, wrap(req => r.deleteRoomType(store, req.auth!.user, pid(req.params.id))));

  router.get('/rooms', read, wrap(req => r.listRooms(store, req.auth!.user)));
  router.post('/rooms', manage, wrap(req => r.createRoom(store, req.auth!.user, parse(schemas.room, req.body))));
  router.patch('/rooms/:id', manage, wrap(req => r.updateRoom(store, req.auth!.user, pid(req.params.id), parse(schemas.roomPatch, req.body))));
  router.delete('/rooms/:id', manage, wrap(req => r.deleteRoom(store, req.auth!.user, pid(req.params.id))));

  router.get('/rooms/:id/availability', read, wrap(req =>
    r.listAvailability(store, req.auth!.user, pid(req.params.id), Number(req.query.term_id))));
  router.put('/rooms/:id/availability', manage, wrap(req => {
    const body = parse(schemas.availability, req.body);
    return r.setAvailability(store, req.auth!.user, pid(req.params.id), body.term_id, body.windows);
  }));

  router.get('/rooms/:id/outages', read, wrap(req => r.listOutages(store, req.auth!.user, pid(req.params.id))));
  router.post('/outages', manage, wrap(req => r.addOutage(store, req.auth!.user, parse(schemas.outage, req.body))));
  router.patch('/outages/:id', manage, wrap(req => r.updateOutage(store, req.auth!.user, pid(req.params.id), parse(schemas.outagePatch, req.body))));

  router.get('/division-rooms', read, wrap(req => r.listDivisionRooms(store, req.auth!.user, pid(String(req.query.section_id ?? '')))));
  router.post('/division-rooms', manage, wrap(req => r.assignDivisionRoom(store, req.auth!.user, parse(schemas.divisionRoom, req.body))));
  router.patch('/division-rooms/:id', manage, wrap(req => r.updateDivisionRoom(store, req.auth!.user, pid(req.params.id), parse(schemas.divisionRoomPatch, req.body))));
  router.delete('/division-rooms/:id', manage, wrap(req => r.deleteDivisionRoom(store, req.auth!.user, pid(req.params.id))));

  router.post('/suitable', read, wrap(req => r.findSuitable(store, req.auth!.user, parse(schemas.suitable, req.body))));
  router.get('/checks/:termId', read, wrap(req => r.roomChecks(store, req.auth!.user, pid(req.params.termId))));
  return router;
}
