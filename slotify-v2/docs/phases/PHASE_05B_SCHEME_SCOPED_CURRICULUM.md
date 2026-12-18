# Phase 05B — Scheme-scoped curriculum (fixes before the curriculum upload)

## Fixes made (each with a test)
1. Components belong to a curriculum line (one year's scheme), not to the shared subject.
   A change for the new year cannot alter last year. Test: FIX 1.
2. Each curriculum line keeps its own copy of course code, name, category and credits.
   A rename applies to that line only; the shared subject and other years are unchanged. Test: FIX 2.
3. Hours are never derived from printed L-T-P text. The printed text is kept for reference.
   A line with printed text but no entered components is not usable. Test: FIX 3.
4. Each curriculum scheme records its notation (CREDIT_UNITS or HOURS). It starts unset (null),
   never guessed. Test: FIX 4.
5. Mapping templates are keyed by department as well as by heading layout. A layout saved for one
   department is not applied to another. Test: FIX 5.
6. The verification gate: a line is usable by the timetable only when an administrator has verified it
   and its components have entered hours. Any edit returns the line to unverified. Only the
   administrator can verify. Test: FIX 6.

## Edits to earlier phases
- Components are now attached to curriculum lines (`curriculum_line_id`), not subjects.
  Routes: POST /api/curriculum/components takes curriculum_line_id; GET /lines/:id/components.
- New routes: PATCH /api/curriculum/lines/:id (verification and content), GET /lines/:id/usable.
- Scheme create and update accept `notation`.
- Import uploads accept `dept_id`; saved templates are stored and matched per department.

## Still to build
- The curriculum upload itself (through the import centre), now that the scheme-level rules are in place.
- The timetable generator, which must call the gate (`usableForTimetable`) before using any line.

## Tests: 181 passing
