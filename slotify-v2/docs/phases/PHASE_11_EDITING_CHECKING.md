# Phase 11 — Editing, checking and comparing a timetable draft

## Built
- Validation (`src/timetable/validate.ts`): checks any set of sessions against the hard rules, the same rules the
  generator uses: H1 teacher clash; H2 room over capacity (lab batch capacity respected); H3 division or batch clash;
  H4 department/day slot grid and department timing boundary; H5 room suitability; teacher availability; H6 guest day limit; H7 guest
  morning window. Also counts the quality rules Q1 to Q4.
- Changes (`src/timetable/edit.ts`): move a class, remove a class, or add a class. Each change is checked on the whole
  timetable at once. If it introduces any hard-rule violation, it is refused and nothing is saved. A accepted change
  is saved as a new version (the earlier version is kept), with the change and its reason recorded.
- Comparison: two versions are compared by class: moved, added, removed, unchanged.
- Validation of a saved version on request.
- Only the coordinator changes a timetable. A reason is required for every change.

## Routes
- POST /api/timetable/versions/:id/edits  body: { op: MOVE|REMOVE|ADD, session_key, day_name, start_time, end_time,
  room_id, faculty_id, section_id, batch_id, subject_id, component, reason }
- GET  /api/timetable/versions/:id/validation
- GET  /api/timetable/compare?a=<version>&b=<version>

## Tests: 286 passing (7 new, in tests/timetableEdit.test.ts)
- A saved timetable has no violations when validated.
- A class moves to a free time; a new version is created; the old version is unchanged.
- A move that clashes is refused with BREAKS_RULE; no version is saved.
- A lab batch cannot move into a classroom (not suitable for practicals).
- Removing a class is recorded; the version shows one class not placed.
- A reason is required; the administrator and faculty cannot change a timetable.
- Two versions compare correctly.

## Notes and limits
- Adding a class (ADD) is supported by the service but is not covered by a test in this phase.
- A removed class counts as not placed, so the readiness report blocks the version until it is placed again.
- Edits are checked against the rules, not against the quality goals: a change may lower the quality summary; this is shown.
- Real-data checking is still pending (no real term data yet).

## Next
Phase 12: review, approval and publication. Versions move from draft to approved and published, with effective dates
(w.e.f.), and the readiness report uses the published version.
