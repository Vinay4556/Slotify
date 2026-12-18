# Amendment 03 — Preference, booking, notification, visibility and generation rules

Status: requirements captured from the project owner. Items marked OPEN need an answer before
the phase that builds them starts.

## R1. Faculty categories
- Categories: Associate Professor, Assistant Professor, Guest Lecturer (examples given by the
  owner; more may be added by admin).
- Stored as a configurable list (designation records), never hardcoded.
- Category drives workload limits and eligibility through records, not code.
- Phase: 4 (Faculty).

## R2. Three preferences, each in a different semester
- A faculty member selects exactly three subjects (count is a setting; three is the owner's
  stated rule, and the earlier app also enforced three).
- Rule: the three selected subjects must belong to three different semesters.
  Example: one subject from 3rd semester, one from 5th, one from 7th. Two picks from the same
  semester are rejected.
- Once a semester is used by one pick, that semester is no longer selectable for the
  other picks.
- Enforced by the backend, not only by the screen.
- Phase: 7 (Preferences).
- OPEN: the 3rd, 5th and 7th example. Does "different semester" mean different semester
  number (3 vs 5 vs 7) only, or also different term or year?

## R3. Department visibility
- Faculty and coordinators see only their own department's data: subjects, rooms they are
  allowed to use, divisions, timetables, faculty list.
- Cross-department data is visible to admin only (college level).
- Enforced by the backend scope check on every read, not only by hiding menus.
- Tests: a faculty from department A cannot read department B by any endpoint.
- Phase: 1 (context and access), tested again in 14 (portals).

## R4. Notification after timetable generation (not on approval)
- When admin approves a faculty request, the faculty member is NOT notified immediately.
- The notification is sent only after the timetable has been generated (and, by our plan,
  published). Until then the faculty sees "approved, timetable pending" with no message.
- Phase: 12 (publication) for the trigger; 14 (portals) for the in-app notice.
- OPEN: "after the table has been generated" — is that after generation (draft), or after
  publication? The plan assumes publication, because a draft is not visible to faculty.

## R5. Subject booking
- When a subject is taken by a lecturer, other lecturers see it as "Booked" and cannot select it.
- Applies per subject offering and component (for example, a lab batch may still be open
  for a second lecturer, if the owner confirms).
- Phase: 7 (Preferences), with the lock enforced in the backend.
- OPEN, important:
  a. When is a subject "booked": when a faculty member submits a preference for it, when admin
     accepts it, or when the allocation is finalized?
     (Submitting only would let an unwanted lock happen when a form is later returned.)
  b. The owner wrote "when two lecturers select a particular subject". Does "two" mean the
     subject is booked as soon as a second person picks it, or is a single selection already
     "Booked"? The text suggests: first selection holds it, second is blocked. Needs confirming.
  c. If a booked form is returned for correction and the faculty drops the subject, the booking
     is released. Confirm.

## R6. Timetable generation: coordinator only
- Only the department coordinator may generate the timetable.
- Admin does NOT have the generate permission. Admin may still view published timetables and
  approve or publish if the owner keeps those with admin.
- Changes the earlier plan, which gave admin the generate action.
- Permission is data (role-permission records); the seed for the new system grants
  `timetable:generate` to COORDINATOR and not to ADMIN.
- Phase: 1 (permissions), enforced again in 10 (generation).
- OPEN: who approves and publishes? Current assumption: coordinator generates and reviews,
  admin approves and publishes. Confirm, because the owner removed admin from generation.

## Impact on earlier plan documents
- MASTER_PLAN section 2 (Phase 7): preference rules now include distinct-semester and booking.
- MASTER_PLAN Phase 1 and Phase 10: generation permission moves to coordinator.
- MASTER_PLAN Phase 12 and Phase 14: notification trigger is publication.
- Earlier open decision "exactly three preferences" is answered: three, each in a different
  semester (still needs the R2 OPEN point answered).

## Questions to answer (in order of importance)
1. R5a: when does a subject become "Booked": on submit, on admin accept, or on finalize?
2. R2: does "different semester" mean only the semester number, or also term and year?
3. R6: who approves and publishes if the coordinator generates?
4. R4: is the notification sent after generation or after publication?
5. R5b: is a subject booked by the first lecturer, or only once two lecturers choose it?
