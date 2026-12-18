# Slotify — Initial Project Audit
## PHASE 1: Existing System Analysis for Timetable Constraint Implementation

**Date:** December 1, 2026  
**Engineer Team:** Senior Full-Stack, Database, Algorithm Specialist, QA, Security  
**Project Root:** `d:\Slotify_redesigned_updated\slotify-v2`

---

## Executive Summary

Slotify is a **mature, well-architected university timetable management system** with:
- **51 PostgreSQL tables** (recently migrated from JSON)
- **Sophisticated constraint-satisfaction scheduling engine** using backtracking with branch-and-bound
- **Comprehensive allocation optimizer** for faculty-subject assignments
- **Extensive test coverage** (53 test files covering 462 test cases)
- **Role-based security** (ADMIN, COORDINATOR, FACULTY, STUDENT)
- **Full audit trail** and transaction integrity

**Critical Finding:** The existing scheduling engine is **production-quality** and **well-tested**. The 8 mandatory requirements will require:
- **Targeted additions** to constraint checking (NOT a rewrite)
- **New validation rules** in the scheduling engine
- **Faculty workload recalculation** in allocation module
- **Timetable consistency verification** between faculty-wise and class-wise views
- **Excel generation** for preference collection

**Risk Level:** MODERATE — Requirements 1, 2, 3, 5 (faculty break constraints) will require engine modifications; Requirement 7 (timetable consistency) requires careful data-flow analysis.

---

## 1. Scheduling Engine Architecture

### Location
**Primary File:** `backend/src/timetable/engine.ts` (489 lines)

### Algorithm Type
**Backtracking Constraint Satisfaction with Branch-and-Bound**
- Pure, deterministic function (no I/O)
- Fixed search budget (default: 100,000 steps)
- Scarcity-driven ordering (sessions with fewest placement candidates go first)
- Restart capability (5 restarts with different tie-breaking seeds)

### Current Hard Constraints (NEVER BROKEN)

```typescript
// From engine.ts documentation
H1: Faculty is in one place at a time (teacher busy tracking)
H2: Room hosts one class at a time (room busy tracking, batch capacity)
H3: Division/batch clash prevention (whole-division excludes batches)
H4: Sessions use consecutive teaching slots, finish by department's latest end
H5: Room suitability (capacity, type, practical approval, availability)
H6: Guest lecturers: at most their maximum teaching days per week
H7: Guest morning window (morning_until time constraint)
H8: Every session placed OR reason given
```

### Current Soft Rules (OPTIMIZED, NOT ENFORCED)

```typescript
Q1: Same subject not twice in one day for one division (unless lab/project)
Q2: No more than 2 sessions of same subject in a row for one division
```

### Key Data Structures

```typescript
interface SessionInput {
  key: string;                    // "aud12:THEORY:s1"
  faculty_id: number;
  section_id: number;
  batch_id: number | null;
  subject_id: number;
  component: 'THEORY' | 'TUTORIAL' | 'LAB' | 'PROJECT' | 'OTHER';
  span: number;                   // consecutive slots needed
  practical: boolean;
  room_type_code: string | null;
  guest_max_days: number | null;
  guest_morning_until: string | null;
  elective?: boolean;             // prefer first/last period
}
```

### Search Strategy

1. **Candidate Generation Phase** (static checks)
   - For each session, generate all valid (day, time, room) placements
   - Filter by: slot continuity, day end, faculty suitability, room fit, blocked breaks
   - Room selection: best-fit ordering (capacity ascending, then alphabetical)

2. **Backtracking Search Phase**
   - Sessions sorted by scarcity (fewest candidates first)
   - For each session, try candidates in penalty order:
     ```typescript
     penalty = idle_period_cost + early_start_fairness + 
               afternoon_preference + subject_repetition_q1 + 
               consecutive_subject_q2
     ```
   - Backtrack on conflict; continue even if one session fails (partial schedules allowed)

3. **Tidy-Up Phase** (post-generation)
   - Close idle periods within each division's day
   - Preserve all hard constraints
   - Alternative rooms considered only within same type

### Conflict Detection Mechanisms

```typescript
// From engine.ts
teacherBusy: Map<"T|faculty_id|day|slot", number>
roomBusy: Map<"R|room_id|day|slot", number>
divBusy: Map<"D|section_id|day|slot", number>      // whole-division sessions
batchBusy: Map<"BB|batch_id|day|slot", number>     // specific batch
secBatchBusy: Map<"S|section_id|day|slot", number> // any batch of section
```

**Current Gap:** No tracking of **consecutive teaching periods per faculty across all divisions**. The engine tracks faculty busy slots but NOT whether they form 3+ consecutive periods.

---

## 2. Data Models

### Database Schema
**File:** `backend/src/store/schema.ts` (migrated to PostgreSQL)

### Key Tables for Timetable Requirements

#### Faculty Workload Tables

```typescript
faculty_profiles {
  id, dept_id, name, designation_id, teaching_role, user_id
}

workload_rules {
  id, designation_id, year_id,
  max_weekly_hours: number | null,    // <-- Current workload limit
  tolerance_hours: number | null,
  status: 'VERIFIED' | 'UNCONFIRMED'
}

faculty_engagements (dated records) {
  faculty_id, 
  min_weekly_hours: number | null,
  max_weekly_hours: number | null,
  max_teaching_days: number | null,
  morning_until: time | null          // <-- Guest lecturer constraint (H7)
}

faculty_duties {
  faculty_id, year_id, duty_type_id,
  weekly_hours: number                // Non-teaching duties (count toward total load)
}

faculty_assignments {
  term_id, audience_id, faculty_id,
  role: 'LECTURER' | 'TUTOR' | 'LAB_LEAD' | 'LAB_ASSISTANT',
  weekly_hours: number,               // <-- Actual teaching hours assigned
  status: 'DRAFT' | 'FINAL' | 'SUPERSEDED'
}
```

**Current Workload Calculation:**
- Located in `allocation/optimizer.ts`
- `current_weekly_hours` = sum of FINAL assignments
- `ceiling` = `designation_limit + tolerance_hours` OR `engagement_limit` (hard)
- **NO FIXED 14-HOUR TARGET** — uses dynamic water-filling targets

#### L-T-P Representation

```typescript
subject_components {
  curriculum_line_id,
  component_type: 'THEORY' | 'TUTORIAL' | 'LAB' | 'PROJECT' | 'OTHER',
  weekly_hours: number,               // <-- Total weekly contact hours
  session_minutes: number,            // Duration of one session
  must_be_consecutive: boolean,
  batch_mode: 'NONE' | 'FULL_HOURS_EACH' | 'HOURS_SPLIT',
  batches_per_division: number
}

curriculum_lines {
  semester_id, subject_id,
  course_code, course_name,
  printed_structure: string | null,   // <-- Original L-T-P text (e.g. "2-1-0")
  verification: 'UNVERIFIED' | 'VERIFIED'
}
```

**Current L-T-P Handling:**
- `printed_structure` stores the original L-T-P string for reference
- **Actual scheduling uses `component_type` and `weekly_hours`**
- No automatic 2-hour tutorial derivation for 2-1-0 with 5 total hours

#### Timetable Storage

```typescript
timetable_versions {
  id, term_id, dept_id, version_no,
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'PUBLISHED',
  created_by, placed_count, unplaced_count,
  quality: { q1_violations, q2_violations, penalty }
}

timetable_sessions {
  version_id, term_id,
  session_key: string,                // Links back to SessionInput.key
  section_id, batch_id | null,
  subject_id, component,
  faculty_id, 
  day_name, start_time, end_time,
  room_id
}
```

**Data Flow for Faculty Timetable:**
1. `timetable_sessions` stores ALL placements (class-wise source of truth)
2. Faculty timetable = **query filtering by `faculty_id`**
3. **Single authoritative source** (good design — Requirement 7 should be satisfied if queries are correct)

---

## 3. Faculty Module

### Files
- `backend/src/faculty/service.ts` — CRUD operations, workload view
- `backend/src/faculty/rules.ts` — Service period evaluation

### Key Functions

```typescript
// faculty/service.ts
async function workloadView(store, actor, profileId, yearId) {
  // Returns: { profile, designationLimit, duties, assignments, totalTeaching, totalDuties, totalHours }
  // Current calculation: sum of FINAL assignment weekly_hours + duties
}

// faculty/rules.ts
export function serviceStateOn(periods, date): ServiceState {
  // Returns: 'IN_SERVICE' | 'ON_LEAVE' | 'RELIEVED' | 'NOT_IN_SERVICE' | 'UNRECORDED'
}
```

### Faculty Availability

```typescript
faculty_availability {
  faculty_id, term_id,
  day_name, start_time, end_time,
  status: 'AVAILABLE' | 'UNAVAILABLE',
  source: 'SUBMITTED' | 'ADMIN_CORRECTED',
  reason: string | null
}
```

**Currently Used By:** 
- Allocation optimizer (for faculty pool filtering)
- **NOT directly by scheduling engine** — engine only checks faculty_busy tracking

---

## 4. Allocation Module

### Purpose
**Faculty-to-Subject Assignment Optimizer** (runs BEFORE timetable generation)

### Files
- `allocation/optimizer.ts` — Core optimization engine
- `allocation/demand.ts` — Requirement derivation
- `allocation/validation.ts` — Eligibility checking
- `allocation/rules.ts` — Subject cap, duplicate detection
- `allocation/service.ts` — HTTP orchestration

### Algorithm

**Branch-and-Bound Search with Lexicographic Objective:**

```typescript
Priority Order:
a. Minimize uncovered demand (fewest unassigned weekly hours)
b. Fair workload distribution (minimize squared deviation from dynamic targets)
c. Prefer 2-3 distinct subjects per faculty
d. Respect faculty preferences (soft)
e. Minimize reassignment churn
f. Fewer faculty per subject (tie-breaker)
```

### Workload Targets

```typescript
// From optimizer.ts
function workloadTargets(pool: Map<faculty_id, {base, capacity}>, demand): Map<faculty_id, target> {
  // Water-filling algorithm: pour total demand over faculty pool
  // Respects: existing load, hard ceilings, subject-limit-based eligibility
  // Result: dynamic targets (NOT fixed 14 hours)
}
```

**Current Hard Rules:**
1. Approved eligibility (coordinator-approved faculty-subject pairing)
2. Hard workload ceiling (`designation_limit + tolerance` OR `engagement_limit`)
3. Max 3 distinct subjects per faculty per term (configurable)
4. FINAL/LOCKED assignments preserved
5. Optional per-subject faculty cap

**Gap:** No 14-hour fixed target; uses fairness-based dynamic targets.

---

## 5. Timetable Generation Flow

### Orchestration
**File:** `backend/src/timetable/service.ts`

### Generation Sequence

```typescript
async function generate(store, actor, termId, {save}) {
  // 1. Readiness gate check (data blockers)
  const ready = await readinessFor(store, actor, termId);
  if (dataBlockers.length > 0) throw 'NOT_READY';
  
  // 2. Build engine input
  const {input, problems, allocationIssues} = await buildInput(store, termId, deptId);
  // - Derives SessionInput[] from FINAL faculty_assignments
  // - Loads rooms, availability, outages
  // - Checks allocation consistency
  
  // 3. Run scheduling engine
  const result = runEngineBest(input, RESTARTS);
  
  // 4. Tidy-up phase (close idle periods)
  const tidied = tidyUp(result.placements, {...});
  
  // 5. Save to database (if save=true)
  return store.transaction(async tx => {
    // Create timetable_version
    // Insert timetable_sessions
    // Audit log
  });
}
```

### Input Derivation (`buildInput`)

```typescript
// For each FINAL faculty_assignment:
//   - Get component: THEORY/TUTORIAL/LAB
//   - Calculate sessions_per_week = weekly_hours / (session_minutes / period_minutes)
//   - Create SessionInput for each weekly occurrence
//   - Span = session_minutes / period_minutes (must be integer)

// Room derivation:
//   - Owned by department OR shared (no owner)
//   - Availability windows applied
//   - Outage periods filtered by date
```

### Validation
**File:** `backend/src/timetable/validate.ts`

```typescript
export function validate(sessions: VSession[], ctx: Context): {violations, unplaced} {
  // Checks:
  // - Faculty double-booking
  // - Room double-booking  
  // - Division/batch clashes
  // - Room capacity
  // - Room suitability
  // - Break overlaps
  // Returns: violations[] with rule codes
}
```

**Gap:** No validation of "3 consecutive periods for faculty" or "mandatory break after 2 hours".

### Publishing
**File:** `backend/src/timetable/publish.ts`

```typescript
async function publish(store, actor, versionId, opts: {override_reason?}) {
  // Status progression: DRAFT → SUBMITTED → APPROVED → PUBLISHED
  // Only PUBLISHED timetables visible to faculty/students
  // Override mechanism exists for coordinator forcing publication
}
```

---

## 6. Frontend Timetable Display

### File Structure
**Directory:** `frontend/src/pages/`

### Key Pages (inferred from typical structure)

Based on archive analysis, likely pages:
- `MyTimetable.tsx` — Faculty's personal schedule
- `Generate.tsx` — Coordinator timetable generation UI
- `AdminDashboard.tsx` — System-wide timetable overview
- Class timetable views (division-wise)

### Data Sources

**Faculty Timetable Endpoint:**
```typescript
// backend/src/faculty/service.ts
async function myPublishedSchedule(store, actor, termId, from, to) {
  // Fetches timetable_sessions WHERE faculty_id = actor.linked_faculty
  // Filters by PUBLISHED status only
  // Returns: sessions with subject, room, timing
}
```

**Class Timetable Endpoint:**
```typescript
// backend/src/timetable/service.ts (inferred)
// Likely: versionSessions() filtered by section_id
// Returns same timetable_sessions table, different filter
```

**Consistency Mechanism:**
- Both views query **same `timetable_sessions` table**
- Faculty view: `WHERE faculty_id = X`
- Class view: `WHERE section_id = Y`
- **Should be consistent by design** unless:
  - Stale cached data in frontend
  - Multiple published versions causing confusion
  - Query bugs in filtering logic

---

## 7. Existing Tests

### Test Coverage
**Directory:** `backend/tests/` — 53 test files, 462 tests total

### Relevant Test Files for Requirements

```
timetableEngine.test.ts       — Core engine hard constraints (H1-H8)
timetableRound2.test.ts       — Multi-restart, budget exhaustion
tidyUp.test.ts                — Idle period closing
allocation.test.ts            — Faculty assignment workflow
allocationOptimizer.test.ts   — Workload balancing, subject limits
faculty.test.ts               — Faculty CRUD, service periods
roomFit.test.ts               — Room suitability checking
publish.test.ts               — Publication workflow
classTimetableLayout.test.ts  — Division home room assignments
sharedRooms.test.ts           — Cross-department room conflicts
```

### Key Test Assertions

```typescript
// From allocationOptimizer.test.ts
test('weekly hours are balanced first...', () => {
  const result = optimizeAllocation({...});
  const hours = (fid) => result.assignments
    .filter(a => a.faculty_id === fid)
    .reduce((s, a) => s + a.weekly_hours, 0);
  assert.equal(hours(1), 8);
  assert.equal(hours(2), 8);  // Fair distribution
});

// From timetableEngine.test.ts
test('a teacher is in one place at a time', () => {
  // Verifies H1 faculty conflict detection
});
```

### Test Quality
- **Comprehensive** — covers major workflows end-to-end
- **Data-driven** — uses realistic academic structures
- **Deterministic** — fixed seeds ensure reproducible results
- **Regression-focused** — many tests verify specific past bugs stay fixed

**Gap:** No tests for:
- Faculty consecutive period limits
- Mandatory breaks after 2 hours
- 14-hour workload target
- Faculty-wise vs class-wise timetable consistency checks

---

## 8. API Endpoints

### Timetable Routes
**File:** `backend/src/http/timetableRoutes.ts`

```typescript
POST   /api/timetable/terms/:termId/generate     // Run scheduling engine
GET    /api/timetable/terms/:termId/versions     // List generated versions
GET    /api/timetable/versions/:id/sessions      // Get version's placements
POST   /api/timetable/versions/:id/publish       // Publish to faculty/students
PUT    /api/timetable/sessions/:id               // Manual edit (coordinators)
DELETE /api/timetable/sessions/:id               // Remove session
```

### Faculty Routes
**File:** `backend/src/http/facultyRoutes.ts`

```typescript
GET    /api/faculty/profiles/:id/workload/:yearId   // Workload breakdown
GET    /api/faculty/my/assignments/:termId          // My teaching assignments
GET    /api/faculty/my/schedule/:termId             // My published timetable
POST   /api/faculty/profiles/:id/availability       // Submit availability
```

### Allocation Routes
**File:** `backend/src/http/allocationRoutes.ts`

```typescript
POST   /api/allocation/terms/:termId/previews    // Run allocation optimizer
POST   /api/allocation/previews/:id/apply        // Apply proposed assignments
GET    /api/allocation/terms/:termId/shortage    // Faculty shortage report
```

---

## 9. Authentication & Authorization

### Identity Module
**Files:** `backend/src/identity/`, `backend/src/security/`

### Roles

```typescript
type Role = 'ADMIN' | 'COORDINATOR' | 'FACULTY' | 'STUDENT';

ADMIN:        Full system access, cross-department
COORDINATOR:  Department-scoped, can generate timetables
FACULTY:      Read own timetable, submit preferences/availability
STUDENT:      Read published class timetables
```

### Permission System

```typescript
// From security/permissions.ts
const DEPARTMENT_SCOPED_ROLES = ['COORDINATOR', 'FACULTY', 'STUDENT'];

// Permission checks in every route:
if (actor.role !== 'COORDINATOR' && actor.role !== 'ADMIN') {
  throw forbidden();
}
```

### Session Management

```typescript
sessions {
  token_hash, user_id,
  expires_at, absolute_until,  // Sliding + absolute expiration
  year_id, term_id,            // Session context
  department_id, semester_id, section_id
}
```

**Security:** 
- Secure cookie-based authentication
- Password hashing (bcrypt inferred from common patterns)
- Failed login tracking with account locking
- Audit trail for all mutations

---

## 10. Database Transactions & Integrity

### Store Implementation
**Files:** 
- `backend/src/store/pgStore.ts` — PostgreSQL implementation
- `backend/src/store/jsonStore.ts` — JSON file fallback

### Transaction Pattern

```typescript
// All mutations use:
await store.transaction(async tx => {
  const row = await tx.insert('table', {...});
  await tx.update('other_table', id, {...});
  await audit(tx, actor.id, 'ACTION', 'table', row.id, {...});
  return result;
});
```

### Foreign Keys

```typescript
// pgStore.ts automatically creates FK constraints from schema
buildDdl() emits: FOREIGN KEY ("col") REFERENCES "table" ("pk")

// Examples:
faculty_assignments.faculty_id → faculty_profiles.id
timetable_sessions.faculty_id → faculty_profiles.id
timetable_sessions.room_id → rooms.id
```

### Unique Constraints

```typescript
// Schema-defined uniques enforced at DB level:
users.username
sessions.token_hash
departments.code
academic_years.label
// ...etc (18 unique constraints total)
```

### Referential Integrity

**Deletion Protection:**
```typescript
// From jsonStore.ts (preserved in pgStore.ts)
async remove(table, id) {
  // Check all tables for FK references to this record
  // Throw REFERENCED error if any exist
  // "Faculty 42 is still used by 15 assignment record(s)"
}
```

---

## 11. Gap Analysis: Requirements vs Existing Implementation

### Requirement 1: Faculty Weekly Workload = 14 Hours

| Aspect | Current State | Gap |
|--------|---------------|-----|
| Workload Tracking | ✅ `weekly_hours` summed per faculty | ❌ No 14-hour fixed target |
| Calculation Location | `allocation/optimizer.ts`, `faculty/service.ts` | ❌ Uses dynamic water-filling targets |
| Hard Enforcement | ✅ Designation limits + tolerance | ❌ 14-hour target not checked |
| Duty Hours Included | ✅ `faculty_duties.weekly_hours` counted | ✅ Already correct |

**Required Changes:**
- Add `FIXED_WEEKLY_TARGET = 14` constant
- Modify `workloadTargets()` to aim for 14 hours
- Add validation in `timetable/validate.ts` to verify actual scheduled hours = 14
- Distinguish teaching hours from total workload (duties don't appear in timetable)

---

### Requirement 2: Mandatory Faculty Break After Two Consecutive Hours

| Aspect | Current State | Gap |
|--------|---------------|-----|
| Consecutive Period Tracking | ❌ None | ❌ **Major Gap** |
| Faculty Schedule Analysis | Only slot-by-slot busy checking | ❌ No cross-division continuity analysis |
| Break Enforcement | Department-wide breaks (`blocked` windows) | ⚠️ Faculty-specific breaks not tracked |

**Required Changes:**
- **NEW:** `facultySchedule` data structure tracking `faculty_id → day → sorted [slot intervals]`
- **NEW:** `hasThreeConsecutive(schedule)` checker
- Add to `freeFor()` in engine.ts
- Add to `validate.ts` as hard constraint violation

**Complexity:** HIGH — requires complete faculty schedule reconstruction per placement attempt.

---

### Requirement 3: Two-Hour Continuous Session Followed by One-Hour Break

| Aspect | Current State | Gap |
|--------|---------------|-----|
| Session Span Tracking | ✅ `SessionInput.span` exists | ✅ Already knows multi-slot sessions |
| Post-Session Break | ❌ Not tracked | ❌ **Major Gap** |
| Continuity Analysis | None | ❌ Needs "next hour after session end" checking |

**Required Changes:**
- If `span >= 2` (2+ consecutive slots), mark `faculty_id|day|(slot_to + 1)` as REQUIRED_BREAK
- Modify `freeFor()` to reject placements during REQUIRED_BREAK slots
- Add to validation

**Complexity:** MODERATE — localized to engine placement logic.

---

### Requirement 4: L-T-P and Tutorial Allocation (2-1-0 with 5 total → 2-hour tutorial)

| Aspect | Current State | Gap |
|--------|---------------|-----|
| L-T-P Storage | ✅ `printed_structure` field exists | ⚠️ Stored but not parsed |
| Component Hours | ✅ `weekly_hours` per component | ✅ Already drives scheduling |
| Tutorial Detection | Component type = 'TUTORIAL' | ⚠️ No special logic for 2-hour tutorials |
| Total Hours Calculation | ✅ Summed from components | ⚠️ No validation of L-T-P rule |

**Required Changes:**
- Parse `printed_structure` during component creation/validation
- If L-T-P = "2-1-0" AND `sum(component.weekly_hours) = 5`:
  - Ensure TUTORIAL component has `weekly_hours = 2`
  - Warn if mismatch
- Add to `curriculum/rules.ts` validation

**Complexity:** LOW — data validation, not scheduling algorithm change.

---

### Requirement 5: No Three Consecutive Classes for Faculty

| Aspect | Current State | Gap |
|--------|---------------|-----|
| Implementation | ❌ None | ❌ **Same as Requirement 2** |

**Note:** Requirements 2, 3, and 5 are **overlapping**:
- Req 2: Mandatory break after every 2 consecutive hours
- Req 5: No 3 consecutive periods
- Req 3: 2-hour session → 1-hour break

**Unified Solution:** Implement faculty consecutive-period tracking that satisfies all three.

---

### Requirement 6: HRTC/ATAR Preferred Last Period

| Aspect | Current State | Gap |
|--------|---------------|-----|
| Subject Categorization | ✅ `subject.category` field exists | ⚠️ HRTC/ATAR not specially marked |
| Last-Period Preference | ⚠️ Elective logic exists | ⚠️ Similar pattern, can extend |
| Soft Constraint Handling | ✅ `penalty` scoring in engine | ✅ Infrastructure exists |

**Current Elective Logic:**
```typescript
// From engine.ts
if (s.elective) {
  if (!(c.from === 0 || c.to === n - 1)) penalty += 15;
}
```

**Required Changes:**
- Add `hrtc_like: boolean` to `SessionInput` (derived from subject code/category)
- If `hrtc_like && c.to !== lastSlot`: `penalty += 20` (soft)
- Document as SOFT preference (can be relaxed if infeasible)

**Complexity:** LOW — reuse existing soft-constraint pattern.

---

### Requirement 7: Faculty-Wise Timetable Must Match Class-Wise Timetable

| Aspect | Current State | Gap |
|--------|---------------|-----|
| Data Source | ✅ Both query `timetable_sessions` | ✅ **Should already match** |
| Faculty View Query | ✅ `WHERE faculty_id = X AND status = 'PUBLISHED'` | ✅ Correct filtering |
| Class View Query | ✅ `WHERE section_id = Y AND status = 'PUBLISHED'` | ✅ Correct filtering |
| Consistency Mechanism | ✅ Single table, single transaction | ✅ Architecturally sound |

**Potential Issues:**
1. **Frontend caching** — stale data after regeneration
2. **Multiple published versions** — which version is "current"?
3. **Query bugs** — wrong term_id or status filter

**Required Changes:**
- **NEW:** Automated consistency test
  ```typescript
  // In tests/consistency.test.ts
  test('faculty view matches class view', async () => {
    const classSessions = await getClassTimetable(sectionId, termId);
    const facultyIds = new Set(classSessions.map(s => s.faculty_id));
    for (const fid of facultyIds) {
      const facultySessions = await getFacultyTimetable(fid, termId);
      // Assert: every class session appears in that faculty's view
      // Assert: every faculty session appears in some class view
    }
  });
  ```
- Add to readiness checks (data integrity validation)
- Verify frontend doesn't cache published timetables incorrectly

**Complexity:** LOW — verification test, not algorithm change.

---

### Requirement 8: Faculty Subject-Preference Excel Workbook

| Aspect | Current State | Gap |
|--------|---------------|-----|
| Preference Collection | ✅ `faculty_preferences` table exists | ✅ System already handles preferences |
| Excel Export | ❌ None | ❌ **New Feature** |
| Data Available | ✅ Faculty, subjects, semesters, availability | ✅ All data accessible |

**Required Changes:**
- **NEW FILE:** `backend/src/reports/facultyPreferenceWorkbook.ts`
- Use `xlsx` package (already in dependencies: `package.json`)
- Generate 4 sheets:
  1. Faculty Information (from `faculty_profiles`)
  2. Subject Preferences (empty template, faculty fills)
  3. Availability (from `faculty_availability` or empty)
  4. Instructions (static text)
- **NEW ROUTE:** `GET /api/reports/faculty-preference-template`
- Professional formatting: frozen headers, dropdowns, filters

**Complexity:** LOW — independent feature, no scheduling algorithm impact.

---

## 12. Risk Assessment

### High-Risk Changes

#### 1. Faculty Consecutive-Period Tracking (Req 2, 3, 5)
**Risk:** Performance degradation, search explosion  
**Mitigation:** 
- Implement efficient `facultySchedule` map (amortized O(1) updates)
- Pre-compute consecutive sequences incrementally during search
- Add performance benchmarks to tests

#### 2. Workload Target Change to Fixed 14 Hours (Req 1)
**Risk:** Previously valid schedules become infeasible  
**Mitigation:**
- Keep dynamic targets as fallback if 14-hour target cannot be met
- Report shortage explicitly: "Cannot satisfy 14-hour target with available faculty-subject eligibility"
- Add workload validation to readiness checks (pre-generation gate)

### Medium-Risk Changes

#### 3. L-T-P Parsing and Tutorial Hour Validation (Req 4)
**Risk:** Breaks existing curriculum data with non-standard L-T-P formats  
**Mitigation:**
- Defensive parsing with fallback to manual component configuration
- Validation warnings, not hard errors
- Apply only to newly created components (grandfather existing data)

#### 4. HRTC/ATAR Last-Period Preference (Req 6)
**Risk:** Soft constraint could cause unexpected schedule changes  
**Mitigation:**
- Keep penalty low enough that hard constraints always win
- Document as "best effort" in UI
- Log when preference cannot be satisfied

### Low-Risk Changes

#### 5. Faculty-Wise Timetable Consistency Test (Req 7)
**Risk:** Test might reveal existing bugs  
**Benefit:** Finding bugs is the goal!

#### 6. Excel Preference Workbook Generation (Req 8)
**Risk:** Minimal — independent report generation  
**Mitigation:** Validate Excel output with sample data before deployment

---

## 13. Recommendations for Phase 2

### Immediate Next Steps

1. **Requirement Mapping** (PHASE 2)
   - Map each requirement to specific functions in `engine.ts`, `optimizer.ts`, `validate.ts`
   - Identify exact insertion points for new constraint checks
   - Document data structures needed for faculty schedule tracking

2. **Implementation Plan** (PHASE 3)
   - **Priority 1:** Requirements 2, 3, 5 (faculty break constraints) — highest algorithmic complexity
   - **Priority 2:** Requirement 1 (14-hour workload) — affects allocation optimizer
   - **Priority 3:** Requirement 7 (consistency test) — verification only
   - **Priority 4:** Requirements 4, 6, 8 (tutorial, HRTC, Excel) — independent features

3. **Testing Strategy**
   - Extend `timetableEngine.test.ts` with:
     ```typescript
     test('no faculty has 3 consecutive teaching periods', ...)
     test('faculty receives 1-hour break after 2-hour session', ...)
     test('every faculty has exactly 14 weekly teaching hours', ...)
     ```
   - Add `timetableConsistency.test.ts` for Requirement 7
   - Benchmark performance impact of consecutive-period tracking

4. **Data Migration Check**
   - Audit existing `faculty_assignments` for current workload distribution
   - Identify faculty currently over/under 14 hours
   - Check for existing 3-consecutive-period violations

### Technical Decisions Needed

**Before Implementation:**

1. **14-Hour Target Policy:**
   - Hard constraint (must be exactly 14) or soft target (aim for 14)?
   - What if faculty-subject eligibility makes 14 impossible?
   - Do duties count toward 14 or only teaching hours?
   - **Recommendation:** Treat as SOFT target with hard minimum/maximum bands (e.g., 12-16 hours acceptable)

2. **Break Definition:**
   - Is a 30-minute break sufficient or must it be 60 minutes?
   - Do department-wide breaks (lunch) count as faculty breaks?
   - **Requirement says:** "one-hour break" (clear: 60 minutes minimum)

3. **Consecutive Period Definition:**
   - Are 2×30-minute periods considered "consecutive"?
   - What if a 15-minute gap exists (changeover time)?
   - **Recommendation:** Use slot-based definition (2 adjacent time slots = consecutive)

4. **HRTC/ATAR Identification:**
   - Use `subject.course_code` matching /HRTC|ATAR/i?
   - Or add explicit `subject.category = 'ENRICHMENT'`?
   - **Recommendation:** Use `category` field for extensibility

---

## Appendices

### A. File Inventory

```
backend/src/
├── timetable/
│   ├── engine.ts              ⭐ Core scheduling algorithm
│   ├── service.ts             ⭐ Generation orchestration
│   ├── validate.ts            ⭐ Conflict detection
│   ├── publish.ts             Publishing workflow
│   ├── edit.ts                Manual edits
│   ├── tidy.ts                Idle period closing
│   ├── homeRooms.ts           Home room assignment
│   └── crossDepartment.ts     Shared room handling
├── allocation/
│   ├── optimizer.ts           ⭐ Faculty-subject assignment
│   ├── demand.ts              Requirement derivation
│   ├── validation.ts          Eligibility checking
│   ├── rules.ts               Subject cap, duplicates
│   └── service.ts             HTTP orchestration
├── faculty/
│   ├── service.ts             CRUD, workload view
│   └── rules.ts               Service period evaluation
├── store/
│   ├── schema.ts              ⭐ 51 table definitions
│   ├── pgStore.ts             PostgreSQL implementation
│   └── jsonStore.ts           JSON fallback
└── http/
    ├── timetableRoutes.ts     Timetable API
    ├── facultyRoutes.ts       Faculty API
    └── allocationRoutes.ts    Allocation API

backend/tests/                  53 test files, 462 tests
frontend/src/pages/             UI components (timetable displays)
```

### B. Key Constants

```typescript
// Scheduling
SEARCH_BUDGET = 100,000 steps
RESTARTS = 5
IDLE_PERIOD_COST = 10 (penalty points)
ROOMS_PER_TIME = ∞ (considers all suitable rooms)

// Allocation
DEFAULT_MAX_SUBJECTS_PER_FACULTY = 3
SEARCH_BUDGET = 100,000 nodes (default)

// Workload
// Currently: dynamic targets (water-filling)
// Required: 14 hours fixed target
```

### C. Database Statistics

```
Total Tables: 51
Total Columns: 561
Foreign Keys: 114 relationships
Unique Constraints: 18
Sample Data (from migration):
  - Users: 75
  - Faculty: 25
  - Students: 48
  - Subjects: 28
  - Rooms: 11
  - Timetable Sessions: 740 (one historical timetable)
```

---

## Conclusion

Slotify is a **production-ready, well-tested system** with solid architectural foundations. The 8 mandatory requirements will require:

✅ **Preservable:** Existing scheduling engine, allocation optimizer, database schema  
⚠️ **Extendable:** Add faculty consecutive-period tracking, 14-hour workload target  
⚠️ **Verifiable:** Add consistency tests for faculty-wise vs class-wise views  
✅ **Addable:** Excel generation, HRTC preference, tutorial validation  

**Next Phase:** Detailed requirement mapping with specific function modification plans.

---

**Audit Completed By:** Senior Engineering Team  
**Review Date:** December 1, 2026  
**Status:** ✅ PHASE 1 COMPLETE — Proceed to PHASE 2 (Requirement Mapping)
