# Amendment 25 — Reading hours from the printed L-T-P

## The rule, confirmed from the college's own documents
Checked against the Semester V curriculum table and the published B-division timetable (2026-27 odd):
- **L**: each lecture credit is one 60-minute theory class a week.
  25ECSC304 L=3 appears three times; 26ECSC309 L=4 appears four times.
- **T**: each tutorial credit is one 60-minute tutorial a week.
- **P**: each practical credit is **two contact hours**, taken as **one block**, not split across days.
  25ECSC304 P=1 runs as one 2-hour lab on Friday. 26ECP309 P=1.5 runs as one 3-hour block on Tuesday.

This is not a credit formula applied blindly: it is the pattern the college's timetable actually follows.

## Built
- `src/curriculum/ltp.ts`: reads "3-0-1", "0-0-1.5" and similar, and suggests the parts. The factor
  (2 hours per practical credit), the class length and "one block or split" are settings, so a department
  whose sheets differ can change them.
- `GET /api/curriculum/semesters/:id/suggested-components`: the suggestion for every subject in a semester,
  with what is already entered and any note. Nothing is saved.
- `POST /api/curriculum/suggested-components/apply`: saves the suggestions for the chosen subjects.
  A subject that already has hours is refused unless replacement is asked for. Each subject returns to
  UNVERIFIED, so the timetable cannot use it until it is checked again.
- Screen: Curriculum → "Suggest hours from L-T-P". Shows each suggestion as a sentence
  ("3 classes of 1 hour a week", "one block of 3 hours a week"), ticks only the subjects with no hours yet,
  and lists the unreadable ones separately for hand entry.

## What is deliberately not guessed
- A subject printed **0-0-0** gets no suggestion. ATAR is printed 0-0-0 yet has one contact hour and one real
  class a week, so guessing would lose it. The administrator is told to enter it by hand.
- **Mini Project** (P=3) suggests a 6-hour block, which is longer than one session can be, and is flagged for
  hand entry. The printed timetable shows about 5 hours, so project time is not fully fixed in the grid.
- Labs are saved **without a room type and without batches**: those decide which rooms and how many groups,
  and the system will not assume them. The result says so.

## Tests: 321 backend, 37 frontend
- The rule (6): reading the figure; the real Semester V rows giving the parts the timetable shows; tutorials;
  0-0-0 refused; an over-long practical flagged; the rule as a department setting.
- End to end on the real sheet (3): suggestions match the published timetable; existing hours are not
  overwritten without asking; applying returns the subject to unverified; a department's own rule works.
- Screen (4): suggestions shown as sentences; only subjects without hours are ticked; replacement only when
  chosen; the server's refusal is shown.
