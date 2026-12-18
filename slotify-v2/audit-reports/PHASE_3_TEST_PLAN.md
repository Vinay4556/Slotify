# PHASE 3: Test Plan
## Comprehensive Testing for 8 Mandatory Requirements

**Date:** December 1, 2026  
**Total New Tests:** 18 test cases  
**Existing Tests:** 462 (must all pass)  
**Test Framework:** node:test (Node.js native)

---

## Test Strategy

### Test-Driven Development (TDD)
1. Write test first (RED)
2. Implement feature (GREEN)
3. Refactor if needed
4. Verify all tests pass

### Test Coverage Goals
- Unit tests: Individual functions
- Integration tests: Full workflows
- Edge cases: Boundary conditions
- Regression tests: Existing functionality preserved

---

## Section 1: 14-Hour Workload Tests

**File:** `backend/tests/allocationOptimizer.test.ts` (extend existing)

### Test 1.1: Exactly 14 Hours When Feasible
```typescript
test('assigns exactly 14 teaching hours per faculty when feasible', () => {
  const f1 = candidate(1, {current_weekly_hours: 0, designation_limit: 20});
  const f2 = candidate(2, {current_weekly_hours: 0, designation_limit: 20});
  const f3 = candidate(3, {current_weekly_hours: 0, designation_limit: 20});
  
  // 42 hours total demand (3 faculty × 14h)
  const reqs = [
    requirement('a', 3, 1, 1, 14, [f1, f2, f3]),
    requirement('b', 3, 2, 2, 14, [f1, f2, f3]),
    requirement('c', 3, 3, 3, 14, [f1, f2, f3])
  ];
  
  const result = optimizeAllocation({requirements: reqs, max_faculty_per_subject: null});
  
  assert.equal(result.status, 'OPTIMAL');
  
  const hours = (fid: number) => 
    result.assignments.filter(a => a.faculty_id === fid)
      .reduce((sum, a) => sum + a.weekly_hours, 0);
  
  assert.equal(hours(1), 14, 'Faculty 1 must have exactly 14h');
  assert.equal(hours(2), 14, 'Faculty 2 must have exactly 14h');
  assert.equal(hours(3), 14, 'Faculty 3 must have exactly 14h');
});
```

### Test 1.2: Explicit Error When Infeasible
```typescript
test('reports infeasibility when faculty cannot reach 14 hours', () => {
  const f1 = candidate(1, {current_weekly_hours: 8, designation_limit: 20}); // Can take 12 more
  const f2 = candidate(2, {current_weekly_hours: 0, engagement_limit: 10}); // Can only take 10
  
  // 28 hours total demand (2 faculty × 14h)
  const reqs = [
    requirement('a', 3, 1, 1, 14, [f1, f2]),
    requirement('b', 3, 2, 2, 14, [f1, f2])
  ];
  
  assert.throws(() => {
    optimizeAllocation({requirements: reqs, max_faculty_per_subject: null});
  }, (err: Error) => {
    assert.match(err.message, /WORKLOAD_TARGET_INFEASIBLE/);
    assert.match(err.message, /Faculty 2/);
    assert.match(err.message, /capacity 10/);
    return true;
  });
});
```

### Test 1.3: Demand Mismatch Detected
```typescript
test('detects when total demand does not match 14h × faculty count', () => {
  const f1 = candidate(1, {designation_limit: 20});
  const f2 = candidate(2, {designation_limit: 20});
  
  // 20 hours total demand (not 28 = 2 × 14)
  const reqs = [requirement('a', 3, 1, 1, 20, [f1, f2])];
  
  assert.throws(() => {
    optimizeAllocation({requirements: reqs, max_faculty_per_subject: null});
  }, (err: Error) => {
    assert.match(err.message, /DEMAND_MISMATCH/);
    assert.match(err.message, /20h/);
    assert.match(err.message, /28h/);
    return true;
  });
});
```

### Test 1.4: Validation Rejects Incorrect Timetables
```typescript
test('validate() rejects timetables where faculty does not have 14 hours', async () => {
  const w = await world();
  
  // Manually create sessions totaling 16 hours for one faculty
  const sessions: VSession[] = [
    // ... 16 hours of sessions for faculty 1 ...
  ];
  
  const result = validate(sessions, ctx);
  
  const workloadViolations = result.violations.filter(v => v.rule === 'REQUIRED_WORKLOAD');
  assert.equal(workloadViolations.length, 1);
  assert.match(workloadViolations[0].message, /16.*hours/);
  assert.match(workloadViolations[0].message, /required: exactly 14/);
  
  await w.close();
});
```

---

## Section 2: Faculty Break Constraints Tests

**File:** `backend/tests/timetableEngine.test.ts` (extend existing)

### Test 2.1: Reject 3 Consecutive Periods (50-min dept)
```typescript
test('rejects 3 consecutive 50-minute periods for faculty', () => {
  const input: EngineInput = {
    sessions: [
      {key: 's1', faculty_id: 1, span: 1, ...}, // Period 1
      {key: 's2', faculty_id: 1, span: 1, ...}, // Period 2
      {key: 's3', faculty_id: 1, span: 1, ...}  // Period 3
    ],
    slots: [
      {idx: 0, start: '09:00', end: '09:50'},
      {idx: 1, start: '09:50', end: '10:40'},
      {idx: 2, start: '10:40', end: '11:30'}
    ],
    days: ['MON'],
    rooms: [/*...*/],
    dayEnd: () => '17:00',
    budget: 10000
  };
  
  const result = runEngine(input);
  
  // At least one session should be unplaced due to break constraint
  assert.ok(result.unplaced.length > 0);
  assert.ok(result.unplaced.some(u => 
    u.reasons.includes('FACULTY_BREAK_CONSTRAINT_VIOLATED')
  ));
});
```

### Test 2.2: Allow 2 Consecutive + Gap + 2 More
```typescript
test('allows 2 consecutive periods, 60-min break, then 2 more', () => {
  const input: EngineInput = {
    sessions: [
      {key: 's1', faculty_id: 1, span: 1, ...}, // Period 1: 09:00-10:00
      {key: 's2', faculty_id: 1, span: 1, ...}, // Period 2: 10:00-11:00
      // 60-minute gap: 11:00-12:00 (lunch)
      {key: 's3', faculty_id: 1, span: 1, ...}, // Period 4: 12:00-13:00
      {key: 's4', faculty_id: 1, span: 1, ...}  // Period 5: 13:00-14:00
    ],
    slots: [
      {idx: 0, start: '09:00', end: '10:00'},
      {idx: 1, start: '10:00', end: '11:00'},
      {idx: 2, start: '11:00', end: '12:00'}, // Break period
      {idx: 3, start: '12:00', end: '13:00'},
      {idx: 4, start: '13:00', end: '14:00'}
    ],
    blocked: {'MON': [{start: '11:00', end: '12:00', label: 'Lunch'}]},
    days: ['MON'],
    rooms: [/*...*/],
    dayEnd: () => '17:00',
    budget: 10000
  };
  
  const result = runEngine(input);
  
  assert.equal(result.unplaced.length, 0, 'All sessions should be placed');
  assert.equal(result.placements.length, 4);
});
```

### Test 2.3: Reject Insufficient Break (30 minutes)
```typescript
test('rejects placement with only 30-minute break after 2 consecutive periods', () => {
  const input: EngineInput = {
    sessions: [
      {key: 's1', faculty_id: 1, span: 1, section_id: 1, ...}, // 09:00-10:00
      {key: 's2', faculty_id: 1, span: 1, section_id: 1, ...}, // 10:00-11:00
      {key: 's3', faculty_id: 1, span: 1, section_id: 2, ...}  // 11:30-12:30 (only 30-min gap!)
    ],
    slots: [
      {idx: 0, start: '09:00', end: '10:00'},
      {idx: 1, start: '10:00', end: '11:00'},
      {idx: 2, start: '11:30', end: '12:30'}  // Gap: 11:00-11:30 = 30 minutes
    ],
    days: ['MON'],
    rooms: [/*...*/],
    dayEnd: () => '17:00',
    budget: 10000
  };
  
  const result = runEngine(input);
  
  assert.ok(result.unplaced.length > 0);
  assert.ok(result.unplaced.some(u => 
    u.reasons.some(r => r.includes('60 minutes') || r.includes('break'))
  ));
});
```

### Test 2.4: Handle 2-Hour Continuous Session
```typescript
test('requires 60-minute break after 2-hour continuous session', () => {
  const input: EngineInput = {
    sessions: [
      {key: 's1', faculty_id: 1, span: 2, ...}, // 09:00-11:00 (2 hours)
      {key: 's2', faculty_id: 1, span: 1, ...}  // Attempt: 11:00-12:00
    ],
    slots: [
      {idx: 0, start: '09:00', end: '10:00'},
      {idx: 1, start: '10:00', end: '11:00'},
      {idx: 2, start: '11:00', end: '12:00'}
    ],
    days: ['MON'],
    rooms: [/*...*/],
    dayEnd: () => '17:00',
    budget: 10000
  };
  
  const result = runEngine(input);
  
  // s2 should be unplaced (no 60-min break after 2-hour session)
  assert.ok(result.unplaced.some(u => u.key === 's2'));
});
```

### Test 2.5: Validation Detects Violations
```typescript
test('validate() detects faculty with 3 consecutive periods', () => {
  const sessions: VSession[] = [
    {key: 's1', faculty_id: 1, day_name: 'MON', start: '09:00', end: '10:00', ...},
    {key: 's2', faculty_id: 1, day_name: 'MON', start: '10:00', end: '11:00', ...},
    {key: 's3', faculty_id: 1, day_name: 'MON', start: '11:00', end: '12:00', ...}
  ];
  
  const ctx: VContext = {
    slots: [
      {start: '09:00', end: '10:00'},
      {start: '10:00', end: '11:00'},
      {start: '11:00', end: '12:00'}
    ],
    teachingDays: ['MON'],
    dayEnd: () => '17:00',
    rooms: new Map(),
    facultyRules: new Map()
  };
  
  const result = validate(sessions, ctx);
  
  const breakViolations = result.violations.filter(v => 
    v.rule === 'FACULTY_MAX_CONSECUTIVE' || v.rule === 'FACULTY_BREAK_REQUIRED'
  );
  assert.ok(breakViolations.length > 0);
});
```

---

## Section 6: HRTC/ATAR Last Period Tests

**File:** `backend/tests/timetableEngine.test.ts`

### Test 6.1: HRTC Prefers Last Period (Soft)
```typescript
test('HRTC subjects prefer last teaching period', () => {
  const input: EngineInput = {
    sessions: [
      {key: 'hrtc', faculty_id: 1, hrtc_like: true, span: 1, ...},
      {key: 'regular', faculty_id: 2, span: 1, ...}
    ],
    slots: [
      {idx: 0, start: '09:00', end: '10:00'},
      {idx: 1, start: '10:00', end: '11:00'},
      {idx: 2, start: '11:00', end: '12:00'},
      {idx: 3, start: '12:00', end: '13:00'},
      {idx: 4, start: '13:00', end: '14:00'},
      {idx: 5, start: '14:00', end: '15:00'}  // Last period
    ],
    days: ['MON'],
    rooms: [/*...*/],
    dayEnd: () => '15:00',
    budget: 10000
  };
  
  const result = runEngine(input);
  
  const hrtcPlacement = result.placements.find(p => p.key === 'hrtc');
  
  // Should prefer slot 5 (last period), but not required
  // Check that if placed elsewhere, penalty was applied
  if (hrtcPlacement && hrtcPlacement.slot_to !== 5) {
    assert.ok(hrtcPlacement.penalty > 0, 'Non-last-period placement should have penalty');
  }
});
```

### Test 6.2: HRTC Can Be Overridden When Necessary
```typescript
test('HRTC last-period preference can be overridden if infeasible', () => {
  const input: EngineInput = {
    sessions: [
      {key: 'hrtc', faculty_id: 1, hrtc_like: true, span: 1, section_id: 1, ...}
    ],
    slots: [
      {idx: 0, start: '09:00', end: '10:00'}  // Only one slot available
    ],
    days: ['MON'],
    rooms: [/*...*/],
    dayEnd: () => '10:00',
    budget: 10000
  };
  
  const result = runEngine(input);
  
  // Should still be placed even though not in last period
  assert.equal(result.unplaced.length, 0);
  assert.equal(result.placements.length, 1);
});
```

---

## Section 7: Timetable Consistency Tests

**File:** `backend/tests/timetableConsistency.test.ts` (NEW)

### Test 7.1: Faculty View Matches Class View
```typescript
test('faculty view contains exactly sessions from class view', async () => {
  const w = await world();
  
  // Generate and publish timetable
  const gen = await w.coordinator.post(
    `/api/timetable/terms/${w.term.id}/generate`, 
    {save: true}
  );
  const versionId = gen.body.data.version_id;
  await w.coordinator.post(`/api/timetable/versions/${versionId}/publish`, {});
  
  // Get all sessions
  const allSessions = (await w.coordinator.get(
    `/api/timetable/versions/${versionId}/sessions`
  )).body.data;
  
  // Group by faculty
  const byFaculty = new Map<number, any[]>();
  for (const session of allSessions) {
    if (!byFaculty.has(session.faculty_id)) {
      byFaculty.set(session.faculty_id, []);
    }
    byFaculty.get(session.faculty_id)!.push(session);
  }
  
  // Verify each faculty view
  for (const [facultyId, expectedSessions] of byFaculty) {
    const facultyView = (await w.coordinator.get(
      `/api/faculty/profiles/${facultyId}/schedule/${w.term.id}`
    )).body.data;
    
    assert.equal(facultyView.length, expectedSessions.length);
    
    const facultyIds = new Set(facultyView.map((s: any) => s.id));
    const expectedIds = new Set(expectedSessions.map(s => s.id));
    assert.deepEqual(facultyIds, expectedIds);
  }
  
  await w.close();
});
```

### Test 7.2: Detects Multiple Published Versions
```typescript
test('readiness check detects multiple published versions', async () => {
  const w = await world();
  
  // Generate and publish first version
  const v1 = await w.coordinator.post(
    `/api/timetable/terms/${w.term.id}/generate`, 
    {save: true}
  );
  await w.coordinator.post(`/api/timetable/versions/${v1.body.data.version_id}/publish`, {});
  
  // Simulate second published version (via database manipulation in test)
  // In production this should be prevented, but test detection
  
  const readiness = await w.coordinator.get(
    `/api/timetable/terms/${w.term.id}/readiness`
  );
  
  assert.ok(readiness.body.data.blockers.some((b: string) => 
    b.includes('Multiple published')
  ));
  
  await w.close();
});
```

---

## Section 8: Excel Workbook Tests

**File:** `backend/tests/facultyPreferenceWorkbook.test.ts` (NEW)

### Test 8.1: Generates 4 Sheets
```typescript
test('generates workbook with 4 required sheets', async () => {
  const store = await setupTestStore();
  
  const buffer = await generateFacultyPreferenceWorkbook(store, 1, null);
  
  const wb = XLSX.read(buffer);
  
  assert.equal(wb.SheetNames.length, 4);
  assert.ok(wb.SheetNames.includes('Faculty Information'));
  assert.ok(wb.SheetNames.includes('Subject Preferences'));
  assert.ok(wb.SheetNames.includes('Availability'));
  assert.ok(wb.SheetNames.includes('Instructions'));
});
```

### Test 8.2: Faculty Sheet Has Correct Data
```typescript
test('faculty information sheet contains correct data', async () => {
  const store = await setupTestStore();
  
  // Insert test faculty
  await store.insert('faculty_profiles', {
    name: 'Dr. Test',
    dept_id: 1,
    designation_id: 1,
    is_active: true
  });
  
  const buffer = await generateFacultyPreferenceWorkbook(store, 1, 1);
  const wb = XLSX.read(buffer);
  
  const data = XLSX.utils.sheet_to_json(wb.Sheets['Faculty Information']);
  
  assert.ok(data.length > 0);
  assert.ok(data[0].hasOwnProperty('Faculty ID'));
  assert.ok(data[0].hasOwnProperty('Name'));
  assert.ok(!data[0].hasOwnProperty('Email')); // No unnecessary personal data
});
```

### Test 8.3: Import Validates Preferences
```typescript
test('import validates preference values', async () => {
  const store = await setupTestStore();
  
  // Create invalid workbook
  const wb = XLSX.utils.book_new();
  const data = [
    ['Faculty ID', 'Faculty Name', 'Subject Code', 'Subject Name', 'Preference (1-5)', 'Comments'],
    [1, 'Dr. Test', 'CS101', 'Data Structures', '10', 'Invalid!'],  // 10 is invalid
    [1, 'Dr. Test', 'CS102', 'Algorithms', '3', 'Valid']
  ];
  const ws = XLSX.utils.aoa_to_sheet(data);
  XLSX.utils.book_append_sheet(wb, ws, 'Subject Preferences');
  
  const buffer = XLSX.write(wb, {type: 'buffer'});
  
  const result = await importFacultyPreferences(store, 1, buffer);
  
  assert.equal(result.imported, 1); // Only valid row imported
  assert.ok(result.errors.length > 0);
  assert.ok(result.errors.some(e => e.includes('Invalid preference')));
});
```

---

## Regression Tests

### Test R.1: All Existing Tests Pass
```bash
npm test
# Expected: 462 tests pass, 0 fail
```

### Test R.2: Existing Allocations Still Work
```typescript
test('existing allocation scenarios still produce valid results', async () => {
  const w = await world();
  
  // Run existing allocation flow
  const preview = await w.coordinator.post(
    `/api/allocation/terms/${w.term.id}/previews`,
    {}
  );
  
  assert.equal(preview.status, 200);
  assert.equal(preview.body.data.status, 'OPTIMAL');
  
  await w.close();
});
```

### Test R.3: Existing Timetable Generation Works
```typescript
test('existing timetable generation produces valid schedules', async () => {
  const w = await world();
  
  const result = await w.coordinator.post(
    `/api/timetable/terms/${w.term.id}/generate`,
    {save: false}
  );
  
  assert.equal(result.status, 200);
  assert.ok(result.body.data.placements.length > 0);
  
  await w.close();
});
```

---

## Performance Benchmarks

### Benchmark 1: Allocation Optimization Time
```typescript
test('allocation completes within 5 seconds for 100 requirements', async () => {
  const requirements = generateTestRequirements(100);
  
  const start = Date.now();
  const result = optimizeAllocation({requirements, max_faculty_per_subject: null});
  const elapsed = Date.now() - start;
  
  assert.ok(elapsed < 5000, `Took ${elapsed}ms (max: 5000ms)`);
  assert.equal(result.status, 'OPTIMAL');
});
```

### Benchmark 2: Timetable Generation Time
```typescript
test('timetable generation completes within 30 seconds', async () => {
  const w = await world();
  
  const start = Date.now();
  await w.coordinator.post(
    `/api/timetable/terms/${w.term.id}/generate`,
    {save: false}
  );
  const elapsed = Date.now() - start;
  
  assert.ok(elapsed < 30000, `Took ${elapsed}ms (max: 30000ms)`);
  
  await w.close();
});
```

---

## Test Execution Plan

### Phase 1: Unit Tests (Day 1-2)
1. Run each new unit test individually
2. Verify test passes in isolation
3. Fix any implementation bugs
4. Commit working tests

### Phase 2: Integration Tests (Day 3-4)
1. Run integration tests
2. Verify end-to-end workflows
3. Check database state after tests
4. Verify cleanup happens correctly

### Phase 3: Regression Tests (Day 5)
1. Run ALL 462 existing tests
2. Identify any failures
3. Fix implementation or update tests
4. Verify no performance degradation

### Phase 4: Manual Testing (Day 6-7)
1. Test Excel workbook download
2. Test Excel import with various files
3. Test timetable generation UI
4. Test allocation preview UI
5. Verify error messages are clear

---

## Acceptance Criteria

### Must Pass
- [ ] All 462 existing tests pass
- [ ] All 18 new tests pass
- [ ] No TypeScript compilation errors
- [ ] No ESLint errors
- [ ] Performance benchmarks met

### Must Verify Manually
- [ ] Excel workbook downloads successfully
- [ ] Excel workbook opens correctly in Excel
- [ ] Import validates and reports errors clearly
- [ ] Timetable generation UI shows clear error messages
- [ ] 14-hour requirement error message is actionable

---

**END OF PHASE 3 TEST PLAN**

**Total Test Coverage:** 480 tests (462 existing + 18 new)
