import test from 'node:test';
import assert from 'node:assert/strict';
import { tidyUp, idlePeriods, TidySlot } from '../src/timetable/tidy.js';
import type { VSession } from '../src/timetable/validate.js';

const slots: TidySlot[] = [
  { start: '08:00', end: '09:00' }, { start: '09:00', end: '10:00' },
  { start: '10:30', end: '11:30' }, { start: '11:30', end: '12:30' },
];
const slotsFor = () => slots;
const cls = (over: Partial<VSession> & { key: string; start: string; end: string }): VSession => ({
  section_id: 1, batch_id: null, subject_id: 1, subject_code: 'S', component: 'THEORY', faculty_id: 1,
  room_id: 1, day_name: 'MON', strength: 50, ...over,
} as VSession);

test('a class is moved into the hole of its division day, and idle periods drop to zero', () => {
  const sessions = [cls({ key: 'a', start: '08:00', end: '09:00' }), cls({ key: 'b', subject_id: 2, start: '10:30', end: '11:30' })];
  assert.equal(idlePeriods(sessions, slotsFor), 1, 'the 09:00 period is idle before');
  const r = tidyUp(sessions, { slotsFor, violations: () => [] });
  assert.ok(r.moves.length >= 1, 'a move is made');
  assert.equal(r.idleAfter, 0, 'no idle period left');
});

test('a move that adds a hard-rule violation is refused', () => {
  const sessions = [cls({ key: 'a', start: '08:00', end: '09:00' }), cls({ key: 'b', subject_id: 2, start: '10:30', end: '11:30' })];
  // Any timetable with a class starting at 09:00 breaks a rule in this example.
  const violations = (ss: VSession[]) => ss.some(s => s.start === '09:00') ? ['H1:teacher busy'] : [];
  const r = tidyUp(sessions, { slotsFor, violations });
  assert.equal(r.moves.length, 0, 'no move is kept');
  assert.equal(r.idleAfter, r.idleBefore);
});

test('a multi-period class is not split across a hole', () => {
  // 'b' takes two periods; the only hole (09:00) is one period, so 'b' cannot move into it.
  const sessions = [
    cls({ key: 'a', start: '08:00', end: '09:00' }),
    cls({ key: 'b', subject_id: 2, start: '10:30', end: '12:30' }),
  ];
  const r = tidyUp(sessions, { slotsFor, violations: () => [] });
  const b = r.sessions.find(s => s.key === 'b')!;
  assert.equal(b.start, '10:30', 'the block is not moved');
});

test('the result is deterministic for the same input', () => {
  const sessions = [
    cls({ key: 'x', start: '08:00', end: '09:00' }), cls({ key: 'y', subject_id: 2, start: '10:30', end: '11:30' }),
    cls({ key: 'z', subject_id: 3, start: '11:30', end: '12:30' }),
  ];
  const a = tidyUp(sessions, { slotsFor, violations: () => [] });
  const b = tidyUp(sessions, { slotsFor, violations: () => [] });
  assert.deepEqual(a.moves, b.moves);
  assert.deepEqual(a.sessions, b.sessions);
});

test('a class can move to a free period on another day when that closes a hole its own day cannot close', () => {
  // MON: X 08:00 and Y 11:30 leave two idle periods. X and Y may not move on MON, so only a move to another day helps.
  const X = cls({ key: 'X', day_name: 'MON', start: '08:00', end: '09:00' });
  const Y = cls({ key: 'Y', day_name: 'MON', start: '11:30', end: '12:30', subject_id: 2, faculty_id: 2 });
  const Z = cls({ key: 'Z', day_name: 'TUE', start: '09:00', end: '10:00', subject_id: 3, faculty_id: 3 });
  const sessions = [X, Y, Z];
  const fixed: Record<string, string> = { X: '08:00', Y: '11:30' };
  const violations = (ss: VSession[]) => ss.filter(s => s.key in fixed && s.day_name === 'MON' && s.start !== fixed[s.key]).map(s => `fixed:${s.key} stays on MON ${fixed[s.key]}`);
  const before = idlePeriods(sessions, slotsFor);
  const r = tidyUp(sessions, { slotsFor, violations });
  assert.equal(before, 2);
  assert.ok(r.idleAfter < before, `idle periods should fall (was ${before}, now ${r.idleAfter})`);
  assert.ok(r.moves.some(m => m.day !== 'MON'), 'a class moved to another day');
  assert.equal(violations(r.sessions).length, violations(sessions).length, 'no new violation');
});
