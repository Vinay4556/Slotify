# Amendment 09 — Guest lecturer: maximum 4 teaching days, sessions only for assigned divisions

## Owner answers (recorded)
1. A guest lecturer teaches on at most 4 days per week at this college.
2. When a guest lecturer is assigned to a subject for several divisions, their classes
   are given to exactly those divisions.
3. Divisions not assigned to that guest get no sessions from that guest.
4. The guest's sessions for all their divisions must fit within the 4 allowed days.

## Rules (hard constraints for guest lecturers)
- G1. Distinct teaching days per week ≤ 4 (across all of the guest's subjects).
- G2. Sessions placed for a guest lecturer = exactly the divisions (and batches) assigned to
  them for that subject and component. No session for any other division.
- G3. Each assigned division gets its required sessions for the week, inside the morning
  window (Amendment 08), within the 4 days.
- G4. Weekly hours stay within the 12–14 band (Amendment 08 maximum 14, no tolerance).
- G5. If G1–G4 cannot all be satisfied, the timetable reports the exact blocker
  (for example, "divisions A, B, C need 3 sessions each; only 2 teaching days remain in the
  morning window") and the coordinator decides how to fix it. The system does not break the rule.

## Example
Guest lecturer G teaches Subject X for Division A and Division B, 3 hours each per week,
in the morning.
- Allowed: Mon (A, 1 h), Tue (B, 1 h), Wed (A, 1 h), Thu (B, 1 h), Fri (A, 1 h), ...
  → uses at most 4 days and only A and B.
- Not allowed: any session for Division C, or a fifth teaching day.
- If A and B together need more distinct days than the 4 allowed, the system reports a blocker.

## Effect on earlier plan
- Phase 4: guest lecturer category carries three constraints: 12–14 hours, 4 teaching days,
  morning window. All are records, so the college can change them.
- Phase 8 (allocation): an assignment to a guest lecturer is checked against the day limit
  and the assigned divisions before it can be finalized.
- Phase 9 (rules engine): new rules G1–G5 with unit tests.
- Phase 10 (generator): G1–G3 are hard constraints.

## Decided
- The 4-day limit is counted across ALL subjects a guest lecturer teaches together.
  Two subjects may share days, but the total number of distinct teaching days in the week
  never exceeds 4.
