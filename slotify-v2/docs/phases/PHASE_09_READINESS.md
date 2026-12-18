# Phase 09 — Shared rules engine and readiness

## Built
- One readiness report per term (GET /api/readiness/terms/:termId), for the coordinator and administrator.
- Areas checked, each as one rule with a status (PASSED, WARNING, BLOCKER, NOT_CHECKED):
  - TERM-STRUCTURE: time policy, teaching days, slots, divisions (existing structure checks);
  - ROOMS: capacity, availability, division home rooms;
  - CURRICULUM: subjects, parts and planning checks;
  - CURR-GATE: every curriculum line used by the term is verified and has entered hours;
  - OFFERINGS: offerings, audiences, elective seats;
  - ALLOCATION: every division and batch has its teacher;
  - WORKLOAD: every teacher within the limit plus tolerance (duties counted);
  - FACULTY-DATA: designation and availability for assigned teachers.
- Rules the timetable needs are listed as NOT_CHECKED (never PASSED): H1 to H4, H6, H8 and the soft rules
  Q1 to Q3. They are built in Phase 10.
- Ready = no blockers AND no rule left NOT_CHECKED. So the term is never reported ready while a required
  check has not run.

## Rules
- A blocker must be fixed. A warning is shown and does not block.
- A passed rule means it ran and found nothing wrong.

## Tests: 255 passing (6 new)
- Combination rules (2): a blocker, a warning and an unchecked rule behave as stated; nothing found is a pass.
- Report on a real term (4): missing setup is blocked and says why; the timetable rules are not checked;
  verifying a curriculum line clears only its gate; only coordinator and administrator see the report.

## Note on the test run
- A test that failed during setup did not close its server, so the test run waited until the time limit.
  The fix was in the test (a valid name), but it shows why each test should close its server even when it
  fails. Noted for Phase 15 (hardening).
