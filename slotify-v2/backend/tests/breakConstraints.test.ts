/**
 * Phase 4 Requirement 2: Break and Consecutive-Period Constraints
 * 
 * Policy:
 * - Max 2 consecutive teaching periods for any faculty
 * - 60-minute break resets the consecutive period counter
 * - Constraint is scheduling-order independent (computed from current state)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { runEngine, Slot, SessionInput } from '../src/timetable/engine.js';

// Helper to create minimal session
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

// Helper to create minimal room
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
    windows: [],
    outages: [],
    batch_capacity: null
  };
}

test('faculty cannot have 3 consecutive periods even if total < 150 minutes', () => {
  // 3 × 50min periods = 150min total (would pass old 120min rule if it existed)
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '09:50' },
    { idx: 1, start: '09:50', end: '10:40' },
    { idx: 2, start: '10:40', end: '11:30' }
  ];
  
  const result = runEngine({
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
    date: null,
    dayEnd: () => '23:59'
  });
  
  // Debug output
  console.log('Result:', {
    placed: result.placements.length,
    unplaced: result.unplaced.length,
    unplacedReasons: result.unplaced.map(u => ({ key: u.key, reasons: JSON.stringify(u.reasons) }))
  });
  
  // Should place max 2, leave 1 unplaced
  assert.equal(result.placements.length, 2, 'Should place exactly 2 sessions');
  assert.equal(result.unplaced.length, 1, 'Should have 1 unplaced session');
});

test('60-minute break resets consecutive period counter', () => {
  const slots: Slot[] = [
    { idx: 0, start: '08:00', end: '09:00' },
    { idx: 1, start: '09:00', end: '10:00' },
    // 60min gap: 10:00 - 11:00 (break)
    { idx: 2, start: '11:00', end: '12:00' },
    { idx: 3, start: '12:00', end: '13:00' }
  ];
  
  const result = runEngine({
    days: ['MON'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, span: 1 }), // Slot 0
      session({ key: 's2', faculty_id: 1, span: 1 }), // Slot 1
      session({ key: 's3', faculty_id: 1, span: 1 }), // Slot 2 (after break)
      session({ key: 's4', faculty_id: 1, span: 1 })  // Slot 3
    ],
    rooms: [room(1)],
    external: [],
    budget: 10000,
    date: null,
    dayEnd: () => '23:59'
  });
  
  // Should place all 4: 2 before break, 2 after break
  assert.equal(result.placements.length, 4, 'Should place all 4 sessions (2 runs of 2)');
  assert.equal(result.unplaced.length, 0, 'Should have no unplaced sessions');
});

test('gap less than 60 minutes does NOT reset counter', () => {
  const slots: Slot[] = [
    { idx: 0, start: '08:00', end: '09:00' },
    { idx: 1, start: '09:00', end: '10:00' },
    // 59min gap: 10:00 - 10:59 (NOT a break)
    { idx: 2, start: '10:59', end: '11:59' }
  ];
  
  const result = runEngine({
    days: ['MON'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, span: 1 }), // Slot 0
      session({ key: 's2', faculty_id: 1, span: 1 }), // Slot 1
      session({ key: 's3', faculty_id: 1, span: 1 })  // Slot 2 (would be 3rd consecutive)
    ],
    rooms: [room(1)],
    external: [],
    budget: 10000,
    date: null,
    dayEnd: () => '23:59'
  });
  
  // Should place only 2, leave 1 unplaced (59min gap doesn't reset)
  assert.equal(result.placements.length, 2, 'Should place exactly 2 sessions');
  assert.equal(result.unplaced.length, 1, 'Should have 1 unplaced session');
});

test('different faculty members are tracked independently', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' },
    { idx: 2, start: '11:00', end: '12:00' }
  ];
  
  const result = runEngine({
    days: ['MON'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, span: 1 }),
      session({ key: 's2', faculty_id: 1, span: 1 }),
      session({ key: 's3', faculty_id: 2, span: 1 }) // Different faculty
    ],
    rooms: [room(1), room(2)],
    external: [],
    budget: 10000,
    date: null,
    dayEnd: () => '23:59'
  });
  
  // All 3 should place: Faculty 1 gets 2 periods, Faculty 2 gets 1 period
  assert.equal(result.placements.length, 3, 'Should place all 3 sessions');
  assert.equal(result.unplaced.length, 0, 'Should have no unplaced sessions');
});

test('single session spanning 3 periods is blocked', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' },
    { idx: 2, start: '11:00', end: '12:00' }
  ];
  
  const result = runEngine({
    days: ['MON'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, span: 3 }) // Single 3-period session
    ],
    rooms: [room(1)],
    external: [],
    budget: 10000,
    date: null,
    dayEnd: () => '23:59'
  });
  
  // Should not place: session itself spans > 2 periods
  assert.equal(result.placements.length, 0, 'Should place 0 sessions');
  assert.equal(result.unplaced.length, 1, 'Should have 1 unplaced session');
});

test('constraint is scheduling-order independent', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' },
    { idx: 2, start: '11:00', end: '12:00' }
  ];
  
  // Run 1: Schedule in forward order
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
    date: null,
    dayEnd: () => '23:59'
  });
  
  // Run 2: Schedule in reverse order (different seed to change ordering)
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
    date: null,
    dayEnd: () => '23:59'
  });
  
  // Both should place exactly 2 sessions (order doesn't matter)
  assert.equal(result1.placements.length, 2, 'Run 1: Should place 2 sessions');
  assert.equal(result2.placements.length, 2, 'Run 2: Should place 2 sessions');
});

test('consecutive periods across different days are tracked separately', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' }
  ];
  
  const result = runEngine({
    days: ['MON', 'TUE'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, span: 1 }), // MON slot 0
      session({ key: 's2', faculty_id: 1, span: 1 }), // MON slot 1
      session({ key: 's3', faculty_id: 1, span: 1 }), // TUE slot 0
      session({ key: 's4', faculty_id: 1, span: 1 })  // TUE slot 1
    ],
    rooms: [room(1)],
    external: [],
    budget: 10000,
    date: null,
    dayEnd: () => '23:59'
  });
  
  // All 4 should place: 2 on MON, 2 on TUE (days tracked separately)
  assert.equal(result.placements.length, 4, 'Should place all 4 sessions');
  assert.equal(result.unplaced.length, 0, 'Should have no unplaced sessions');
  
  // Verify distribution
  const monPlacements = result.placements.filter(p => p.day === 'MON');
  const tuePlacements = result.placements.filter(p => p.day === 'TUE');
  assert.equal(monPlacements.length, 2, 'Should have 2 sessions on MON');
  assert.equal(tuePlacements.length, 2, 'Should have 2 sessions on TUE');
});
