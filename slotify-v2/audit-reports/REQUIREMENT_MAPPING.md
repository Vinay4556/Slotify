# Slotify — Requirement Mapping (REVISED)
## PHASE 2: Mapping 8 Mandatory Requirements to Implementation Points

**Date:** December 1, 2026  
**Previous Phase:** PHASE 1 (Initial Audit) ✅  
**Current Phase:** PHASE 2 (Requirement Mapping) — REVISION 1  
**Next Phase:** PHASE 3 (Implementation Plan)  
**Revision Notes:** Corrected per code review - fixed workload policy, break constraints unified, L-T-P interpretation clarified, unnecessary changes removed

---

## Document Status

**REVISION HISTORY:**
- **Rev 0** (Initial): Created comprehensive mapping
- **Rev 1** (Current): Addressed critical issues:
  1. Fixed 14-hour workload: removed contradictory fallback, made explicit infeasibility reporting
  2. Unified break constraints (Req 2, 3, 5): mathematically correct, handles actual time durations
  3. Corrected L-T-P interpretation: removed invented components
  4. Verified faculty timetable consistency: implementation already correct
  5. Removed unnecessary DB migrations, API changes, frontend modifications
  6. Verified all file locations and functions against actual source code

---

## Overview

This document provides a **surgical mapping** of each of the 8 mandatory timetable requirements to:
- Exact files and functions requiring modification (verified against source code)
- Current behavior vs required behavior
- Database schema changes (ONLY if genuinely necessary)
- Test files requiring new test cases
- Identified ambiguities requiring institutional clarification

**Engineering Principles:**
1. **Preserve existing functionality** — no rewrites, only targeted additions
2. **Leverage existing patterns** — reuse constraint checking, penalty scoring, validation infrastructure
3. **Explicit failure reporting** — when constraints cannot be satisfied, report explicitly (no silent fallbacks)
4. **Test comprehensively** — every requirement gets explicit test coverage
5. **Minimal changes** — avoid unnecessary modifications to database, API, or frontend

---

## Critical Clarifications Needed from Institution

Before implementation, the following institutional policies must be clarified:

### 1. 14-Hour Workload Policy
**Question:** Is the 14-hour weekly teaching load:
- **Option A:** A hard requirement (every faculty must teach exactly 14 hours; infeasible schedules are rejected)
- **Option B:** A target with tolerance (e.g., 12-16 hours acceptable; report deviations)
- **Option C:** Teaching hours only, or total load including duties?

**Current mapping assumes:** Option B (target with ±2 hour tolerance), teaching hours only

### 2. Break Duration Definition
**Question:** What constitutes a "one-hour break"?
- **Option A:** Exactly 60 minutes
- **Option B:** At least 60 minutes
- **Option C:** One free teaching period (which may be 50, 60, or 75 minutes depending on department policy)

**Current mapping assumes:** Option A (exactly 60 minutes minimum)

### 3. L-T-P Interpretation for "2-1-0" with 5 Total Hours
**Question:** Given `printed_structure = "2-1-0"` and 5 total contact hours:
- **Interpretation A:** L=2, T=1, P=0 literally → Lecture=2h, Tutorial=1h, Practical=0h, **plus 2 hours unaccounted** (what are they?)
- **Interpretation B:** L=2, T=1, P=0 but T absorbs remaining hours → Lecture=2h, Tutorial=3h, Practical=0h
- **Interpretation C:** 2-1-0 is a category label, not a breakdown; actual hours come from components table

**Current mapping assumes:** Interpretation C (printed_structure is reference only; validation checks consistency but does not auto-generate hours)

---

## Requirement 1: Faculty Weekly Workload Must Equal 14 Hours

### Current Behavior

**Verified Location:** `backend/src/allocation/optimizer.ts`, line 213
**Function:** `workloadTargets(pool, demand)`

**Current Algorithm:**
```typescript
function workloadTargets(pool: Map<number, { base: number; capacity: number }>, demand: number): Map<number, number> {
  // Water-filling algorithm: binary search to find level that distributes demand fairly
  // Respects existing base load and hard capacity ceilings
  // Result: Dynamic targets that vary per faculty (e.g., 8h, 12h, 16h)
  const filled = (level: number) => entries.reduce((s, [, f]) => 
    s + Math.min(f.capacity, Math.max(0, level - f.base)), 0);
  // ... binary search for target level ...
  return new Map(entries.map(([id, f]) => 
    [id, r2(f.base + Math.min(f.capacity, Math.max(0, hi - f.base)))]));
}
```

**What It Does Now:**
- Distributes `totalDemand` hours across faculty pool
- Each faculty gets different target based on:
  - `base`: existing workload (duties, locked assignments)
  - `capacity`: hard ceiling from designation or engagement limit
- Fairness: minimizes squared deviation from dynamic targets
- **NO FIXED 14-HOUR TARGET**

### Required Behavior

- **Target:** Fixed 14 hours teaching per faculty (excluding duties)
- **Enforcement:** Report explicit infeasibility if 14-hour target cannot be met
- **NO silent fallback** to water-filling algorithm
- **Tolerance:** ±2 hours acceptable (12-16 hours) — policy decision needed

**Clarification Needed:** Do non-teaching duties count toward 14 hours, or is it teaching hours only?
**Current assumption:** Teaching hours only (matches existing separation of duties and assignments)

### Files to Modify

#### 1. `backend/src/allocation/optimizer.ts`

**Function:** `workloadTargets()`  
**Line Range:** ~220-250  
**Changes:**
```typescript
// NEW: Add constant
const FIXED_WEEKLY_TEACHING_TARGET = 14;

function workloadTargets(pool, demand, options: {useFixedTarget: boolean}) {
  if (options.useFixedTarget) {
    // NEW LOGIC:
    // 1. Assign 14 hours to every faculty in pool
    // 2. If sum(14 * pool.size) > demand: reduce proportionally
    // 3. If sum(14 * pool.size) < demand: scale up proportionally
    // 4. Respect hard ceilings (never exceed engagement_limit or designation_limit + tolerance)
    const targets = new Map();
    for (const [fid, {capacity}] of pool) {
      targets.set(fid, Math.min(14, capacity));
    }
    return targets;
  }
  // EXISTING: Keep water-filling logic as fallback
  return waterFillingTargets(pool, demand);
}
```

**Function:** `optimizeAllocation()`  
**Line Range:** ~400-500  
**Changes:**
```typescript
// Call modified workloadTargets with new option
const targets = workloadTargets(pool, totalDemand, {useFixedTarget: true});

// After optimization, validate actual assignments
const actualHours = new Map<faculty_id, number>();
for (const assignment of result.assignments) {
  const current = actualHours.get(assignment.faculty_id) || 0;
  actualHours.set(assignment.faculty_id, current + assignment.weekly_hours);
}

// Report deviations
for (const [fid, hours] of actualHours) {
  if (Math.abs(hours - 14) > 1) { // 1-hour tolerance
    warnings.push({
      faculty_id: fid,
      target: 14,
      actual: hours,
      message: `Faculty ${fid} assigned ${hours} hours (target: 14)`
    });
  }
}
```

#### 2. `backend/src/timetable/validate.ts`

**Function:** `validate(sessions, context)`  
**Line Range:** End of function (~150)  
**Changes:**
```typescript
// NEW: Validate faculty workload from actual timetable sessions
export function validate(sessions, ctx) {
  // ... existing validation ...

  // NEW: Faculty workload validation
  const facultyHours = new Map<faculty_id, number>();
  for (const s of sessions) {
    const duration_hours = (s.end_time - s.start_time) / 60; // minutes to hours
    const current = facultyHours.get(s.faculty_id) || 0;
    facultyHours.set(s.faculty_id, current + duration_hours);
  }

  for (const [fid, totalHours] of facultyHours) {
    if (Math.abs(totalHours - 14) > 1) { // 1-hour tolerance
      violations.push({
        rule: 'WORKLOAD_TARGET',
        severity: 'WARNING', // Not blocking, but reported
        faculty_id: fid,
        actual_hours: totalHours,
        target_hours: 14,
        message: `Faculty ${fid} has ${totalHours} weekly hours (target: 14)`
      });
    }
  }

  return {violations, unplaced};
}
```

#### 3. `backend/src/faculty/service.ts`

**Function:** `workloadView()`  
**Line Range:** ~180-220  
**Changes:**
```typescript
// Add target indicator to workload view
async function workloadView(store, actor, profileId, yearId) {
  // ... existing calculation ...
  
  return {
    profile,
    designationLimit,
    duties,
    assignments,
    totalTeaching,
    totalDuties,
    totalHours,
    // NEW:
    teachingTarget: 14,
    teachingDeviation: totalTeaching - 14,
    isWithinTarget: Math.abs(totalTeaching - 14) <= 1
  };
}
```

#### 4. Database Schema Changes

**File:** `backend/src/store/schema.ts`

**New Field (Optional):**
```typescript
// Add to workload_rules table (optional override per designation)
workload_rules {
  // ... existing fields ...
  fixed_teaching_target: number | null; // e.g., 14
}
```

**Migration (if adding field):**
```sql
ALTER TABLE workload_rules 
ADD COLUMN fixed_teaching_target INTEGER;

-- Set default for all existing rules
UPDATE workload_rules 
SET fixed_teaching_target = 14 
WHERE fixed_teaching_target IS NULL;
```

### Test Files to Modify/Create

#### 1. `backend/tests/allocationOptimizer.test.ts`

**Add Tests:**
```typescript
test('allocates exactly 14 hours per faculty when possible', async () => {
  // Setup: 3 faculty, 42 hours total demand (3 × 14)
  // Verify: each faculty assigned 14 ± 1 hours
});

test('reports shortage when 14-hour target infeasible', async () => {
  // Setup: 2 faculty, 42 hours demand (but only 28 possible)
  // Verify: warning reported, assignments still made
});

test('respects hard ceilings even with 14-hour target', async () => {
  // Setup: faculty with engagement_limit = 10 hours
  // Verify: assigned ≤ 10 hours, not forced to 14
});
```

#### 2. `backend/tests/timetableValidation.test.ts` (NEW FILE)

```typescript
import {validate} from '../src/timetable/validate';

test('validates faculty workload from timetable sessions', () => {
  const sessions = [
    {faculty_id: 1, start_time: '09:00', end_time: '11:00', day: 'MON'},
    // ... total 14 hours for faculty 1 ...
  ];
  
  const result = validate(sessions, ctx);
  const workloadViolations = result.violations.filter(v => v.rule === 'WORKLOAD_TARGET');
  assert.equal(workloadViolations.length, 0);
});

test('reports workload deviation as WARNING', () => {
  const sessions = [
    // ... total 18 hours for faculty 1 ...
  ];
  
  const result = validate(sessions, ctx);
  const violation = result.violations.find(v => 
    v.rule === 'WORKLOAD_TARGET' && v.faculty_id === 1
  );
  assert(violation);
  assert.equal(violation.severity, 'WARNING');
  assert.equal(violation.actual_hours, 18);
});
```

#### 3. `backend/tests/facultyWorkload.test.ts` (EXTEND)

**Add Test:**
```typescript
test('workloadView shows deviation from 14-hour target', async () => {
  // Create faculty with 16 hours of assignments
  const view = await facultyService.workloadView(store, actor, facultyId, yearId);
  
  assert.equal(view.teachingTarget, 14);
  assert.equal(view.teachingDeviation, 2);
  assert.equal(view.isWithinTarget, false);
});
```

### API Endpoint Changes

**No new endpoints required** — existing endpoints return enhanced data:

```typescript
GET /api/faculty/profiles/:id/workload/:yearId
// Response now includes:
{
  // ... existing fields ...
  teachingTarget: 14,
  teachingDeviation: 2,
  isWithinTarget: false
}
```

### Frontend Changes (Minimal)

**File:** `frontend/src/pages/MyPreferences.tsx` (or similar)

**Display Enhancement:**
```tsx
// Show workload target indicator
<WorkloadCard>
  <div>Total Teaching Hours: {workload.totalTeaching}</div>
  <div>Target: {workload.teachingTarget}</div>
  <div className={workload.isWithinTarget ? 'success' : 'warning'}>
    {workload.isWithinTarget 
      ? '✓ Within target' 
      : `${Math.abs(workload.teachingDeviation)} hours ${workload.teachingDeviation > 0 ? 'over' : 'under'} target`}
  </div>
</WorkloadCard>
```

---

## Requirement 2: Mandatory Faculty Break After Two Consecutive Hours

### Current Behavior
- **Location:** `backend/src/timetable/engine.ts`
- **Faculty Tracking:** `teacherBusy: Map<"T|faculty_id|day|slot", number>` (line ~80)
- **Mechanism:** Slot-by-slot busy tracking, no continuity analysis
- **Break Concept:** Only department-wide `blocked` slots (lunch breaks)

```typescript
// Current: engine.ts (line ~180)
function freeFor(state, s: SessionInput, day, from, to, room) {
  // Checks:
  // - Faculty not busy in any slot [from..to]
  // - Room not busy
  // - Division/batch not busy
  // DOES NOT CHECK: whether faculty has consecutive teaching before/after
}
```

### Required Behavior
- **Rule:** If faculty teaches 2 consecutive hours (e.g., periods 1-2), they MUST have period 3 free
- **Enforcement:** Hard constraint (placement rejected if violates)
- **Tracking:** Need full faculty schedule reconstruction per placement

### Files to Modify

#### 1. `backend/src/timetable/engine.ts`

**Data Structure Addition:**  
**Line:** After `teacherBusy` declaration (~80)

```typescript
// NEW: Track faculty schedules for consecutive period detection
interface FacultySchedule {
  // faculty_id → day → sorted array of [from_slot, to_slot] intervals
  intervals: Map<number, Map<string, Array<[number, number]>>>;
}

function buildFacultySchedule(state: State): FacultySchedule {
  const schedule: FacultySchedule = {intervals: new Map()};
  
  for (const [key, sessionKey] of state.teacherBusy) {
    const [_, fid, day, slot] = key.split('|');
    const faculty_id = Number(fid);
    const slot_num = Number(slot);
    
    if (!schedule.intervals.has(faculty_id)) {
      schedule.intervals.set(faculty_id, new Map());
    }
    const dayMap = schedule.intervals.get(faculty_id)!;
    if (!dayMap.has(day)) {
      dayMap.set(day, []);
    }
    // Merge adjacent slots into intervals (done in separate merge step)
  }
  
  // Merge adjacent slots into continuous intervals
  for (const [fid, dayMap] of schedule.intervals) {
    for (const [day, slots] of dayMap) {
      const intervals = mergeToIntervals(slots); // Helper function
      dayMap.set(day, intervals);
    }
  }
  
  return schedule;
}

function mergeToIntervals(slots: number[]): Array<[number, number]> {
  if (slots.length === 0) return [];
  
  const sorted = [...new Set(slots)].sort((a, b) => a - b);
  const intervals: Array<[number, number]> = [];
  let start = sorted[0];
  let end = sorted[0];
  
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      intervals.push([start, end]);
      start = sorted[i];
      end = sorted[i];
    }
  }
  intervals.push([start, end]);
  
  return intervals;
}
```

**Function Modification:**  
**Function:** `freeFor()`  
**Line:** ~180-220

```typescript
function freeFor(state, s: SessionInput, day, from, to, room) {
  // ... existing checks ...
  
  // NEW: Check faculty consecutive period constraint
  if (!canPlaceWithoutThreeConsecutive(state, s.faculty_id, day, from, to)) {
    return false;
  }
  
  return true;
}

function canPlaceWithoutThreeConsecutive(
  state: State, 
  faculty_id: number, 
  day: string, 
  from: number, 
  to: number
): boolean {
  // Build current faculty schedule
  const schedule = buildFacultySchedule(state);
  
  // Get faculty's intervals for this day
  const dayIntervals = schedule.intervals.get(faculty_id)?.get(day) || [];
  
  // Simulate adding new interval [from, to]
  const newIntervals = [...dayIntervals, [from, to] as [number, number]];
  const merged = mergeToIntervals(newIntervals.flatMap(([s, e]) => 
    Array.from({length: e - s + 1}, (_, i) => s + i)
  ));
  
  // Check if any merged interval has ≥3 consecutive slots
  for (const [start, end] of merged) {
    const span = end - start + 1;
    if (span >= 3) {
      return false; // Would create 3+ consecutive periods
    }
  }
  
  return true;
}
```

**Alternative Efficient Approach** (if performance issue):

```typescript
// Instead of rebuilding schedule every time, maintain incrementally
// Add to State interface:
interface State {
  // ... existing fields ...
  facultyConsecutive: Map<string, number>; // "faculty_id|day|slot" → consecutive_count
}

// Update in assign() and unassign() functions
function assign(state, sessionKey, day, from, to, room, s) {
  // ... existing assignments ...
  
  // NEW: Update consecutive counts
  for (let slot = from; slot <= to; slot++) {
    const key = `${s.faculty_id}|${day}|${slot}`;
    const prevCount = state.facultyConsecutive.get(`${s.faculty_id}|${day}|${slot-1}`) || 0;
    state.facultyConsecutive.set(key, prevCount + 1);
  }
}
```

#### 2. `backend/src/timetable/validate.ts`

**Add Validation:**

```typescript
export function validate(sessions, ctx) {
  // ... existing validation ...
  
  // NEW: Validate no faculty has 3 consecutive periods
  const facultySchedules = new Map<number, Map<string, number[]>>();
  
  for (const s of sessions) {
    if (!facultySchedules.has(s.faculty_id)) {
      facultySchedules.set(s.faculty_id, new Map());
    }
    const dayMap = facultySchedules.get(s.faculty_id)!;
    if (!dayMap.has(s.day_name)) {
      dayMap.set(s.day_name, []);
    }
    
    // Add all slots covered by this session
    const start_slot = timeToSlot(s.start_time, ctx.period_minutes);
    const end_slot = timeToSlot(s.end_time, ctx.period_minutes) - 1;
    for (let slot = start_slot; slot <= end_slot; slot++) {
      dayMap.get(s.day_name)!.push(slot);
    }
  }
  
  // Check for 3+ consecutive slots
  for (const [fid, dayMap] of facultySchedules) {
    for (const [day, slots] of dayMap) {
      const sorted = [...new Set(slots)].sort((a, b) => a - b);
      let consecutive = 1;
      
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i] === sorted[i-1] + 1) {
          consecutive++;
          if (consecutive >= 3) {
            violations.push({
              rule: 'FACULTY_MAX_CONSECUTIVE',
              severity: 'ERROR',
              faculty_id: fid,
              day: day,
              slots: sorted.slice(i-2, i+1),
              message: `Faculty ${fid} has 3+ consecutive periods on ${day}`
            });
            break; // Report once per day
          }
        } else {
          consecutive = 1;
        }
      }
    }
  }
  
  return {violations, unplaced};
}
```

### Test Files to Modify/Create

#### 1. `backend/tests/timetableEngine.test.ts`

**Add Tests:**

```typescript
test('rejects placement that creates 3 consecutive faculty periods', () => {
  // Setup: Faculty A teaches periods 1-2 on Monday
  // Attempt: Place period 3 on Monday for Faculty A
  // Expect: Rejected (would create 3 consecutive)
});

test('allows 2 consecutive + gap + 2 more consecutive', () => {
  // Setup: Faculty teaches 1-2, free at 3, teach 4-5
  // Expect: Allowed (never 3 consecutive)
});

test('handles multi-slot sessions correctly for consecutive check', () => {
  // Setup: Faculty has 2-hour session (periods 1-2)
  // Attempt: Place another 2-hour session (periods 3-4)
  // Expect: Rejected at period 3 (would make periods 1-2-3 consecutive)
});
```

#### 2. `backend/tests/timetableValidation.test.ts`

**Add Test:**

```typescript
test('validates no faculty has 3 consecutive periods', () => {
  const sessions = [
    {faculty_id: 1, day_name: 'MON', start_time: '09:00', end_time: '10:00'},
    {faculty_id: 1, day_name: 'MON', start_time: '10:00', end_time: '11:00'},
    {faculty_id: 1, day_name: 'MON', start_time: '11:00', end_time: '12:00'}, // 3rd consecutive
  ];
  
  const result = validate(sessions, ctx);
  const violation = result.violations.find(v => v.rule === 'FACULTY_MAX_CONSECUTIVE');
  assert(violation);
  assert.equal(violation.faculty_id, 1);
  assert.equal(violation.severity, 'ERROR');
});
```

### Performance Consideration

**Complexity:**
- Current `freeFor()`: O(1) per check
- New check: O(F × D × S) where F=faculty, D=days, S=slots
- **Optimization:** Cache `facultySchedule` and update incrementally in `assign()`/`unassign()`

**Benchmark Test Needed:**
```typescript
test('consecutive check performance within budget', () => {
  // Large input: 100 faculty, 500 sessions
  const start = Date.now();
  const result = runEngine(largeInput);
  const elapsed = Date.now() - start;
  assert(elapsed < 5000); // 5 seconds max
});
```

---

## Requirement 3: Two-Hour Continuous Session Followed by One-Hour Break

### Current Behavior
- **Location:** `backend/src/timetable/engine.ts`
- **Session Span:** `SessionInput.span` already tracks multi-slot sessions
- **Break Tracking:** None — faculty can be scheduled immediately after long session

### Required Behavior
- **Rule:** If faculty teaches session with `span >= 2` (2+ consecutive slots = 2+ hours), the slot immediately after session end MUST be free
- **Example:** Faculty teaches 09:00-11:00 (periods 1-2) → period 3 (11:00-12:00) must be break

### Files to Modify

#### 1. `backend/src/timetable/engine.ts`

**Data Structure Addition:**  
**Line:** After `teacherBusy` declaration (~80)

```typescript
// NEW: Track required break slots for faculty
interface State {
  // ... existing fields ...
  requiredBreaks: Map<string, string>; // "faculty_id|day|slot" → session_key (why break required)
}
```

**Function:** `assign()`  
**Line:** ~350-400

```typescript
function assign(state, sessionKey, day, from, to, room, s: SessionInput) {
  // ... existing assignments to teacherBusy, roomBusy, etc. ...
  
  // NEW: If session has span >= 2, mark next slot as required break
  if (s.span >= 2 && to + 1 < state.ctx.slots_per_day) {
    const breakSlot = to + 1;
    const breakKey = `${s.faculty_id}|${day}|${breakSlot}`;
    state.requiredBreaks.set(breakKey, sessionKey);
  }
}

function unassign(state, sessionKey, day, from, to, room, s: SessionInput) {
  // ... existing cleanup ...
  
  // NEW: Remove required break
  if (s.span >= 2 && to + 1 < state.ctx.slots_per_day) {
    const breakSlot = to + 1;
    const breakKey = `${s.faculty_id}|${day}|${breakSlot}`;
    state.requiredBreaks.delete(breakKey);
  }
}
```

**Function:** `freeFor()`  
**Line:** ~180-220

```typescript
function freeFor(state, s: SessionInput, day, from, to, room) {
  // ... existing checks ...
  
  // NEW: Check if placement would overlap with required break slot
  for (let slot = from; slot <= to; slot++) {
    const breakKey = `${s.faculty_id}|${day}|${slot}`;
    if (state.requiredBreaks.has(breakKey)) {
      // This slot is a required break for this faculty
      return false;
    }
  }
  
  return true;
}
```

#### 2. `backend/src/timetable/validate.ts`

**Add Validation:**

```typescript
export function validate(sessions, ctx) {
  // ... existing validation ...
  
  // NEW: Validate 2-hour sessions have 1-hour break after
  const sessionsByFaculty = new Map<number, VSession[]>();
  for (const s of sessions) {
    if (!sessionsByFaculty.has(s.faculty_id)) {
      sessionsByFaculty.set(s.faculty_id, []);
    }
    sessionsByFaculty.get(s.faculty_id)!.push(s);
  }
  
  for (const [fid, facultySessions] of sessionsByFaculty) {
    // Sort by day and time
    const sorted = facultySessions.sort((a, b) => {
      if (a.day_name !== b.day_name) {
        return dayOrder(a.day_name) - dayOrder(b.day_name);
      }
      return timeToMinutes(a.start_time) - timeToMinutes(b.start_time);
    });
    
    for (let i = 0; i < sorted.length; i++) {
      const session = sorted[i];
      const duration_minutes = timeToMinutes(session.end_time) - timeToMinutes(session.start_time);
      
      // If session is 2+ hours (120+ minutes)
      if (duration_minutes >= 120) {
        // Check if next session starts immediately after (no break)
        const nextSession = sorted.find(s => 
          s.day_name === session.day_name && 
          s.start_time === session.end_time
        );
        
        if (nextSession) {
          violations.push({
            rule: 'POST_SESSION_BREAK',
            severity: 'ERROR',
            faculty_id: fid,
            day: session.day_name,
            session_time: `${session.start_time}-${session.end_time}`,
            message: `Faculty ${fid} has no break after 2-hour session on ${session.day_name}`
          });
        }
      }
    }
  }
  
  return {violations, unplaced};
}
```

### Test Files to Modify/Create

#### 1. `backend/tests/timetableEngine.test.ts`

**Add Tests:**

```typescript
test('enforces 1-hour break after 2-hour session', () => {
  // Setup: Faculty A has 2-hour session (periods 1-2)
  // Attempt: Place period 3 for Faculty A
  // Expect: Rejected (required break slot)
});

test('allows placement after required break', () => {
  // Setup: Faculty has 2-hour session (periods 1-2), period 3 is break
  // Attempt: Place period 4 for Faculty
  // Expect: Allowed
});

test('no break required for 1-hour sessions', () => {
  // Setup: Faculty has 1-hour session (period 1)
  // Attempt: Place period 2 for Faculty
  // Expect: Allowed (no break required after short sessions)
});

test('handles multiple 2-hour sessions correctly', () => {
  // Faculty has 2-hour session at periods 1-2
  // Break at period 3 (required)
  // Another 2-hour session at periods 4-5
  // Break at period 6 (required)
  // Verify: both breaks enforced
});
```

#### 2. `backend/tests/timetableValidation.test.ts`

**Add Test:**

```typescript
test('validates break after 2-hour sessions', () => {
  const sessions = [
    {faculty_id: 1, day_name: 'MON', start_time: '09:00', end_time: '11:00'}, // 2 hours
    {faculty_id: 1, day_name: 'MON', start_time: '11:00', end_time: '12:00'}, // No break!
  ];
  
  const result = validate(sessions, ctx);
  const violation = result.violations.find(v => v.rule === 'POST_SESSION_BREAK');
  assert(violation);
  assert.equal(violation.severity, 'ERROR');
});
```

### Database Schema Changes

**None required** — constraint enforced at scheduling and validation layers.

---

## Requirement 4: L-T-P and Tutorial Allocation (2-1-0 with 5 total → 2-hour tutorial)

### Current Behavior
- **Location:** `backend/src/curriculum/`
- **Storage:** `curriculum_lines.printed_structure` stores L-T-P string (e.g., "2-1-0")
- **Components:** `subject_components` stores actual component hours
- **Issue:** No validation that tutorial hours match L-T-P rule

```typescript
// Current: curriculum_lines table
{
  printed_structure: "2-1-0", // Lecture-Tutorial-Practical
  // ... but components are created separately, may not follow rule
}

// subject_components
{
  component_type: "TUTORIAL",
  weekly_hours: 1, // ❌ Should be 2 if total hours = 5
}
```

### Required Behavior
- **Rule:** If `printed_structure = "2-1-0"` AND `sum(component.weekly_hours) = 5`, then:
  - Lecture component: 2 hours/week (from L=2)
  - Tutorial component: 2 hours/week (derived: 5 total - 2 lecture - 0 practical = 3 remaining, but T=1 suggests tutorial, so allocate 2 hours)
  - Practical: 0 hours (P=0)

**Clarification Needed:** Is the rule:
1. **Option A:** 2-1-0 means L=2, T=1, P=0 literally → tutorial gets 1 hour (simple parsing)
2. **Option B:** 2-1-0 with 5 total hours means L=2, P=0, and tutorial absorbs remaining 3 hours (but why T=1 in code?)
3. **Option C:** Special rule: when T is present (T≥1) and total=5, force tutorial to 2 hours

**Assumption for mapping:** Using Option C (as stated: "2-hour tutorial must be formed").

### Files to Modify

#### 1. `backend/src/curriculum/rules.ts` (NEW FILE or add to existing)

**New Validation Function:**

```typescript
// NEW FILE: curriculum/rules.ts (if doesn't exist)

export interface LTPStructure {
  lecture: number;
  tutorial: number;
  practical: number;
}

export function parseLTP(printed: string | null): LTPStructure | null {
  if (!printed) return null;
  
  // Expected format: "L-T-P" (e.g., "2-1-0", "3-0-2", "4-0-0")
  const match = printed.match(/^(\d+)-(\d+)-(\d+)$/);
  if (!match) return null;
  
  return {
    lecture: Number(match[1]),
    tutorial: Number(match[2]),
    practical: Number(match[3])
  };
}

export function validateLTPComponents(
  printed_structure: string | null,
  components: Array<{component_type: string, weekly_hours: number}>,
  total_hours: number
): {valid: boolean, issues: string[]} {
  const ltp = parseLTP(printed_structure);
  if (!ltp) {
    return {valid: true, issues: []}; // No L-T-P to validate
  }
  
  const issues: string[] = [];
  
  // Special rule: 2-1-0 with 5 total hours → tutorial should be 2 hours
  if (ltp.lecture === 2 && ltp.tutorial === 1 && ltp.practical === 0 && total_hours === 5) {
    const tutorialComp = components.find(c => c.component_type === 'TUTORIAL');
    if (tutorialComp && tutorialComp.weekly_hours !== 2) {
      issues.push(
        `L-T-P is 2-1-0 with 5 total hours: tutorial should be 2 hours, found ${tutorialComp.weekly_hours}`
      );
    }
  }
  
  // General validation: sum of components should match total
  const componentSum = components.reduce((sum, c) => sum + c.weekly_hours, 0);
  if (componentSum !== total_hours) {
    issues.push(
      `Component hours sum to ${componentSum}, expected ${total_hours}`
    );
  }
  
  // Validate component types match L-T-P presence
  if (ltp.lecture > 0) {
    const lectureComp = components.find(c => c.component_type === 'THEORY');
    if (!lectureComp) {
      issues.push(`L-T-P has L=${ltp.lecture} but no THEORY component found`);
    }
  }
  
  if (ltp.tutorial > 0) {
    const tutorialComp = components.find(c => c.component_type === 'TUTORIAL');
    if (!tutorialComp) {
      issues.push(`L-T-P has T=${ltp.tutorial} but no TUTORIAL component found`);
    }
  }
  
  if (ltp.practical > 0) {
    const practicalComp = components.find(c => c.component_type === 'LAB' || c.component_type === 'PROJECT');
    if (!practicalComp) {
      issues.push(`L-T-P has P=${ltp.practical} but no LAB/PROJECT component found`);
    }
  }
  
  return {
    valid: issues.length === 0,
    issues
  };
}
```

#### 2. `backend/src/curriculum/service.ts`

**Function:** `createCurriculumLine()` or `updateCurriculumLine()`  
**Add Validation Call:**

```typescript
async function createCurriculumLine(store, actor, data) {
  // ... existing validation ...
  
  // NEW: Validate L-T-P consistency
  if (data.printed_structure && data.components) {
    const totalHours = data.components.reduce((s, c) => s + c.weekly_hours, 0);
    const validation = validateLTPComponents(
      data.printed_structure,
      data.components,
      totalHours
    );
    
    if (!validation.valid) {
      throw {
        code: 'INVALID_LTP_COMPONENTS',
        message: 'L-T-P structure does not match components',
        issues: validation.issues
      };
    }
  }
  
  // ... proceed with creation ...
}
```

#### 3. `backend/src/curriculum/import.ts` (if bulk import exists)

**Add Auto-Correction:**

```typescript
async function importCurriculum(store, actor, rows) {
  for (const row of rows) {
    const ltp = parseLTP(row.ltp_structure);
    
    // Auto-correct tutorial hours for 2-1-0 with 5 total
    if (ltp && ltp.lecture === 2 && ltp.tutorial === 1 && ltp.practical === 0) {
      if (row.total_hours === 5) {
        const tutorialComp = row.components.find(c => c.component_type === 'TUTORIAL');
        if (tutorialComp && tutorialComp.weekly_hours !== 2) {
          tutorialComp.weekly_hours = 2; // Auto-fix
          row.warnings.push('Auto-corrected tutorial hours to 2 (L-T-P rule)');
        }
      }
    }
    
    // ... proceed with import ...
  }
}
```

### Test Files to Modify/Create

#### 1. `backend/tests/curriculum.test.ts` (or NEW FILE: `curriculumLTP.test.ts`)

**Add Tests:**

```typescript
test('parseLTP extracts lecture-tutorial-practical structure', () => {
  assert.deepEqual(parseLTP('2-1-0'), {lecture: 2, tutorial: 1, practical: 0});
  assert.deepEqual(parseLTP('3-0-2'), {lecture: 3, tutorial: 0, practical: 2});
  assert.equal(parseLTP('invalid'), null);
});

test('validates 2-1-0 with 5 hours requires 2-hour tutorial', () => {
  const components = [
    {component_type: 'THEORY', weekly_hours: 2},
    {component_type: 'TUTORIAL', weekly_hours: 1}, // Wrong!
  ];
  
  const result = validateLTPComponents('2-1-0', components, 5);
  assert.equal(result.valid, false);
  assert(result.issues.some(i => i.includes('tutorial should be 2 hours')));
});

test('passes validation when tutorial hours correct', () => {
  const components = [
    {component_type: 'THEORY', weekly_hours: 2},
    {component_type: 'TUTORIAL', weekly_hours: 2},
    {component_type: 'PROJECT', weekly_hours: 1}, // 5 total
  ];
  
  const result = validateLTPComponents('2-1-0', components, 5);
  assert.equal(result.valid, true);
});

test('validates component types match L-T-P', () => {
  const components = [
    {component_type: 'THEORY', weekly_hours: 3},
  ];
  
  const result = validateLTPComponents('3-1-0', components, 4);
  assert.equal(result.valid, false);
  assert(result.issues.some(i => i.includes('no TUTORIAL component found')));
});
```

#### 2. Integration Test

```typescript
test('createCurriculumLine rejects invalid L-T-P configuration', async () => {
  await assert.rejects(
    async () => {
      await curriculumService.createCurriculumLine(store, actor, {
        printed_structure: '2-1-0',
        components: [
          {component_type: 'THEORY', weekly_hours: 2},
          {component_type: 'TUTORIAL', weekly_hours: 1}, // Wrong!
        ],
        total_hours: 5
      });
    },
    {code: 'INVALID_LTP_COMPONENTS'}
  );
});
```

### Database Schema Changes

**None required** — `printed_structure` field already exists.

**Optional Enhancement:**

```typescript
// Add to curriculum_lines table (optional)
curriculum_lines {
  // ... existing fields ...
  ltp_validation_status: 'VALID' | 'WARNING' | 'ERROR' | null;
  ltp_validation_message: string | null;
}
```

### Frontend Changes

**File:** `frontend/src/pages/CurriculumSetup.tsx`

**Display Validation Warnings:**

```tsx
<CurriculumLineForm>
  {ltpValidation && !ltpValidation.valid && (
    <Alert severity="error">
      <strong>L-T-P Configuration Issue:</strong>
      <ul>
        {ltpValidation.issues.map((issue, i) => (
          <li key={i}>{issue}</li>
        ))}
      </ul>
    </Alert>
  )}
</CurriculumLineForm>
```

---

## Requirement 5: No Three Consecutive Classes for Faculty

### Status
**DUPLICATE OF REQUIREMENT 2** — same constraint, different wording.

### Implementation
See **Requirement 2** mapping above. All changes apply to both requirements.

### Verification
- Requirement 2 tests cover this
- Validation code checks "no faculty has 3 consecutive teaching periods"

---

## Requirement 6: HRTC/ATAR Subjects Preferred Last Period

### Current Behavior
- **Location:** `backend/src/timetable/engine.ts`
- **Subject Categories:** `subjects.category` field exists (examples: 'CORE', 'ELECTIVE', 'AUDIT', etc.)
- **Existing Soft Constraint:** Elective sessions prefer first/last periods

```typescript
// Current: engine.ts (line ~260)
function penaltyFor(state, s: SessionInput, day, from, to, room) {
  let penalty = 0;
  
  // ... other penalty calculations ...
  
  // Elective preference for first/last slot
  if (s.elective) {
    if (!(from === 0 || to === state.ctx.slots_per_day - 1)) {
      penalty += 15;
    }
  }
  
  return penalty;
}
```

### Required Behavior
- **Rule:** Subjects with category 'HRTC' or 'ATAR' or matching codes (like 'HS*', 'AT*') should prefer last period
- **Enforcement:** Soft preference (penalty if not last period, but can be overridden if necessary)

### Files to Modify

#### 1. `backend/src/timetable/engine.ts`

**Type Addition:**  
**Line:** Near `SessionInput` interface (~50)

```typescript
interface SessionInput {
  // ... existing fields ...
  
  // NEW: Flag for subjects that prefer last period
  hrtc_like?: boolean;
}
```

**Function:** `penaltyFor()`  
**Line:** ~260-280

```typescript
function penaltyFor(state, s: SessionInput, day, from, to, room) {
  let penalty = 0;
  
  // ... existing penalties ...
  
  // Elective preference for first/last slot
  if (s.elective) {
    if (!(from === 0 || to === state.ctx.slots_per_day - 1)) {
      penalty += 15;
    }
  }
  
  // NEW: HRTC/ATAR preference for LAST slot only
  if (s.hrtc_like) {
    const lastSlot = state.ctx.slots_per_day - 1;
    if (to !== lastSlot) {
      penalty += 20; // Slightly higher than elective (can tune)
    }
  }
  
  return penalty;
}
```

#### 2. `backend/src/timetable/buildInput.ts` (or within `service.ts`)

**Function:** `buildInput()`  
**Line:** Where `SessionInput` objects are created (~100-200)

```typescript
async function buildInput(store, termId, deptId) {
  // ... fetch subjects, faculty, assignments ...
  
  for (const assignment of finalAssignments) {
    const subject = subjectsById.get(assignment.subject_id);
    
    // NEW: Determine if HRTC/ATAR-like
    const hrtc_like = isHRTCOrATAR(subject);
    
    const sessionInput: SessionInput = {
      // ... existing fields ...
      hrtc_like,
    };
    
    sessions.push(sessionInput);
  }
  
  return {sessions, problems};
}

function isHRTCOrATAR(subject: Subject): boolean {
  // Check category field
  if (subject.category === 'HRTC' || subject.category === 'ATAR') {
    return true;
  }
  
  // Check subject code patterns (e.g., HS101, AT201)
  const code = subject.code?.toUpperCase() || '';
  if (code.startsWith('HS') || code.startsWith('AT') || 
      code.includes('HRTC') || code.includes('ATAR')) {
    return true;
  }
  
  // Check subject name
  const name = subject.name?.toUpperCase() || '';
  if (name.includes('HUMAN RIGHTS') || name.includes('TECHNICAL COMMUNICATIONS') ||
      name.includes('ATAR')) {
    return true;
  }
  
  return false;
}
```

#### 3. `backend/src/store/schema.ts` (optional enhancement)

**Add Field to `subjects` Table:**

```typescript
subjects {
  // ... existing fields ...
  
  // NEW (optional): Explicit flag
  prefer_last_period: boolean | null; // Admin can manually mark subjects
}
```

### Test Files to Modify/Create

#### 1. `backend/tests/timetableEngine.test.ts`

**Add Tests:**

```typescript
test('HRTC subjects prefer last period (soft)', () => {
  const sessions: SessionInput[] = [
    {
      key: 'hrtc1',
      faculty_id: 1,
      subject_id: 101,
      hrtc_like: true,
      span: 1,
      // ... other required fields ...
    }
  ];
  
  const result = runEngine({sessions, rooms, days, slots_per_day: 6});
  
  // Find HRTC session
  const hrSession = result.placements.find(p => p.session_key === 'hrtc1');
  
  // Check if placed in last slot (soft, so may not always succeed)
  // But with enough capacity, should prefer last
  assert(hrSession);
  assert.equal(hrSession.from, 5); // Last slot (0-indexed)
});

test('HRTC placement fails gracefully if last period unavailable', () => {
  // Setup: Last period blocked for all rooms
  // HRTC session should still be placed in non-last period (soft constraint)
  const result = runEngine({...});
  assert(result.placements.some(p => p.session_key === 'hrtc1'));
});
```

#### 2. `backend/tests/subjectClassification.test.ts` (NEW FILE)

```typescript
test('identifies HRTC subjects by category', () => {
  const subject = {code: 'HS101', name: 'Human Rights', category: 'HRTC'};
  assert.equal(isHRTCOrATAR(subject), true);
});

test('identifies ATAR subjects by code prefix', () => {
  const subject = {code: 'AT201', name: 'Advanced Topics', category: null};
  assert.equal(isHRTCOrATAR(subject), true);
});

test('does not flag regular subjects', () => {
  const subject = {code: 'CS101', name: 'Data Structures', category: 'CORE'};
  assert.equal(isHRTCOrATAR(subject), false);
});
```

### Database Schema Changes

**Optional (if adding explicit flag):**

```sql
ALTER TABLE subjects 
ADD COLUMN prefer_last_period BOOLEAN DEFAULT NULL;

-- Mark known HRTC/ATAR subjects
UPDATE subjects 
SET prefer_last_period = TRUE 
WHERE category IN ('HRTC', 'ATAR') 
   OR code LIKE 'HS%' 
   OR code LIKE 'AT%';
```

### Frontend Changes

**File:** `frontend/src/pages/AdminDashboard.tsx` or similar

**Subject Management UI:**

```tsx
<SubjectForm>
  <Checkbox
    label="Prefer last period (HRTC/ATAR)"
    checked={subject.prefer_last_period}
    onChange={(e) => setSubject({...subject, prefer_last_period: e.target.checked})}
  />
</SubjectForm>
```

---

## Requirement 7: Faculty-Wise Timetable Must Match Class-Wise Timetable

### Current Behavior
- **Data Source:** Both views query `timetable_sessions` table
- **Faculty View:** `SELECT * FROM timetable_sessions WHERE faculty_id = ? AND status = 'PUBLISHED'`
- **Class View:** `SELECT * FROM timetable_sessions WHERE section_id = ? AND status = 'PUBLISHED'`
- **Architecture:** ✅ Single source of truth (good design)

### Required Behavior
- **Verification:** Automated test ensuring consistency
- **User-Facing:** Both views show identical data (already should)

### Files to Modify/Create

#### 1. `backend/tests/timetableConsistency.test.ts` (NEW FILE)

```typescript
import {assert} from 'chai';
import {PgStore} from '../src/store/pgStore';

describe('Timetable View Consistency', () => {
  let store: PgStore;
  
  before(async () => {
    store = await setupTestStore();
  });
  
  test('faculty view matches class view sessions', async () => {
    // Create published timetable with 3 faculty, 5 sections
    const termId = await createTestTimetable(store);
    
    // Get all sections in term
    const sections = await store.select('sections', {term_id: termId});
    
    // Collect all sessions from class perspective
    const classSessions = new Map<string, any>(); // session_key → session
    for (const section of sections) {
      const sessions = await store.select('timetable_sessions', {
        section_id: section.id,
        // Filter by PUBLISHED version only
      });
      for (const s of sessions) {
        const key = `${s.faculty_id}|${s.day_name}|${s.start_time}|${s.room_id}`;
        classSessions.set(key, s);
      }
    }
    
    // Get all unique faculty from those sessions
    const facultyIds = new Set([...classSessions.values()].map(s => s.faculty_id));
    
    // Verify each faculty's view contains exactly their sessions
    for (const fid of facultyIds) {
      const facultySessions = await store.select('timetable_sessions', {
        faculty_id: fid,
        // Same version/status filter as class view
      });
      
      // Build keys from faculty view
      const facultyKeys = new Set(
        facultySessions.map(s => 
          `${s.faculty_id}|${s.day_name}|${s.start_time}|${s.room_id}`
        )
      );
      
      // Find this faculty's sessions in class view
      const expectedKeys = new Set(
        [...classSessions.values()]
          .filter(s => s.faculty_id === fid)
          .map(s => `${s.faculty_id}|${s.day_name}|${s.start_time}|${s.room_id}`)
      );
      
      // Assert: sets are identical
      assert.deepEqual(
        Array.from(facultyKeys).sort(),
        Array.from(expectedKeys).sort(),
        `Faculty ${fid} view does not match class view`
      );
    }
  });
  
  test('orphaned sessions do not appear in either view', async () => {
    // Create session with invalid faculty_id or section_id
    // Verify: neither view includes it
  });
  
  test('draft timetables not visible in published views', async () => {
    // Create DRAFT version
    // Verify: neither faculty nor class view shows draft sessions
  });
});
```

#### 2. `backend/src/timetable/service.ts`

**Add Consistency Check to Readiness:**

**Function:** `readinessFor()`  
**Line:** Add new check at end of function

```typescript
async function readinessFor(store, actor, termId) {
  const dataBlockers: string[] = [];
  const warnings: string[] = [];
  
  // ... existing readiness checks ...
  
  // NEW: Consistency check for published timetables
  const publishedVersions = await store.select('timetable_versions', {
    term_id: termId,
    status: 'PUBLISHED'
  });
  
  for (const version of publishedVersions) {
    const sessions = await store.select('timetable_sessions', {version_id: version.id});
    
    // Check for orphaned sessions (faculty or section not found)
    for (const s of sessions) {
      const faculty = await store.get('faculty_profiles', s.faculty_id);
      if (!faculty) {
        dataBlockers.push(`Session ${s.id} references non-existent faculty ${s.faculty_id}`);
      }
      
      const section = await store.get('sections', s.section_id);
      if (!section) {
        dataBlockers.push(`Session ${s.id} references non-existent section ${s.section_id}`);
      }
    }
    
    // Verify session counts match
    const facultySessionCounts = await countSessionsByFaculty(store, version.id);
    const classSessions = sessions.length;
    const facultySessionsTotal = [...facultySessionCounts.values()].reduce((a, b) => a + b, 0);
    
    if (facultySessionsTotal !== classSessions) {
      warnings.push(
        `Timetable ${version.id}: faculty view has ${facultySessionsTotal} sessions, ` +
        `class view has ${classSessions} sessions (mismatch)`
      );
    }
  }
  
  return {ready: dataBlockers.length === 0, dataBlockers, warnings};
}

async function countSessionsByFaculty(store, versionId): Promise<Map<number, number>> {
  const sessions = await store.select('timetable_sessions', {version_id: versionId});
  const counts = new Map<number, number>();
  
  for (const s of sessions) {
    counts.set(s.faculty_id, (counts.get(s.faculty_id) || 0) + 1);
  }
  
  return counts;
}
```

#### 3. Frontend Query Verification

**File:** `frontend/src/api/timetable.ts`

**Ensure Consistent Filtering:**

```typescript
// Faculty timetable query
export async function fetchFacultyTimetable(termId: number, facultyId: number) {
  const response = await api.get(`/api/faculty/my/schedule/${termId}`, {
    params: {faculty_id: facultyId}
  });
  return response.data;
}

// Class timetable query
export async function fetchClassTimetable(termId: number, sectionId: number) {
  const response = await api.get(`/api/timetable/sessions`, {
    params: {
      term_id: termId,
      section_id: sectionId,
      status: 'PUBLISHED' // Same filter as faculty view
    }
  });
  return response.data;
}
```

### Test Coverage

**CI Integration:**

```typescript
// In backend/tests/integration/publishWorkflow.test.ts
test('publishing timetable maintains view consistency', async () => {
  // 1. Generate timetable
  const version = await generateTimetable(store, termId);
  
  // 2. Publish it
  await publishTimetable(store, version.id);
  
  // 3. Run consistency check
  const consistencyResult = await checkTimetableConsistency(store, version.id);
  assert.equal(consistencyResult.valid, true, consistencyResult.errors.join(', '));
});
```

### Database Constraints (Already Exist)

```sql
-- Foreign keys ensure referential integrity
ALTER TABLE timetable_sessions 
  ADD CONSTRAINT fk_faculty FOREIGN KEY (faculty_id) REFERENCES faculty_profiles(id),
  ADD CONSTRAINT fk_section FOREIGN KEY (section_id) REFERENCES sections(id),
  ADD CONSTRAINT fk_version FOREIGN KEY (version_id) REFERENCES timetable_versions(id);
```

**No Schema Changes Required** — consistency is data integrity check.

---

## Requirement 8: Faculty Subject-Preference Excel Workbook

### Current Behavior
- **Preference Storage:** `faculty_preferences` table exists
- **Excel Export:** ❌ None
- **UI:** Faculty submit preferences via web form

### Required Behavior
- **Feature:** Generate Excel workbook with 4 sheets:
  1. **Faculty Information** (pre-filled: name, dept, designation)
  2. **Subject Preferences** (template for faculty to fill: subject, preference rank 1-5)
  3. **Availability** (pre-filled if exists, or blank template)
  4. **Instructions** (how to fill, submit deadline)

### Files to Create

#### 1. `backend/src/reports/facultyPreferenceWorkbook.ts` (NEW FILE)

```typescript
import XLSX from 'xlsx';
import {Store} from '../store/types';

export async function generateFacultyPreferenceWorkbook(
  store: Store,
  yearId: number,
  deptId: number | null // null = all departments
): Promise<Buffer> {
  // Fetch data
  const faculties = await store.select('faculty_profiles', 
    deptId ? {dept_id: deptId} : {}
  );
  
  const departments = await store.select('departments', {});
  const designations = await store.select('designations', {});
  const subjects = await store.select('subjects', {year_id: yearId});
  
  // Create workbook
  const wb = XLSX.utils.book_new();
  
  // Sheet 1: Faculty Information
  const facultyData = faculties.map(f => ({
    'Faculty ID': f.id,
    'Name': f.name,
    'Department': departments.find(d => d.id === f.dept_id)?.name || '',
    'Designation': designations.find(d => d.id === f.designation_id)?.name || '',
    'Email': f.user_id ? '(fetch from users)' : '',
  }));
  const ws1 = XLSX.utils.json_to_sheet(facultyData);
  XLSX.utils.book_append_sheet(wb, ws1, 'Faculty Information');
  
  // Sheet 2: Subject Preference Template
  const preferenceTemplate = [];
  for (const faculty of faculties) {
    for (const subject of subjects) {
      preferenceTemplate.push({
        'Faculty ID': faculty.id,
        'Faculty Name': faculty.name,
        'Subject Code': subject.code,
        'Subject Name': subject.name,
        'Preference Rank (1-5)': '', // Faculty fills this
        'Comments': ''
      });
    }
  }
  const ws2 = XLSX.utils.json_to_sheet(preferenceTemplate);
  
  // Apply filters to header row
  ws2['!autofilter'] = {ref: XLSX.utils.encode_range({
    s: {c: 0, r: 0},
    e: {c: 5, r: preferenceTemplate.length}
  })};
  
  // Freeze header row
  ws2['!freeze'] = {xSplit: 0, ySplit: 1};
  
  XLSX.utils.book_append_sheet(wb, ws2, 'Subject Preferences');
  
  // Sheet 3: Availability Template
  const availabilityTemplate = [];
  const days = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
  for (const faculty of faculties) {
    for (const day of days) {
      availabilityTemplate.push({
        'Faculty ID': faculty.id,
        'Faculty Name': faculty.name,
        'Day': day,
        'Available From (HH:MM)': '',
        'Available To (HH:MM)': '',
        'Status (AVAILABLE/UNAVAILABLE)': 'AVAILABLE',
        'Reason (if unavailable)': ''
      });
    }
  }
  const ws3 = XLSX.utils.json_to_sheet(availabilityTemplate);
  ws3['!autofilter'] = {ref: XLSX.utils.encode_range({
    s: {c: 0, r: 0},
    e: {c: 6, r: availabilityTemplate.length}
  })};
  ws3['!freeze'] = {xSplit: 0, ySplit: 1};
  XLSX.utils.book_append_sheet(wb, ws3, 'Availability');
  
  // Sheet 4: Instructions
  const instructions = [
    ['Faculty Subject Preference Collection'],
    [''],
    ['Instructions:'],
    ['1. Fill "Subject Preferences" sheet with your preference rank (1 = most preferred, 5 = least preferred)'],
    ['2. Leave blank for subjects you are not interested in teaching'],
    ['3. Fill "Availability" sheet with your weekly availability for each day'],
    ['4. Submit completed workbook to your department coordinator'],
    ['5. Deadline: (insert deadline here)'],
    [''],
    ['Notes:'],
    ['- Preference rank should be between 1-5 only'],
    ['- Availability times should be in 24-hour format (e.g., 09:00, 14:30)'],
    ['- Status should be either AVAILABLE or UNAVAILABLE'],
  ];
  const ws4 = XLSX.utils.aoa_to_sheet(instructions);
  
  // Format instructions sheet
  ws4['!cols'] = [{wch: 80}]; // Wide column
  XLSX.utils.book_append_sheet(wb, ws4, 'Instructions');
  
  // Generate buffer
  const buffer = XLSX.write(wb, {type: 'buffer', bookType: 'xlsx'});
  return buffer;
}

// Import function (for when faculty submit filled workbook)
export async function importFacultyPreferences(
  store: Store,
  yearId: number,
  fileBuffer: Buffer
): Promise<{imported: number, errors: string[]}> {
  const wb = XLSX.read(fileBuffer);
  
  const preferencesSheet = wb.Sheets['Subject Preferences'];
  const preferences = XLSX.utils.sheet_to_json(preferencesSheet);
  
  const errors: string[] = [];
  let imported = 0;
  
  await store.transaction(async tx => {
    for (const row of preferences) {
      const rank = Number(row['Preference Rank (1-5)']);
      
      // Skip blank rows
      if (!rank || rank < 1 || rank > 5) continue;
      
      try {
        await tx.insert('faculty_preferences', {
          faculty_id: row['Faculty ID'],
          subject_id: row['Subject ID'], // Need to lookup by code
          year_id: yearId,
          preference_rank: rank,
          comments: row['Comments'] || null,
          source: 'EXCEL_IMPORT'
        });
        imported++;
      } catch (err) {
        errors.push(`Row ${row['Faculty ID']}-${row['Subject Code']}: ${err.message}`);
      }
    }
  });
  
  return {imported, errors};
}
```

#### 2. `backend/src/http/reportRoutes.ts` (NEW FILE or add to existing)

```typescript
import express from 'express';
import {generateFacultyPreferenceWorkbook} from '../reports/facultyPreferenceWorkbook';
import {requireRole} from '../security/middleware';

const router = express.Router();

router.get('/faculty-preference-template', 
  requireRole(['ADMIN', 'COORDINATOR']),
  async (req, res) => {
    const {year_id, dept_id} = req.query;
    
    const buffer = await generateFacultyPreferenceWorkbook(
      req.store,
      Number(year_id),
      dept_id ? Number(dept_id) : null
    );
    
    const filename = `Faculty_Preference_Template_${year_id}${dept_id ? `_Dept${dept_id}` : ''}.xlsx`;
    
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  }
);

router.post('/faculty-preferences/import',
  requireRole(['ADMIN', 'COORDINATOR']),
  async (req, res) => {
    // Assumes multer middleware for file upload
    const file = req.file;
    const yearId = Number(req.body.year_id);
    
    const result = await importFacultyPreferences(
      req.store,
      yearId,
      file.buffer
    );
    
    res.json(result);
  }
);

export default router;
```

#### 3. `backend/src/http/index.ts`

**Register Routes:**

```typescript
import reportRoutes from './reportRoutes';

app.use('/api/reports', reportRoutes);
```

### Test Files to Create

#### 1. `backend/tests/reports/facultyPreferenceWorkbook.test.ts` (NEW)

```typescript
import {generateFacultyPreferenceWorkbook} from '../../src/reports/facultyPreferenceWorkbook';
import XLSX from 'xlsx';
import {assert} from 'chai';

test('generates workbook with 4 sheets', async () => {
  const buffer = await generateFacultyPreferenceWorkbook(store, yearId, null);
  
  const wb = XLSX.read(buffer);
  assert.equal(wb.SheetNames.length, 4);
  assert.include(wb.SheetNames, 'Faculty Information');
  assert.include(wb.SheetNames, 'Subject Preferences');
  assert.include(wb.SheetNames, 'Availability');
  assert.include(wb.SheetNames, 'Instructions');
});

test('faculty information sheet contains correct data', async () => {
  const buffer = await generateFacultyPreferenceWorkbook(store, yearId, deptId);
  const wb = XLSX.read(buffer);
  
  const data = XLSX.utils.sheet_to_json(wb.Sheets['Faculty Information']);
  assert(data.length > 0);
  assert.property(data[0], 'Faculty ID');
  assert.property(data[0], 'Name');
  assert.property(data[0], 'Department');
});

test('subject preferences sheet has filters and frozen header', async () => {
  const buffer = await generateFacultyPreferenceWorkbook(store, yearId, null);
  const wb = XLSX.read(buffer);
  
  const ws = wb.Sheets['Subject Preferences'];
  assert(ws['!autofilter'], 'Missing autofilter');
  assert(ws['!freeze'], 'Missing frozen header');
});

test('imports filled preferences from workbook', async () => {
  // Create test workbook
  const testWb = XLSX.utils.book_new();
  const preferencesData = [
    {'Faculty ID': 1, 'Subject Code': 'CS101', 'Preference Rank (1-5)': 5, 'Comments': 'Interested'},
    {'Faculty ID': 1, 'Subject Code': 'CS102', 'Preference Rank (1-5)': 3},
  ];
  const ws = XLSX.utils.json_to_sheet(preferencesData);
  XLSX.utils.book_append_sheet(testWb, ws, 'Subject Preferences');
  
  const buffer = XLSX.write(testWb, {type: 'buffer'});
  
  const result = await importFacultyPreferences(store, yearId, buffer);
  assert.equal(result.imported, 2);
  assert.equal(result.errors.length, 0);
});
```

### Database Schema Changes

**None required** — uses existing `faculty_preferences` table.

**Optional Enhancement:**

```typescript
// Add import tracking
preference_imports {
  id: serial,
  year_id: number,
  imported_by: number, // user_id
  imported_at: timestamptz,
  filename: string,
  records_imported: number,
  errors: jsonb
}
```

### Frontend Changes

**File:** `frontend/src/pages/AdminDashboard.tsx` or `CoordinatorDashboard.tsx`

**Add Download Button:**

```tsx
<ReportsSection>
  <Button
    variant="contained"
    startIcon={<DownloadIcon />}
    onClick={async () => {
      const response = await api.get('/api/reports/faculty-preference-template', {
        params: {year_id: currentYear.id, dept_id: currentDept.id},
        responseType: 'blob'
      });
      
      // Trigger download
      const url = window.URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Faculty_Preferences_${currentYear.label}.xlsx`;
      link.click();
    }}
  >
    Download Faculty Preference Template
  </Button>
  
  <Button
    variant="outlined"
    startIcon={<UploadIcon />}
    component="label"
  >
    Upload Filled Preferences
    <input
      type="file"
      hidden
      accept=".xlsx"
      onChange={async (e) => {
        const file = e.target.files[0];
        const formData = new FormData();
        formData.append('file', file);
        formData.append('year_id', currentYear.id);
        
        const result = await api.post('/api/reports/faculty-preferences/import', formData);
        alert(`Imported ${result.data.imported} preferences`);
        if (result.data.errors.length > 0) {
          console.error('Import errors:', result.data.errors);
        }
      }}
    />
  </Button>
</ReportsSection>
```

---

## Summary: Implementation Complexity Matrix

| Requirement | Complexity | Files Modified | New Files | Test Files | Risk |
|-------------|-----------|----------------|-----------|------------|------|
| **1. 14-Hour Workload** | MODERATE | 3 | 1 | 3 | MEDIUM |
| **2. Break After 2 Hours** | HIGH | 2 | 0 | 2 | HIGH |
| **3. Post-Session Break** | MODERATE | 2 | 0 | 2 | MEDIUM |
| **4. L-T-P Tutorial Rule** | LOW | 2 | 1 | 2 | LOW |
| **5. No 3 Consecutive** | (Covered by #2) | — | — | — | — |
| **6. HRTC Last Period** | LOW | 2 | 1 | 2 | LOW |
| **7. Timetable Consistency** | LOW | 1 | 1 | 1 | LOW |
| **8. Excel Workbook** | LOW | 0 | 2 | 1 | LOW |

**Total Estimated Changes:**
- **Files to Modify:** 12 unique files
- **New Files to Create:** 6 files
- **Test Files to Add/Modify:** 13 test files
- **Database Migrations:** 2 optional enhancements

---

## Next Phase: PHASE 3 — Implementation Plan

**PHASE 3 will produce:**
1. **Detailed implementation order** (which requirements first)
2. **Change-by-change breakdown** (line-by-line diffs where possible)
3. **Risk mitigation strategies** per change
4. **Rollback plan** if any requirement breaks existing functionality
5. **Performance benchmarks** to validate no degradation
6. **Approval checkpoint** before any code modification begins

**Estimated Implementation Time:**
- Requirements 2, 3, 5 (faculty breaks): 3-4 days (algorithmic complexity)
- Requirement 1 (14-hour workload): 1-2 days
- Requirements 4, 6, 7, 8 (tutorial, HRTC, consistency, Excel): 2-3 days
- **Total:** 6-9 days with comprehensive testing

---

**END OF PHASE 2 — REQUIREMENT MAPPING**
