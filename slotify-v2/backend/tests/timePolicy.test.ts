import test from 'node:test';
import assert from 'node:assert/strict';
import { departmentPolicyProblems, generateDepartmentSlots, toMinutes, hhmm, DepartmentTimePolicy } from '../src/academic/timePolicy.js';

const base: DepartmentTimePolicy = {
  day_start: '08:00', latest_end: '17:30', period_minutes: 60, working_days: ['MON', 'SAT'],
  unavailable_windows: [
    { day_name: 'MON', start: '10:00', end: '10:30', label: 'Morning break', kind: 'BREAK' },
    { day_name: 'MON', start: '12:30', end: '13:30', label: 'Lunch', kind: 'LUNCH' },
    { day_name: 'SAT', start: '12:00', end: '13:30', label: 'Lunch', kind: 'LUNCH' },
  ],
};

test('department timing validation rejects invalid boundaries, working days, and overlapping breaks', () => {
  assert.deepEqual(departmentPolicyProblems(base), []);
  assert.ok(departmentPolicyProblems({ ...base, latest_end: '07:00' }).length > 0);
  assert.deepEqual(departmentPolicyProblems({ ...base, period_minutes: 30 }), []);
  assert.ok(departmentPolicyProblems({ ...base, period_minutes: 20 }).length > 0);
  assert.ok(departmentPolicyProblems({ ...base, working_days: ['MON', 'MON'] }).length > 0);
  assert.ok(departmentPolicyProblems({ ...base, unavailable_windows: [
    { day_name: 'MON', start: '10:00', end: '11:00', label: 'Break', kind: 'BREAK' },
    { day_name: 'MON', start: '10:30', end: '11:30', label: 'Lunch', kind: 'LUNCH' },
  ] }).some(x => x.includes('overlap')));
  assert.ok(departmentPolicyProblems({ ...base, unavailable_windows: [
    { day_name: 'MON', start: '07:00', end: '07:30', label: 'Early', kind: 'BREAK' },
  ] }).some(x => x.includes('inside working hours')));
});

test('department slots preserve working days and breaks without creating partial teaching periods', () => {
  const { slots, warnings } = generateDepartmentSlots(base);
  assert.deepEqual(warnings, []);
  assert.deepEqual([...new Set(slots.map(s => s.day_name))], ['MON', 'SAT']);
  assert.ok(slots.some(s => s.day_name === 'MON' && s.start === '10:00' && s.end === '10:30' && s.slot_type === 'BREAK'));
  assert.ok(slots.some(s => s.day_name === 'MON' && s.start === '12:30' && s.end === '13:30' && s.slot_type === 'LUNCH'));
  for (const window of base.unavailable_windows) for (const s of slots.filter(x => x.day_name === window.day_name && x.slot_type === 'TEACHING')) {
    assert.ok(s.end <= window.start || s.start >= window.end, `${s.start}-${s.end} overlaps ${window.label}`);
    assert.equal(toMinutes(s.end) - toMinutes(s.start), base.period_minutes);
  }
});

test('different departments can use independent timing rules', () => {
  const cse = generateDepartmentSlots(base).slots;
  const ece = generateDepartmentSlots({ ...base, day_start: '09:00', latest_end: '16:00', unavailable_windows: [] }).slots;
  assert.equal(cse.find(s => s.slot_type === 'TEACHING')?.start, '08:00');
  assert.equal(ece.find(s => s.slot_type === 'TEACHING')?.start, '09:00');
  assert.equal(cse.filter(s => s.day_name === 'MON' && s.slot_type === 'TEACHING').at(-1)?.end, '17:30');
  assert.equal(ece.filter(s => s.day_name === 'MON' && s.slot_type === 'TEACHING').at(-1)?.end, '16:00');
});

test('an unusable remainder is disclosed rather than turned into a partial period', () => {
  const result = generateDepartmentSlots({ ...base, unavailable_windows: [
    { day_name: 'MON', start: '10:15', end: '10:45', label: 'Morning break', kind: 'BREAK' },
    { day_name: 'SAT', start: '10:15', end: '10:45', label: 'Morning break', kind: 'BREAK' },
  ] });
  assert.ok(result.warnings.some(w => w.includes('15-minute gap')));
  assert.ok(result.slots.filter(s => s.slot_type === 'TEACHING').every(s => toMinutes(s.end) - toMinutes(s.start) === base.period_minutes));
});

test('time helpers use minutes after midnight', () => {
  assert.equal(hhmm(toMinutes('08:05')), '08:05');
  assert.equal(toMinutes('08:05:00'), 485);
  assert.throws(() => toMinutes('25:00'), /invalid time/);
});

test('the afternoon starts at each department\'s own lunch; noon when there is no lunch', async () => {
  const { afternoonStartFor } = await import('../src/academic/timePolicy.js');
  assert.equal(afternoonStartFor({ lunch_start: '12:30' } as any), '12:30');
  assert.equal(afternoonStartFor({ lunch_start: '13:00' } as any), '13:00');
  assert.equal(afternoonStartFor({ lunch_start: null } as any), '12:00');
});
