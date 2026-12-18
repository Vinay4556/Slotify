/**
 * Phase 2 Audit: Duplicate Indices Prevention Test
 * Verifies that H1 (teacher busy) check prevents duplicate slot indices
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

test('H1 check prevents duplicate slot assignments for same faculty', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' }
  ];
  
  // Try to assign same faculty to same slot twice (different sections)
  const result = runEngine({
    days: ['MON'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, section_id: 1, span: 1 }),
      session({ key: 's2', faculty_id: 1, section_id: 2, span: 1 })  // Same faculty, different section
    ],
    rooms: [room(1), room(2)],
    external: [],
    budget: 10000,
    date: '2026-01-15',
    dayEnd: () => '23:59'
  });
  
  // Should place both (different slots for same faculty is allowed)
  // This tests that H1 allows different slots, not same slot
  assert.equal(result.placements.length, 2, 'Should place both sessions in different slots');
});

test('H1 check prevents overlapping multi-period sessions', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' },
    { idx: 1, start: '10:00', end: '11:00' }
  ];
  
  // Try to assign overlapping ranges (both span=2, should conflict)
  const result = runEngine({
    days: ['MON'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, section_id: 1, span: 2 }),  // Spans slots 0-1
      session({ key: 's2', faculty_id: 1, section_id: 2, span: 2 })   // Would also want slots 0-1
    ],
    rooms: [room(1), room(2)],
    external: [],
    budget: 10000,
    date: '2026-01-15',
    dayEnd: () => '23:59'
  });
  
  // Should place only one (H1 prevents overlap)
  assert.equal(result.placements.length, 1, 'Should place only one 2-period session');
  assert.equal(result.unplaced.length, 1, 'Should have one unplaced due to H1 conflict');
});

test('different faculty can share same slots', () => {
  const slots: Slot[] = [
    { idx: 0, start: '09:00', end: '10:00' }
  ];
  
  // Different faculty, same slot - should be allowed (different rooms)
  const result = runEngine({
    days: ['MON'],
    slots,
    sessions: [
      session({ key: 's1', faculty_id: 1, section_id: 1, span: 1 }),
      session({ key: 's2', faculty_id: 2, section_id: 2, span: 1 })
    ],
    rooms: [room(1), room(2)],
    external: [],
    budget: 10000,
    date: '2026-01-15',
    dayEnd: () => '23:59'
  });
  
  // Should place both (different faculty, different rooms)
  assert.equal(result.placements.length, 2, 'Different faculty can share same time slot');
});
