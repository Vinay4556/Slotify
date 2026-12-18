# Requirement Mapping - Final Correction Summary
## Review Response and Technical Decisions

**Date:** December 1, 2026  
**Status:** FINAL - Ready for Phase 3 approval  
**Revision:** 2 (Final adjustments applied)

---

## Final Decisions (APPROVED)

### 1. FACULTY WORKLOAD: Exactly 14 Teaching Hours

**REQUIREMENT:** Every faculty must teach exactly 14 hours per week.

**HARD CONSTRAINT:**
- NOT 12-16 hours
- NOT "approximately 14 hours"
- **EXACTLY 14.0 hours** per faculty

**Implementation:**
- Modified `workloadTargets()` in `allocation/optimizer.ts` to assign exactly 14h per faculty
- If infeasible, report which faculty cannot reach 14h and reason
- NO silent acceptance of 13h, 15h, or any value other than 14h
- Post-generation validation rejects timetables where any faculty ≠ 14h

**Code Changes:**
```typescript
// allocation/optimizer.ts - line 213
function workloadTargets(pool, demand): Map<number, number> {
  const REQUIRED_HOURS = 14;
  const infeasible: Array<{faculty_id: number, actual: number, reason: string}> = [];
  
  for (const [fid, {base, capacity}] of pool) {
    const available = capacity - base;
    if (available < REQUIRED_HOURS) {
      infeasible.push({
        faculty_id: fid,
        actual: base + available,
        reason: `Capacity limit: can only assign ${available}h (need ${REQUIRED_HOURS}h)`
      });
    }
  }
  
  if (infeasible.length > 0) {
    throw new HttpError(422, 'WORKLOAD_REQUIREMENT_NOT_MET', {
      message: `${infeasible.length} faculty cannot meet 14-hour requirement`,
      faculty_issues: infeasible
    });
  }
  
  // All faculty assigned exactly 14 hours
  return new Map(
    [...pool.keys()].map(fid => [fid, pool.get(fid).base + REQUIRED_HOURS])
  );
}
```

**Validation:**
```typescript
// timetable/validate.ts - add to validate()
const facultyHours = new Map<number, number>();
for (const session of sessions) {
  const hours = (toMinutes(session.end_time) - toMinutes(session.start_time)) / 60;
  facultyHours.set(session.faculty_id, (facultyHours.get(session.faculty_id) || 0) + hours);
}

for (const [fid, hours] of facultyHours) {
  if (Math.abs(hours - 14) > 0.01) { // 0.01h = rounding tolerance only
    violations.push({
      rule: 'REQUIRED_WORKLOAD',
      severity: 'ERROR',
      faculty_id: fid,
      actual_hours: hours,
      required_hours: 14,
      message: `Faculty ${fid}: ${hours}h assigned (required: exactly 14h)`
    });
  }
}
```

---

### 2. FACULTY BREAK CONSTRAINTS: Two Rules Enforced Simultaneously

**REQUIREMENT:** Implement BOTH constraints together:

1. **Maximum two consecutive teaching periods** (regardless of duration)
2. **Minimum 60 minutes genuine free time** after two consecutive periods or 2-hour session

**CRITICAL:** The 120-minute rule alone is NOT sufficient.

**Example Scenarios:**

| Department | Period Length | Faculty Schedule | Allowed? | Reason |
|------------|---------------|------------------|----------|---------|
| Dept A | 50 min | Period 1, 2, 3 (consecutive) | ❌ NO | Violates "max 2 periods" rule (even though 150min < 180min) |
| Dept B | 60 min | Period 1, 2 (consecutive) | ✅ YES | Exactly 2 periods |
| Dept B | 60 min | Period 1, 2, then 3 (no break) | ❌ NO | No 60-min break after 2 periods |
| Dept B | 60 min | Period 1, 2, [60min gap], Period 4, 5 | ✅ YES | 60-min break provided |
| Dept C | 75 min | Period 1, 2 (150min total) | ✅ YES | 2 periods (break required after) |
| Dept C | 75 min | Period 1, 2, [30min gap], Period 4 | ❌ NO | Only 30-min break (need 60min) |

**Implementation:**

```typescript
// engine.ts - Dual constraint checker

interface FacultyScheduleState {
  // Track BOTH period counts AND time intervals
  periodsBySlot: Map<faculty_id, Map<day, Set<slot_index>>>;
  timeIntervals: Map<faculty_id, Map<day, Array<{start_min: number, end_min: number}>>>;
}

function validateFacultyBreakConstraints(
  state: FacultyScheduleState,
  faculty_id: number,
  day: string,
  newSlots: number[], // slot indices being added
  newStartMin: number,
  newEndMin: number,
  slotTimings: Map<slot_index, {start_min: number, end_min: number}>,
  departmentBreaks: Array<{start_min: number, end_min: number}>
): {valid: boolean, reason?: string} {
  
  // ========== CONSTRAINT 1: Maximum two consecutive periods ==========
  const currentSlots = state.periodsBySlot.get(faculty_id)?.get(day) || new Set();
  const allSlots = new Set([...currentSlots, ...newSlots]);
  const sortedSlots = Array.from(allSlots).sort((a, b) => a - b);
  
  let consecutiveCount = 1;
  for (let i = 1; i < sortedSlots.length; i++) {
    if (sortedSlots[i] === sortedSlots[i-1] + 1) {
      consecutiveCount++;
      if (consecutiveCount > 2) {
        return {
          valid: false,
          reason: `Would create ${consecutiveCount} consecutive teaching periods (maximum: 2)`
        };
      }
    } else {
      consecutiveCount = 1; // Gap resets count
    }
  }
  
  // ========== CONSTRAINT 2: 60-minute break after 2 periods or 2-hour session ==========
  const currentIntervals = state.timeIntervals.get(faculty_id)?.get(day) || [];
  const allIntervals = [...currentIntervals, {start_min: newStartMin, end_min: newEndMin}];
  const merged = mergeTimeIntervals(allIntervals);
  
  for (let i = 0; i < merged.length; i++) {
    const interval = merged[i];
    const durationMin = interval.end_min - interval.start_min;
    
    // Count how many periods fall within this interval
    const periodsInInterval = sortedSlots.filter(slotIdx => {
      const timing = slotTimings.get(slotIdx);
      return timing && timing.start_min >= interval.start_min && timing.end_min <= interval.end_min;
    }).length;
    
    const requiresBreak = periodsInInterval >= 2 || durationMin >= 120;
    
    if (requiresBreak && i + 1 < merged.length) {
      const nextInterval = merged[i + 1];
      const gapMin = nextInterval.start_min - interval.end_min;
      
      if (gapMin < 60) {
        return {
          valid: false,
          reason: `Only ${gapMin} minutes break after ${periodsInInterval} consecutive periods ` +
                  `(${durationMin} minutes teaching). Required: 60 minutes genuine free time.`
        };
      }
    }
  }
  
  return {valid: true};
}

function mergeTimeIntervals(intervals: Array<{start_min: number, end_min: number}>): Array<{start_min: number, end_min: number}> {
  if (intervals.length === 0) return [];
  
  const sorted = [...intervals].sort((a, b) => a.start_min - b.start_min);
  const merged: Array<{start_min: number, end_min: number}> = [{...sorted[0]}];
  
  for (let i = 1; i < sorted.length; i++) {
    const current = merged[merged.length - 1];
    const next = sorted[i];
    
    if (next.start_min <= current.end_min) {
      // Overlapping or adjacent - merge
      current.end_min = Math.max(current.end_min, next.end_min);
    } else {
      // Separate interval
      merged.push({...next});
    }
  }
  
  return merged;
}
```

**Key Points:**
- **BOTH constraints enforced** (not just time-based)
- Works across departments, divisions, theory/tutorial/lab
- Handles variable period lengths (50min, 60min, 75min)
- Department breaks (lunch, morning break) count as genuine free time
- Applied uniformly to all faculty scheduling

---

### 3. L-T-P TUTORIAL: Implementation BLOCKED

**STATUS:** ⏸️ BLOCKED - Awaiting institutional clarification

**REQUIREMENT:** "2-1-0" with 5 total contact hours → 2-hour tutorial

**PROBLEM:** 
- "2-1-0" means L=2, T=1, P=0
- Total hours = 5
- Lecture=2h, Tutorial=?, Practical=0h
- **Missing hours:** 5 - 2 (lecture) - 0 (practical) = 3 hours remaining
- If T=1 means "1 hour tutorial," then 3-1=2 hours are unaccounted
- If T=1 means "tutorial exists," then all 3 hours go to tutorial

**INSTITUTIONAL CLARIFICATION NEEDED:**

**Question:** What is the correct interpretation of L-T-P "2-1-0" with 5 total weekly contact hours?

- **Option A:** L=2h, T=1h, P=0h, plus 2 hours of [what component?]
- **Option B:** L=2h, T=3h, P=0h (T=1 means "tutorial exists," absorbs remaining hours)
- **Option C:** "2-1-0" is a category label, not a breakdown; actual hours come from components table

**CURRENT SYSTEM (Verified):**
- `printed_structure` field in `curriculum_lines` table is "reference only"
- Schema comment: "Never converted into hours"
- Components created manually or via import

**IMPLEMENTATION (Once clarified):**

```typescript
// curriculum/validation.ts
function validateLTPConsistency(printed_structure, components): ValidationResult {
  const ltp = parseLTP(printed_structure); // "2-1-0" -> {L:2, T:1, P:0}
  if (!ltp) return {valid: true, warnings: []};
  
  const totalHours = components.reduce((s, c) => s + c.weekly_hours, 0);
  
  // ⏸️ BLOCKED: Need institutional clarification on interpretation
  // Once clarified, add validation logic here
  
  // General validation: component types should match L-T-P presence
  const warnings: string[] = [];
  
  if (ltp.L > 0 && !components.find(c => c.component_type === 'THEORY')) {
    warnings.push(`L-T-P has L=${ltp.L} but no THEORY component exists`);
  }
  
  if (ltp.T > 0 && !components.find(c => c.component_type === 'TUTORIAL')) {
    warnings.push(`L-T-P has T=${ltp.T} but no TUTORIAL component exists`);
  }
  
  if (ltp.P > 0 && !components.find(c => c.component_type === 'LAB' || c.component_type === 'PROJECT')) {
    warnings.push(`L-T-P has P=${ltp.P} but no LAB/PROJECT component exists`);
  }
  
  return {valid: warnings.length === 0, warnings};
}
```

**NO auto-generation of components** — this contradicts existing design.

**NO invented components** — validation warns only, does not create.

---

### 4. FACULTY TIMETABLE CONSISTENCY: Architecture Verified

**REQUIREMENT:** Faculty-wise timetable must match class-wise timetable.

**VERIFICATION:** ✅ Existing architecture already correct

**Current System:**
- **Single source of truth:** `timetable_sessions` table
- **Faculty view:** `SELECT * FROM timetable_sessions WHERE faculty_id = ? AND version_id IN (SELECT id FROM timetable_versions WHERE status='PUBLISHED' AND term_id=? AND dept_id=?)`
- **Class view:** `SELECT * FROM timetable_sessions WHERE section_id = ? AND version_id IN (...same query...)`

**Both views query same table → Architecturally guaranteed consistent**

**Implementation:** Add validation checks only

```typescript
// timetable/service.ts - add to readinessFor()

// Check for multiple published versions (should be max 1 per term/dept)
const publishedVersions = await store.select('timetable_versions', {
  term_id: termId,
  dept_id: departmentId,
  status: 'PUBLISHED'
});

if (publishedVersions.length > 1) {
  dataBlockers.push(
    `Multiple published timetables exist. Unpublish older versions before generating new one.`
  );
}

// Check for orphaned sessions
for (const version of publishedVersions) {
  const sessions = await store.select('timetable_sessions', {version_id: version.id});
  
  for (const session of sessions) {
    const faculty = await store.get('faculty_profiles', session.faculty_id);
    if (!faculty || !faculty.is_active) {
      dataBlockers.push(`Session ${session.id} references inactive/missing faculty ${session.faculty_id}`);
    }
    
    const section = await store.get('sections', session.section_id);
    if (!section) {
      dataBlockers.push(`Session ${session.id} references deleted section ${session.section_id}`);
    }
  }
}
```

**Test:** Add consistency verification test

```typescript
// tests/timetableConsistency.test.ts (NEW FILE)
test('faculty view matches class view', async () => {
  const publishedVersion = await setupPublishedTimetable(store);
  
  // All class sessions
  const classSessions = await store.select('timetable_sessions', {
    version_id: publishedVersion.id
  });
  
  // Group by faculty
  const byFaculty = new Map<number, any[]>();
  for (const session of classSessions) {
    if (!byFaculty.has(session.faculty_id)) {
      byFaculty.set(session.faculty_id, []);
    }
    byFaculty.get(session.faculty_id).push(session);
  }
  
  // Verify each faculty view
  for (const [facultyId, expectedSessions] of byFaculty) {
    const facultySessions = await store.select('timetable_sessions', {
      version_id: publishedVersion.id,
      faculty_id: facultyId
    });
    
    assert.equal(facultySessions.length, expectedSessions.length);
    
    const facultyIds = new Set(facultySessions.map(s => s.id));
    const expectedIds = new Set(expectedSessions.map(s => s.id));
    assert.deepEqual(facultyIds, expectedIds);
  }
});
```

**NO new tables, NO new API endpoints, NO structural changes**

---

### 5. EXCEL WORKBOOK: Reusable Faculty Preference Template

**REQUIREMENT:** Generate Excel workbook for faculty subject preferences.

**APPROVED:** Proceed with implementation

**Implementation:**

```typescript
// reports/facultyPreferenceWorkbook.ts (NEW FILE)
import XLSX from 'xlsx';

export async function generateFacultyPreferenceWorkbook(
  store: Store,
  yearId: number,
  deptId: number | null
): Promise<Buffer> {
  const faculties = await store.select('faculty_profiles', 
    deptId ? {dept_id: deptId} : {}
  );
  const subjects = await store.select('subjects', {year_id: yearId});
  
  const wb = XLSX.utils.book_new();
  
  // Sheet 1: Faculty Information (NO unnecessary personal data)
  const facultyData = faculties.map(f => ({
    'Faculty ID': f.id,
    'Name': f.name,
    'Department': getDepartmentName(f.dept_id),
    'Designation': getDesignationName(f.designation_id)
    // NO: email, phone, address (unnecessary for preference collection)
  }));
  const ws1 = XLSX.utils.json_to_sheet(facultyData);
  XLSX.utils.book_append_sheet(wb, ws1, 'Faculty Information');
  
  // Sheet 2: Subject Preference Template (empty for faculty to fill)
  const preferenceTemplate = [];
  for (const faculty of faculties) {
    for (const subject of subjects) {
      preferenceTemplate.push({
        'Faculty ID': faculty.id,
        'Faculty Name': faculty.name,
        'Subject Code': subject.course_code,
        'Subject Name': subject.course_name,
        'Preference Rank (1-5)': '', // Faculty fills this
        'Comments': ''
      });
    }
  }
  const ws2 = XLSX.utils.json_to_sheet(preferenceTemplate);
  
  // Data validation for preference rank column
  ws2['!dataValidation'] = [{
    sqref: 'E2:E' + (preferenceTemplate.length + 1),
    type: 'list',
    formula1: '"1,2,3,4,5"'
  }];
  
  ws2['!autofilter'] = {ref: 'A1:F' + (preferenceTemplate.length + 1)};
  ws2['!freeze'] = {xSplit: 0, ySplit: 1};
  
  XLSX.utils.book_append_sheet(wb, ws2, 'Subject Preferences');
  
  // Sheet 3: Availability Template
  const days = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
  const availabilityTemplate = [];
  for (const faculty of faculties) {
    for (const day of days) {
      availabilityTemplate.push({
        'Faculty ID': faculty.id,
        'Faculty Name': faculty.name,
        'Day': day,
        'Available From (HH:MM)': '',
        'Available To (HH:MM)': '',
        'Status': 'AVAILABLE',
        'Reason': ''
      });
    }
  }
  const ws3 = XLSX.utils.json_to_sheet(availabilityTemplate);
  ws3['!autofilter'] = {ref: 'A1:G' + (availabilityTemplate.length + 1)};
  ws3['!freeze'] = {xSplit: 0, ySplit: 1};
  XLSX.utils.book_append_sheet(wb, ws3, 'Availability');
  
  // Sheet 4: Instructions
  const instructions = [
    ['Faculty Subject Preference Collection'],
    [''],
    ['Instructions:'],
    ['1. Fill "Subject Preferences" sheet: Rank 1-5 (1=most preferred, 5=least preferred)'],
    ['2. Leave blank for subjects you are not willing to teach'],
    ['3. Fill "Availability" sheet with your weekly schedule'],
    ['4. Submit completed workbook to department coordinator'],
    [''],
    ['Notes:'],
    ['- Preference rank must be 1, 2, 3, 4, or 5'],
    ['- Availability times in 24-hour format (e.g., 09:00, 14:30)'],
    ['- Status: AVAILABLE or UNAVAILABLE']
  ];
  const ws4 = XLSX.utils.aoa_to_sheet(instructions);
  ws4['!cols'] = [{wch: 80}];
  XLSX.utils.book_append_sheet(wb, ws4, 'Instructions');
  
  return XLSX.write(wb, {type: 'buffer', bookType: 'xlsx'});
}
```

**Key Points:**
- Uses existing academic data (faculty, subjects from database)
- NO unnecessary personal information (email, phone, address not included)
- Includes data validation dropdowns
- Professional formatting (filters, frozen headers)
- Reusable template (not term-specific)

---

### 6. HRTC/ATAR: Configurable Soft Preference

**REQUIREMENT:** HRTC/ATAR subjects prefer last period.

**APPROVED:** Soft preference, configurable identification

**Implementation:**

```typescript
// timetable/service.ts - buildInput()
function isHRTCOrATAR(subject: Subject): boolean {
  // Check explicit category
  if (subject.category === 'HRTC' || subject.category === 'ATAR') {
    return true;
  }
  
  // Check subject code patterns (configurable)
  const code = (subject.course_code || '').toUpperCase();
  if (code.startsWith('HS') || code.startsWith('AT')) {
    return true;
  }
  
  // Check subject name
  const name = (subject.course_name || '').toUpperCase();
  if (name.includes('HUMAN RIGHTS') || name.includes('TECHNICAL COMMUNICATIONS') ||
      name.includes('ATAR')) {
    return true;
  }
  
  return false;
}

// In engine.ts - penaltyFor()
if (s.hrtc_like) {
  const lastSlot = state.ctx.slots_per_day - 1;
  if (c.to !== lastSlot) {
    penalty += 20; // Soft preference (can be overridden)
  }
}
```

**Key Points:**
- **Soft preference** (not hard constraint)
- NO hardcoded subject list (uses patterns + category)
- Can be overridden if last period unavailable
- Configurable via `category` field in subjects table

---

### 7. SCOPE CONTROL: No Unrelated Changes

**APPROVED:** Minimal, targeted changes only

**REMOVED from initial mapping:**
- ❌ Unnecessary database schema changes (3 fields removed)
- ❌ Optional API endpoint enhancements
- ❌ Frontend UI modifications
- ❌ Refactoring existing working code
- ❌ Performance optimizations not related to requirements

**PRESERVED:**
- ✅ All existing working features
- ✅ Existing test coverage
- ✅ Current database schema
- ✅ Current API endpoints
- ✅ Current UI/UX

---

## Verified Source Code Locations

| Requirement | File | Function | Line | Status |
|-------------|------|----------|------|--------|
| **1. 14h Workload** | `allocation/optimizer.ts` | `workloadTargets()` | 213 | ✅ Verified |
| | `timetable/validate.ts` | `validate()` | Full | ✅ Verified |
| **2-5. Breaks** | `timetable/engine.ts` | `freeFor()` | ~180 | ✅ Verified |
| | `timetable/engine.ts` | `assign()`/`unassign()` | ~350 | ✅ Verified |
| **4. L-T-P** | `store/schema.ts` | `curriculum_lines` | 462 | ✅ Verified |
| | `store/schema.ts` | `subject_components` | 437 | ✅ Verified |
| **6. HRTC** | `timetable/engine.ts` | `penaltyFor()` | ~260 | ✅ Verified |
| | `timetable/service.ts` | `buildInput()` | 29+ | ✅ Verified |
| **7. Consistency** | `timetable/service.ts` | `readinessFor()` | Existing | ✅ Verified |
| **8. Excel** | (NEW FILE) | `reports/facultyPreferenceWorkbook.ts` | N/A | — |

---

## Institutional Clarifications REQUIRED Before Phase 3

### ⏸️ BLOCKING REQUIREMENT

**L-T-P "2-1-0" with 5 Total Hours Interpretation:**

**Question:** What is the correct interpretation of curriculum line with:
- `printed_structure = "2-1-0"`
- `sum(component.weekly_hours) = 5`

**Options:**
- **A:** L=2h, T=1h, P=0h, plus 2 hours of [what component type?]
- **B:** L=2h, T=3h, P=0h (T=1 means "tutorial exists," absorbs remaining)
- **C:** "2-1-0" is label only; actual hours come from components table

**Impact:** Requirement 4 implementation blocked until clarified

**Recommended Action:** Consult with curriculum coordinator or academic council

---

## Status Summary

| Requirement | Status | Blockers |
|-------------|--------|----------|
| **1. 14h Workload** | ✅ Ready for implementation | None |
| **2-5. Faculty Breaks** | ✅ Ready for implementation | None |
| **3. L-T-P Tutorial** | ⏸️ BLOCKED | Institutional clarification needed |
| **6. HRTC Last Period** | ✅ Ready for implementation | None |
| **7. Timetable Consistency** | ✅ Ready for implementation | None |
| **8. Excel Workbook** | ✅ Ready for implementation | None |

**CAN PROCEED with 7 out of 8 requirements**

**Requirement 3 (L-T-P) can be implemented once institution provides clarification**

---

## Next Steps

1. ✅ Corrections document finalized
2. ⏳ Update full REQUIREMENT_MAPPING.md with detailed implementation
3. ⏳ Await approval for PHASE 3
4. ⏳ Create PHASE 3 Implementation Plan with line-by-line diffs
5. ⏳ Obtain institutional clarification on L-T-P interpretation

**NO source code modifications until PHASE 3 explicitly approved**

---

**END OF CORRECTION SUMMARY**
