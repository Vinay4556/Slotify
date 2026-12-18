# Sheet formats for the system

Every sheet is CSV (.csv) or Excel (.xlsx). The first row holds the column headings. The heading words below
are the ones the system recognises (capitals, spaces and punctuation do not matter: "Room Code", "room_code"
and "ROOMCODE" are the same). Columns not listed are shown as "not used" and ignored.
Example files are in this folder. Files marked EXAMPLE_ONLY contain invented people, not college data.

## 1. Rooms (`rooms_example.csv`)
| Column | Required | Value |
|---|---|---|
| room_code | yes | Room code, e.g. MB104, LAB 1, PROJECT LAB. Must be unique. |
| room_type | yes | A room type already set up in the system: Classroom or Laboratory (name or code). |
| room_name | no | Name as shown on the timetable. |
| capacity | no | Number of students the room seats. Blank = not given (shown as a warning). |
| batch_capacity | no | Labs only: how many batches can practise at the same time. Blank = not given. |
| location | no | Building or block. |
| owner_dept | no | Department code, e.g. CS. Blank = shared by all departments. |
| equipment | no | Separate items with a semicolon: `Projector; Oscilloscope`. |
| practical_approved | no | yes or no. Only for types that host practicals. |
Rules: a room type or department not yet set up is reported as a problem row. Changes to existing rooms are
shown and need approval.

## 2. Curriculum, one semester (`curriculum_SemV_example.csv`)
Upload needs a semester and the notation of its printed figures (credit units or hours). It must match the scheme.
| Column | Required | Value |
|---|---|---|
| course_code | yes | Course code as printed, e.g. 25ECSC304. Placeholder elective codes are kept as printed (XXECSE3XX). |
| course_name | yes | Course title. |
| serial | no | Row number of the printed table. |
| category | no | PC, PE, PW, HSS, etc., as printed. |
| printed_structure | no | L-T-P as printed, e.g. 3-0-1 or 0-0-1.5. Kept as text; never converted to hours. |
| credits | no | Credits as printed. |
| elective_group | no | Group code for an elective slot, e.g. PE1. Leave blank for other subjects. |
Columns not used: contact hours, ISA, ESA, totals, exam duration. Hours for teaching are entered separately.

## 3. Subject catalogue (`subjects_example.csv`)
| Column | Required | Value |
|---|---|---|
| course_code | yes | Course code. |
| course_name | yes | Course title. |
| short_name | no | Short name for timetable cells, e.g. CNS. |
| category | no | As in the curriculum. |
| credits | no | Default credits. Each year's curriculum keeps its own copy. |
Note: a curriculum upload already creates the subjects it lists. This list is needed for subjects that are not
in a curriculum, such as elective options.

## 4. Faculty list (`faculty_example.csv`)
| Column | Required | Value |
|---|---|---|
| Staff Code | yes | College staff code. Must be unique. |
| Faculty Name | yes | Full name as it should appear. |
| Designation | yes | Designation code or name already set up in the system. |
| College Email ID | yes | Unique, valid email address ending in `@kletech.ac.in`. |
| short_name | no | Short name, e.g. Neha N. |
Rules: rows create or update a faculty profile and a linked Faculty login. The institutional email is the
login ID. Re-imports match by email or staff code and update the existing linked account. Invalid rows are
reported individually; other valid rows can still be saved. Imported accounts start with a hashed,
unrevealed temporary credential, so an administrator must issue a one-time password from Users before the
faculty member's first sign-in. Passwords are never included in the import report. No email verification,
invitation, activation link, or automated password-reset email is sent.

## 5. Student list (`students_EXAMPLE_ONLY.csv`)
Upload needs the term and the semester.
| Column | Required | Value |
|---|---|---|
| roll_no | yes | College roll number (or USN). Must be unique. |
| name | yes | Student's full name. |
| division | no | Division letter, e.g. A. Must exist for that semester and term. |
Rules: students activate their own account by roll number on first sign-in (see the design notes).

## 6. Elective choices from the Google Form (`elective_choices_EXAMPLE_ONLY.csv`)
Export the form responses as CSV from Google Forms, then rename the columns to these headings.
| Column | Required | Value |
|---|---|---|
| timestamp | yes | Time of the response, e.g. 2026-08-01 10:00:00. Used for first-come order. |
| roll_no | yes | Student's roll number (must be in the student list for that semester). |
| option_code | yes | The chosen subject's course code, e.g. 25ECSE347. |
| elective_group | no | The slot, e.g. PE1. Needed if an option code appears in two slots. |
Rules: the first valid response takes a seat; a full option is not assigned and the student is asked to choose again.
Options and their seat numbers must be entered first (not in this file).

## 7. Timetable heading, for home-room suggestions (`timetable_SemV_B_example.csv`)
Export the division's timetable sheet (CSV or Excel). The system reads only these lines; the rest of the grid
is ignored.
- `Class: V Semester, B.E. - B DIV.` gives the semester and division.
- `Lecture Hall No. MB204` gives the room (must exist in the room list).
Suggestions are saved only after the administrator confirms them.

## What the college must supply (the scan does not contain these)
- Room capacities, batch capacities and room equipment (rooms 1).
- Designations and staff codes for each teacher (faculty 4).
- Student roll numbers and names, and their divisions for each semester (students 5).
- Elective seat numbers for each option in each term (elective options).
- Lab batch rules and hours for each subject part (components; entered in the system, not in a sheet).
- Confirmation of the two open facts: "Bath" means Batch (confirmed), lunch is 60 minutes (confirmed).

## Before uploading
1. Save the file as CSV (UTF-8) or Excel (.xlsx). Do not use .xls or PDF.
2. Put the headings in the first row, exactly as above.
3. Remove merged cells, totals rows and notes below the table.
4. Keep one row per room, subject, teacher or student.
