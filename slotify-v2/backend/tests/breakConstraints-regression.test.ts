/**
 * Phase 2 Mandatory Regression Tests
 * Tests for bridge defect correction and break constraint implementation
 */

import test from 'node:test';
import assert from 'node:assert/strict';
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

// Test 1: Bridge defect - existing slots 0 and 2, attempt slot 1 (should reject)
test('bridge defect: slots 0 and 2 assigned, slot 1 rejected', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' },
    { idx: 2, start: '11:00', end: '12:00' }
  ];
  
  const result = runEngine({
    days: ['MON'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, section_id: 1, span: 1 }),
      session({ key: 's2', faculty_id: 1, section_id: 2, span: 1 }),
      session({ key: 's3', faculty_id: 1, section_id: 3, span: 1 })
    ],
    rooms: [room(1), room(2), room(3)],
    external: [],
    budget: 100000,
    date: '2026-01-15',
    dayEnd: () => '23:59'
  });
  
  // Should place 2, reject 1 (bridge would create 3 consecutive)
  assert.equal(result.placements.length, 2, 'Should place exactly 2 sessions');
  assert.equal(result.unplaced.length, 1, 'Should have 1 unplaced session');
});

// Test 2: Simple extension - slots 0,1 exist, attempt slot 2 (should reject)
test('simple extension: slots 0 and 1 assigned, slot 2 rejected', () => {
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
      session({ key: 's3', faculty_id: 1, span: 1 })
    ],
    rooms: [room(1)],
    external: [],
    budget: 10000,
    date: '2026-01-15',
    dayEnd: () => '23:59'
  });
  
  assert.equal(result.placements.length, 2, 'Should place exactly 2 sessions');
  assert.equal(result.unplaced.length, 1, 'Should have 1 unplaced session');
});

// Test 3: Valid two-period run - slot 0 exists, slot 1 added (should allow)
test('valid two-period run: slot 0 assigned, slot 1 allowed', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' }
  ];
  
  const result = runEngine({
    days: ['MON'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, span: 1 }),
      session({ key: 's2', faculty_id: 1, span: 1 })
    ],
    rooms: [room(1)],
    external: [],
    budget: 10000,
    date: '2026-01-15',
    dayEnd: () => '23:59'
  });
  
  assert.equal(result.placements.length, 2, 'Should place both sessions');
  assert.equal(result.unplaced.length, 0, 'Should have no unplaced sessions');
});

// Test 4: 60-minute reset - slot 0, slot 1, [60min gap], slot 2 (should allow all)
test('60-minute break resets counter', () => {
  const slots: Slot[] = [
    { idx: 0, start: '08:00', end: '09:00' },
    { idx: 1, start: '09:00', end: '10:00' },
    { idx: 2, start: '11:00', end: '12:00' },  // 60min gap: 10:00-11:00
    { idx: 3, start: '12:00', end: '13:00' }
  ];
  
  const result = runEngine({
    days: ['MON'],
    slots,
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
  
  assert.equal(result.placements.length, 4, 'Should place all 4 sessions (2 runs of 2)');
  assert.equal(result.unplaced.length, 0, 'Should have no unplaced sessions');
});

// Test 5: 59-minute gap does NOT reset counter (should reject 3rd)
test('59-minute gap does not reset counter', () => {
  const slots: Slot[] = [
    { idx: 0, start: '08:00', end: '09:00' },
    { idx: 1, start: '09:00', end: '10:00' },
    { idx: 2, start: '10:59', end: '11:59' }  // 59min gap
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
    date: '2026-01-15',
    dayEnd: () => '23:59'
  });
  
  assert.equal(result.placements.length, 2, 'Should place exactly 2 sessions');
  assert.equal(result.unplaced.length, 1, 'Should have 1 unplaced (59min gap insufficient)');
});

// Test 6: Non-contiguous Slot.idx values (10, 20, 30)
test('non-contiguous slot IDs handled correctly', () => {
  const slots: Slot[] = [
    { idx: 10, start: '09:00', end: '10:00' },
    { idx: 20, start: '10:00', end: '11:00' },
    { idx: 30, start: '11:00', end: '12:00' }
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
    date: '2026-01-15',
    dayEnd: () => '23:59'
  });
  
  // Despite non-contiguous idx values, should still enforce max 2 consecutive
  assert.equal(result.placements.length, 2, 'Should place exactly 2 sessions');
  assert.equal(result.unplaced.length, 1, 'Should have 1 unplaced session');
});

// Test 7: Multi-period candidate (span > 2) rejected
test('single session spanning 3 periods rejected', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' },
    { idx: 2, start: '11:00', end: '12:00' }
  ];
  
  const result = runEngine({
    days: ['MON'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, span: 3 })  // Spans 3 periods
    ],
    rooms: [room(1)],
    external: [],
    budget: 10000,
    date: '2026-01-15',
    dayEnd: () => '23:59'
  });
  
  assert.equal(result.placements.length, 0, 'Should place 0 sessions');
  assert.equal(result.unplaced.length, 1, 'Should have 1 unplaced session');
});

// Test 8: Backtracking - place, undo, verify restored state
test('backtracking restores state correctly', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' },
    { idx: 2, start: '11:00', end: '12:00' }
  ];
  
  // Create sessions where backtracking will occur
  // s1 and s2 will place, s3 will be attempted but should be rejected
  // Then other sessions should still be evaluated correctly
  const result = runEngine({
    days: ['MON'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, section_id: 1, span: 1 }),
      session({ key: 's2', faculty_id: 1, section_id: 2, span: 1 }),
      session({ key: 's3', faculty_id: 1, section_id: 3, span: 1 }),  // Will be rejected
      session({ key: 's4', faculty_id: 2, section_id: 4, span: 1 })   // Different faculty, should place
    ],
    rooms: [room(1), room(2), room(3), room(4)],
    external: [],
    budget: 100000,
    date: '2026-01-15',
    dayEnd: () => '23:59'
  });
  
  // Faculty 1: 2 placed, 1 unplaced
  // Faculty 2: 1 placed
  assert.equal(result.placements.length, 3, 'Should place 3 sessions total');
  assert.equal(result.unplaced.length, 1, 'Should have 1 unplaced session');
  
  const faculty2Placements = result.placements.filter(p => p.key === 's4');
  assert.equal(faculty2Placements.length, 1, 'Faculty 2 session should place after faculty 1 backtracking');
});

// Test 9: Multiple days - independent tracking
test('multiple days tracked independently', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' }
  ];
  
  const result = runEngine({
    days: ['MON', 'TUE'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, span: 1 }),  // MON
      session({ key: 's2', faculty_id: 1, span: 1 }),  // MON
      session({ key: 's3', faculty_id: 1, span: 1 }),  // TUE
      session({ key: 's4', faculty_id: 1, span: 1 })   // TUE
    ],
    rooms: [room(1)],
    external: [],
    budget: 10000,
    date: '2026-01-15',
    dayEnd: () => '23:59'
  });
  
  assert.equal(result.placements.length, 4, 'Should place all 4 sessions');
  assert.equal(result.unplaced.length, 0, 'Should have no unplaced sessions');
  
  const monPlacements = result.placements.filter(p => p.day === 'MON');
  const tuePlacements = result.placements.filter(p => p.day === 'TUE');
  assert.equal(monPlacements.length, 2, 'Should have 2 sessions on MON');
  assert.equal(tuePlacements.length, 2, 'Should have 2 sessions on TUE');
});

// Test 10: Scheduling order independence
test('scheduling order independence', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' },
    { idx: 2, start: '11:00', end: '12:00' }
  ];
  
  // Run 1: Forward order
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
  
  // Run 2: Reverse order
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
  
  // Both should place same count (order independent)
  assert.equal(result1.placements.length, result2.placements.length, 'Should place same count regardless of order');
  assert.equal(result1.placements.length, 2, 'Should place exactly 2 sessions');
});
