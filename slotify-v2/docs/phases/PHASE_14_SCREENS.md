# Phase 14 — Screens (first version)

React + TypeScript, in `frontend/`. Design follows the university portal reference: white page, red header
and accents. The screens call the same API the tests use; nothing new was added to the backend.

## Built
- Sign in; a student with no password is offered activation by roll number; a temporary password forces a change.
- Frame: red header, left menu, sign out. The menu shows each role only what its permissions allow.
- Home: welcome and the person's notices (publication notices appear here).
- My timetable (teacher and student): the published week on a chosen date, with rooms and teacher names.
- Readiness (coordinator and administrator): every check, with "Must be fixed" first, in plain words.
- Generate (coordinator): try it without saving, or save a draft. Shows what was placed, what was not and why,
  in sentences rather than codes, plus the quality figures.
- Timetable versions (coordinator): the week as a grid; move or delete a class with a reason; a refused change
  lists the rules it would break; send for approval. A published version cannot be changed here.
- Approvals (administrator): approve, send back with a reason, or publish from a date. Shows how many people were told.
- My preferences (teacher): choose up to three subjects, each from a different semester; a full subject shows as booked.
- When I can teach (teacher): enter free and busy times; the office's corrections are shown with their reasons.
- Import sheets (administrator): choose what to import, upload, see what the file will do (new, changed, problem
  rows, records kept), then save. Nothing is saved before that.
- Reports: opens each printable report in a new tab.

## Tests: 23 frontend tests (vitest, jsdom) + 298 backend tests
Frontend covers: sign-in and activation; forced password change; the menu per role; readiness ordering;
generation blockers and plain-language reasons; refusing a change that breaks a rule; a reason being required;
a published version not being editable; approval needing a reason and publication needing a date;
preference limits (three picks, different semesters, booked subjects); availability with office corrections;
import preview, saving only on agreement, and refusing when a column is missing.

## Not built yet
- Academic setup, rooms, faculty, curriculum and user management screens (the API works; these are forms).
- Allocation screen (assigning teachers to divisions).
- Preference review screen for the coordinator.
- Comparing two versions on screen (the API exists).
- Mobile layout: the screens work on a small screen but are not designed for it.
- Printing from the browser has not been checked on the college's printers.

## How to run
- Backend: `cd backend && npm start` (port 4000).
- Frontend: `cd frontend && npm run dev` (port 5173; it passes /api to the backend).
- Build for deployment: `cd frontend && npm run build` (output in `frontend/dist`).
