# PHASE 2: Final Requirement Mapping Summary
## Ready for Review and Approval

**Date:** December 1, 2026  
**Status:** Awaiting Phase 3 Approval  
**Documents:** REQUIREMENT_MAPPING.md, REQUIREMENT_MAPPING_CORRECTIONS.md

---

## Summary of 8 Mandatory Requirements

### ✅ CONFIRMED REQUIREMENTS (Ready for Implementation)

#### 1. Faculty Weekly Workload: Exactly 14 Teaching Hours
- **Rule:** Every faculty must teach exactly 14.0 hours per week
- **Implementation:** Modified `workloadTargets()` with explicit infeasibility reporting
- **Validation:** Post-generation check rejects timetables where faculty ≠ 14h
- **Files:** `allocation/optimizer.ts`, `timetable/validate.ts`
- **Status:** ✅ Ready

#### 2-5. Faculty Break Constraints (Unified)
- **Rule 1:** Maximum 2 consecutive teaching periods
- **Rule 2:** Minimum 60 minutes genuine free time after 2 consecutive periods or 2-hour session
- **Implementation:** Dual constraint checker using period counts AND time intervals
- **Example:** With 50-min periods, 3 consecutive = REJECTED (even though 150min < 180min)
- **Files:** `timetable/engine.ts` (freeFor, assign, unassign), `timetable/validate.ts`
- **Status:** ✅ Ready

#### 6. HRTC/ATAR Last Period Preference
- **Rule:** Subjects categorized as HRTC/ATAR prefer last teaching period (soft)
- **Implementation:** Pattern-based identification + penalty in `penaltyFor()`
- **Configurable:** Via `category` field, subject code patterns
- **Files:** `timetable/service.ts` (buildInput), `timetable/engine.ts` (penaltyFor)
- **Status:** ✅ Ready

#### 7. Faculty Timetable Consistency
- **Rule:** Faculty-wise timetable matches class-wise timetable
- **Implementation:** Validation checks only (architecture already correct)
- **Verification:** Single source of truth (`timetable_sessions` table)
- **Files:** `timetable/service.ts` (readinessFor), `tests/timetableConsistency.test.ts` (NEW)
- **Status:** ✅ Ready

#### 8. Excel Faculty Preference Workbook
- **Rule:** Generate reusable workbook for faculty subject preferences
- **Implementation:** New report generation module with 4 sheets
- **Data:** Faculty info, preference template, availability, instructions
- **Files:** `reports/facultyPreferenceWorkbook.ts` (NEW)
- **Status:** ✅ Ready

---

### ⏸️ BLOCKED REQUIREMENT (Needs Clarification)

#### 3-4. L-T-P Tutorial Allocation
- **Rule:** "2-1-0" with 5 total contact hours → 2-hour tutorial
- **Problem:** Ambiguous interpretation
  - L=2h, T=1h, P=0h = 3 hours (where are remaining 2 hours?)
  - Or does T=1 mean "tutorial exists" (3 hours to tutorial)?
- **Implementation:** Validation only (NO auto-generation)
- **Status:** ⏸️ BLOCKED - Awaiting institutional clarification
- **Can proceed:** 7 of 8 requirements ready; this one deferred

**INSTITUTIONAL CLARIFICATION REQUIRED:**
> What is the correct interpretation of L-T-P "2-1-0" with 5 total weekly contact hours?
> - Option A: L=2h, T=1h, P=0h, plus 2h of [what component?]
> - Option B: L=2h, T=3h, P=0h (T absorbs remaining hours)
> - Option C: "2-1-0" is label only; components define actual hours

---

## Key Technical Decisions (APPROVED)

### 1. 14-Hour Workload: HARD REQUIREMENT
- ❌ NOT 12-16 hours tolerance
- ❌ NOT "approximately 14 hours"
- ✅ EXACTLY 14.0 hours
- ✅ Explicit infeasibility reporting (which faculty, why)
- ✅ NO silent acceptance of other values

### 2. Faculty Breaks: TWO CONSTRAINTS SIMULTANEOUSLY
- ✅ Max 2 consecutive periods (regardless of duration)
- ✅ Min 60 minutes break after 2 periods or 2-hour session
- ✅ Works with actual time (50min, 60min, 75min departments)
- ❌ NOT just 120-minute rule (insufficient alone)

### 3. L-T-P: VALIDATION ONLY
- ✅ Warn on inconsistencies
- ❌ NO auto-generation of components
- ❌ NO invented components
- ⏸️ Implementation blocked pending clarification

### 4. Timetable Consistency: ARCHITECTURE VERIFIED
- ✅ Single source of truth already exists
- ✅ Add validation checks only
- ❌ NO structural changes

### 5. Excel Workbook: STANDALONE FEATURE
- ✅ Uses existing academic data
- ❌ NO unnecessary personal information
- ✅ Reusable template with validation dropdowns

### 6. HRTC/ATAR: SOFT & CONFIGURABLE
- ✅ Soft preference (can be overridden)
- ✅ Pattern-based identification
- ❌ NO hardcoded subject lists

### 7. Scope Control: MINIMAL CHANGES
- ✅ Preserve all existing features
- ❌ NO unnecessary database changes
- ❌ NO unrelated refactoring
- ❌ NO optional enhancements

---

## Implementation Impact Summary

### Files to Modify (Verified Locations)
1. `backend/src/allocation/optimizer.ts` - workloadTargets() at line 213
2. `backend/src/timetable/engine.ts` - freeFor(), assign(), unassign(), penaltyFor()
3. `backend/src/timetable/service.ts` - buildInput(), readinessFor()
4. `backend/src/timetable/validate.ts` - validate() function

### New Files to Create
1. `backend/src/reports/facultyPreferenceWorkbook.ts`
2. `backend/tests/timetableConsistency.test.ts`
3. `backend/src/curriculum/validation.ts` (for L-T-P, once clarified)

### Database Changes
- ❌ NONE - No schema modifications required

### API Changes
- ❌ NONE - No new endpoints required (Excel generation endpoint optional/deferred)

### Frontend Changes
- ❌ NONE - Backend implementation only; UI adapts to data

---

## Test Coverage Plan

### New Tests Required
1. **14-Hour Workload Tests** (3 tests)
   - Faculty exactly 14h when possible
   - Explicit error when infeasible
   - Hard ceiling respected

2. **Break Constraint Tests** (5 tests)
   - Reject 3 consecutive periods (50min dept)
   - Require 60min break after 2 periods (60min dept)
   - Accept 2 periods with 60min gap + 2 more
   - Reject insufficient break (30min gap)
   - Handle 75min periods correctly

3. **Consistency Tests** (2 tests)
   - Faculty view matches class view
   - Orphaned sessions detected

4. **Excel Workbook Tests** (2 tests)
   - 4 sheets generated correctly
   - Data validation dropdowns present

5. **L-T-P Tests** (3 tests, once clarified)
   - Parse L-T-P structure
   - Validate consistency
   - Warn on mismatches

**Total:** 15 new test cases

### Existing Tests to Verify
- All 462 existing tests must pass unchanged
- Specific regression focus:
  - `allocationOptimizer.test.ts` - workload balancing
  - `timetableEngine.test.ts` - hard constraints H1-H8
  - `tidyUp.test.ts` - idle period closing

---

## Risk Assessment

### High Risk (Requires Careful Testing)
- **14-hour workload:** May break existing allocations that used dynamic targets
- **Faculty breaks:** Performance impact from dual constraint checking

**Mitigation:**
- Comprehensive test coverage
- Performance benchmarks
- Gradual rollout (test with one department first)

### Medium Risk
- **L-T-P validation:** Warnings may confuse users if interpretation unclear
- **Excel generation:** Third-party library (xlsx) dependency

**Mitigation:**
- Clear warning messages
- Library already in use (verified in package.json)

### Low Risk
- **Consistency validation:** Read-only checks
- **HRTC preference:** Soft constraint, non-breaking
- **Excel workbook:** Standalone feature

---

## Verification Checklist

### Before Starting Phase 3
- [x] All file locations verified against source code
- [x] All function signatures verified
- [x] No contradictory requirements
- [x] No unnecessary changes included
- [x] Institutional clarifications identified
- [ ] **AWAITING:** Phase 3 approval from user
- [ ] **AWAITING:** L-T-P interpretation from institution

### During Phase 3 (Once Approved)
- [ ] Create detailed implementation plan
- [ ] Line-by-line code changes documented
- [ ] Test cases written (before implementation)
- [ ] Rollback strategy documented
- [ ] Performance benchmarks defined

### After Implementation (Phase 4+)
- [ ] All 462 existing tests pass
- [ ] 15 new tests pass
- [ ] Performance benchmarks met
- [ ] Manual testing with sample data
- [ ] Documentation updated

---

## Documents Delivered

1. **`INITIAL_PROJECT_AUDIT.md`** (Phase 1)
   - 400+ line comprehensive analysis
   - 51 tables, scheduling engine, allocation optimizer
   - Test coverage, API endpoints, security

2. **`REQUIREMENT_MAPPING_CORRECTIONS.md`** (Phase 2 - Final)
   - All corrections applied per review
   - Final technical decisions
   - Institutional clarifications identified
   - Verified source code locations

3. **`PHASE_2_FINAL_SUMMARY.md`** (This document)
   - Executive summary of all requirements
   - Implementation readiness status
   - Risk assessment
   - Verification checklist

4. **`REQUIREMENT_MAPPING.md`** (Phase 2 - Partial)
   - Started revision (requires completion with detailed mappings)

---

## Next Steps

### Immediate (Awaiting Your Decision)
1. **Review this summary**
2. **Approve Phase 3** OR request further adjustments
3. **Obtain L-T-P clarification** from institution (or proceed with 7/8 requirements)

### After Approval
1. Complete detailed REQUIREMENT_MAPPING.md
2. Create PHASE 3 Implementation Plan with:
   - Exact code changes (line-by-line diffs)
   - Implementation order
   - Test cases (full specifications)
   - Rollback procedures
3. Await final approval before code modification

### Implementation (Phase 4+)
1. Write tests first (TDD)
2. Implement changes in order
3. Verify all tests pass
4. Performance validation
5. Documentation
6. Final report

---

## Questions for Review

**Please confirm:**

1. ✅ 14-hour workload as HARD requirement (exactly 14.0h) - CORRECT?
2. ✅ Dual break constraints (2 periods max AND 60min break) - CORRECT?
3. ✅ L-T-P implementation blocked until clarified - ACCEPTABLE?
4. ✅ No unnecessary database/API/frontend changes - ACCEPTABLE?
5. ✅ Ready to proceed to Phase 3 (7 of 8 requirements) - APPROVED?

**OR:**

- ❌ Further adjustments needed? (Please specify)
- ⏸️ Additional clarifications required? (Please list)

---

**STATUS:** ⏳ Awaiting Phase 3 Approval

**NO SOURCE CODE WILL BE MODIFIED UNTIL EXPLICITLY APPROVED**

---

**END OF PHASE 2 SUMMARY**
