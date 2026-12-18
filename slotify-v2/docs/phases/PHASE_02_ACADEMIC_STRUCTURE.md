# Phase 02 — Academic structure

## Goal
The college's structure as records that can change: programmes, curriculum schemes, semesters,
the semesters each term runs, divisions and batches, department-level timing policies and the
department/day slot grids generated from them.

## Built
- Tables: programs, curriculum_schemes, semesters, term_program_semesters, department_term_scheduling_policies,
  division_categories, sections, batches.
- Pure time rules (`academic/timePolicy.ts`): department policy checks and per-day slot grid generation
  (configured breaks and lunch are preserved; teaching periods never overlap unavailable windows).
- Structure services (`academic/structure.ts`) and routes under `/api/academic/...`.
- Session context now carries semester and division. Each must belong to the chosen term; changing
  the term clears the semester and division; changing the semester clears the division.
- Structure checks endpoint for the readiness report (planned vs active divisions; missing department
  policy or department/day slots).

## Rules applied (from the owner's answers)
- Programme code is unique within a department only (same code allowed across departments).
- Curriculum schemes do not overlap in dates for one programme.
- Semester number 1 to 12, unique in its scheme. A semester may carry a parity (ODD or EVEN); it can
  join only a term of that parity.
- Division names stored in capitals, unique per semester and term.
- Divisions can join a semester only after it is part of the term.
- Planned division count is a plan, compared with active divisions in the checks.
- Timing is configured once per department. Every linked semester and division inherits the same
  department start/end, working days, configured periods from 15 to 120 minutes (in 15-minute
  increments) and configured unavailable windows.
- Departments can use different policies. Divisions with fewer scheduled sessions naturally finish
  earlier; there are no semester or division timing overrides or fixed early-finish rules.
- Departments are deactivated, never deleted; an inactive department takes no new programmes or
  context.

## Not included (deliberately)
- Division-to-room link (Phase 3, rooms).
- Parity rule defaults: no default is assumed; a semester has no parity unless entered.
- Division category history: a category change is recorded in the audit log and the record keeps
  its identity (version increases); a full history table is not needed yet.
- Slot-to-session links: sessions do not exist until Phase 10.

## Timing configuration
The department policy is the only timing configuration. The Time Rules screen previews the grid
directly from that policy without selecting a term. Saving a policy refreshes its generated
department/day grids for linked terms, subject to the existing guard against changing slots used by
a timetable; linking a semester to a term with a configured department policy creates the grid if
needed. The term id identifies generated timetable data, not a separate timing policy. Existing
legacy data files are retained, but term-wide and division-level timing records are not in the active
schema and are ignored by timetable generation.

## Verification
Timing inheritance and timetable generation are covered by the backend tests for department policies,
department/day grids, breaks and lunch, and shared timing across semesters and divisions.

## Decisions still open (carried to later phases)
- Q2: periods per day are derived from the policy; the owner has not stated a fixed number.
- Q5: approve and publish rights (Phase 12).
- Q7, Q8: shared subjects and shared rooms across departments (Phases 3 and 5).
- Q12: first real test department.
- Q13: strictness above tolerance (Phase 9).

## Next
Phase 3: rooms and resource availability (types, capacity, practical approval, dated outages,
division home rooms by date).

## Revision 2: audit fixes (applied before Phase 3)
| # | Issue | Fix | Test |
|---|---|---|---|
| 1 | Coordinator context listed another department's divisions (confirmed leak) | Division options filtered by department | FIX 1 |
| 2 | Division end times could be set on non-teaching days | Refused with NOT_TEACHING_DAY | FIX 2 |
| 3 | Semester could join a term outside its scheme's dates | Scheme must be in force during the term (SCHEME_NOT_VALID_FOR_TERM) | FIX 3 |
| 4 | Divisions could be added under a switched-off semester link | Refused with LINK_INACTIVE; switched-off semesters cannot join terms | FIX 4 |
| 5 | Changing the time policy left old slots silently wrong | Saving a department policy refreshes linked term grids; guarded when a timetable uses those slots | Updated |
| 6 | Schemes, semesters and categories could not be corrected or switched off | PATCH endpoints added; scheme dates re-checked for overlap | FIX 6, 6b |
| 7 | Slot regeneration did not check for users of the slots | Guard hooks (registerSlotUsageGuard); Phase 10 registers the session guard | FIX 7 |
| 8 | Semester limit was fixed at 12 for everyone | Per-programme max_semesters; 12 remains the ceiling | FIX 8, 8b |
| 9 | Cross-department context attempt | Refused (422) | FIX 9 |

The historical division day-end and term policy routes described by the original Phase 2 rules were
removed in the department-only timing update.

Tests: 91 passing (79 earlier + 12 new).
Typecheck: pass.

Endpoints added: PATCH /api/academic/schemes/:id, /semesters/:id, /categories/:id.
