import test from 'node:test';
import { runEngineBest, EngineInput, SessionInput, RoomInput, Slot } from '../src/timetable/engine.js';
import { validate, VSession, VContext } from '../src/timetable/validate.js';

const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
const slots: Slot[] = Array.from({ length: 8 }, (_, i) => ({ idx: i, start: `${String(8 + i).padStart(2, '0')}:00`, end: `${String(9 + i).padStart(2, '0')}:00` }));
const wk = (s = '08:00', e = '16:00') => DAYS.map(d => ({ day_name: d, start_time: s, end_time: e, status: 'AVAILABLE' as const }));
const room = (id: number, cap: number, batch: number | null = null, lab = false): RoomInput => ({
  facts: { id, room_code: `R${id}`, capacity: cap, type_code: lab ? 'LAB' : 'CLASSROOM', supports_practical: lab, practical_approved: lab, is_active: true, owner_dept_id: null, batch_capacity: batch } as never,
  batch_capacity: batch, windows: wk(), outages: [] });

function scenario(name: string, opts: { divisions: number; teachers: number; rooms: number; labRooms?: number; guests?: number }) {
  const sessions: SessionInput[] = [];
  let n = 0;
  for (let d = 0; d < opts.divisions; d++) {
    for (let i = 0; i < 3; i++) sessions.push(sess(`d${d}t${i}`, d, n++, `T${i}`, 'THEORY', null, false));
    // labs: two batches, two sessions each
    for (const b of [1, 2]) for (let i = 0; i < 2; i++) sessions.push(sess(`d${d}b${b}l${i}`, d, n++, `L${i}`, 'LAB', d * 10 + b, true, 'LAB'));
  }
  const rooms = [...Array.from({ length: opts.rooms }, (_, i) => room(i + 1, 80)),
    ...Array.from({ length: opts.labRooms ?? 0 }, (_, i) => room(1000 + i, 80, 2, true))];
  // Assign teachers round-robin, and make some guests limited to two days.
  for (const s of sessions) s.faculty_id = (s.audience_id * 7) % opts.teachers + 1;
  if (opts.guests) for (let g = 1; g <= opts.guests; g++) for (const s of sessions) if (s.faculty_id === g) s.guest_max_days = 2;
  const input: EngineInput = { sessions, slots, days: DAYS, dayEnd: () => '16:00', rooms, date: '2026-08-03', budget: 20000 };
  const t0 = Date.now();
  const r = runEngineBest(input, 5);
  const secs = (Date.now() - t0) / 1000;
  // Independent check with the validator on the output.
  const byKey = new Map(sessions.map(s => [s.key, s]));
  const roomOf = (id: number) => rooms.find(x => x.facts.id === id)!;
  const vs: VSession[] = r.placements.map(p => {
    const s = byKey.get(p.key)!;
    return { key: p.key, section_id: s.section_id, batch_id: s.batch_id, subject_id: s.subject_id, subject_code: s.subject_code, component: s.component,
      faculty_id: s.faculty_id, room_id: p.room_id, day_name: p.day, start: p.start, end: p.end, strength: 50 };
  });
  const ctx: VContext = {
    slots: slots.map(s => ({ start: s.start, end: s.end })), teachingDays: DAYS,
    dayEnd: () => '16:00',
    rooms: new Map(rooms.map(x => [x.facts.id, { facts: x.facts, batch_capacity: x.batch_capacity, windows: x.windows, outages: x.outages }])),
    facultyRules: new Map([...new Set(sessions.map(s => s.faculty_id))].map(id => {
      const session = sessions.find(s => s.faculty_id === id)!;
      return [id, { faculty_id: id, guest_max_days: session.guest_max_days, morning_until: session.guest_morning_until }] as const;
    })),
    date: '2026-08-03',
  };
  void roomOf;
  const check = validate(vs, ctx);
  const reasons = new Map<string, number>();
  for (const u of r.unplaced) for (const x of u.reasons) reasons.set(x, (reasons.get(x) ?? 0) + 1);
  console.log(`ANALYSIS ${name}: requested=${sessions.length} placed=${r.placements.length} unplaced=${r.unplaced.length} ` +
    `validator_violations=${check.violations.length} q1=${r.quality.q1_violations} q2=${r.quality.q2_violations} ` +
    `restart=${r.best_restart} steps=${r.steps_used} budget_reached=${r.budget_reached} seconds=${secs.toFixed(1)}`);
  console.log(`ANALYSIS ${name} reasons: ${[...reasons].map(([k, v]) => `${k}x${v}`).join(', ') || 'none'}`);
  if (check.violations.length) console.log(`ANALYSIS ${name} first violations: ${check.violations.slice(0, 3).map(v => v.rule + ' ' + v.message).join(' | ')}`);
  return { placed: r.placements.length, total: sessions.length, violations: check.violations.length };
}

function sess(key: string, div: number, n: number, subj: string, component: SessionInput['component'], batch: number | null, practical: boolean, roomType: string | null = null): SessionInput {
  return { key, audience_id: n + 1, section_id: div + 1, batch_id: batch, subject_id: (n % 6) + 1, subject_code: subj, component, faculty_id: 1,
    strength: 50, span: 1, practical, room_type_code: roomType, guest_max_days: null, guest_morning_until: null };
}

test('analysis: college-sized term', () => {
  const r = scenario('A-college', { divisions: 40, teachers: 200, rooms: 120, labRooms: 12 });
  if (r.violations) throw new Error('validator found violations');
});
test('analysis: tight rooms', () => {
  scenario('B-tight-rooms', { divisions: 40, teachers: 200, rooms: 12, labRooms: 2 });
});
test('analysis: heavy teacher load, few rooms, partial availability', () => {
  const r = scenario('D-heavy', { divisions: 40, teachers: 12, rooms: 5, labRooms: 1 });
  void r;
});
test('analysis: guest lecturers limited to two days', () => {
  scenario('C-guests', { divisions: 30, teachers: 60, rooms: 60, labRooms: 6, guests: 10 });
});
