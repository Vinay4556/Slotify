# Amendment 10 — Lunch, per-division end times, shared sessions, course code format

## Owner answers (recorded)
1. Lunch is 60 minutes.
2. End of teaching is not one fixed time. Each division can finish at a different time on a
   given day. Example: on Saturday, division A leaves at 11:30, another division leaves at 12:30.
   An early finish on one day does not shorten that division's other days.
3. Guest lecturer morning window ends at 12:30 (confirmed).
4. Sharing a time slot:
   - Project-type sessions (mini project, major project) and similar group sessions can run
     at the same time for all divisions.
   - Ordinary lab sessions cannot be shared, because there are limited labs and batches
     need separate machines and rooms.
5. Course codes: the first part of the code is fixed by the college (letters and numbers),
   and the remaining part varies by department.

## 1. Lunch
- Lunch length: 60 minutes (replaces the 45-minute figure in some sheets).
- Lunch start time: a term record. OPEN (see below).

## 2. Per-division daily end times
- Each term has a default teaching end time per day (weekdays and Saturday).
- A division may have its own end time for a specific day, as a dated record
  (division, day, end time, effective period).
- The default applies where no division-specific end time exists.
- A division's early finish on one day does not change its other days.
- Validation: no session may run past the division's end time for that day.
- Report: the timetable shows the division's own end time for each day.

## 3. Sharing a time slot
Sharing rule is a record per session type, not a global rule:

| Session type | Can be shared across divisions in the same slot? |
|---|---|
| Project (mini, major) and similar group sessions | Yes, allowed for all divisions |
| Ordinary lab batch | No (limited lab capacity) |
| Theory | Only when the department configures it (OPEN) |
| Tutorial | Only when configured |

- When sessions share a slot, the generator treats them as one group with multiple audiences.
- Faculty and room conflicts are still checked for every participating division.

## 4. Guest lecturer morning window
- Ends at 12:30 (confirmed).

## 5. Course code format
- Each department defines a code pattern: a fixed prefix and a variable part.
- Example to be confirmed by the college: the fixed part is shared by the whole college, and
  the variable part is entered per course.
- The system validates each code against its department's pattern.

## OPEN
1. Lunch start time (for example 12:30 or 13:00).
2. Course code uniqueness: must a complete code be unique across the whole college, or only
   inside one department?
3. Theory and tutorial sessions: may they be shared across divisions in one slot, or only in
   specific departments?
