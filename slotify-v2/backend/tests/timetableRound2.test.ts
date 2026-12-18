import test from 'node:test';
import assert from 'node:assert/strict';
import { runEngine, runEngineBest, EngineInput, SessionInput, RoomInput, Slot } from '../src/timetable/engine.js';

const wk = () => ['MON', 'TUE', 'WED', 'THU', 'FRI'].map(d => ({ day_name: d, start_time: '08:00', end_time: '16:00', status: 'AVAILABLE' as const }));
const slots: Slot[] = [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ idx: i, start: `${String(8 + i).padStart(2, '0')}:00`, end: `${String(9 + i).padStart(2, '0')}:00` }));
const allDay = (days: string[]) => days.map(d => ({ day_name: d, start_time: '08:00', end_time: '16:00', status: 'AVAILABLE' as const }));
const room = (id: number, cap = 80): RoomInput => ({ facts: { id, room_code: `R${id}`, capacity: cap, type_code: 'CLASSROOM', supports_practical: false, practical_approved: false, is_active: true, owner_dept_id: null, batch_capacity: null } as never,
  batch_capacity: null, windows: allDay(['MON', 'TUE', 'WED', 'THU', 'FRI']), outages: [] });
const sess = (over: Partial<SessionInput> & { key: string }): SessionInput => ({ audience_id: 1, section_id: 1, batch_id: null, subject_id: 1, subject_code: 'S1',
  component: 'THEORY', faculty_id: 1, strength: 50, span: 1, practical: false, room_type_code: null, guest_max_days: null, guest_morning_until: null, ...over });
const input = (over: Partial<EngineInput>): EngineInput => ({ sessions: [], slots, days: ['MON', 'TUE', 'WED', 'THU', 'FRI'], dayEnd: () => '16:00',
  rooms: [room(1)], date: '2026-08-03', budget: 20000, ...over });

test('Q3 removed: a division may have all its sessions on a single day — no daily quota is imposed', () => {
  // Five sessions for the same division, all with different subjects and teachers.
  // With Q3 removed the engine must place them all without complaining about day loading.
  const sessions = [1, 2, 3, 4, 5].map(i => sess({ key: `d${i}`, audience_id: i, subject_id: i, subject_code: `S${i}`, faculty_id: i, section_id: 1 }));
  const r = runEngine(input({ sessions, rooms: [room(1), room(2), room(3)] }));
  assert.equal(r.placements.length, 5, JSON.stringify(r.unplaced));
  // quality object must NOT have q3_violations or q4_violations fields.
  assert.ok(!('q3_violations' in r.quality), 'q3_violations must not be present');
  assert.ok(!('q4_violations' in r.quality), 'q4_violations must not be present');
  // All sessions placed: empty slots on other days are fine.
  assert.equal(r.unplaced.length, 0);
});

test('Q4 removed: empty slots between classes are allowed and not penalised', () => {
  const sessions = [sess({ key: 'a', faculty_id: 1, subject_id: 1, subject_code: 'S1' }), sess({ key: 'b', faculty_id: 2, subject_id: 2, subject_code: 'S2' })];
  const r = runEngine(input({ sessions, days: ['MON'], rooms: [room(1), room(2)] }));
  assert.equal(r.placements.length, 2);
  // Both sessions placed; gap between them (if any) is acceptable — no penalty.
  assert.equal(r.quality.penalty, 0, 'no penalty when only Q1/Q2 are active and both subjects are distinct');
  assert.ok(!('q4_violations' in r.quality), 'q4_violations must not be present');
});

test('H7: a guest lecturer\'s classes end by the morning window; a class that would run past it is not placed', () => {
  const guest = sess({ key: 'g', faculty_id: 9, guest_morning_until: '11:00' });
  const r = runEngine(input({ sessions: [guest], days: ['MON'] }));
  assert.equal(r.placements.length, 1);
  assert.ok(r.placements[0].end <= '11:00', `ends at ${r.placements[0].end}`);
  const tooLate = runEngine(input({ sessions: [sess({ key: 'g2', faculty_id: 9, guest_morning_until: '08:00' })], days: ['MON'] }));
  assert.equal(tooLate.placements.length, 0);
  assert.ok(tooLate.unplaced[0].reasons.includes('AFTER_GUEST_MORNING_WINDOW'));
});

test('restarts: the best of several fixed orderings is kept, and the same input gives the same result', () => {
  const sessions = Array.from({ length: 10 }, (_, i) => sess({ key: `k${i}`, audience_id: i + 1, section_id: (i % 3) + 1, subject_id: i + 1, subject_code: `S${i}`, faculty_id: (i % 4) + 1 }));
  const a = runEngineBest(input({ sessions, rooms: [room(1), room(2)] }), 5);
  const b = runEngineBest(input({ sessions, rooms: [room(1), room(2)] }), 5);
  assert.equal(a.restarts_run, 5);
  assert.ok(a.best_restart >= 0 && a.best_restart < 5);
  assert.deepEqual(a.placements, b.placements);
  assert.equal(a.best_restart, b.best_restart);
});

test('scale: a college-sized term (60 divisions, 300 teachers, 150 rooms) runs to completion with no clashes', () => {
  const divisions = 60, teachers = 300, roomCount = 150, perDivision = 6;
  const sessions: SessionInput[] = [];
  for (let d = 0; d < divisions; d++) {
    for (let i = 0; i < perDivision; i++) {
      const n = d * perDivision + i;
      sessions.push(sess({ key: `div${d}:s${i}`, audience_id: n + 1, section_id: d + 1, subject_id: i + 1, subject_code: `SUB${i}`,
        faculty_id: (n % teachers) + 1, strength: 60 }));
    }
  }
  const rooms = Array.from({ length: roomCount }, (_, i) => room(i + 1, 80));
  const started = Date.now();
  const r = runEngineBest(input({ sessions, rooms, budget: 20000 }), 1);
  const seconds = (Date.now() - started) / 1000;
  console.log(`SCALE sessions=${sessions.length} placed=${r.placements.length} unplaced=${r.unplaced.length} steps=${r.steps_used} seconds=${seconds.toFixed(2)}`);
  assert.equal(r.placements.length + r.unplaced.length, sessions.length, 'every session is either placed or reported');
  const teacherKey = new Set<string>();
  const roomKey = new Map<string, number>();
  const divKey = new Set<string>();
  for (const p of r.placements) {
    const s = sessions.find(x => x.key === p.key)!;
    for (let sl = p.slot_from; sl <= p.slot_to; sl++) {
      assert.ok(!teacherKey.has(`${s.faculty_id}|${p.day}|${sl}`), 'teacher clash');
      teacherKey.add(`${s.faculty_id}|${p.day}|${sl}`);
      const rk = `${p.room_id}|${p.day}|${sl}`;
      roomKey.set(rk, (roomKey.get(rk) ?? 0) + 1);
      assert.ok(roomKey.get(rk)! <= 1, 'room clash');
      assert.ok(!divKey.has(`${s.section_id}|${p.day}|${sl}`), 'division clash');
      divKey.add(`${s.section_id}|${p.day}|${sl}`);
    }
  }
  assert.ok(seconds < 120, `took ${seconds}s`);
});

test('an unplaced lab class says the lab times are taken, not that an unrelated room is wrong', () => {
  const lab = (key: string, batch: number, faculty: number): SessionInput => ({ key, audience_id: batch, section_id: 1, batch_id: batch, subject_id: 1,
    subject_code: 'LABX', component: 'LAB', faculty_id: faculty, strength: 25, span: 1, practical: true, room_type_code: 'LAB', guest_max_days: null, guest_morning_until: null });
  const labRoom: RoomInput = { facts: { id: 9, room_code: 'LAB9', capacity: 80, type_code: 'LAB', supports_practical: true, practical_approved: true, is_active: true, owner_dept_id: null, batch_capacity: 1 } as never,
    batch_capacity: 1, windows: wk(), outages: [] };
  const plain = room(1);
  const sessions = [lab('a', 1, 1), lab('b', 2, 2)];
  const r = runEngineBest(input({ sessions, rooms: [labRoom, plain], days: ['MON'] }), 1);
  // The lab room takes one batch at a time and there is one teaching day with eight slots: both fit.
  assert.equal(r.placements.length, 2);
  const crowded = Array.from({ length: 10 }, (_, i) => lab(`c${i}`, 100 + i, 3 + i));
  const r2 = runEngineBest(input({ sessions: crowded, rooms: [labRoom, plain], days: ['MON'] }), 1);
  assert.ok(r2.unplaced.length > 0);
  for (const u of r2.unplaced) assert.ok(u.reasons.includes('ALL_SUITABLE_LAB_TIMES_TAKEN'), u.reasons.join(','));
  for (const u of r2.unplaced) assert.ok(!u.reasons.some(x => x.startsWith('ROOM_')), 'no unrelated room reasons');
});
