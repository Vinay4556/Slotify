# Amendment 12 — Duplicate code warning, sharing default, resource-based scheduling

## Owner answers (recorded)
1. Same course code twice inside one department in one semester: show a WARNING for the
   admin to check. Not blocked.
2. Theory and tutorial: divisions do NOT all run at the same time by default. Sharing a slot
   is a per-department setting (configurable), off by default.
3. Labs and other sessions: scheduling uses the available resources (rooms, lab machines,
   faculty) so that no conflict occurs. Sessions are not forced into the same slot.

## Rules

### R-DUP: duplicate course code (inside one department, same semester)
- Result: WARNING on the admin's screen with both records listed.
- Admin chooses: keep both (with a note), or fix one. Admin's choice is recorded.
- Across departments, the same code is always allowed (Amendment 11).

### R-SHARE: sharing a time slot
| Session type | Default | Configurable per department |
|---|---|---|
| Project (mini, major) and group sessions | Shared allowed | Yes |
| Theory | Not shared | Yes |
| Tutorial | Not shared | Yes |
| Ordinary lab batch | Not shared | Only if the lab has enough rooms and machines |

- When sharing is off, each division's session gets its own slot.
- When sharing is on, the generator may place the group in one slot, and every participating
  division still passes the room, faculty and availability checks.

### R-RESOURCE: scheduling from available resources
- The generator chooses a slot, room and faculty for each session from what is free.
- A session is placed only where its room, faculty, division and batch are all free.
- Labs: the number of lab rooms and machines per lab is a record. Batches are placed so that
  the number of parallel lab batches never exceeds the free lab capacity.
- If the resources cannot fit everything, the system reports the blocker instead of forcing a clash.

## Effect on earlier plan
- Phase 5: duplicate code check creates a warning record.
- Phase 9: sharing-rule records and the lab capacity check.
- Phase 10: generator uses free-resource search, never forced overlap.

## OPEN
- None on these three points. Phase 0 still needs the stack confirmation.
