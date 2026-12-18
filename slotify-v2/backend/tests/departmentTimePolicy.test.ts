import test from 'node:test';
import assert from 'node:assert/strict';
import { DepartmentTimePolicy, departmentPolicyProblems, generateDepartmentSlots } from '../src/academic/timePolicy.js';

const base: DepartmentTimePolicy = {
  day_start: '08:00', latest_end: '17:30', period_minutes: 60, working_days: ['MON'],
  unavailable_windows: [
    { day_name: 'MON', start: '10:00', end: '10:30', label: 'Morning break', kind: 'BREAK' },
    { day_name: 'MON', start: '12:30', end: '13:30', label: 'Lunch', kind: 'LUNCH' },
  ],
};

test('department configurations permit independent timing policies and configured periods', () => {
  const cse = generateDepartmentSlots(base).slots;
  const ece = generateDepartmentSlots({ ...base, day_start: '09:00', latest_end: '16:00', unavailable_windows: [] }).slots;
  assert.equal(cse.find(s => s.slot_type === 'TEACHING')?.start, '08:00');
  assert.equal(ece.find(s => s.slot_type === 'TEACHING')?.start, '09:00');
  assert.equal(cse.filter(s => s.day_name === 'MON' && s.slot_type === 'TEACHING').at(-1)?.end, '17:30');
  assert.equal(ece.filter(s => s.day_name === 'MON' && s.slot_type === 'TEACHING').at(-1)?.end, '16:00');
  for (const s of [...cse, ...ece].filter(s => s.slot_type === 'TEACHING')) {
    assert.equal(Date.parse(`2020-01-01T${s.end}:00Z`) - Date.parse(`2020-01-01T${s.start}:00Z`), base.period_minutes * 60_000);
  }
});

test('break and lunch windows are generated per day and teaching periods do not overlap them', () => {
  const { slots, warnings } = generateDepartmentSlots(base);
  assert.deepEqual(warnings, []);
  assert.ok(slots.some(s => s.day_name === 'MON' && s.start === '10:00' && s.end === '10:30' && s.slot_type === 'BREAK'));
  assert.ok(slots.some(s => s.day_name === 'MON' && s.start === '12:30' && s.end === '13:30' && s.slot_type === 'LUNCH'));
  for (const window of base.unavailable_windows) for (const s of slots.filter(x => x.day_name === window.day_name && x.slot_type === 'TEACHING')) {
    assert.ok(s.end <= window.start || s.start >= window.end, `${s.start}-${s.end} overlaps ${window.label}`);
  }
});

test('incompatible break boundaries report unusable gaps without creating partial periods', () => {
  const result = generateDepartmentSlots({ ...base, unavailable_windows: [
    { day_name: 'MON', start: '10:15', end: '10:45', label: 'Morning break', kind: 'BREAK' },
  ] });
  assert.ok(result.warnings.some(w => w.includes('15-minute gap')));
  assert.ok(result.slots.filter(s => s.day_name === 'MON' && s.slot_type === 'TEACHING').every(s =>
    Date.parse(`2020-01-01T${s.end}:00Z`) - Date.parse(`2020-01-01T${s.start}:00Z`) === base.period_minutes * 60_000));
});

test('configured period duration drives the teaching grid and invalid durations are rejected', () => {
  const halfHour = generateDepartmentSlots({ ...base, period_minutes: 30, unavailable_windows: [] }).slots;
  assert.equal(halfHour.filter(s => s.slot_type === 'TEACHING')[0].end, '08:30');
  assert.ok(departmentPolicyProblems({ ...base, period_minutes: 20 }).some(x => x.includes('15-minute increments')));
  assert.ok(departmentPolicyProblems({ ...base, period_minutes: 0 }).length > 0);
});

test('invalid overlapping windows and out-of-hours windows are rejected', () => {
  assert.ok(departmentPolicyProblems({ ...base, unavailable_windows: [
    { day_name: 'MON', start: '10:00', end: '11:00', label: 'Break', kind: 'BREAK' },
    { day_name: 'MON', start: '10:30', end: '11:30', label: 'Lunch', kind: 'LUNCH' },
  ] }).some(x => x.includes('overlap')));
  assert.ok(departmentPolicyProblems({ ...base, unavailable_windows: [
    { day_name: 'MON', start: '07:00', end: '07:30', label: 'Early', kind: 'BREAK' },
  ] }).some(x => x.includes('inside working hours')));
});
