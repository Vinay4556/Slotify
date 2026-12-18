# Amendment 05 — Context scope, admin override, finalization, duties and workload

## Owner answers (recorded)
1. Context is fixed at the start. Admin chooses academic year, term and department first;
   every query, screen, import, preference, allocation and report works only inside that
   selection. "Different semester" is therefore judged inside the selected term: the three
   picks of one faculty member must have three different semester numbers.
2. Admin may assign a faculty member who did not pick the subject, but must record a reason.
3. The coordinator finalizes the allocation.
4. Workload limits are set per academic year (not per term).
5. Faculty do more than their main subject. They may hold other duties, for example:
   - mini project evaluator,
   - lab coordinator (co-ordinator for a lab),
   - teaching in a first-year term,
   - any other duty the department names.
   The system must analyse all of them together.
6. Weekly limit: up to 18–20 hours per faculty member.

## 1. Context fixed at start (scope rule)
- Session starts with: academic year → term → department. Changing any of them resets the
  dependent selections and warns about unsaved work.
- The backend checks the department on every read and write. A department-A user asking for
  department-B data receives "not found", not a hint that it exists.
- Imports, subjects, faculty lists, rooms and divisions are all loaded and shown inside the
  chosen department only.

## 2. Preferences (inside the selected term)
- Three picks, three different semester numbers, one pick per semester.
- First valid submission books the subject in that semester. Later faculty see "Booked".

## 3. Admin override
- Admin may assign any eligible faculty member to a component, even if that person did not
  pick it.
- The override requires a written reason. It is stored with the assignment and shown on the
  final sheet and in the audit log.
- Overrides are listed on the coordinator's review screen.

## 4. Finalization
- Admin prepares allocation (picks, overrides, duties).
- Coordinator reviews and finalizes. Finalized allocation is locked; any change needs a new
  version with a reason.

## 5. Duties and all assignments in one analysis
A faculty member's load is the sum of every item below, for the academic year:

| Item type | Example | How it counts |
|---|---|---|
| Subject teaching | theory, tutorial, lab batch | weekly hours from the component |
| Lab coordination | lab co-ordinator for a lab | weekly hours entered by admin for the duty |
| Project / evaluation duty | mini project evaluator | weekly hours entered by admin |
| Term responsibility | teaching in a first-year term | counted with its own term's subjects |
| Other department duties | added by admin as a duty type | weekly hours entered by admin |

- Each duty type is a configurable record (name, weekly hours rule, which terms it applies to).
- Duties are assigned to faculty the same way as subjects, with the same checks.
- All items for the academic year are added, not just the main subject.

## 6. Workload calculation per faculty (per academic year)
- Weekly load = sum of all items active in that week's terms.
- Limit: 18–20 hours per week, set per category (see OPEN).
- Result: within limit, near limit (warning), over limit (blocked if the rule is HARD).
- Because the year spans two terms, the check uses the worst week of each term, so a load
  that is safe in the odd term but over in the even term is caught.

## 7. Output: final faculty sheet
For each faculty member for the academic year:
- Profile: name, short name, staff code, category, department.
- Teaching table: term, semester, subject, component, division/batch, weekly hours, source
  (preference or admin override with reason).
- Duties table: duty type, scope, weekly hours.
- Weekly load per term, limit, remaining, status.
- Service changes with dates (leave, relieving) and availability summary.
- Published timetable grid for each term.

Department index sheet: every faculty member with weekly load per term and status.

## OPEN questions (these need your decision)
1. Limit by category: is 18 hours for one category and 20 for another? Which category gets which?
   Or is 18–20 a range where the coordinator picks the limit per person?
2. Hard or warning: should going above 20 be blocked, or only warned?
3. Duty hours: for mini project evaluation or lab coordination, is the weekly hour value
   fixed by the department, or entered per person?
4. Does a lab coordinator duty also count the lab's own teaching hours, or only the coordination hours?
