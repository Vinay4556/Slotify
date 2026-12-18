/**
 * Phase 2 Multiple Days Test
 * Verifies that one day's assignments don't affect another day
 */

import { runEngine, Slot, SessionInput } from '../src/timetable/engine.js';

function session(overrides: Partial<SessionInput>): SessionInput {
  return {
    key: 'test-session',
    audience_id: 1,
    section_id: 1,
    batch_id: null,
    subject_id: 1,
    subject_code: 'TEST',
    component: 'THEORY',
    faculty_id: 1,
    strength: 30,
    span: 1,
    practical: false,
    room_type_code: 'CLASSROOM',
    guest_max_days: null,
    guest_morning_until: null,
    elective: false,
    ...overrides
  };
}

function room(id: number, capacity = 50) {
  return {
    facts: {
      id,
      room_code: `R${id}`,
      type_code: 'CLASSROOM',
      capacity,
      batch_capacity: null,
      supports_practical: false,
      practical_approved: false,
      is_active: true,
      owner_dept_id: 1
    },
    windows: [
      { day_name: 'MON', start_time: '08:00', end_time: '18:00', status: 'AVAILABLE' as const },
      { day_name: 'TUE', start_time: '08:00', end_time: '18:00', status: 'AVAILABLE' as const }
    ],
    outages: []
  };
}

console.log('🔍 Phase 2 Multiple Days Test\n');

const slots: Slot[] = [
  { idx: 0, start: '09:00', end: '10:00' },
  { idx: 1, start: '10:00', end: '11:00' }
];

// 2 sessions on MON + 2 sessions on TUE for same faculty
// Each day should allow 2 consecutive periods independently
const result = runEngine({
  days: ['MON', 'TUE'],
  slots,
  sessions: [
    session({ key: 's1', faculty_id: 1, span: 1 }), // MON
    session({ key: 's2', faculty_id: 1, span: 1 }), // MON
    session({ key: 's3', faculty_id: 1, span: 1 }), // TUE
    session({ key: 's4', faculty_id: 1, span: 1 })  // TUE
  ],
  rooms: [room(1)],
  external: [],
  budget: 10000,
  date: '2026-01-15',
  dayEnd: () => '23:59'
});

console.log(`Results:`);
console.log(`  Placed: ${result.placements.length}`);
console.log(`  Unplaced: ${result.unplaced.length}\n`);

const monPlacements = result.placements.filter(p => p.day === 'MON');
const tuePlacements = result.placements.filter(p => p.day === 'TUE');

console.log(`  MON: ${monPlacements.length} sessions`);
console.log(`  TUE: ${tuePlacements.length} sessions`);

// Expected: All 4 placed (2 on MON, 2 on TUE)
// Days should be tracked independently
if (result.placements.length === 4 && monPlacements.length === 2 && tuePlacements.length === 2) {
  console.log(`\n✅ Multiple days tracked independently`);
  console.log(`   Each day allowed 2 consecutive periods`);
  process.exit(0);
} else {
  console.log(`\n❌ Unexpected: Expected 4 placed (2 MON + 2 TUE)`);
  process.exit(1);
}
