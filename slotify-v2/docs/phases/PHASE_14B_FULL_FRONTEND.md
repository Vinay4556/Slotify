# Phase 14B — The rest of the screens

## Screens added
- Global working-context selector for academic year, term, department, semester and division; scoped roles remain pinned to their department. Term changes on timetable workflow screens are synchronized with this context.
- Faculty dashboard with self-only profile, preference review status and remarks, annual workload, term assignments (including draft/final status), and in-app notices. Email notifications are intentionally deferred.
- Administrator audit log with text search and cursor-based pagination.
- Academic setup: departments; years and terms; programmes, schemes (with the L-T-P notation) and semesters;
  semesters run in a term; divisions and batches; time rules (daily times, teaching days, periods, a division
  finishing early, and the term's checks).
- Rooms: rooms (seats, batches at once, owner, approval for practicals, in use); room types; when rooms are free
  per term; closures; each division's home room and usual lab.
- Faculty: members and their logins (administrator links them); designations and weekly limits per year;
  kinds of duty and each person's duties; joining, leave and relieving; guest lecturer terms (including
  "classes must end by"); availability with office corrections; workload status.
- Curriculum: subjects; a semester's curriculum with verification (administrator) and the parts and hours of
  each subject; offerings and the divisions or batches that take them; elective options and their seats.
- Users and roles: add users (temporary password shown once), new password, disable; what each role may do.
- Allocation: every class with its teacher; assign (with a reason when the teacher did not choose the subject);
  remove a draft; replace a final assignment from a date with a reason; make the allocation final.
- Preference review: accept, or send back with a reason; the administrator sets the term's limits.
- Timetable versions: compare with an earlier version (moved, added, removed, unchanged).
- Small screens: the menu folds behind a button; tables scroll sideways; forms stack.
- Printing a screen: header, menu, buttons and forms are left out.

## Serving
- The backend now serves the built screens from the same address as the API (SLOTIFY_WEB, default
  ../frontend/dist). Any page address opens the app; API addresses stay JSON. Needed because the sign-in
  cookie is same-site only.

## Checks that guard the screens
1. scripts/check-api.mjs: every API path and method the screens call exists in the backend.
   Runs with `npm test` in frontend. Proven to catch a missing route and a wrong method.
2. backend tests/screenContract.test.ts: the answers the screens read have the fields they read, on a real
   server with real data (teaching days, policy, roles, users, availability, workload, plan, generation,
   versions, sessions with HH:MM times, comparison, publication, published view, notices).
3. backend tests/webServing.test.ts: the screens and API from one address; no file outside the web folder.

## Mistake found and fixed
- Teaching days: the screen expected records, but the server sends a list of day names; every day would have
  shown as unticked. Found by reading the server code; now covered by a screen test and the contract test.

## Tests: 301 backend + 32 frontend, all passing; the build succeeds; a smoke run serves the real build.

## Not done, and why
- Not tested in a real browser: no browser can be run here. The screens are tested in a simulated browser
  (jsdom), which does not check layout, fonts, scrolling or printing.
- Printing not checked on the college's printers.
- Mobile layout checked by its rules (CSS) and the menu test only, not on a phone.
- Accessibility has labels and roles throughout, but no full audit was done.
- Long lists (hundreds of students or rooms) have no search or paging yet.
