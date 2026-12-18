# Amendment 23 — Elective selection by students (first come, first served, seat limits)

## Owner's description (recorded)
- Example: Computer Science, 5th semester, 180 students, two elective subjects.
- One subject has a limited number of seats.
- The college sends one Google Form to the students' WhatsApp group.
- Students fill the form; the first to fill takes the subject; the subject is assigned to that student.
- The curriculum lists only ONE elective entry (a placeholder such as XXECSE3XX), because the
  real elective is chosen by the student, not fixed in the curriculum.

## What this means for the design
1. The curriculum keeps a PLACEHOLDER elective slot (e.g. "Professional Elective-1"). It is not a
   real subject.
2. Each term has a list of OPTIONS for that slot (real subjects), each with a number of SEATS
   (possibly unlimited).
3. Students choose one option. Choices are first come, first served until the seats of an option
   are full. A full option is closed to later choosers.
4. The final subject of each student is recorded as an ASSIGNMENT of that student to one option.
5. Students with no choice when the window closes are listed (not silently assigned).
6. Divisions and timetables are built from the options' final enrolment (number of students per
   option per division), not from the placeholder.

## Open points (to confirm)
A. For the printed allotment and timetable: should the placeholder code (XXECSE3XX) stay, with the
   real subject names shown beside it, or should each real option appear as its own line?
B. When the window closes with students unassigned, who decides: the coordinator, or an automatic
   rule (for example, the option with the most free seats)?
C. Can a student change the choice before the window closes?
D. Is the selection window and form link recorded by the system, or only by the college's form
   tool (the system then imports the form responses as a sheet)?

## Design follow-up
- Phase 5 curriculum: slot = placeholder line with elective group; add `elective_options` per term.
- Student choices arrive via a response sheet (import centre, kind ELECTIVE_CHOICES) or are entered
  by the coordinator; first-come rule applied by time stamp.

## Owner clarification (recorded): seats cover every student
- Seats are defined per option. Example: 180 students; elective 1 has N seats, elective 2 has M seats,
  with N + M = 180 in the department's plan. Nobody is left without a subject.
- Seats and options come from the department's sheet (or the department's own list).
- The number of elective slots varies by semester: one, two, or more.
- Students may choose any option that still has seats.

## Rules to build
- R-SEAT-1: for each elective slot in a semester and term, the sum of option seats must be at least the
  number of students in that cohort. If it is less, the system shows a BLOCKING warning before the form opens.
- R-SEAT-2: a student takes one option per slot; an option with no seats left is closed for later choosers.
- R-SEAT-3: no automatic assignment of leftovers is needed when R-SEAT-1 holds. (The earlier open
  question B is withdrawn.)
- R-SEAT-4: a slot with a single option is a warning (no choice); a slot can hold two or more options.
- R-SEAT-5: the number of slots per semester is entered per term, not fixed in the program.

## Still open (small)
- Printed sheets: keep the placeholder code with real names beside it, or list each option? (Question A.)
- Can a student change choice before the form closes? (Question C.)
- Where the form lives (Question D).

## Owner rule (recorded): full options are not shown
- A student is offered only options that still have free seats. A full option is not displayed.
- No waiting list. A late response for a full option is not assigned; the student is asked to choose
  an open option, and the event is recorded.
- Google Forms cannot hide an option automatically: the coordinator removes or closes a full option
  when the system reports zero seats left.

## Owner decision (recorded): printed layout
- Subject Allotment sheet: one line for the elective slot (placeholder code kept), real options beside it.
- Timetable: one line per option, each with its own time and room.
