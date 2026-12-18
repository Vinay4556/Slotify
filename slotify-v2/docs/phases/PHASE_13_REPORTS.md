# Phase 13 — Official reports (first version)

## Built (printable HTML, A4 landscape; text is escaped)
1. Class timetable (GET /api/reports/class-timetable?section_id=&date=): the division's grid, days by time,
   with the lunch column placed where it falls, room and teacher on each class, the legend (codes, subjects,
   teachers), the class heading, the term and the w.e.f. date. Uses the timetable published on that date.
2. Subject allotment (GET /api/reports/allotment?term_id=&semester_id=): each subject with its printed L-T-P,
   category, hours per week (theory/tutorial and practical, from the components), credits, and the teachers of
   each division.
3. Curriculum structure (GET /api/reports/curriculum?semester_id=): the printed table with serial, code,
   course, category, L-T-P, credits, elective group, and the totals.
4. Faculty workload (GET /api/reports/faculty-workload?year_id=&dept_id=): each teacher's teaching and duty hours,
   total, limit with tolerance, and the status.

## Who may print
- The coordinator and the administrator (reports.generate). Teachers and students cannot.
- A coordinator sees only their own department.

## Important: the layouts are modelled on your scan, not the college's official forms
- Built from the scanned timetable, allotment and curriculum pages.
- The college's own formats must be checked against these and corrected before they are official.
- Titles, column names and notes need the college's wording. Send one sample of each official report.

## Known gaps
- Teaching hours in the workload report are partial until every assignment is entered.
- The class timetable shows the division's own classes only; batch-level detail appears as "(A1)" etc.
- No PDF file is produced; the printed page is produced by the browser's print function.

## Tests: 298 passing (8 new, tests/reports.test.ts)
- Escaping of markup in names; class timetable content; no published timetable message; allotment content;
  curriculum totals; faculty workload content; names with markup shown as text; teachers and students refused.
