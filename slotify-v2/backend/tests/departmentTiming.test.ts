import test from 'node:test';
import assert from 'node:assert/strict';
import { DepartmentTimePolicy, departmentPolicyProblems, generateDepartmentSlots, normalizePolicy, saturdayCutoff, dayEndFor, toMinutes } from '../src/academic/timePolicy.js';
import { runEngine, EngineInput, SessionInput, RoomInput, Slot } from '../src/timetable/engine.js';
import { validate } from '../src/timetable/validate.js';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';

const WEEK = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as DepartmentTimePolicy['working_days'];
const structured = (over: Partial<DepartmentTimePolicy> = {}): DepartmentTimePolicy => normalizePolicy({
  day_start: '08:00', latest_end: '16:00', period_minutes: 60, working_days: WEEK, unavailable_windows: [],
  morning_break_start: '10:00', lunch_start: '12:30', ...over,
});

test('break end times are derived: morning break 30 minutes, lunch 60 minutes', () => {
  const p = structured();
  const mon = p.unavailable_windows.filter(w => w.day_name === 'MON');
  assert.deepEqual(mon.map(w => [w.label, w.start, w.end]), [['Morning break', '10:00', '10:30'], ['Lunch', '12:30', '13:30']]);
  // A client cannot smuggle other break times in: structured start times replace hand-entered windows.
  const tampered = normalizePolicy({ ...structured(), unavailable_windows: [{ day_name: 'MON', start: '10:00', end: '11:30', label: 'Long break', kind: 'BREAK' }] });
  assert.ok(!tampered.unavailable_windows.some(w => w.end === '11:30'));
});

test('Saturday cutoff = department start + 4 h 30 min, never a hardcoded 12:30', () => {
  assert.equal(saturdayCutoff('08:00'), '12:30');
  assert.equal(saturdayCutoff('09:00'), '13:30');
  assert.equal(dayEndFor({ day_start: '09:00', latest_end: '17:00' }, 'SAT'), '13:30');
  assert.equal(dayEndFor({ day_start: '09:00', latest_end: '17:00' }, 'FRI'), '17:00', 'weekday ends are unchanged');
});

test('the owner example: 08:00-16:00, break 10:00, lunch 12:30, Saturday until 12:30', () => {
  const { slots, warnings } = generateDepartmentSlots(structured());
  const teach = (day: string) => slots.filter(s => s.day_name === day && s.slot_type === 'TEACHING').map(s => `${s.start}-${s.end}`);
  assert.deepEqual(teach('MON'), ['08:00-09:00', '09:00-10:00', '10:30-11:30', '11:30-12:30', '13:30-14:30', '14:30-15:30']);
  assert.deepEqual(teach('SAT'), ['08:00-09:00', '09:00-10:00', '10:30-11:30', '11:30-12:30']);
  assert.ok(!slots.some(s => s.day_name === 'SAT' && s.slot_type === 'LUNCH'), 'lunch starts at the Saturday cutoff, so Saturday has none');
  assert.ok(warnings.some(w => w.includes('MON') && w.includes('15:30-16:00')), 'the 30-minute remainder is disclosed, not made a partial period');
  for (const s of slots.filter(x => x.slot_type === 'TEACHING')) {
    for (const w of structured().unavailable_windows.filter(x => x.day_name === s.day_name)) {
      assert.ok(s.end <= w.start || s.start >= w.end, `${s.day_name} ${s.start}-${s.end} overlaps ${w.label}`);
    }
  }
});

test('a 09:00 department starts its grid at 09:00 and its Saturday ends at 13:30', () => {
  const { slots } = generateDepartmentSlots(structured({ day_start: '09:00', latest_end: '17:00', morning_break_start: '11:00', lunch_start: '13:30' }));
  assert.equal(slots.find(s => s.slot_type === 'TEACHING')?.start, '09:00');
  const sat = slots.filter(s => s.day_name === 'SAT' && s.slot_type === 'TEACHING');
  assert.ok(sat.every(s => toMinutes(s.end) <= toMinutes('13:30')));
  assert.equal(sat.at(-1)?.end, '13:30');
});

test('invalid timing is rejected: order, breaks outside hours, overlapping breaks', () => {
  assert.ok(departmentPolicyProblems(structured({ latest_end: '07:00' })).length > 0);
  assert.ok(departmentPolicyProblems(structured({ morning_break_start: '07:30' })).some(x => /inside working hours/.test(x)));
  assert.ok(departmentPolicyProblems(structured({ lunch_start: '15:30' })).some(x => /inside working hours/.test(x)), 'lunch would end at 16:30');
  assert.ok(departmentPolicyProblems(structured({ morning_break_start: '12:00', lunch_start: '12:15' })).some(x => /overlap/.test(x)));
  assert.deepEqual(departmentPolicyProblems(structured()), []);
});

// ---- engine: breaks and labs ----
const room = (id: number, code: string, practical = false): RoomInput => ({
  facts: { id, room_code: code, capacity: 80, type_code: practical ? 'LAB' : 'CLASSROOM', supports_practical: practical, practical_approved: practical, is_active: true, owner_dept_id: null, batch_capacity: null } as never,
  batch_capacity: null, outages: [],
  windows: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'].map(day_name => ({ day_name, start_time: '07:00', end_time: '18:00', status: 'AVAILABLE' })) as never });
const sess = (over: Partial<SessionInput> & { key: string }): SessionInput => ({
  audience_id: 1, section_id: 1, batch_id: null, subject_id: 1, subject_code: 'L1', component: 'THEORY', faculty_id: 1,
  strength: 50, span: 1, practical: false, room_type_code: null, guest_max_days: null, guest_morning_until: null, ...over });
function engineInput(policy: DepartmentTimePolicy, sessions: SessionInput[], days: string[]): EngineInput {
  const grid = generateDepartmentSlots(policy).slots;
  const slotsByDay: Record<string, Slot[]> = {};
  for (const d of days) slotsByDay[d] = grid.filter(s => s.day_name === d && s.slot_type === 'TEACHING').map((s, idx) => ({ idx, start: s.start, end: s.end }));
  const blocked: EngineInput['blocked'] = {};
  for (const d of days) blocked[d] = policy.unavailable_windows.filter(w => w.day_name === d).map(w => ({ start: w.start, end: w.end, label: w.label }));
  return { sessions, slots: slotsByDay[days[0]], slotsByDay, days, dayEnd: (_s, d) => dayEndFor(policy, d), rooms: [room(1, 'R1'), room(2, 'LAB1', true)],
    date: '2026-08-03', budget: 5000, blocked };
}

test('a two-hour lab never spans a break: it uses an uninterrupted window', () => {
  const p = structured({ morning_break_start: '09:00', lunch_start: '11:30', latest_end: '14:30' });
  // Monday teaching: 08-09 | break 09:00-09:30 | 09:30-10:30, 10:30-11:30 | lunch | 12:30-13:30, 13:30-14:30
  const r = runEngine(engineInput(p, [sess({ key: 'lab', component: 'LAB', practical: true, span: 2 })], ['MON']));
  assert.equal(r.placements.length, 1);
  const pl = r.placements[0];
  assert.ok((pl.start === '09:30' && pl.end === '11:30') || (pl.start === '12:30' && pl.end === '14:30'), `${pl.start}-${pl.end}`);
});

test('a lab that fits nowhere before the Saturday cutoff is unplaced with a reason, never split', () => {
  const p = structured({ working_days: ['SAT'], morning_break_start: '09:00', lunch_start: '11:00', latest_end: '16:00' });
  // Saturday: 08-09 | break | 09:30-10:30 | 10:30-11:00 gap | lunch 11:00-12:00 | 12:00-12:30 gap → no two consecutive periods.
  const r = runEngine(engineInput(p, [sess({ key: 'lab', component: 'LAB', practical: true, span: 2 })], ['SAT']));
  assert.equal(r.placements.length, 0);
  assert.ok(r.unplaced[0].reasons.includes('NO_PLACEMENT_FITS') || r.unplaced[0].reasons.includes('NO_CONSECUTIVE_SLOTS'), JSON.stringify(r.unplaced));
});

test('stale periods overlapping a break or past the Saturday cutoff are never used', () => {
  const p = structured();
  const input = engineInput(p, [sess({ key: 'a' })], ['SAT']);
  // A stale grid that still offers 10:00-11:00 (over the break) and 12:30-13:30 (after the cutoff).
  input.slotsByDay = { SAT: [{ idx: 0, start: '10:00', end: '11:00' }, { idx: 1, start: '12:30', end: '13:30' }] };
  input.slots = input.slotsByDay.SAT;
  const r = runEngine(input);
  assert.equal(r.placements.length, 0);
  assert.ok(r.unplaced[0].reasons.includes('OVERLAPS_BREAK') || r.unplaced[0].reasons.includes('AFTER_SATURDAY_CUTOFF'));
});

test('the validator refuses sessions over a break or after the Saturday cutoff', () => {
  const p = structured();
  const blocked = { SAT: p.unavailable_windows.filter(w => w.day_name === 'SAT').map(w => ({ start: w.start, end: w.end, label: w.label })) };
  const slots = [{ start: '10:00', end: '10:30' }, { start: '12:30', end: '13:30' }];
  const out = validate([
    { key: 'x', section_id: 1, batch_id: null, subject_id: 1, subject_code: 'S1', component: 'THEORY', faculty_id: 1, room_id: 9, day_name: 'SAT', start: '10:00', end: '10:30', strength: null },
    { key: 'y', section_id: 1, batch_id: null, subject_id: 2, subject_code: 'S2', component: 'THEORY', faculty_id: 2, room_id: 9, day_name: 'SAT', start: '12:30', end: '13:30', strength: null },
  ], { slots, slotsByDay: { SAT: slots }, teachingDays: ['SAT'], dayEnd: (_s, d) => dayEndFor(p, d), rooms: new Map(), facultyRules: new Map(), date: null, blocked });
  assert.ok(out.violations.some(v => v.rule === 'H4' && /morning break/.test(v.message)));
  assert.ok(out.violations.some(v => v.rule === 'H4' && /Saturday cutoff \(12:30\)/.test(v.message)));
});

test('API: the coordinator saves start times only; ends, Saturday cutoff and readiness are derived and enforced', async () => {
  const app = await freshApp('timing');
  try {
    const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
    const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
    const ec = (await admin.post('/api/academic/departments', { code: 'EC', name: 'EC' })).body.data;
    const u = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
    const coord = await signIn(app.base, 'coord.cs', u.temporaryPassword);
    const body = { day_start: '09:00', latest_end: '17:00', period_minutes: 60, working_days: WEEK, morning_break_start: '11:00', lunch_start: '13:00' };
    const saved = await coord.put(`/api/academic/departments/${cs.id}/time-policy`, body);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.data.derived.morning_break_end, '11:30');
    assert.equal(saved.body.data.derived.lunch_end, '14:00');
    assert.equal(saved.body.data.derived.saturday_cutoff, '13:30');
    assert.equal((await coord.put(`/api/academic/departments/${ec.id}/time-policy`, body)).status, 404, 'own department only');
    const bad = await coord.put(`/api/academic/departments/${cs.id}/time-policy`, { ...body, lunch_start: '11:15' });
    assert.equal(bad.status, 422, 'the backend refuses overlapping breaks even without the screen');
    const grid = (await coord.get(`/api/academic/departments/${cs.id}/time-grid`)).body.data;
    assert.ok(grid.slots.filter((s: any) => s.day_name === 'SAT' && s.slot_type === 'TEACHING').every((s: any) => s.end_time <= '13:30'));
  } finally { await app.close(); }
});
