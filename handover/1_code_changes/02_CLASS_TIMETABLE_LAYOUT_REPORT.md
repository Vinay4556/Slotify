# Class timetable in the official layout (all departments, semesters, divisions)

Applies on top of the Step 5 fixes (`slotify-fixes.patch`). Apply from the project root:
`git apply class-timetable-official-layout.patch` (or `patch -p1 < ...`).

## What changed
* New `backend/src/reports/classTimetable.ts`: one pure layout used for every division. Header (university, campus,
  department), "TENTATIVE TIME-TABLE", class line, term line, lecture hall, w.e.f. date; days as rows; the
  department's periods as columns (12-hour labels, e.g. 01.30 – 02.30); a lunch or break that every working day
  shares is one merged vertical cell; multi-period sessions (labs, project blocks) span their periods; tutorials
  shown as "-T"; a room is shown only when it differs from the lecture hall; two-column CODE / SUBJECT NAME /
  FACULTY legend. Nothing in it names a subject, room or department.
* Everything comes from data: periods and lunch from the department time grid, working days (including Saturday)
  from the department policy, degree from the programme, year from the academic year, lecture hall from the
  division's home room, legend in curriculum order with every teacher of the subject. Institution name, tagline
  and campus are one constant (`INSTITUTION`).
* `GET /api/reports/class-timetable?section_id=…&version_id=…`: optional version, so a coordinator or
  administrator can print a saved version that is not yet published (marked "Draft for review"). The version must
  belong to the division's term and department, otherwise 404.
* **Bug fixed:** the report used the term's latest published version from any department, so a division could
  show another department's timetable (or nothing). It now uses the division's own department's version
  (a historical term-wide version only if the department has none).
* Reports screen: divisions are named with their semester ("Sem 3 – Division A"; before, every semester showed
  just "Division A"), and a "Timetable" choice opens the published timetable or a chosen saved version.

## Tests
| Check | Result |
|---|---|
| Backend typecheck | pass |
| Backend tests | 403 / 403 (394 + 9 new) |
| Frontend typecheck | pass |
| Frontend tests | 64 / 64 (62 + 2 new) |
| API contract check | 205 calls, 184 routes, 0 problems |
| Login layout check, production build | pass |
New tests: clock labels, w.e.f. wording, cell titles; header fields; lab spanning two periods; merged lunch;
a short Saturday without lunch is not merged; legend split; draft marking; escaping; correct department version
(fails on the old code); draft printing limited to the own department; Reports screen link and labels.

## Limits
* The lecture hall shows "—" until a division home room is recorded. The scheduler still does not keep a division
  in its home room, so other rooms appear in the cells.
* The department time grid has one end time for all working days, so a half-day Saturday needs a separate change.
* Not checked in a browser; the preview page was produced through the report endpoint.
