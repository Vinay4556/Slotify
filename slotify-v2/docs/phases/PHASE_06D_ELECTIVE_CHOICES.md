# Phase 06D — Elective choices from the Google Form (completes Phase 6)

## Built
- Upload the Google Form responses (CSV or Excel) for one term and semester, admin only.
- Columns: timestamp, roll number, option code (and optionally the slot).
- Allocation rules (Amendments 23 and 23c):
  - responses are taken in time order (time stamp, then row order), not file order;
  - the first valid response takes a seat; when an option's seats are used up it is closed;
  - a student whose response is for a full option is NOT assigned and is told to choose an open option
    (no waiting list);
  - a second response from the same student for the same slot is a duplicate and is not used;
  - the student must be in this semester's student list; the option must be an active option of the slot.
- Preview shows assigned, full (asked to choose again), duplicates, problems (row-numbered), and seats left.
- Approval records the assignments once. It refuses if the seats or students changed since the preview.
- Nothing is changed or removed by approval.

## Tests: 229 passing (7 new)

## Phase 6 status: complete as planned
- Done: rooms, curriculum, faculty list, student list, subject catalogue, elective choices.
- Open decision carried forward: roll-number activation of student accounts (kept until the project is complete).

## Next
Phase 7: faculty preferences (three subjects, each in a different semester, first valid pick books it,
"Booked" for others, coordinator and admin review), per Amendments 03 and 04.
