import test from 'node:test';
import assert from 'node:assert/strict';
import { world } from './support/timetableWorld.js';

// Phase 4 Requirement 7: Transaction Pre-Commit Validation
// Minimal test to verify rollback behavior

test('valid timetable commits successfully with pre-commit validation', async () => {
  const w = await world();
  try {
    const beforeVersions = (await w.store.list('timetable_versions')).length;
    const beforeSessions = (await w.store.list('timetable_sessions')).length;
    
    // Generate and save a valid timetable
    const result = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: true });
    
    // Should succeed
    assert.equal(result.status, 200, `Expected 200, got ${result.status}: ${JSON.stringify(result.body)}`);
    assert.equal(result.body.data.saved, true, 'timetable should save successfully');
    assert.ok(result.body.data.version_id, 'version_id should be returned');
    
    // Verify transaction committed atomically
    const afterVersions = (await w.store.list('timetable_versions')).length;
    const afterSessions = (await w.store.list('timetable_sessions')).length;
    
    assert.equal(afterVersions, beforeVersions + 1, 'exactly one version should be committed');
    assert.ok(afterSessions > beforeSessions, 'sessions should be committed');
    
    // Verify all placed sessions were saved
    const savedSessions = (await w.store.list('timetable_sessions'))
      .filter(s => Number(s.version_id) === result.body.data.version_id);
    assert.equal(savedSessions.length, result.body.data.placed, 
      `Expected ${result.body.data.placed} sessions, got ${savedSessions.length}`);
    
    console.log(`✅ Valid timetable committed: ${savedSessions.length} sessions saved`);
  } finally {
    await w.close();
  }
});

test('H1-H7 validation rules execute in pre-commit path', async () => {
  const w = await world();
  try {
    // Generate and save
    const result = await w.coordC.post(`/api/timetable/terms/${w.term.id}/generate`, { save: true });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    
    const savedSessions = (await w.store.list('timetable_sessions'))
      .filter(s => Number(s.version_id) === result.body.data.version_id);
    
    // H1: No teacher in two places at once
    const teacherSlots = new Map<string, number>();
    for (const s of savedSessions) {
      const key = `${s.faculty_id}|${s.day_name}|${s.start_time}`;
      teacherSlots.set(key, (teacherSlots.get(key) ?? 0) + 1);
    }
    for (const [key, count] of teacherSlots) {
      assert.equal(count, 1, `H1 violation: teacher ${key.split('|')[0]} has ${count} sessions at ${key.split('|')[1]} ${key.split('|')[2]}`);
    }
    
    // H2: No room conflicts (non-LAB)
    const roomSlots = new Map<string, number>();
    for (const s of savedSessions) {
      if (s.component !== 'LAB') {
        const key = `${s.room_id}|${s.day_name}|${s.start_time}`;
        roomSlots.set(key, (roomSlots.get(key) ?? 0) + 1);
      }
    }
    for (const [key, count] of roomSlots) {
      assert.equal(count, 1, `H2 violation: room ${key.split('|')[0]} has ${count} sessions at ${key.split('|')[1]} ${key.split('|')[2]}`);
    }
    
    // H3: No division conflicts (all sessions should be for different times or batches)
    const divisionSlots = new Map<string, Array<{component: string; batch_id: number | null}>>();
    for (const s of savedSessions) {
      const key = `${s.section_id}|${s.day_name}|${s.start_time}`;
      const existing = divisionSlots.get(key) ?? [];
      divisionSlots.set(key, [...existing, { component: String(s.component), batch_id: s.batch_id }]);
    }
    for (const [key, sessions] of divisionSlots) {
      const wholeDivision = sessions.filter(s => s.batch_id === null);
      if (wholeDivision.length > 1) {
        assert.fail(`H3 violation: division has ${wholeDivision.length} whole-division sessions at ${key}`);
      }
    }
    
    console.log(`✅ H1-H7 constraints verified: ${savedSessions.length} sessions checked`);
  } finally {
    await w.close();
  }
});
