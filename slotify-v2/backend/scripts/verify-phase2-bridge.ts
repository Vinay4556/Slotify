/**
 * Phase 2 Bridge Scenario Test
 * Tests the specific case where a session bridges two non-consecutive assignments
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

console.log('🔍 Phase 2 Bridge Scenario Verification\n');

// Bridge Scenario: Place slots 0 and 2, then attempt slot 1
// Expected: Slot 1 should be rejected (would create 0-1-2 = 3 consecutive)
console.log('Test: Bridge scenario (slots 0, 2 assigned; attempt slot 1)');

const slots: Slot[] = [
  { idx: 0, start: '09:00', end: '10:00' },
  { idx: 1, start: '10:00', end: '11:00' },
  { idx: 2, start: '11:00', end: '12:00' }
];

// Create sessions that will force a specific placement order
// Use different section IDs to control which slots get filled first
const result = runEngine({
  days: ['MON'],
  slots,
  sessions: [
    // First, place a session at slot 0 (faculty 1, section 1)
    session({ key: 's1', faculty_id: 1, section_id: 1, span: 1 }),
    // Second, place a session at slot 2 (faculty 1, section 2)
    session({ key: 's2', faculty_id: 1, section_id: 2, span: 1 }),
    // Third, attempt to place at slot 1 (faculty 1, section 3)
    // This should be REJECTED as it bridges slots 0 and 2
    session({ key: 's3', faculty_id: 1, section_id: 3, span: 1 })
  ],
  rooms: [room(1), room(2), room(3)],
  external: [],
  budget: 100000,
  date: '2026-01-15',
  dayEnd: () => '23:59'
});

console.log(`\nResults:`);
console.log(`  Placed: ${result.placements.length}`);
console.log(`  Unplaced: ${result.unplaced.length}`);

if (result.placements.length > 0) {
  console.log(`\nPlacement details:`);
  for (const p of result.placements) {
    console.log(`  - ${p.key}: ${p.start}-${p.end} (slot_from: ${p.slot_from}, slot_to: ${p.slot_to})`);
  }
}

if (result.unplaced.length > 0) {
  console.log(`\nUnplaced details:`);
  for (const u of result.unplaced) {
    console.log(`  - ${u.key}: ${u.reasons}`);
  }
}

// Expected: 2 placed (s1, s2), 1 unplaced (s3)
// If 3 are placed, the bridge scenario is NOT being caught
if (result.placements.length === 3) {
  console.log(`\n❌ DEFECT CONFIRMED: Bridge scenario allowed 3 consecutive periods`);
  console.log(`   Faculty has slots 0 and 2, slot 1 was allowed (creates 0-1-2)`);
  process.exit(1);
} else if (result.placements.length === 2 && result.unplaced.length === 1) {
  console.log(`\n✅ Bridge scenario correctly rejected`);
  process.exit(0);
} else {
  console.log(`\n⚠️ Unexpected result: ${result.placements.length} placed, ${result.unplaced.length} unplaced`);
  process.exit(2);
}
