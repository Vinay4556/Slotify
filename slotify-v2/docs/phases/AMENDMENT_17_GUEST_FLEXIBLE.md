# Amendment 17 — Guest lecturers: no fixed rules, all limits entered per person

## Owner clarification (recorded)
There is no fixed rule for guest lecturers. The system must not assume:
- a fixed number of hours for a guest lecturer;
- that a guest follows the same availability pattern as regular faculty;
- any other fixed guest rule.
Guest assignments are handled flexibly, based on the college's actual requirements and the
guest's actual availability.

## Superseded
The following earlier decisions are NO LONGER fixed rules. They were examples taken from the
conversation and must not be built into the program as defaults:
- Amendment 07: 12–14 hour band.
- Amendment 08: 14-hour absolute maximum; morning-only window ending at 12:30.
- Amendment 09: maximum 4 teaching days per week across subjects; sessions only for assigned divisions.
Those values can still be entered for a particular guest, but only as that guest's own record.

## How it works instead

### 1. A guest lecturer is a faculty profile with a flexible "engagement" record
Each guest lecturer has an engagement record, entered by the admin or coordinator, with
optional fields that are set only when they apply:
- weekly teaching hours (minimum and/or maximum, or none);
- maximum teaching days per week (or none);
- allowed time windows (any time, or specific windows, or morning only, as the college decides);
- the subjects and divisions assigned to them;
- the effective period of the engagement (start and end dates);
- free-text reason or note.
A blank field means "no limit set", never "a default limit".

### 2. The system enforces only what is entered
- If a limit is entered, the system enforces it like any other rule (blocked or warning, as the
  admin chooses for that record).
- If a limit is not entered, the system does not invent one. The timetable shows
  "no limit entered" so the coordinator can confirm.

### 3. Availability is per person, not per category
- A guest lecturer's availability is whatever they or the admin submit for them, like regular faculty.
- The system does not assume a guest is available only in the morning, or any other pattern.

### 4. Workload is per person
- Guest hours are counted in the same workload calculation as regular faculty, using the limits
  entered on their record (not a category-wide limit).

### 5. Coordinator confirmation before generation
- Before generating a timetable, the readiness check lists every guest lecturer with
  "no limit entered" so the coordinator explicitly accepts or fills in their constraints.

## Effect on the plan
- Phase 4: remove category-based guest limits; add the engagement record.
- Phase 8: allocation checks the engagement record of the person being assigned.
- Phase 9: readiness lists guests with missing constraints; rules read the record, never a constant.
- Phase 10: generator uses only entered constraints.

## OPEN
- Should a "no limit entered" guest be allowed into a timetable only after the coordinator
  confirms, or allowed with a warning?
