# Phase 05D — Offerings, audiences and elective options (completes Phase 5)

## Built
- Offerings: a part of a subject (component) offered in a term. Only for a semester that is part of the
  term and switched on. Each part is offered once per term. Cancelling takes no new divisions.
- Audiences: which divisions (and optionally batches) take an offering. The division must be in the
  same term and semester; a batch must belong to that division; a whole-division part cannot take batches.
- Elective options per term: the real subjects behind a placeholder slot (e.g. PE1), with seats.
  An option must match a slot in the semester's curriculum and be a subject of the same department.
  Seats may be blank while being entered; a blank is an error at check time, never assumed.
- Checks per term:
  - ERROR: seats not entered for an option; seats below the number of students (sum of division strengths).
  - WARNING: a slot with fewer than two options; an offering with no division; a division with no strength
    (seats cannot be checked).
- Department scoping on every read and write.

## Tests: 201 passing (9 new)

## Phase 5 status
Phase 5 (subjects and curriculum) is now complete as planned: subjects, components per year, curriculum
lines, the curriculum upload, offerings, audiences and elective options.

## Still open in Phase 5 (data, not code)
- Hours and component details for the Semester V subjects are not yet entered (they come from the
  college). The verification gate keeps them out of the timetable until they are.
- Elective seat numbers for each term come from the department's sheet or list.
