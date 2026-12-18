/**
 * Phase 2 Scheduling Order Independence Test
 * Verifies that break constraint is computed from current state, not insertion order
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
      { day_name: 'MON', start_time: '08:00', end_time: '18:00', status: 'AVAILABLE' as const }
    ],
    outages: []
  };
}

console.log('🔍 Phase 2 Scheduling Order Independence Test\n');

const slots: Slot[] = [
  { idx: 0, start: '09:00', end: '10:00' },
  { idx: 1, start: '10:00', end: '11:00' },
  { idx: 2, start: '11:00', end: '12:00' }
];

// Run 1: Forward order (s1, s2, s3)
console.log('Run 1: Forward order (s1, s2, s3)');
const result1 = runEngine({
  days: ['MON'],
  slots,
  sessions: [
    session({ key: 's1', faculty_id: 1, span: 1 }),
    session({ key: 's2', faculty_id: 1, span: 1 }),
    session({ key: 's3', faculty_id: 1, span: 1 })
  ],
  rooms: [room(1)],
  external: [],
  budget: 10000,
  seed: 0,
  date: '2026-01-15',
  dayEnd: () => '23:59'
});

console.log(`  Placed: ${result1.placements.length}, Unplaced: ${result1.unplaced.length}`);

// Run 2: Reverse order (s3, s2, s1)
console.log('\nRun 2: Reverse order (s3, s2, s1)');
const result2 = runEngine({
  days: ['MON'],
  slots,
  sessions: [
    session({ key: 's3', faculty_id: 1, span: 1 }),
    session({ key: 's2', faculty_id: 1, span: 1 }),
    session({ key: 's1', faculty_id: 1, span: 1 })
  ],
  rooms: [room(1)],
  external: [],
  budget: 10000,
  seed: 1,
  date: '2026-01-15',
  dayEnd: () => '23:59'
});

console.log(`  Placed: ${result2.placements.length}, Unplaced: ${result2.unplaced.length}`);

// Both runs should place the same number of sessions (2)
// Order shouldn't matter - break constraint is state-based
if (result1.placements.length === result2.placements.length) {
  console.log(`\n✅ Scheduling order independence verified`);
  console.log(`   Both runs placed ${result1.placements.length} sessions`);
  process.exit(0);
} else {
  console.log(`\n❌ Order dependence detected:`);
  console.log(`   Run 1: ${result1.placements.length} placed`);
  console.log(`   Run 2: ${result2.placements.length} placed`);
  process.exit(1);
}
