# Amendment 16 — Day-level substitution and republishing one day

Source: owner's description of the substitution flow (steps 3 and 4 were received; steps 1 and 2,
the absence request and the first proposal, are assumed to work as already described in
earlier requirements and must be re-sent if different).

## 1. Admin validates and approves the adjustment (step 3)
- The proposed substitute change is shown to the admin as a draft change to one day only.
- Admin validates it, then approves or rejects it.
- Approval creates a revised version for that day only.

## 2. Republish only the affected day (step 3)
- Example: a change on Monday creates "Monday revised version".
- Tuesday to Saturday keep their current published version unchanged.
- Students of the affected divisions and the affected faculty receive the updated schedule
  after the revised version is published (notification rule from Amendment 03/04: after
  publication, never on approval).
- Published versions stay immutable. A day-level revision is a new version that records
  which day changed, who approved it, and why.

## 3. Substitute busy at the same time (step 4)
Rules when the first choice (Faculty B) is busy:

- R-B1. Faculty B is rejected as a substitute for that time if Faculty B has ANY session at
  that time, in any semester, any division, or any duty (lab coordination, evaluation, etc.).
  Checks cover the whole department's schedule for that day, not only the subject's semester.
- R-B2. The system searches for other eligible faculty who are genuinely free at that time.
  "Eligible" means: teaches the subject or holds the required duty, is in service on that date,
  is within workload (with the tolerance rules), and meets category rules (for guest lecturers:
  morning window, 4-day limit, 14-hour maximum).
- R-B3. If one or more free eligible faculty exist, the system proposes them (ranked, with the
  reason each one fits). The admin chooses one.
- R-B4. If nobody is free and eligible, the request is shown as UNRESOLVED.
- R-B5. An UNRESOLVED request sends a notice to the admin stating that no substitute was found,
  listing the checks that failed for each candidate, and asking the admin to decide. The
  notice also records a "rule gap" entry, so the admin can add or change a rule if the
  situation keeps happening (for example, a new rule for cross-semester busy faculty).
- R-B6. An UNRESOLVED request never changes the timetable silently. The original session stays
  as it is until the admin decides: cancel the session, keep it marked unresolved, or assign
  a person with a recorded override reason (Amendment 05).

## 4. Effect on the plan
- Phase 8 (allocation): substitution uses the same assignment checks, applied to one date.
- Phase 9 (rules engine): R-B1 to R-B6 as rules with tests.
- Phase 11 (editing and validation): day-level revision flow, including the republish step.
- Phase 12 (publication): publish a revised version for one day; other days unchanged.
- Phase 14 (portals): students and faculty see the change, highlighted (Amendment 13).

## OPEN
1. Does a substitute's extra hours count toward their weekly workload, and up to which limit
   (tolerance rules still apply)?
2. Who may propose a substitute: admin only, or the coordinator as well?
3. Must a substitute teach the same subject, or can any eligible faculty cover the session?
4. For an UNRESOLVED case, should the original faculty be told before the admin decides?
