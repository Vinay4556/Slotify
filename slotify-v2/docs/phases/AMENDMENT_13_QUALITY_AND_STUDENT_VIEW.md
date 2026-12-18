# Amendment 13 — Conflict-free generation, quality of the timetable, student view

## Owner requirements (recorded)
1. The generated timetable must have no conflicts.
2. Everything must work properly end to end.
3. Students must not be bored by the timetable: it should be varied and easy to read.

## 1. Hard rules (must never be broken; generation fails rather than break them)
- H1. No faculty teaches two sessions at the same time.
- H2. No room hosts two sessions at the same time.
- H3. No division or batch has two sessions at the same time.
- H4. Sessions fall only in teaching slots and inside the division's own end time for that day.
- H5. Labs use only lab rooms with enough free machines/capacity for the batches.
- H6. Guest lecturer rules (morning window, 4 teaching days, 14-hour maximum, assigned divisions only).
- H7. Faculty weekly load within the category limit plus tolerance (Amendments 06, 07).
- H8. Every required session is placed or reported with its exact blocker.
- H9. Each faculty member is in service on the date (Phase 4 service periods).
- H10. Published timetable cannot change without a new version.

If any hard rule cannot be met, the coordinator is told exactly which session and why.
Nothing is placed in violation.

## 2. Quality rules (soft; the solver tries to satisfy them and reports how well it did)
These are what makes a timetable pleasant and fair. Each is a record, so the department can
switch it on, off, or change its weight.

- Q1. Spread the subjects: avoid the same subject in the same division more than once a day
  unless the subject needs it (for example a lab block).
- Q2. Avoid long single-subject blocks: no more than two consecutive sessions of the same subject
  for a division, unless it is a lab or project.
- Q3. Balanced days: each division's load is spread across the week, not piled onto one day.
- Q4. Avoid a long gap in the middle of a day for a division (fewer empty periods between classes).
- Q5. Heavy subjects (for example long labs) not placed right before lunch or at the very end
  of the day where avoidable.
- Q6. Faculty comfort: avoid placing a faculty member in back-to-back sessions across far
  apart rooms when a closer room is free.
- Q7. Respect faculty preferred times where recorded (optional).

The timetable report shows a quality summary: how many soft rules were met, and the main
remaining gaps, so the coordinator can judge the result.

## 3. Student view (readable and engaging)
- Day-wise and week-wise views, with the division's own end time for each day shown clearly.
- Each subject has its own colour and short name; the same colour is used everywhere
  (timetable, report, mobile view).
- Lunch and breaks are visibly marked.
- Changes from a previous published version are highlighted for students (new, moved, cancelled).
- Mobile-friendly layout; print-friendly layout that matches the official format.
- Students see only the published timetable for their own division.

## 4. Effect on the plan
- Phase 9: hard rules H1–H10 and soft rules Q1–Q7 as records, with tests.
- Phase 10: generator minimises soft-rule penalties after hard rules pass, deterministically.
- Phase 11: manual edits re-check hard rules and show soft-rule changes.
- Phase 14: student and faculty views, colours, highlights, mobile layout.

## OPEN (small, for your choice)
1. Q1 and Q2: are these the right defaults (no same subject twice a day, no more than two in a row),
   or should the department choose different numbers?
2. Should the student view show room numbers and faculty names, or only subject and time?
