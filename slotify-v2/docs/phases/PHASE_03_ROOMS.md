# Phase 03 — Rooms and resource availability

## Goal
Know which rooms exist, what they can host, when they are free, and which room each division uses on
a given date, so later phases can place sessions in rooms that genuinely fit.

## Built
- Tables: room_types, rooms, room_availability (per room, per term), room_service_periods (dated
  outages: out of service, under maintenance, reserved), section_room_assignments (dated home room and
  default lab per division), permission_catalogue (memory of which permissions have been seeded).
- Permission `rooms.manage` (admin by default). Reads use `academic.read`, so coordinators and faculty
  can see rooms and their status.
- Suitability rules (`rooms/fit.ts`, pure). Each check returns OK, BLOCKED or UNKNOWN:
  active room; capacity against strength; exact room type when a component needs one; practical use
  (type must support practicals and the room must be approved); availability for the slot; outages on
  the date. A room is usable only if every check is OK. Missing facts are UNKNOWN, never a pass.
- Ranking: usable rooms first, then fewest unknowns, then the smallest room that fits.
- Routes under `/api/rooms`: room types, rooms, availability (replace per room and term), outages,
  division rooms, suitable-room search, and readiness checks.

## Rules applied (owner's answers and the plan)
- No room data is assumed. A room with no availability recorded for a term is UNKNOWN, not available.
- A room cannot be approved for practicals unless its type supports practicals.
- Availability windows: an UNAVAILABLE window may sit fully inside an AVAILABLE one (a break). Windows
  that partly overlap with different statuses are refused as ambiguous.
- Outages of one room may not overlap each other.
- Division rooms are dated. Two home rooms for one division and purpose may not overlap in time.
- Rooms are shared by default. A room with an owning department is visible only to that department,
  and a division can use it only from that department. (Assumption: Q8 is still open. This is the
  default until the college confirms.)
- A scoped user cannot read or change another department's division rooms, and gets "not found".

## Upgrade safety (found while testing)
- Permissions are seeded once and remembered, so an admin's deliberate removal is not undone at restart.
- An installation from before this version is upgraded from an explicit list of the permissions it
  already had. Only `rooms.manage` is added for it.
- A fresh installation receives the full set of defaults.

## Fixed during this phase
- The grant audit entry put a long list of permission names into a short id field. Found by the first
  test run. Changed to a short id; the list goes in the summary.
- Availability validation first refused every break inside a working window. Corrected: containment is
  allowed; partial overlaps are refused.

## Tests: 112 passing (npm test in backend)
- Rooms, unit (9): suitability per check, practical rules, types, availability cover, outages, ranking.
- Rooms, HTTP (12): room types and rooms; practical approval rules; sharing and ownership visibility;
  unknown availability; contradictory windows; unavailable break and maintenance; outage overlaps;
  ranking; dated home rooms and ownership; readiness warnings; upgrade of an old installation; a
  removed permission staying removed.
- Earlier phases: 79.

## Revision after owner answer (Amendment 21)
- Room capacity = students. Lab batch capacity added as a separate field, checked only for sessions that need several batches at once.
- Tests: 113 passing (one more than before).

## Not included (deliberately)
- Component room-type requirements: they belong to the curriculum (Phase 5). The check exists and
  takes the requirement as input.
- Session-level room booking: sessions come in Phase 10. Their room use will register as a slot/room
  usage guard, as slots did in Phase 2.
- Room double-booking across divisions in home rooms: home rooms may be shared; conflicts are a
  generation rule (Phase 10), not a record rule.

## Open items carried forward
- Q8: are rooms shared across departments by default? Current default: shared unless owned.
- Q5: approve and publish rights (Phase 12).
- Q13: strictness above tolerance (Phase 9).

## Next
Phase 4: faculty profiles, service periods, availability submissions, workload rules.

## Revision 3: access audit fixes (before Phase 4)
Found by a cross-department probe, then fixed, each with a test (tests/roomScope.test.ts):
1. Division rooms of another department could be listed. Now 404.
2. Outages of another department's room could be read. Now 404.
3. Another department's room could be edited with room permission. Now 404.
4. Availability of another department's room could be changed. Now 404.
5. Outages could be added or changed on another department's room. Now 404.
6. Readiness warnings named other departments' divisions. Now limited to the user's own divisions.

Rules now in force:
- A department user sees and changes only rooms owned by their own department.
- Shared rooms (no owner) are read-only for departments; the administrator changes them (403 for others).
- A department cannot give a room to another department or take ownership of one.
- A division is visible to a department only when its semester belongs to that department.
- Reading or changing another department's data always returns "not found", never a hint that it exists.

Tests: 121 passing (8 new scope tests).
