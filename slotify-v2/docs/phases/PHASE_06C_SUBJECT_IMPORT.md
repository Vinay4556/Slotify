# Phase 06C — Subject catalogue through the import centre

## Built
- Upload the subject catalogue for one department (CSV or Excel), admin only.
- Columns: course code, course name, short name, category, credits.
- Preview: NEW, SAME, CHANGED (old and new side by side), PROBLEMS (row-numbered), subjects missing from the file (kept).
- Approval: adds new subjects; updates changed ones only if still at the previewed version. Nothing is deleted.
- The catalogue holds default values only. No curriculum line of any year changes when the catalogue changes
  (each year keeps its own copy, Phase 05B). The approval reports curriculum_lines_changed: 0.
- Department-scoped mapping templates.

## Decision recorded
- Student roll-number activation stays as built until the whole project is complete (owner's decision).

## Tests: 222 passing (5 new)

## Phase 6 status
- Done: rooms, curriculum, faculty list, student list, subject catalogue.
- Still to build: the elective choices from the Google Form (responses are read through the import centre and
  allocated first come, first served within seats, per Amendment 23).
