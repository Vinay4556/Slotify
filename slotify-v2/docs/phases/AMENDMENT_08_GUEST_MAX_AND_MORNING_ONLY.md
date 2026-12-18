# Amendment 08 — Guest lecturer hard maximum and morning-only scheduling

## Owner answers (recorded)
1. Guest lecturer: 12 to 14 hours per week is the range, and 14 is an absolute maximum.
   No tolerance applies above 14.
2. Guest lecturers teach at another college as well, so they must be scheduled in the
   morning session of this college.

## 1. Limit rule (guest lecturer)
- Band: 12 to 14 hours per week.
- Below 12: shown as "under band" (warning, not blocked).
- 12 to 14: OK.
- Above 14: BLOCKED for allocation, finalization and generation. No tolerance. Only an
  admin-entered override with reason could change this, and the override is shown on the
  final sheet.

Limit table now:

| Category | Weekly limit | Tolerance |
|---|---|---|
| Associate Professor | 20 | ±2 (above 20 up to 22 is a warning) |
| Assistant Professor | 18 | ±2 (above 18 up to 20 is a warning) |
| Guest Lecturer | 12–14 band | None: 14 is a hard maximum |

## 2. Morning-only rule for guest lecturers
- A guest lecturer may be assigned only to sessions inside the morning window.
- The morning window is a term record (start time and end time), not a fixed value.
- Default proposal: from the day start up to lunch. OPEN: confirm the exact end time.
- The rule applies to every assignment type: subject teaching, lab, duties.
- The generator will only place guest lecturer sessions in the morning window. Sessions that
  cannot fit in the morning are reported as blockers (never placed in the afternoon).
- Allocation screen: the admin sees the morning window next to a guest lecturer's name and
  cannot select an afternoon slot for them.
- Validation: if a published or draft timetable places a guest lecturer after the window,
  it is an ERROR.

## 3. Consequence for the plan
- Affects Phase 4 (faculty category → scheduling constraint record).
- Affects Phase 9 (rules engine: new "morning window" rule with tests).
- Affects Phase 10 (generator must respect it as a hard constraint).

## OPEN
1. What time does the morning window end? (Default proposal: lunch start, 12:30.)
2. Do guest lecturers also need a fixed maximum number of days per week at this college?
