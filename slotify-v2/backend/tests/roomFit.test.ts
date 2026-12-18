import test from 'node:test';
import assert from 'node:assert/strict';
import { fitRoom, availabilityCheck, outageCheck, rankRooms, RoomFacts, Requirement } from '../src/rooms/fit.js';

const room = (over: Partial<RoomFacts> = {}): RoomFacts => ({
  id: 1, room_code: 'R101', capacity: 60, batch_capacity: null, type_code: 'CLASSROOM', supports_practical: false,
  practical_approved: false, is_active: true, owner_dept_id: 1, ...over,
});
const req = (over: Partial<Requirement> = {}): Requirement => ({
  day: 'MON', start: '09:00', end: '10:00', date: '2026-08-03', strength: 50, practical: false, ...over,
});
const open = [{ day_name: 'MON', start_time: '08:00', end_time: '16:30', status: 'AVAILABLE' as const }];

test('a room that is active, big enough and available is usable', () => {
  const r = fitRoom(room(), req(), open, []);
  assert.equal(r.usable, true);
});

test('a room too small is blocked, with the reason stated', () => {
  const r = fitRoom(room({ capacity: 40 }), req({ strength: 50 }), open, []);
  assert.equal(r.usable, false);
  assert.match(r.checks.find(c => c.code === 'CAPACITY')!.message, /below 50/);
});

test('unknown capacity or strength is never treated as a pass', () => {
  assert.equal(fitRoom(room({ capacity: null }), req(), open, []).usable, false);
  assert.equal(fitRoom(room(), req({ strength: null }), open, []).usable, false);
});

test('practical sessions need a practical-capable room type and a practical approval', () => {
  const lab = room({ type_code: 'LAB', supports_practical: true, practical_approved: false });
  assert.equal(fitRoom(lab, req({ practical: true }), open, []).usable, false, 'not approved');
  assert.equal(fitRoom({ ...lab, practical_approved: true }, req({ practical: true }), open, []).usable, true);
  const classroomApproved = room({ practical_approved: true, supports_practical: false });
  assert.equal(fitRoom(classroomApproved, req({ practical: true }), open, []).usable, false, 'type cannot host practicals');
});

test('a required room type must match exactly', () => {
  assert.equal(fitRoom(room({ type_code: 'SEMINAR' }), req({ room_type_code: 'CLASSROOM' }), open, []).usable, false);
  assert.equal(fitRoom(room(), req({ room_type_code: 'CLASSROOM' }), open, []).usable, true);
});

test('availability: no record is UNKNOWN, an UNAVAILABLE overlap is BLOCKED, full cover is OK', () => {
  assert.equal(availabilityCheck([], 'MON', '09:00', '10:00').verdict, 'UNKNOWN');
  const busy = [{ day_name: 'MON', start_time: '09:30', end_time: '11:00', status: 'UNAVAILABLE' as const }];
  assert.equal(availabilityCheck(busy, 'MON', '09:00', '10:00').verdict, 'BLOCKED');
  const partial = [{ day_name: 'MON', start_time: '08:00', end_time: '09:30', status: 'AVAILABLE' as const }];
  assert.equal(availabilityCheck(partial, 'MON', '09:00', '10:00').verdict, 'UNKNOWN', 'slot not fully covered');
  const twoWindows = [
    { day_name: 'MON', start_time: '08:00', end_time: '09:30', status: 'AVAILABLE' as const },
    { day_name: 'MON', start_time: '09:30', end_time: '11:00', status: 'AVAILABLE' as const },
  ];
  assert.equal(availabilityCheck(twoWindows, 'MON', '09:00', '10:00').verdict, 'OK', 'covered across two windows');
});

test('an outage blocks the room on its dates only', () => {
  const out = [{ status: 'UNDER_MAINTENANCE', effective_from: '2026-08-01', effective_to: '2026-08-10', reason: 'Repainting' }];
  assert.equal(outageCheck(out, '2026-08-05').verdict, 'BLOCKED');
  assert.equal(outageCheck(out, '2026-08-11').verdict, 'OK');
  assert.equal(outageCheck(out, null).verdict, 'UNKNOWN');
  const open_ended = [{ status: 'OUT_OF_SERVICE', effective_from: '2026-08-01', effective_to: null, reason: 'Closed' }];
  assert.equal(outageCheck(open_ended, '2030-01-01').verdict, 'BLOCKED');
});

test('inactive rooms are blocked', () => {
  assert.equal(fitRoom(room({ is_active: false }), req(), open, []).usable, false);
});

test('ranking puts usable rooms first, then the smallest room that still fits', () => {
  const make = (code: string, capacity: number, blockedFlag: boolean) => {
    const r = fitRoom(room({ id: capacity, room_code: code, capacity }), req({ strength: 50 }), blockedFlag ? [] : open, []);
    return { ...r, capacity };
  };
  const ranked = rankRooms([make('BIG', 200, false), make('SMALL', 60, false), make('NOAVAIL', 55, true)]);
  assert.deepEqual(ranked.map(r => r.room_code), ['SMALL', 'BIG', 'NOAVAIL']);
});

test('lab batch capacity is separate from students: a lab taking 2 batches at once fits a 2-batch session', () => {
  const lab = room({ type_code: 'LAB', supports_practical: true, practical_approved: true, capacity: 60, batch_capacity: 2 });
  assert.equal(fitRoom(lab, req({ practical: true, batches: 2 }), open, []).usable, true);
  assert.equal(fitRoom(lab, req({ practical: true, batches: 3 }), open, []).usable, false, 'three batches at once is too many');
  const noBatchFigure = room({ type_code: 'LAB', supports_practical: true, practical_approved: true, batch_capacity: null });
  const r = fitRoom(noBatchFigure, req({ practical: true, batches: 2 }), open, []);
  assert.equal(r.usable, false);
  assert.ok(r.checks.some(c => c.code === 'BATCH_CAPACITY_UNKNOWN'));
  assert.equal(fitRoom(noBatchFigure, req({ practical: true }), open, []).usable, true, 'not checked when no batch count is given');
});
