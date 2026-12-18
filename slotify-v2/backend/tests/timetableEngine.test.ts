import test from 'node:test';
import assert from 'node:assert/strict';
import { runEngine, EngineInput, SessionInput, RoomInput, Slot } from '../src/timetable/engine.js';

const slots: Slot[] = [
  { idx: 0, start: '08:00', end: '09:00' }, { idx: 1, start: '09:00', end: '10:00' },
  { idx: 2, start: '10:30', end: '11:30' }, { idx: 3, start: '11:30', end: '12:30' },
];
const room = (id: number, code: string, cap: number | null, batchCap: number | null = null, type = 'CLASSROOM', practical = false): RoomInput => ({
  facts: { id, room_code: code, capacity: cap, type_code: type, supports_practical: practical, practical_approved: practical, is_active: true, owner_dept_id: null, batch_capacity: batchCap } as never,
  batch_capacity: batchCap,
  windows: [{ day_name: 'MON', start_time: '08:00', end_time: '13:00', status: 'AVAILABLE' }, { day_name: 'TUE', start_time: '08:00', end_time: '13:00', status: 'AVAILABLE' },
    { day_name: 'WED', start_time: '08:00', end_time: '13:00', status: 'AVAILABLE' }],
  outages: [],
});
const session = (over: Partial<SessionInput> & { key: string }): SessionInput => ({
  audience_id: 1, section_id: 1, batch_id: null, subject_id: 1, subject_code: 'S1', component: 'THEORY', faculty_id: 1,
  strength: 50, span: 1, practical: false, room_type_code: null, guest_max_days: null, guest_morning_until: null, ...over,
});
const base = (over: Partial<EngineInput>): EngineInput => ({
  sessions: [], slots, days: ['MON', 'TUE'], dayEnd: () => '13:00', rooms: [room(1, 'R1', 60)],
  date: '2026-08-03', budget: 5000, ...over,
});

test('placements never clash for a teacher, a room or a division', () => {
  const sessions = [session({ key: 'a' }), session({ key: 'b', audience_id: 2, section_id: 1, subject_id: 2, subject_code: 'S2' }), session({ key: 'c', section_id: 2, audience_id: 3, subject_id: 3, subject_code: 'S3' })];
  const r = runEngine(base({ sessions, rooms: [room(1, 'R1', 60)] }));
  assert.equal(r.placements.length, 3, JSON.stringify(r.unplaced));
  const seen = new Set<string>();
  for (const p of r.placements) {
    const kRoom = `R|${p.room_id}|${p.day}|${p.slot_from}`;
    assert.ok(!seen.has(kRoom), 'room clash');
    seen.add(kRoom);
  }
  const teacherSlots = r.placements.map(p => `${p.day}|${p.slot_from}`);
  assert.equal(new Set(teacherSlots).size, teacherSlots.length, 'teacher 1 teaches three sessions in three different times');
});

test('a room too small for the division is never used; the reason is given', () => {
  const r = runEngine(base({ sessions: [session({ key: 'a', strength: 80 })], rooms: [room(1, 'SMALL', 60)] }));
  assert.equal(r.placements.length, 0);
  assert.ok(r.unplaced[0].reasons.includes('ROOM_CAPACITY'));
});

test('a lab room with batch capacity 2 hosts two batches at the same time; with capacity 1 it does not', () => {
  const batchA = session({ key: 'a', batch_id: 10, component: 'LAB', practical: true, room_type_code: 'LAB', faculty_id: 1, strength: 25 });
  const batchB = session({ key: 'b', batch_id: 11, component: 'LAB', practical: true, room_type_code: 'LAB', faculty_id: 2, strength: 30 });
  const two = runEngine(base({ sessions: [batchA, batchB], rooms: [room(1, 'LAB', 70, 2, 'LAB', true)], days: ['MON'] }));
  assert.equal(two.placements.length, 2);
  assert.equal(two.placements[0].slot_from, two.placements[1].slot_from, 'parallel batches share the time');
  const one = runEngine(base({ sessions: [batchA, batchB], rooms: [room(1, 'LAB', 70, 1, 'LAB', true)], days: ['MON'] }));
  assert.notEqual(one.placements[0]?.slot_from, one.placements[1]?.slot_from, 'one batch at a time in a single-batch room');
});

test('students seated in a room at the same time never exceed its capacity', () => {
  // Two whole divisions of 40 cannot share a 60-seat lab at once, even though the lab takes two batches.
  const a = session({ key: 'a', batch_id: null, component: 'LAB', practical: true, room_type_code: 'LAB', faculty_id: 1, strength: 40 });
  const b = session({ key: 'b', audience_id: 2, subject_id: 2, subject_code: 'S2', batch_id: null, component: 'LAB', practical: true, room_type_code: 'LAB', faculty_id: 2, strength: 40, section_id: 2 });
  const r = runEngine(base({ sessions: [a, b], rooms: [room(1, 'LAB', 60, 2, 'LAB', true)], days: ['MON'] }));
  assert.equal(r.placements.length, 2);
  assert.notEqual(r.placements[0].slot_from, r.placements[1].slot_from, 'the two divisions must not share the lab at once');
});

test('theory sessions are placed only in classrooms when the curriculum sets no room type', () => {
  const lab = room(1, 'LAB', 70, 2, 'LAB', true);
  const classroom = room(2, 'CLASSROOM', 70, 1, 'CLASSROOM', false);
  const t = session({ key: 'a', component: 'THEORY', practical: false, room_type_code: 'CLASSROOM' });
  const r = runEngine(base({ sessions: [t], rooms: [lab, classroom], days: ['MON'] }));
  assert.equal(r.placements.length, 1);
  assert.equal(r.placements[0].room_id, 2, 'the classroom, not the lab');
});

test('a teacher limited to one teaching day is never placed on two days', () => {
  const sessions = [session({ key: 'a', guest_max_days: 1 }), session({ key: 'b', audience_id: 2, subject_id: 2, subject_code: 'S2', guest_max_days: 1 })];
  const r = runEngine(base({ sessions, days: ['MON', 'TUE'] }));
  assert.equal(new Set(r.placements.map(p => p.day)).size, 1, 'one day only');
});

test('missing or historical faculty availability never blocks timetable placement', () => {
  const r = runEngine(base({ sessions: [session({ key: 'a' })], days: ['MON'] }));
  assert.equal(r.placements.length, 1, JSON.stringify(r.unplaced));
});

test('a two-slot session uses two consecutive slots, and not across a gap', () => {
  const r = runEngine(base({ sessions: [session({ key: 'a', span: 2 })], days: ['MON'] }));
  assert.equal(r.placements.length, 1);
  assert.equal(r.placements[0].slot_to - r.placements[0].slot_from, 1);
  // Slot 1 ends at 10:00 and slot 2 starts at 10:30: no two-slot run crosses that gap.
  assert.ok(!(r.placements[0].slot_from === 1));
});

test('nothing is placed after the division\'s day end', () => {
  const r = runEngine(base({ sessions: [session({ key: 'a' })], days: ['MON'], dayEnd: () => '09:00' }));
  assert.equal(r.placements.length, 1);
  assert.equal(r.placements[0].end, '09:00');
});

test('the same input always gives the same timetable', () => {
  const sessions = [session({ key: 'a' }), session({ key: 'b', audience_id: 2, subject_id: 2, subject_code: 'S2' }), session({ key: 'c', section_id: 2, audience_id: 3, subject_id: 3, subject_code: 'S3' })];
  const a = runEngine(base({ sessions })); const b = runEngine(base({ sessions }));
  assert.deepEqual(a.placements, b.placements);
  assert.equal(a.steps_used, b.steps_used);
});

test('the search budget is fixed and reported; running out leaves a clear reason', () => {
  const many = Array.from({ length: 12 }, (_, i) => session({ key: `k${i}`, audience_id: i + 1, section_id: i + 1, subject_id: i + 1, subject_code: `S${i}` }));
  const r = runEngine(base({ sessions: many, budget: 3 }));
  assert.equal(r.budget_reached, true);
  assert.ok(r.steps_used <= 3);
  assert.ok(r.unplaced.length > 0 && r.unplaced.every(u => u.reasons.length > 0));
});

test('a session with a span that is not on the slot grid is reported, not forced', () => {
  const r = runEngine(base({ sessions: [session({ key: 'a', span: 0 })] }));
  assert.equal(r.placements.length, 0);
  assert.ok(r.unplaced[0].reasons.includes('SESSION_LENGTH_NOT_ON_SLOT_GRID'));
});

const withAfternoon: Slot[] = [...slots, { idx: 4, start: '13:30', end: '14:30' }, { idx: 5, start: '14:30', end: '15:30' }];
test('morning first: classes of a division fill the morning before any afternoon period', () => {
  const sessions = [
    session({ key: 'a', subject_id: 1, subject_code: 'A', faculty_id: 1 }),
    session({ key: 'b', subject_id: 2, subject_code: 'B', faculty_id: 2 }),
    session({ key: 'c', subject_id: 3, subject_code: 'C', faculty_id: 3 }),
  ];
  const r = runEngine(base({ slots: withAfternoon, sessions, days: ['MON'], dayEnd: () => '17:00' }));
  assert.equal(r.placements.length, 3);
  for (const p of r.placements) assert.ok(p.start < '12:30', `placed in the afternoon at ${p.start}`);
});

test('afternoon is used only when no morning period is usable for the session', () => {
  // Faculty 1 is busy in the morning on MON through the other division, so this session has no morning option.
  const busyMorning = slots.map((sl, i) => session({ key: 'busy' + i, audience_id: 9, section_id: 9, subject_id: 9, subject_code: 'X', faculty_id: 1, component: 'THEORY' as const }));
  const target = session({ key: 'target', subject_id: 4, subject_code: 'T', faculty_id: 1 });
  const afternoonRoom = { ...room(1, 'R1', 60), windows: [{ day_name: 'MON', start_time: '08:00', end_time: '17:00', status: 'AVAILABLE' }] } as RoomInput;
  const r = runEngine(base({ slots: withAfternoon, sessions: [...busyMorning, target], days: ['MON'], rooms: [afternoonRoom], dayEnd: () => '17:00' }));
  const placed = r.placements.find(p => p.key === 'target');
  assert.ok(placed, 'the session is placed');
  assert.ok(placed!.start >= '13:30', `expected afternoon, got ${placed!.start}`);
});

test('an elective stays in the morning when the morning is free, so no morning period is left empty', () => {
  const others = [
    session({ key: 'busy0', audience_id: 9, section_id: 9, subject_id: 9, subject_code: 'X', faculty_id: 1, component: 'THEORY' as const }),
  ];
  const elective = session({ key: 'pe', subject_id: 5, subject_code: 'PE', faculty_id: 1, elective: true } as any);
  const afternoonRoom = { ...room(1, 'R1', 60), windows: [{ day_name: 'MON', start_time: '08:00', end_time: '17:00', status: 'AVAILABLE' }] } as RoomInput;
  const r = runEngine(base({ slots: withAfternoon, sessions: [...others, elective], days: ['MON'], rooms: [afternoonRoom], dayEnd: () => '17:00' }));
  const placed = r.placements.find(p => p.key === 'pe');
  assert.ok(placed, 'the elective is placed');
  // Periods are 08:00, 09:00, 10:30, 11:30, 13:30, 14:30. Faculty 1 is busy at 08:00, so the first free morning period is 09:00.
  // Moving the elective to the end of the day would leave every morning period empty, which is not allowed.
  assert.equal(placed!.start, '09:00', `expected the first free morning period, got ${placed!.start}`);
});

test('a division keeps its home classroom for all its class subjects', () => {
  const r1 = room(1, 'R1', 70, 1, 'CLASSROOM', false);
  const r2 = room(2, 'R2', 70, 1, 'CLASSROOM', false);
  const sessions = [
    session({ key: 'a', subject_id: 1, subject_code: 'A', faculty_id: 1, room_type_code: 'CLASSROOM' }),
    session({ key: 'b', subject_id: 2, subject_code: 'B', faculty_id: 2, room_type_code: 'CLASSROOM' }),
    session({ key: 'c', subject_id: 3, subject_code: 'C', faculty_id: 3, room_type_code: 'CLASSROOM' }),
  ];
  const r = runEngine(base({ slots: withAfternoon, sessions, days: ['MON', 'TUE'], rooms: [r1, r2], dayEnd: () => '17:00', homeRoomBySection: { 1: 2 } } as any));
  assert.equal(r.placements.length, 3);
  for (const p of r.placements) assert.equal(p.room_id, 2, `placed in room ${p.room_id}, expected the home room 2`);
});

test('a full shared home room never falls back to another classroom and reports the blocked time', () => {
  const first = session({ key: 'a', section_id: 1, faculty_id: 1, room_type_code: 'CLASSROOM' });
  const second = session({ key: 'b', audience_id: 2, section_id: 2, faculty_id: 2, room_type_code: 'CLASSROOM' });
  const r = runEngine(base({
    sessions: [first, second], slots: [slots[0]], days: ['MON'],
    rooms: [room(1, 'HOME', 70), room(2, 'FALLBACK', 70)],
    homeRoomBySection: { 1: 1, 2: 1 },
  }));
  assert.equal(r.placements.length, 1);
  assert.ok(r.placements.every(p => p.room_id === 1), 'no class may use the fallback classroom');
  assert.ok(r.unplaced[0].reasons.some(reason => reason.includes('Home room HOME is full on Monday 08:00-09:00')));
});

test('divisions can share a home classroom when their sessions do not overlap', () => {
  const first = session({ key: 'a', section_id: 1, faculty_id: 1, room_type_code: 'CLASSROOM' });
  const second = session({ key: 'b', audience_id: 2, section_id: 2, faculty_id: 2, room_type_code: 'CLASSROOM' });
  const r = runEngine(base({
    sessions: [first, second], slots: slots.slice(0, 2), days: ['MON'],
    rooms: [room(1, 'SHARED_HOME', 70), room(2, 'OTHER', 70)],
    homeRoomBySection: { 1: 1, 2: 1 },
  }));
  assert.equal(r.placements.length, 2);
  assert.ok(r.placements.every(p => p.room_id === 1));
  assert.notEqual(r.placements[0].slot_from, r.placements[1].slot_from);
});

test('a project without another required room type uses the division home classroom', () => {
  const project = session({ key: 'project', component: 'PROJECT', room_type_code: 'CLASSROOM', faculty_id: 1 });
  const r = runEngine(base({
    sessions: [project], rooms: [room(1, 'HOME', 70), room(2, 'OTHER', 70)],
    homeRoomBySection: { 1: 1 },
  }));
  assert.equal(r.placements.length, 1);
  assert.equal(r.placements[0].room_id, 1);
});

test('a project with an explicit room type uses that room type instead of the home classroom', () => {
  const project = session({ key: 'project', component: 'PROJECT', room_type_code: 'LAB', faculty_id: 1 });
  const r = runEngine(base({
    sessions: [project], rooms: [room(1, 'HOME', 70), room(2, 'LAB', 70, 1, 'LAB', true)],
    homeRoomBySection: { 1: 1 },
  }));
  assert.equal(r.placements.length, 1);
  assert.equal(r.placements[0].room_id, 2);
});

test('a classroom session with a home-room constraint but no assignment is not placed elsewhere', () => {
  const theory = session({ key: 'theory', room_type_code: 'CLASSROOM' });
  const r = runEngine(base({ sessions: [theory], rooms: [room(1, 'R1', 70), room(2, 'R2', 70)], homeRoomBySection: {} }));
  assert.equal(r.placements.length, 0);
  assert.ok(r.unplaced[0].reasons.includes('HOME_ROOM_NOT_ASSIGNED'));
});
