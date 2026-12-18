/**
 * Phase 2 Non-Contiguous Slot ID Test
 * Verifies correct behavior when Slot.idx values are not sequential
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

console.log('🔍 Phase 2 Non-Contiguous Slot ID Test\n');

// Slots with non-sequential idx values (10, 20, 30)
// But array positions are still 0, 1, 2 (3 consecutive slots)
const slots: Slot[] = [
  { idx: 10, start: '09:00', end: '10:00' },
  { idx: 20, start: '10:00', end: '11:00' },
  { idx: 30, start: '11:00', end: '12:00' }
];

console.log('Slot configuration:');
console.log('  Array index 0: idx=10, 09:00-10:00');
console.log('  Array index 1: idx=20, 10:00-11:00');
console.log('  Array index 2: idx=30, 11:00-12:00\n');

const result = runEngine({
  days: ['MON'],
  slots,
  sessions: [
    session({ key: 's1', faculty_id: 1, span: 1 }),
    session({ key: 's2', faculty_id: 1, span: 1 }),
    session({ key: 's3', faculty_id: 1, span: 1 })  // Only 3 sessions for 3 consecutive slots
  ],
  rooms: [room(1)],
  external: [],
  budget: 10000,
  date: '2026-01-15',
  dayEnd: () => '23:59'
});

console.log(`Results:`);
console.log(`  Placed: ${result.placements.length}`);
console.log(`  Unplaced: ${result.unplaced.length}`);

if (result.placements.length > 0) {
  console.log(`\nPlacement details:`);
  for (const p of result.placements) {
    console.log(`  - ${p.key}: ${p.start}-${p.end} (slot ${p.slot_from}-${p.slot_to})`);
  }
}

// Expected: Max 2 consecutive periods, so 2 placed
// The non-contiguous idx values should not affect the logic
// (because the implementation uses array indices, not idx values)
if (result.placements.length === 2) {
  console.log(`\n✅ Non-contiguous slot IDs handled correctly`);
  console.log(`   Max 2 consecutive periods enforced despite idx=10,20,30,40`);
  process.exit(0);
} else {
  console.log(`\n❌ Unexpected: Expected 2 placed, got ${result.placements.length}`);
  process.exit(1);
}
