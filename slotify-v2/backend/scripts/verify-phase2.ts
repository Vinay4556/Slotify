/**
 * Phase 2 Verification: Break Constraint Implementation
 * Standalone script to verify break constraint works correctly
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

console.log('🔍 Phase 2 Verification: Break Constraint\n');

// Test 1: Max 2 consecutive periods
console.log('1. Testing max 2 consecutive periods...');
const slots1: Slot[] = [
  { idx: 0, start: '09:00', end: '09:50' },
  { idx: 1, start: '09:50', end: '10:40' },
  { idx: 2, start: '10:40', end: '11:30' }
];

const result1 = runEngine({
  days: ['MON'],
  slots: slots1,
  sessions: [
    session({ key: 's1', faculty_id: 1, span: 1 }),
    session({ key: 's2', faculty_id: 1, span: 1 }),
    session({ key: 's3', faculty_id: 1, span: 1 })
  ],
  rooms: [room(1)],
  external: [],
  budget: 10000,
  date: '2026-01-15',  // Provide a date for outage checking
  dayEnd: () => '23:59'
});

console.log(`   Placed: ${result1.placements.length}, Unplaced: ${result1.unplaced.length}`);
if (result1.unplaced.length > 0) {
  console.log(`   Unplaced reasons:`, result1.unplaced[0].reasons);
}

if (result1.placements.length === 2 && result1.unplaced.length === 1) {
  console.log('   ✅ Max 2 consecutive periods enforced\n');
} else {
  console.log(`   ❌ Expected 2 placed, 1 unplaced. Got ${result1.placements.length} placed, ${result1.unplaced.length} unplaced\n`);
  process.exit(1);
}

// Test 2: 60-minute break resets counter
console.log('2. Testing 60-minute break resets counter...');
const slots2: Slot[] = [
  { idx: 0, start: '08:00', end: '09:00' },
  { idx: 1, start: '09:00', end: '10:00' },
  { idx: 2, start: '11:00', end: '12:00' },  // 60min gap
  { idx: 3, start: '12:00', end: '13:00' }
];

const result2 = runEngine({
  days: ['MON'],
  slots: slots2,
  sessions: [
    session({ key: 's1', faculty_id: 1, span: 1 }),
    session({ key: 's2', faculty_id: 1, span: 1 }),
    session({ key: 's3', faculty_id: 1, span: 1 }),
    session({ key: 's4', faculty_id: 1, span: 1 })
  ],
  rooms: [room(1)],
  external: [],
  budget: 10000,
  date: '2026-01-15',
  dayEnd: () => '23:59'
});

console.log(`   Placed: ${result2.placements.length}, Unplaced: ${result2.unplaced.length}`);
if (result2.placements.length === 4 && result2.unplaced.length === 0) {
  console.log('   ✅ 60-minute break resets counter\n');
} else {
  console.log(`   ❌ Expected 4 placed, 0 unplaced. Got ${result2.placements.length} placed, ${result2.unplaced.length} unplaced\n`);
  process.exit(1);
}

// Test 3: Single session spanning 3 periods blocked
console.log('3. Testing single session spanning 3 periods is blocked...');
const result3 = runEngine({
  days: ['MON'],
  slots: slots1,
  sessions: [session({ key: 's1', faculty_id: 1, span: 3 })],
  rooms: [room(1)],
  external: [],
  budget: 10000,
  date: '2026-01-15',
  dayEnd: () => '23:59'
});

console.log(`   Placed: ${result3.placements.length}, Unplaced: ${result3.unplaced.length}`);
if (result3.placements.length === 0 && result3.unplaced.length === 1) {
  console.log('   ✅ Single session spanning > 2 periods blocked\n');
} else {
  console.log(`   ❌ Expected 0 placed, 1 unplaced. Got ${result3.placements.length} placed, ${result3.unplaced.length} unplaced\n`);
  process.exit(1);
}

console.log('✅ All Phase 2 verification checks passed');
process.exit(0);
