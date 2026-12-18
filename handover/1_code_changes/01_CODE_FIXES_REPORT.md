# Code Fixes Report (Part A)

Base: `slotify-latest-review.zip` checkout. Patch: `slotify-fixes.patch` (apply from the project root with
`git apply slotify-fixes.patch` or `patch -p1 < slotify-fixes.patch`). Full copies of the changed files are in
`changed-files/`. No database change, no schema change, no batch functionality, no frontend change.

## Test results after the fixes
| Check | Result |
|---|---|
| Backend typecheck (`tsc --noEmit`) | pass |
| Backend tests (`npm test`) | **394 / 394 pass** (376 existing + 18 new), 0 fail |
| Frontend typecheck | pass |
| Frontend tests (`vitest run`) | **62 / 62 pass** |
| API contract check (`check-api.mjs`) | 203 calls against 184 routes, 0 problems |
| Login layout check | pass |
| Frontend production build | pass |
Every new test was run before its fix and **failed**, which reproduced the problem. All of them pass after the fix.

---
## 1. Shared-room double-booking across departments
**Root cause.** Each department generates and validates its timetable on its own. `timetable/service.ts`
(generation) and `timetable/edit.ts` (validation, used by edits and publication) only looked at the version
being built. Rooms with no owning department are shared, but nothing checked the other departments' timetables.
Reproduced: with one shared room, CS published Monday 08:00–11:00 in room SH101, and EC was then generated into
SH101 at exactly the same three hours.

**Fix.**
* New `timetable/crossDepartment.ts`. It works out which shared-room times other departments in the same term
  have **committed**: their latest PUBLISHED version, plus any newer SUBMITTED or APPROVED version that will replace
  it. Drafts are not reservations. Two departments may both draft; whoever submits first keeps the room. Times are
  compared as clock intervals, so departments with different period grids are handled correctly.
* **Generator** (`engine.ts`, `service.ts`): a shared room held by another department is not offered at
  overlapping times. A session that cannot be placed reports `ROOM_TAKEN_BY_OTHER_DEPARTMENT`.
* **Validator** (`validate.ts`, `edit.ts`): reports an H2 violation such as "room SH101 is already used by another
  department's timetable on MON 08:00-09:00". This covers the Validation view, manual edits and publication.
* **Submit and approve** (`publish.ts`): re-checked **inside the transaction**, so two departments submitting at
  the same moment are serialised and the second is refused with `409 ROOM_CONFLICT_OTHER_DEPARTMENT`.
* **Isolation kept.** Messages name only the room and time, never the other department, teacher or subject. A
  coordinator still cannot read another department's sessions.

**Tests added** (`tests/sharedRooms.test.ts`, using the fixture `tests/support/twoDepartments.ts`):
1. A department is not generated into a shared room another department has published.
2. With two shared rooms, the second department uses the free room, with no overlap, and publishes cleanly.
3. A stale draft is refused at submit (409) and at publish (409). Validation shows the H2 conflict. The
   message does not leak the other department's data. Sessions stay unreadable across departments.
4. Approval re-checks: two conflicting submissions cannot both be approved; returning one clears the other.
5. Rooms owned by a department are unaffected (the existing own-rooms rule is preserved).

## 2. Coordinator readiness data leakage
**Root cause.** `readiness/service.ts`:
* `timetableRules()` took the **latest version of the whole term**, from any department. A coordinator saw
  another department's version number, unplaced count and quality, and could even get `ready: true` (and pass the
  generator gate) from another department's version. This was reproduced.
* The FACULTY-DATA rule listed every assigned teacher without a designation **from all departments**. The
  coordinator saw other departments' faculty names.

**Fix.** For a department-scoped reader, only versions with `dept_id` equal to their own department are used.
Historical term-wide versions (`dept_id` null) are shown only to the administrator. FACULTY-DATA skips other
departments' profiles. Ties between versions with equal numbers are broken by id, so the result is
deterministic. The administrator still sees everything.

**Tests added** (`tests/readinessIsolation.test.ts`):
1. Each coordinator sees its own version number (CS v3, EC v1).
2. A department with no saved version is not shown another department's version.
3. No CS identifier (subject, teacher, department, programme, scheme) appears anywhere in EC's report. CS and
   the administrator still see the CS warning.
4. EC's unplaced sessions do not change CS's TIMETABLE-HARD status, and the reverse.
5. Faculty and students receive 403 from the readiness API.
6. The dashboard APIs (allocation readiness, version list) refuse or hide other departments in the backend.

## 3. Import permissions
**Root cause.** `http/importRoutes.ts` gated **every** import category with `rooms.manage`. Removing room
management from administrators blocked faculty, student and curriculum imports. Removing `faculty.manage` or
`academic.write` did not block the imports that write that data. Separately, the room-import service did not
check the upload's kind, so `GET /api/import/rooms/uploads/<id>` returned a **faculty** upload, including its
email column. The faculty, subject, curriculum, student and elective services already checked the kind.

**Fix.** Each category now needs the same permission as entering that data by hand, plus `users.manage` where
the import creates sign-in accounts:
| Import | Permissions required (route) |
|---|---|
| Rooms, home-room suggestion/confirmation, room mapping templates | `rooms.manage` |
| Faculty (creates Faculty logins) | `faculty.manage` + `users.manage` |
| Subject catalogue, curriculum, elective choices | `academic.write` |
| Students (creates student logins) | `academic.write` + `users.manage` |
The existing **ADMIN-only** rule inside every import service is unchanged, so the legitimate workflow is the same
as before: the administrator imports. Default grants already give the administrator all of these permissions,
so nothing changes for a standard installation. Room uploads are now only reachable through the rooms endpoints.

**Tests added** (`tests/importPermissions.test.ts`, covering all 7 categories):
1. An administrator with default grants can use every category.
2–4. Removing `rooms.manage`, `faculty.manage` or `academic.write` from administrators blocks exactly the
   categories that need it and no others.
5. Coordinators, faculty and students get 403 for every category, even when granted all the matching permissions.
6. A faculty upload cannot be read, mapped or applied through the rooms endpoints, and the reverse.
7. Reading or applying an upload needs the same permission as creating it.

## 4. Duplicate frontend folder `Slotify-Claude/`: findings (NOT deleted)
| Check | Finding |
|---|---|
| References | None. No script, configuration, test, documentation or server path mentions `Slotify-Claude`. The server serves `frontend/dist` (`server.ts`), the API checker scans `frontend/src`, and the login check reads `frontend/...`. |
| Age | Every file is older than its counterpart in `frontend/` (newest source 2026-11-10, compared with 2026-11-12 to 2026-11-15). |
| Content | 23 of its pages and components differ from `frontend/`. It lacks `OfficialTimetable.tsx`, `timetable-preview.tsx` and 2 tests. Its `public/assets` is empty, so the KLE logos are missing. |
| Removed feature | It still contains `MyAvailability.tsx`, which calls `PUT /api/faculty/profiles/:id/availability`. That endpoint no longer exists, and faculty availability submission is excluded by your business rules. |
| Unique work worth keeping | None found. Nothing in it is missing from `frontend/`, except the deliberately removed availability page. |
| Package | Same package name (`slotify-frontend`) and scripts as `frontend/`, which risks someone running or editing the wrong tree. |
**Conclusion: safe to remove.** Recommended: move it out of the project into a dated archive rather than
deleting it outright. It was **not** deleted, waiting for your approval.

## Remaining limitations
* Cross-department checks cover **rooms**. Faculty belong to one department and allocation already enforces
  that, so cross-department teacher clashes are not possible through the normal workflow. They are not
  re-checked across departments.
* The term timetable is weekly. The effective dates of other departments' published versions are not compared,
  so a room held by any committed version in the term counts as busy for the whole term (conservative).
* Two departments whose conflicting versions were **both** already submitted or approved before this fix will
  block each other's approval until one is returned. This is shown in test 4.
* The readiness "timetable is current" check still looks at changes to shared tables (e.g. any department's
  assignments) when deciding if a saved version is out of date. It can say "generate again" after another
  department's change. It leaks no names or data, only a yes/no flag.
* The version list (`/api/timetable/terms/:id/versions`) still shows historical term-wide versions
  (`dept_id` null, pre-department data) to coordinators. Only new department versions are isolated.
* The Import Centre menu is shown to every administrator. If an administrator's grants are reduced, sections they
  lack permission for show a 403 message rather than being hidden. No frontend change was made.
* Not tested in a browser. All tests are automated backend API tests plus the existing frontend tests.
