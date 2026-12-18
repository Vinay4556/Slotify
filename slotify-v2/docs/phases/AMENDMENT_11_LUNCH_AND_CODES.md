# Amendment 11 — Lunch time and course code duplicates

## Owner answers (recorded)
1. Lunch: 12:30 to 13:30 (60 minutes).
2. Course codes: the same code may appear in more than one department, and the system must
   NOT reject it. Some first-year and second-year courses are fixed for all departments, so
   they carry the same code everywhere.

## 1. Lunch
- Default lunch window: 12:30–13:30 (term policy default).
- Each term can still change it through its time-policy record.
- Guest lecturer morning window ends at 12:30, which is the start of lunch (Amendment 08).

## 2. Course codes
- A course code is NOT a unique key across the college.
- The same code may be used by several departments. These are linked as shared courses
  (one master course record, used by each department that offers it), not copied.
- Duplicate codes are never rejected automatically.
- Each department's offering keeps its own name, components, divisions and staff, so the same
  code can be taught differently in different departments.

## 3. Still to decide (small)
- Inside one department, should a code be unique within the same semester and scheme?
  Proposal: a duplicate inside one department in the same semester is a WARNING for the admin
  to review, not a rejection.

## Remaining open items
| # | Question | Notes |
|---|---|---|
| Q-A | Theory and tutorial sessions: may several divisions share one time slot, or only in some departments? | Projects are shared; ordinary labs are not. |
| Q-B | Duplicate code inside one department in one semester: warning (proposed) or block? | Small decision |
| Q-C | Confirm the technology stack for Phase 0 (TypeScript and Node, React, JSON files) | Blocks Phase 0 start |
