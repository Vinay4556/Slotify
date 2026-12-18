SLOTIFY UPDATED DEPARTMENT DATA SHEETS – TEMPLATE / TEST DATA

This package adapts the previously supplied CSE odd-semester test dataset to the updated decisions:
- Semesters 3,5,7 for Odd; 4,6,8 for Even.
- No batches; students belong directly to divisions.
- Faculty provide ranked subject preferences in Slotify, not via spreadsheet.
- No faculty availability sheet.
- Faculty CSV includes an email column, intentionally blank because real institutional emails were not supplied. Fill and validate @kletech.ac.in addresses before account provisioning.
- Email verification/invitations are not part of the current onboarding phase.
- Department isolation: keep a separate copy of these files for each department.

FILES TO IMPORT (ODD)
01_rooms.csv – remove batch_capacity; confirm actual room data and owner_dept code.
02_faculty.csv – fill official email addresses; current staff codes/names are test data and must be verified.
03_subjects_odd_semesters.csv – subject catalogue transcribed from prior test dataset.
04_curriculum_sem3.csv, 05_curriculum_sem5.csv, 06_curriculum_sem7.csv.
07_students_sem3.csv, 08_students_sem5.csv, 09_students_sem7.csv.
10_elective_choices_sem5.csv – optional; only after elective options are confirmed.

EVEN SEMESTER TEMPLATES
03_subjects_even_semesters_TEMPLATE.csv and curriculum/student files for Sem 4,6,8 are header-only templates. Populate with approved data before import.

REFERENCE ONLY
00_division_setup_REFERENCE_ONLY.csv lists proposed divisions A-D for Sem 3,5,7. Create divisions in Academic Setup; do not upload this file unless the application explicitly supports division import.

IMPORTANT DATA WARNINGS
- The existing dataset is synthetic/test data, not official verified CSE data. Student identities, roll numbers, staff codes, room details/capacities and some course codes are assumptions.
- Semester VII TESTPE4S7 and TESTPE5S7 are test-only course codes; replace with approved electives.
- Semester V elective codes 25ECSE347 and 26ECSE346 need confirmation and must exist in the PE1 group before importing choices.
- Confirm L-T-P printed_structure interpretation with the department.
- Do not import faculty preference, faculty availability, batch, or combined multi-semester student sheets.
- Import preview/header compatibility must be checked against the current Slotify Import Centre. Adding email to faculty requires the backend importer to accept and validate that field. Do not assume these revised headers are already supported by the current app.

RECOMMENDED ORDER
1. Select department, academic year, Odd/Even term.
2. Create divisions in Academic Setup.
3. Import rooms.
4. Import faculty (after confirming importer supports email).
5. Import subject catalogue.
6. Import curriculum per semester.
7. Import students per semester.
8. Import elective choices only if applicable.
9. Review every preview and row-level warning before applying.
