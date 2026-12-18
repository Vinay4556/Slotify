# Phase 05 — Subjects and curriculum (part 1)

## Built
- Subjects per department: code (stored in capitals), name, short name, category, credits.
  The same code may exist in another department (shared courses, Amendment 11).
- Subject components: theory, tutorial, lab, project, other. Weekly hours, session length,
  consecutive flag, required room type, batch mode, batches per division.
- Session plan per component (pure rules): sessions per week per batch, total per division,
  warnings for sessions that do not fit the hours, uneven splits, labs with no room type.
- Curriculum lines: subjects in a semester, with serial number, elective group and the printed
  structure text (kept as printed, never derived).
- Checks per semester: subjects with no parts, a code repeated in one semester (warning, not block),
  elective groups with one option (warning).
- Access: a department sees and changes only its own subjects and semesters.

## Assumptions (to confirm)
1. Elective group = "choose one" (owner's answer: assumed).
2. Batch mode FULL_HOURS_EACH is the default reading for labs: each batch gets the full weekly hours
   (owner has not yet confirmed this; the component can use HOURS_SPLIT instead).

## Data status
- `tests/fixtures/semV_curriculum_UNVERIFIED.csv`: Semester V subjects transcribed from the scan,
  marked TRANSCRIBED - VERIFY. Elective code XXECSE3XX is the printed placeholder.
- Credits, contact hours and component hours are NOT loaded from the scan yet; the printed L-T-P
  text is stored as written. They need confirming before timetable generation can use them.

## Not built yet
- Subject import through the import centre (kind SUBJECTS). The test loads the transcription through
  the services instead.
- Offerings (which components run in which term) and audiences (which divisions and batches take them).
- Faculty eligibility per subject (connects to Phase 4 and Phase 8).

## Tests: 174 passing
- Rules (6): session counts, full-hours batches, split batches, uneven split, session fit, lab room
  type and errors, elective single option.
- Services over HTTP (5): subject with parts and plan, same code across departments and scope,
  one subject per semester, checks, Semester V load.
