import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLtp, suggestComponents, DEFAULT_LTP_RULE } from '../src/curriculum/ltp.js';

test('reads the printed figure, and refuses anything it cannot read', () => {
  assert.deepEqual(parseLtp('3-0-1'), { L: 3, T: 0, P: 1 });
  assert.deepEqual(parseLtp(' 0 - 0 - 1.5 '), { L: 0, T: 0, P: 1.5 });
  assert.equal(parseLtp('3-0'), null);
  assert.equal(parseLtp('three-zero-one'), null);
  assert.equal(parseLtp(''), null);
  assert.equal(parseLtp(null), null);
});

test('the real Semester V rows give the parts the B-division timetable actually shows', () => {
  // 25ECSC304 CNS 3-0-1: three 1-hour theory classes, one 2-hour lab block.
  const cns = suggestComponents('3-0-1');
  assert.deepEqual(cns.components.map(c => [c.component_type, c.weekly_hours, c.session_minutes, c.sessions_per_week]),
    [['THEORY', 3, 60, 3], ['LAB', 2, 120, 1]]);
  // 26ECSC309 Deep Learning 4-0-0: four 1-hour theory classes, no lab.
  const dl = suggestComponents('4-0-0');
  assert.deepEqual(dl.components.map(c => [c.component_type, c.weekly_hours, c.sessions_per_week]), [['THEORY', 4, 4]]);
  // 26ECSP309 Deep Learning Lab 0-0-1.5: one 3-hour block, as it runs on Tuesday.
  const dll = suggestComponents('0-0-1.5');
  assert.deepEqual(dll.components.map(c => [c.component_type, c.weekly_hours, c.session_minutes, c.sessions_per_week]), [['LAB', 3, 180, 1]]);
  assert.deepEqual(dll.notes, []);
});

test('a tutorial credit becomes a tutorial class', () => {
  const r = suggestComponents('3-1-0');
  assert.deepEqual(r.components.map(c => c.component_type), ['THEORY', 'TUTORIAL']);
  assert.equal(r.components[1].sessions_per_week, 1);
});

test('0-0-0 suggests nothing and says the hours must be entered by hand (ATAR has a class despite 0-0-0)', () => {
  const r = suggestComponents('0-0-0');
  assert.deepEqual(r.components, []);
  assert.match(r.notes[0], /may still have a class/);
});

test('a very long practical is suggested but flagged, never silently made into one impossible session', () => {
  const r = suggestComponents('0-0-3');
  assert.equal(r.components[0].weekly_hours, 6);
  assert.match(r.notes[0], /longer than one session/);
});

test('the rule is a setting: a department whose practicals are one hour per credit gets different hours', () => {
  const r = suggestComponents('3-0-1', { ...DEFAULT_LTP_RULE, practical_hours_per_credit: 1 });
  assert.equal(r.components[1].weekly_hours, 1);
  const split = suggestComponents('0-0-2', { ...DEFAULT_LTP_RULE, practical_as_one_block: false });
  assert.equal(split.components[0].sessions_per_week, 4, 'four 1-hour practical sessions instead of one block');
});
