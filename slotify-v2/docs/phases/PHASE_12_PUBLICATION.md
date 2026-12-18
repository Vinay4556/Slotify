# Phase 12 — Review, approval and publication

## Flow
1. Coordinator generates a draft (Phase 10) and edits it (Phase 11).
2. Coordinator submits the draft for approval. Status: SUBMITTED.
3. Administrator approves (status APPROVED) or returns it with a reason (back to DRAFT).
4. Administrator publishes an approved version from an effective date (w.e.f.), inside the term.
   Status: PUBLISHED. Earlier published versions keep their dates; two publications may not start on the same date.
5. Each affected teacher (their profile is linked to a login) and each student of an affected division receives an
   in-app notification.

## Views
- Published timetable on a date (GET /api/timetable/terms/:id/published?date=YYYY-MM-DD):
  - coordinator and administrator: every class of the department (coordinator) or term (administrator);
  - teacher: only their own classes;
  - student: only their own division, with the room and the teacher's name (agreed in the design).
- Notifications (GET /api/notifications): the person's own, newest first.

## Rules
- Only the coordinator submits; only the administrator approves, returns and publishes.
- Editing never changes an existing version. An edit of a published version creates a new draft from it.
- A timetable applies from its effective date until the next published one starts.

## Tests: 290 passing (4 new, tests/publish.test.ts)
- Submit and approve roles; approval needed before publication.
- Return with a reason; correction and resubmission.
- Publication date inside the term; teacher notified; each person's view (teacher, coordinator, before the date).
- Editing a published timetable leaves it unchanged; a second publication applies from its own date.

## Not built yet (later phases)
- Official reports and the college's printed formats (Phase 13).
- The coordinator and student screens (Phase 14).
- Notifications by email, SMS or WhatsApp (later, as agreed).
- Who approves is the administrator by default; this follows the permission setup and can be changed there.
