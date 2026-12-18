# Amendment 04 — Booking rule, notification timing, allocation, workload and faculty sheet

## Owner answers (recorded)
- Semester rule: the three picks must be in three different semesters, and each semester can
  hold only one of a faculty member's picks. (OPEN: whether term and year also count — see below.)
- Notification: sent only after the timetable is published.
- Booking: first lecturer to pick a subject in a semester books it. Others see it as "Booked".

## 1. Booking rule (R5 answered)
- A booking is created the moment a faculty member's preference is submitted and the
  subject is free in that semester and term.
- Write is atomic: if two faculty submit the same subject at the same moment, the first
  committed write wins; the second receives "Booked" and must choose another subject.
- A booking is per subject offering in one semester of one term (and per component if the
  subject has lab batches — see OPEN).
- Booking is released when:
  - the holder's form is returned and they remove the subject, or
  - admin releases it with a recorded reason, or
  - the holder is marked RELIEVED (service period, Phase 4).
- Every booking and release is audited.

## 2. Semester rule (R2 answered, with one check)
- A faculty member's three picks must come from three different semester numbers.
- Once one pick uses semester N, no other pick may use semester N.
- Example: one pick in semester 3, one in semester 5, one in semester 7.

## 3. Notification (R4 answered)
- Sent only after the timetable is published, never on approval.
- Before publication, the faculty member sees status only ("accepted" or "returned").
- After publication, each faculty member receives: their final teaching assignments
  and their published timetable.

## 4. Who gets assigned to which semester and division (allocation)

A preference is a request. Allocation is the decision.

For each term and department:
1. Every subject component offered in each semester is listed with its divisions
   (and batches, for labs).
2. For each component and division, admin (or coordinator — OPEN) picks a faculty member.
3. Candidates come from booked preferences first. Any other eligible faculty may be assigned
   only with an explicit admin override and a recorded reason.
4. Each assignment is checked at once:
   - eligibility for the subject;
   - service state on the term start date (in service, not on leave or relieved);
   - category workload limit;
   - availability has been submitted;
   - no second assignment for the same component and division.
5. Unfilled components stay visible as blockers. The system does not generate a timetable
   for them.
6. Finalize: a whole semester (or the whole department) is finalized after all components
   have a faculty member. Finalized assignments are versioned.

## 5. Workload per faculty
- Each assignment contributes weekly hours = component hours × sessions per week
  (lab sessions as configured).
- Totals are calculated for each faculty member for the term.
- Compared with the limit for their category (workload rules as records).
- Result per faculty: within limit / near limit (warning) / over limit (blocked if the
  rule is HARD).
- Counting rules for lab assistant, project supervision, SDP and minor project stay
  UNCONFIRMED until the college confirms them; the sheet shows them as "not counted yet"
  rather than guessing.

## 6. Final faculty sheet (produced after finalization and publication)
For each faculty member, one sheet with:
- Header: name, short name, staff code, category, department, term, service state.
- Teaching table: semester, subject code, subject name, component (L/T/P or lab),
  division and batch, weekly hours, role.
- Totals: teaching hours, workload limit, remaining, status.
- Availability summary and any upcoming service changes (leave, relieving) with dates.
- Their published timetable grid for the term.
- A department-level index sheet listing every faculty member with totals and status.

The per-semester Subject Allotment form (college format) is produced from the same finalized
allocation, so the per-semester form and the faculty sheets always match.

## 7. Full flow (end to end)

| Step | Who | What happens | Stored as |
|---|---|---|---|
| 1 | Admin | Imports subjects, curriculum, divisions, rooms, faculty | Import records (Phase 2A) |
| 2 | Admin | Opens preference collection for the term | Term status |
| 3 | Faculty | Picks 3 subjects in 3 different semesters; first valid pick books the subject | Preference + booking |
| 4 | Admin | Accepts, or returns with remarks; accepting does not assign | Review record |
| 5 | Faculty | Corrects returned form and resubmits; can drop a subject to release its booking | Preference history |
| 6 | Admin | Allocates faculty to each component per division/batch; system checks each one | Assignment (draft) |
| 7 | System | Calculates workload per faculty against category limits | Workload view |
| 8 | Admin | Finalizes the semester allocation | Finalized assignment version |
| 9 | Coordinator | Runs readiness, then generates the timetable | Generation run + draft version |
| 10 | Coordinator / Admin | Reviews, approves, publishes | Version status |
| 11 | System | On publication: notifies faculty of assignments and timetable | Notification log |
| 12 | System | Produces Subject Allotment forms and faculty sheets from the finalized data | Report history |

## OPEN questions
1. Semester rule: is "different semester" only the semester number, or does a semester in a
   different term or year also count as the same semester?
2. Lab batches: can two faculty share one subject component (for example, two batches of the
   same lab taken by different people), or is the booking one faculty per component per division?
3. Allocation: can admin assign a faculty member who did not pick that subject, with an
   override and reason? Or must every assignment come from a booked preference?
4. Finalization: who finalizes the semester allocation — admin or coordinator?
5. Workload: are limits applied per term, or per academic year?
