# Odd-semester run on the redesigned project (23 November 2026)

**Test data only.** Names and staff codes come from the uploaded faculty list (25 people, CSF001 to CSF026
without CSF022). Designations (Assistant Professor) and emails (test.csfNNN@kletech.ac.in) are placeholders and
must be replaced with the real values before any real import. Rooms, curricula, students, subjects and elective
choices are the odd-semester test sheets (CS, Semesters 3, 5, 7; 8 classrooms, 3 labs, 12 divisions of 40).

## Results
| Check | Result |
|---|---|
| Imports (rooms, faculty, curricula, subjects, students, electives) | 0 problems |
| Preferences | 25 faculty submitted 5 subjects each; eligibility approved |
| Allocation | 116 assignments; optimizer hit its search budget (applied as suboptimal) |
| Timetable | 244 of 244 sessions placed, 0 unplaced |
| Clashes | 0 faculty, 0 division, 0 room overlaps |
| Submit, approve, publish | Done (publish gate passed: nothing unplaced) |
| Idle minutes inside division days | Sem 3: 420, Sem 5: 300, Sem 7: 60 |
| Sessions per teacher | 5 to 13 a week |

## Not done in this pass
- Electives are still placeholders: real elective options get no sessions of their own.
- Labs still run as whole divisions; batch splitting (about 20 per batch) is not implemented.
- No hard daily or weekly teacher limits; load is only spread by having more teachers.
- Division home rooms are still not used by the scheduler.

## Morning-first rule (added 23 November 2026)
- A session starting at 12:30 or later is charged a strong penalty while its division still has a free morning
  period that day, so each division fills its morning before its afternoon.
- Afternoon is used when the morning has no usable slot for the session (faculty, division, room or block length).
- Result on the odd-semester run: 244 of 244 placed, 0 clashes. Afternoon sessions are 51 of 244 (20%).
  One one-hour theory class (3D, Thursday 13:30) went to the afternoon while a morning hour was free for the
  division and teacher; at that hour every classroom and LAB 1 was in use, so the room was the limit.
- Tests: backend 431 of 431 pass, including two new morning-first engine tests.

## Gap tidy-up: relocation (added 23 November 2026)
- The tidy-up pass already moved a class within its own day. It now also relocates one class of a division to a free
  block on another day, when that lowers idle periods and adds no hard-rule violation.
- Idle periods on the odd-semester run: 720 -> 300 (Semester 3: 60, Semester 5: 0, Semester 7: 240).
- Side effect: late starts rose from 26 to 31 and one-or-two-class days from 22 to 24. These remain open items.
- Clashes: 0. Placed: 244 of 244. Tests: backend 439 of 439 pass.

## Home classroom and elective edge (added 23 November 2026)
- Each division has one home classroom for all class subjects (theory, tutorial, project). Divisions are spread over
  the classrooms in order. A class placed in another classroom costs 200 points, so it happens only when the home
  room is busy at every usable time.
- Result on the odd-semester run: Semester 5 is exact (one classroom per division). Semester 3 and 7 have 13 of 216
  classroom sessions outside the home room. Cause: 12 divisions share 8 classrooms.
- Electives: an elective session (any placeholder elective line) is charged 15 points unless it sits in the first or
  last period of the day. An elective in the last period is not charged the afternoon penalty. Real elective options
  still need to be linked as their own sessions.
- Labs: 28 lab sessions, all in lab rooms.
- Tests: backend 441 of 441 pass before the penalty change; engine and tidy-up tests (21) pass after it.

## Morning fill (added 24 November 2026)
- A day that has classes after lunch now counts every empty period from the first period of the day as idle,
  in both the tidy-up pass and the generator's gap cost. The lunch boundary comes from each department's policy.
- Empty morning periods on afternoon days: 68 -> 49 on the odd-semester run (Semester 3: 19 -> 21, Semester 5: 12 -> 6,
  Semester 7: 37 -> 22). The remaining cases are where the afternoon class's teacher or room is not free in the morning.
- Tests: backend 441 of 441 pass.
