# Spreadsheet Validation Report

Rules come from the importer source code (`import/rooms.ts`, `faculty.ts`, `subjects.ts`, `curriculum.ts`,
`students.ts`, `electives.ts`, `mapping.ts`), not from the headings alone.

## Summary per file
| File | Rows | Headers recognised | Result |
|---|---|---|---|
| 00_division_setup_REFERENCE_ONLY | 12 | n/a (no importer) | Reference only. Moved to `reference/`. |
| 01_rooms | 11 | all 8 | Valid. Capacities are unverified assumptions. |
| 02_faculty | 25 | all 5 (+ `remarks`, ignored) | **Fails on every row**: Designation and College Email are required and blank. |
| 03_subjects_odd_semesters | 26 → 24 | all 5 | Valid after removing 2 unused duplicate placeholders. |
| 03_subjects_even_semesters_TEMPLATE | 0 | all 5 | Header only. Moved to `templates_even/`. |
| 04/05/06_curriculum_sem3/5/7 | 8 / 8 / 6 | all 7 | Valid. Every code is in the catalogue with the same name, category and credits. L+T+P = credits on every row. |
| 07/08/09_students_sem3/5/7 | 16 each | all 3 | Valid. 48 unique roll numbers; divisions A–D; the division letter in each roll number matches the division column. |
| 10_elective_choices_sem5 | 16 | all 4 | Valid once options exist: all 16 Sem-5 students, one response each, 8 + 8. |
| 12/13/14 curriculum, 15/16/17 students (even) | 0 | all | Header only. Moved to `templates_even/`. |

## Checks performed (all files)
| # | Check | Finding |
|---|---|---|
| 1 | File names | Fine for import. Even-semester templates and the division reference were moved to their own folders so they cannot be uploaded by mistake. There is no file numbered 11 (not an error). |
| 2–3 | Column names, aliases, required columns | All headings map automatically to importer fields; no missing required columns. |
| 4 | Missing values | Faculty: `designation` and `email` blank in 25/25 rows (**blocker**). Nothing else is missing in a required field. |
| 5 | Duplicate records | None in any file. |
| 6 | Invalid email addresses | Every faculty email is blank; the importer requires `@kletech.ac.in`. |
| 7 | Duplicate staff codes | None. CSF001–CSF026 skip **CSF022** (confirm whether someone is missing). |
| 8 | Designation references | All blank. |
| 9 | Department references | Rooms use `CS`, so a department with code CS must exist. |
| 10 | Room types | `Classroom`, `Laboratory`: valid if those types are set up. |
| 11 | Room capacities | Whole numbers (65 / 60), but uniform values, so they need confirmation. |
| 12 | Practical approval | `yes`/`no`, accepted. Only Laboratory rooms say yes. |
| 13 | Subject codes | `26ECP309` (Deep Learning Lab) breaks the usual pattern (expected something like 26ECSP309), but it matches the scanned curriculum in the project docs, so it was kept as printed. Placeholders: XXECSE3XX, TESTPE4S7, TESTPE5S7. |
| 14 | Duplicate subjects | XXECSE4XX-PE4/-PE5 duplicate the Sem VII PE4/PE5 slots, which the curriculum fills with TESTPE4S7/TESTPE5S7. They were unused, so they were removed. |
| 15 | Curriculum semester references | Sem 3, 5 and 7 only; all ODD-compatible. |
| 16 | Curriculum codes missing from catalogue | None. |
| 17 | Semester parity | Correct. The backend refused to link Sem 4 to an ODD term (HTTP 422). |
| 18 | Division references | A–D only, matching the division reference list. |
| 19 | Roll-number duplicates | None, within files or across them. |
| 20 | Elective choices | Both codes exist in the catalogue; every student is in Sem 5; one response per student. |
| 21 | References to missing subjects/students | None. |

## Test placeholders (intentional, NOT official)
| Code | Where | Decision |
|---|---|---|
| XXECSE3XX "Professional Elective-1" | Sem V curriculum, slot PE1 | Kept. It is the printed placeholder for the elective slot; the real options are 25ECSE347 / 26ECSE346. |
| TESTPE4S7, TESTPE5S7 | Sem VII curriculum, slots PE4 / PE5 | Kept and flagged. Explicitly marked as test-only in the source. Replace with approved electives before real use. |
| XXECSE4XX-PE4, XXECSE4XX-PE5 | Catalogue only | Removed (unused duplicates). Still present in `originals/`. |

## Synthetic-data indicators
* Students: exactly 4 per division, and 8 full names recur across semesters (e.g. "Ishita Naik" in Sem 3C and Sem 5A). These are generated test records.
* Rooms: every classroom 65 seats, every lab 60.
* Faculty names look real, but staff codes CSF0xx are labelled test codes in the source README.
