import test from 'node:test';
import { runEngineBest, EngineInput, SessionInput, RoomInput, Slot } from '../src/timetable/engine.js';
const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI'];
const slots: Slot[] = Array.from({ length: 8 }, (_, i) => ({ idx: i, start: `${String(8 + i).padStart(2, '0')}:00`, end: `${String(9 + i).padStart(2, '0')}:00` }));
const wk = () => DAYS.map(d => ({ day_name: d, start_time: '08:00', end_time: '16:00', status: 'AVAILABLE' as const }));
const room = (id: number): RoomInput => ({ facts: { id, room_code: `R${id}`, capacity: 80, type_code: 'CLASSROOM', supports_practical: false, practical_approved: false, is_active: true, owner_dept_id: null, batch_capacity: null } as never, batch_capacity: null, windows: wk(), outages: [] });
test('analysis: theory only, same load as the heavy case', () => {
  const sessions: SessionInput[] = [];
  let n = 0;
  for (let d = 0; d < 40; d++) for (let i = 0; i < 3; i++) sessions.push({ key: `d${d}t${i}`, audience_id: ++n, section_id: d + 1, batch_id: null, subject_id: (n % 6) + 1,
    subject_code: `T${i}`, component: 'THEORY', faculty_id: (n * 7) % 12 + 1, strength: 50, span: 1, practical: false, room_type_code: null, guest_max_days: null, guest_morning_until: null });
  const input: EngineInput = { sessions, slots, days: DAYS, dayEnd: () => '16:00', rooms: Array.from({ length: 5 }, (_, i) => room(i + 1)), date: '2026-08-03', budget: 20000 };
  const r = runEngineBest(input, 5);
  console.log(`ANALYSIS E-theory-only: requested=${sessions.length} placed=${r.placements.length} unplaced=${r.unplaced.length} budget_reached=${r.budget_reached} restarts=${r.restarts_run}`);
  console.log(`ANALYSIS E reasons: ${[...new Set(r.unplaced.flatMap(u => u.reasons))].join(', ') || 'none'}`);
});
