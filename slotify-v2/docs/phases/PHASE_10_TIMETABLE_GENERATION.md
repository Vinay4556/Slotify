# Phase 10 — Timetable generation (first version)

## Built
- Generator (pure, deterministic): `src/timetable/engine.ts`.
  Hard rules, never broken; a session that cannot be placed is reported with its reasons:
  - H1 a teacher is in one place at a time;
  - H2 a room hosts one class at a time; a lab room hosts up to its batch capacity of batches;
  - H3 a whole division and its batches do not clash; batches of one division run in parallel;
  - H4 sessions use consecutive department teaching slots, inside the department's configured latest end;
  - H5 room suitability (capacity, room type, practical approval, availability, outages) via fitRoom;
  - teacher availability: an explicit UNAVAILABLE blocks; no availability submitted = not placed (reason shown);
  - H6 guest lecturers: their maximum number of teaching days in the week;
  - H8 every session is placed, or its reason is given.
  Soft rules, tried and counted, never forced:
  - Q1 the same subject not twice in one day for one division (labs and projects exempt);
  - Q2 no run of more than two of the same subject in a row for one division.
- Search: sessions are ordered by scarcity; each is tried in order of penalty with backtracking.
  Fixed budget of 20,000 steps; the same input always gives the same result; budget use is reported.
- Service (`src/timetable/service.ts`): builds the input from checked data; refuses while the data is not
  ready (no blockers in the readiness report); dry run by default; save: true stores a DRAFT version with its
  sessions.
- Routes: POST /api/timetable/terms/:termId/generate (coordinator only), GET /api/timetable/terms/:termId/versions,
  GET /api/timetable/versions/:id/sessions (drafts: coordinator and administrator).

## Decisions taken in this version (please confirm)
1. The coordinator generates for the whole term, across departments, because teachers and rooms are shared.
   Each coordinator sees only their own department's sessions when reading a version.
2. Unknown teacher availability blocks placement (as agreed in Phase 4), but readiness still shows it as a
   warning. This should be made a blocker when the readiness report is next revised.
3. Guest lecturer morning window: not yet part of the engagement record (Amendment 17 lists only hours and days).
   The day limit (H6) is enforced; the morning window is not yet enforced.
4. Quality soft rules Q1 and Q2 are counted; Q3 (balanced week) and Q4 (gaps) are not yet built.

## Not built yet (Phase 11 and later)
- Manual editing of a draft and per-change checks (Phase 11).
- Comparing two versions (Phase 11).
- Publication, approval and effective dates (Phase 12).
- Student and faculty views of published timetables (Phase 14).

## Tests: 271 passing
- Engine (11): no clashes for teacher, room, division; room too small; lab batches in parallel; guest day limit;
  unavailable time; unknown availability; consecutive slots; day end; determinism; budget; span not on the grid.
- Timetable over HTTP (5): dry run places all 7 sessions with no clashes; a saved draft; only the coordinator
  generates; refused while data is not ready; generating twice gives the same result.

## Defects found while testing (fixed)
- Batches of the same division were treated as clashing; they now run in parallel.
- The search could take one step over its budget; the limit is now checked before each step.
