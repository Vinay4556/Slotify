# Phase 05C — Curriculum upload (through the import centre)

## Analysis of the previous build (Phase 05B)
- No leftover references to the old subject-level components.
- The verification gate exists (GET /api/curriculum/lines/:id/usable), but nothing calls it yet, because
  the timetable generator is not built. This is expected.
- The curriculum upload was the missing piece; it is now built (this phase).

## Built
- Upload a curriculum sheet for one semester (CSV or Excel), admin only.
- Refused unless the scheme has its notation recorded (credit units or hours).
- Column matching for: serial, course code, course name, category, printed L-T-P text, credits, elective
  group. Other columns (contact hours, ISA, ESA, totals, exam hours, source notes) are listed as not used.
- Preview: NEW, SAME, CHANGED (old and new values side by side), PROBLEMS (row-numbered), and lines
  missing from the sheet (listed, never removed).
- Approval, one transaction:
  - new subjects are added to the department catalogue only when the code is not already there;
  - new lines are added to this semester as UNVERIFIED;
  - changed lines are updated only if still at the version the preview showed; updated lines return to
    UNVERIFIED;
  - no components are created (hours are entered separately);
  - problem rows are never applied.
- Department-scoped mapping templates (saved per department).

## Tests: 192 passing (11 new)
- Sheet read and matching; approval as UNVERIFIED with no invented hours; same sheet again changes nothing;
  change shown and applied only on approval; edited-after-preview blocked; row-numbered problems;
  notation refusal; lines missing from a sheet kept; new year separate from last year; single application
  and admin-only; file type refused.

## Routes
- POST /api/import/curriculum/uploads  (semester_id, filename, content_base64, optional sheet_name)
- GET  /api/import/curriculum/uploads/:id
- PUT  /api/import/curriculum/uploads/:id/mapping
- POST /api/import/curriculum/uploads/:id/apply  ({ create_new, change_ids })

## Not built yet
- Timetable generator (must call the verification gate before using any line).
- Verification screen for the administrator (routes exist; screens come in Phase 14).
- Hours entry screen for components (routes exist).
