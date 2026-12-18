# Slotify – Department Sheet Upload Package (Odd term: Sem III, V, VII)

Prepared 15 Nov 2026 from `Slotify_Updated_Department_Sheets.zip`. Checked against the actual
Slotify importers (`backend/src/import/*.ts`) and `docs/sheet-formats/FORMATS.md`, then test-imported through
the real Import API on an **isolated** Slotify instance (see `IMPORT_TEST_LOG.md`).

**The data is still TEST / UNVERIFIED data.** Student identities, roll numbers, room capacities, staff codes and
some course codes are assumptions made by whoever prepared the package (its own README says so). Import it only
into a test instance until the college confirms it.

## Folders
| Folder | Contents |
|---|---|
| `originals/` | Untouched copies of every file, plus the original ZIP. |
| `corrected/csv/` | Files to upload (UTF-8, no BOM, LF). |
| `corrected/xlsx/` | Same content as Excel. Codes and L-T-P are stored as text, so Excel cannot turn `3-0-1` into a date. Faculty blanks are highlighted yellow. |
| `templates_even/` | Header-only Sem IV/VI/VIII templates. **Do not upload** until filled. |
| `reference/` | Division list (A–D for III, V, VII). Slotify has no division import; create divisions in Academic Setup. |

## Before uploading (Academic Setup, as Admin)
1. Department with code **CS** (rooms refer to `owner_dept = CS`).
2. Room types whose name or code matches **Classroom** and **Laboratory**; Laboratory must allow practicals.
3. Academic year, then an **ODD** term.
4. Programme → curriculum scheme with notation **CREDIT_UNITS** (in every row L+T+P = credits).
5. Semesters **3, 5, 7** (parity ODD), each linked to the ODD term.
6. Divisions **A, B, C, D** in each of Sem 3, 5 and 7 for that term.
7. Designations that match the faculty list (needed only once the faculty sheet is completed).

## Upload order (Import Centre)
| # | File | Import | Choose in the form | Expected result |
|---|---|---|---|---|
| 1 | `01_rooms` | Rooms | Department CS | 11 new, 0 problems |
| 2 | `02_faculty` | Faculty | Department CS | **BLOCKED**: all 25 rows fail until designation and email are filled in (see MISSING_INFORMATION.md). Do not apply until then. |
| 3 | `03_subjects_odd_semesters` | Subject catalogue | Department CS | 24 new, 0 problems |
| 4 | `04_curriculum_sem3` | Curriculum | Semester 3, CREDIT_UNITS | 8 new lines |
| 5 | `05_curriculum_sem5` | Curriculum | Semester 5, CREDIT_UNITS | 8 new lines |
| 6 | `06_curriculum_sem7` | Curriculum | Semester 7, CREDIT_UNITS | 6 new lines |
| 7 | `07_students_sem3` | Students | ODD term, Semester 3 | 16 new |
| 8 | `08_students_sem5` | Students | ODD term, Semester 5 | 16 new |
| 9 | `09_students_sem7` | Students | ODD term, Semester 7 | 16 new |
| — | *Curriculum setup (not a sheet)* | | | In Sem 5, slot PE1: add elective options 25ECSE347 and 26ECSE346 with their seat numbers. |
| 10 | `10_elective_choices_sem5` | Elective choices | ODD term, Semester 5 | 16 assigned (8 + 8) |

Curriculum lines are imported as **UNVERIFIED**. An admin must verify them and enter component hours before
generating a timetable.

Re-uploading the same file is safe: in testing, every re-import showed only "unchanged/same" rows, and a
repeated elective upload reported all 16 rows as duplicates.
