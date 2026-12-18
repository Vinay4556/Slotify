import test from 'node:test';
import assert from 'node:assert/strict';
import { serviceStateOn, classifyWeeklyLoad, checkTeachingDays, sumWeeklyHours, effectiveWindows, windowsConflict } from '../src/faculty/rules.js';

test('service state: no periods = no restriction; before joining = not in service; leave and relieving win', () => {
  assert.equal(serviceStateOn([], '2026-08-01'), 'UNRECORDED');
  const joins = [{ status: 'IN_SERVICE' as const, effective_from: '2026-09-07', effective_to: null }];
  assert.equal(serviceStateOn(joins, '2026-08-01'), 'NOT_IN_SERVICE');
  assert.equal(serviceStateOn(joins, '2026-09-07'), 'IN_SERVICE');
  const leave = [...joins, { status: 'ON_LEAVE' as const, effective_from: '2026-10-01', effective_to: '2026-10-10' }];
  assert.equal(serviceStateOn(leave, '2026-10-05'), 'ON_LEAVE');
  assert.equal(serviceStateOn(leave, '2026-10-11'), 'IN_SERVICE');
});

test('weekly load: no limit is never assumed; within, tolerance warning and block are distinct', () => {
  const assistant = { max_weekly_hours: 18, tolerance_hours: 2 };
  assert.equal(classifyWeeklyLoad(16, assistant, null).verdict, 'WITHIN');
  assert.equal(classifyWeeklyLoad(18, assistant, null).verdict, 'WITHIN');
  assert.equal(classifyWeeklyLoad(20, assistant, null).verdict, 'WARNING');
  assert.equal(classifyWeeklyLoad(21, assistant, null).verdict, 'BLOCKED');
  assert.equal(classifyWeeklyLoad(30, { max_weekly_hours: null, tolerance_hours: null }, null).verdict, 'NO_LIMIT');
  assert.equal(classifyWeeklyLoad(30, null, null).verdict, 'NO_LIMIT');
});

test('a missing tolerance counts as zero, not as a guess', () => {
  assert.equal(classifyWeeklyLoad(19, { max_weekly_hours: 18, tolerance_hours: null }, null).verdict, 'BLOCKED');
});

test('an engagement maximum is hard: no tolerance; a minimum is reported', () => {
  const r = classifyWeeklyLoad(15, { max_weekly_hours: 20, tolerance_hours: 2 }, { min_weekly_hours: 12, max_weekly_hours: 14, max_teaching_days: null });
  assert.equal(r.verdict, 'BLOCKED', 'above the engagement maximum, even though designation tolerance exists');
  const under = classifyWeeklyLoad(10, null, { min_weekly_hours: 12, max_weekly_hours: 14, max_teaching_days: null });
  assert.equal(under.verdict, 'WITHIN');
  assert.ok(under.messages.some(m => m.includes('below the engagement minimum')));
});

test('teaching days: a maximum applies only when entered', () => {
  assert.equal(checkTeachingDays(['MON', 'TUE', 'MON'], null).verdict, 'NO_LIMIT');
  assert.equal(checkTeachingDays(['MON', 'TUE', 'MON'], 2).verdict, 'WITHIN');
  assert.equal(checkTeachingDays(['MON', 'TUE', 'WED'], 2).verdict, 'BLOCKED');
});

test('every duty counts toward weekly hours', () => {
  assert.equal(sumWeeklyHours([{ weekly_hours: 12 }, { weekly_hours: 3 }, { weekly_hours: 1.5 }]), 16.5);
  assert.equal(sumWeeklyHours([]), 0);
});

test('an administrator correction replaces the submitted window where they overlap; the rest stays', () => {
  const eff = effectiveWindows([
    { day_name: 'MON', start_time: '09:00', end_time: '12:00', status: 'AVAILABLE', source: 'SUBMITTED' },
    { day_name: 'MON', start_time: '10:00', end_time: '11:00', status: 'UNAVAILABLE', source: 'ADMIN_CORRECTED' },
    { day_name: 'TUE', start_time: '09:00', end_time: '12:00', status: 'AVAILABLE', source: 'SUBMITTED' },
  ]);
  assert.equal(eff.filter(w => w.day_name === 'TUE').length, 1);
  const mon = eff.filter(w => w.day_name === 'MON');
  assert.ok(mon.some(w => w.source === 'ADMIN_CORRECTED'));
  assert.ok(mon.some(w => w.source === 'SUBMITTED'), 'the submitted window remains in force, it is not removed wholesale');
});

test('windows of different status may nest (a break) but may not partly overlap', () => {
  const avail = { day_name: 'MON', start_time: '09:00', end_time: '12:00', status: 'AVAILABLE' };
  assert.equal(windowsConflict(avail, { day_name: 'MON', start_time: '10:00', end_time: '11:00', status: 'UNAVAILABLE' }), false);
  assert.equal(windowsConflict(avail, { day_name: 'MON', start_time: '11:00', end_time: '13:00', status: 'UNAVAILABLE' }), true);
});
