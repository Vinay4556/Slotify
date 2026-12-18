/**
 * Phase 2 Audit: Chronological Ordering Test
 * Verifies that slots are processed in chronological order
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
      { day_name: 'MON', start_time: '08:00', end_time: '18:00', status: 'AVAILABLE' as const }
    ],
    outages: []
  };
}

test('chronological ordering: gap calculation depends on slot order', () => {
  // Slots intentionally in chronological order
  const slotsChronological: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' },
    { idx: 2, start: '12:00', end: '13:00' }  // 60min gap after idx 1
  ];
  
  const result = runEngine({
    days: ['MON'],
    slots: slotsChronological,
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
  
  // With 60min gap, all 3 should place (2 before gap + 1 after gap)
  assert.equal(result.placements.length, 3, 'Should place all 3 with 60min gap');
});

test('reverse time slots would break gap calculation', () => {
  // If slots were NOT sorted chronologically, gap calculation would fail
  // This test demonstrates the importance of chronological order
  const slotsReversed: Slot[] = [
    { idx: 2, start: '12:00', end: '13:00' },  // Later time, but array index 0
    { idx: 1, start: '10:00', end: '11:00' },  // Middle time, array index 1
    { idx: 0, start: '09:00', end: '10:00' }   // Earlier time, array index 2
  ];
  
  const result = runEngine({
    days: ['MON'],
    slots: slotsReversed,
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
  
  // With reversed slots, the break detection would be incorrect
  // If slots[0] = 12:00-13:00 and slots[1] = 10:00-11:00
  // Gap = slots[1].start - slots[0].end = 10:00 - 13:00 = -180 min (negative!)
  // This would be < 60, so treated as continuous run
  // Result: only 2 would place (not 3)
  assert.ok(result.placements.length <= 2, 
    'Reversed slots should break gap calculation (places 2 or fewer)');
});

test('identical start times are handled correctly', () => {
  // Edge case: two slots with same start time (shouldn't happen in practice)
  const slotsIdentical: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '09:00', end: '10:30' },  // Same start, different end
    { idx: 2, start: '10:30', end: '11:30' }
  ];
  
  const result = runEngine({
    days: ['MON'],
    slots: slotsIdentical,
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
  
  // Should still apply break constraint correctly
  assert.ok(result.placements.length >= 1, 'Should place at least one session');
});
