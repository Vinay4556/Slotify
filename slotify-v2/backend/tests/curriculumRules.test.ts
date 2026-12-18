import test from 'node:test';
import assert from 'node:assert/strict';
import { planComponent, electiveGroupWarnings } from '../src/curriculum/rules.js';

const base = { component_type: 'THEORY' as const, weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE' as const, batches_per_division: 1, required_room_type_id: null };

test('theory: 3 hours in 60-minute sessions is 3 sessions a week', () => {
  const p = planComponent(base);
  assert.equal(p.sessions_per_week_per_batch, 3);
  assert.equal(p.total_sessions_per_division, 3);
  assert.deepEqual(p.messages, []);
});

test('a lab where each batch gets the full hours: 2 hours, 2 batches = 2 sessions per batch, 4 in total', () => {
  const p = planComponent({ ...base, component_type: 'LAB', weekly_hours: 2, session_minutes: 60, batch_mode: 'FULL_HOURS_EACH', batches_per_division: 2, required_room_type_id: 1 });
  assert.equal(p.sessions_per_week_per_batch, 2);
  assert.equal(p.batches, 2);
  assert.equal(p.total_sessions_per_division, 4);
});

test('a split lab: hours are shared between batches; an uneven split is a warning', () => {
  const even = planComponent({ ...base, weekly_hours: 4, batch_mode: 'HOURS_SPLIT', batches_per_division: 2, required_room_type_id: 1 });
  assert.equal(even.sessions_per_week_per_batch, 2);
  assert.equal(even.total_sessions_per_division, 2);
  const uneven = planComponent({ ...base, weekly_hours: 3, batch_mode: 'HOURS_SPLIT', batches_per_division: 2, required_room_type_id: 1 });
  assert.ok(uneven.messages.some(m => m.code === 'SPLIT_UNEVEN'));
});

test('a session length that does not fit the hours is a warning, not silently rounded', () => {
  const p = planComponent({ ...base, weekly_hours: 3, session_minutes: 50 });
  assert.ok(p.messages.some(m => m.code === 'SESSIONS_NOT_WHOLE'));
});

test('a lab with no room type is a warning; zero hours and bad lengths are errors', () => {
  const lab = planComponent({ ...base, component_type: 'LAB', weekly_hours: 2, required_room_type_id: null });
  assert.ok(lab.messages.some(m => m.code === 'LAB_NO_ROOM_TYPE' && m.severity === 'WARNING'));
  assert.ok(planComponent({ ...base, weekly_hours: 0 }).messages.some(m => m.code === 'HOURS_MISSING' && m.severity === 'ERROR'));
  assert.ok(planComponent({ ...base, session_minutes: 5 }).messages.some(m => m.code === 'SESSION_LENGTH' && m.severity === 'ERROR'));
});

test('an elective group with one option is flagged; two or more are not', () => {
  const w = electiveGroupWarnings(new Map([['PE1', 1], ['PE2', 3]]));
  assert.equal(w.length, 1);
  assert.match(w[0].message, /PE1/);
});
