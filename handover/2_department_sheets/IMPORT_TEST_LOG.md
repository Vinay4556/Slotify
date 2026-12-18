# Import Test Log – isolated Slotify instance

## How this was tested (read first)
* **API testing, not browser testing.** No browser automation was available in this environment. Every upload
  went through the **real HTTP Import API** that the Import Centre screens call (`POST /api/import/<kind>/uploads`
  → preview → `POST .../apply`), signed in through `/api/auth/login` with a session cookie. Validation was not
  bypassed, and nothing was written into the JSON files directly.
* The only step outside the HTTP API was creating the first administrator in the empty test folder, using
  Slotify's own `bootstrapAdmin` function (what `npm run create-admin` runs).
* Code under test: the `slotify-latest-review.zip` checkout (backend unchanged).

## Data protection
| Step | Result |
|---|---|
| Active data folder | `backend/data` (50 table files: 1 admin, 1 department, 12 divisions, …) |
| Backup | Full copy plus SHA-256 checksums of every file, taken before the test |
| Isolated instance | `SLOTIFY_DATA=<separate folder> PORT=4100 npx tsx src/server.ts` |
| Proof that the isolated folder was in use | The process environment shows the separate folder; the test sign-in created a session row and LOGIN_SUCCESS/PASSWORD_CHANGED audit rows **in the isolated folder** |
| Active data after the test | Checksums verified **unchanged** after setup, after all imports and after the generation attempt |

## Test reference data (isolated instance only; fictional)
Department CS "Computer Science (TEST DEPT - isolated)"; year 2026-27; ODD term 2026-08-01..2026-12-15; room types
Classroom and Laboratory (practicals allowed); programme BE-CS-TEST; scheme TEST-2026 (CREDIT_UNITS); semesters 3, 5, 7
linked to the term; divisions A–D in each (12). No faculty, emails or official records were created.
Parity check: linking a Sem 4 (EVEN) semester to the ODD term was refused with HTTP 422.
Elective options for PE1 (25ECSE347, 26ECSE346) were added with **seats left blank** (no seat numbers were invented).

## Upload results
| Upload | Preview counts | Problems | Applied |
|---|---|---|---|
| 01_rooms.csv | new 11, changed 0, unchanged 0, problems 0 | 0 | created 11, updated 0, problems_skipped 0, not_in_file_untouched 0 |
| 02_faculty.csv | new 0, changed 0, same 0, problems 25 | 25: College email must be a valid address ending in @kletech.ac.in | created 0, updated 0, logins_created 0, problems_skipped 25, not_in_file_untouched 0 |
| 03_subjects_odd_semesters.csv | new 24, changed 0, same 0, problems 0 | 0 | created 24, updated 0, problems_skipped 0, not_in_file_untouched 0, curriculum_lines_changed 0 |
| 04_curriculum_sem3.csv | new 8, changed 0, same 0, problems 0 | 0 | lines_created 8, lines_updated 0, subjects_created 0, problems_skipped 0, not_in_file_untouched 0, all_unverified True |
| 05_curriculum_sem5.csv | new 8, changed 0, same 0, problems 0 | 0 | lines_created 8, lines_updated 0, subjects_created 0, problems_skipped 0, not_in_file_untouched 0, all_unverified True |
| 06_curriculum_sem7.csv | new 6, changed 0, same 0, problems 0 | 0 | lines_created 6, lines_updated 0, subjects_created 0, problems_skipped 0, not_in_file_untouched 0, all_unverified True |
| 07_students_sem3.csv | new 16, changed 0, same 0, problems 0 | 0 | created 16, accounts_created 16, updated 0, problems_skipped 0, not_in_file_untouched 0, passwords_set_by_admin 0 |
| 08_students_sem5.csv | new 16, changed 0, same 0, problems 0 | 0 | created 16, accounts_created 16, updated 0, problems_skipped 0, not_in_file_untouched 0, passwords_set_by_admin 0 |
| 09_students_sem7.csv | new 16, changed 0, same 0, problems 0 | 0 | created 16, accounts_created 16, updated 0, problems_skipped 0, not_in_file_untouched 0, passwords_set_by_admin 0 |
| 10_elective_choices_sem5.csv (before options exist) | assigned 0, full 0, duplicate 0, problems 16 | 16: Option 25ECSE347 is not offered in this semester's elective slots | not applied (preview only) |
| 10_elective_choices_sem5.csv | assigned 16, full 0, duplicate 0, problems 0 | 0 | recorded 16, full_asked_to_choose_again 0, duplicates_not_used 0, problems_skipped 0 |
| 01_rooms.csv RE-IMPORT | new 0, changed 0, unchanged 11, problems 0 | 0 | created 0, updated 0, problems_skipped 0, not_in_file_untouched 0 |
| 03_subjects RE-IMPORT | new 0, changed 0, same 24, problems 0 | 0 | created 0, updated 0, problems_skipped 0, not_in_file_untouched 0, curriculum_lines_changed 0 |
| 05_curriculum_sem5 RE-IMPORT | new 0, changed 0, same 8, problems 0 | 0 | lines_created 0, lines_updated 0, subjects_created 0, problems_skipped 0, not_in_file_untouched 0, all_unverified True |
| 08_students_sem5 RE-IMPORT | new 0, changed 0, same 16, problems 0 | 0 | created 0, accounts_created 0, updated 0, problems_skipped 0, not_in_file_untouched 0, passwords_set_by_admin 0 |
| 10_elective_choices RE-IMPORT (preview) | assigned 0, full 0, duplicate 16, problems 0 | 0 | not applied (preview only) |
| ORIGINAL 01_rooms.csv (BOM+CRLF) preview only | new 0, changed 0, unchanged 11, problems 0 | 0 | not applied (preview only) |
| ORIGINAL 03_subjects preview only | new 2, changed 0, same 24, problems 0 | 0 | not applied (preview only) |
| XLSX 01_rooms.xlsx preview only | new 0, changed 0, unchanged 11, problems 0 | 0 | not applied (preview only) |
| XLSX 03_subjects_odd_semesters.xlsx preview only | new 0, changed 0, same 24, problems 0 | 0 | not applied (preview only) |
| XLSX 04_curriculum_sem3.xlsx preview only | new 0, changed 0, same 8, problems 0 | 0 | not applied (preview only) |
| XLSX 05_curriculum_sem5.xlsx preview only | new 0, changed 0, same 8, problems 0 | 0 | not applied (preview only) |
| XLSX 06_curriculum_sem7.xlsx preview only | new 0, changed 0, same 6, problems 0 | 0 | not applied (preview only) |
| XLSX 07_students_sem3.xlsx preview only | new 0, changed 0, same 16, problems 0 | 0 | not applied (preview only) |
| XLSX 02_faculty.xlsx preview only | new 0, changed 0, same 0, problems 25 | 25: College email must be a valid address ending in @kletech.ac.in | not applied (preview only) |

Notes:
* The faculty importer stops at the first failed rule on each row. Email is checked before designation, so the
  preview shows only the email error, but designation is blank on every row too.
* Uploading a header-only template (`12_curriculum_sem4.csv`) is accepted as an empty preview with no warning
  (HTTP 200, 0 rows). It was not applied. This is why the templates were moved out of the upload folder.
* The **original** (uncorrected) rooms file, with its BOM and CRLF line endings, parsed identically to the
  corrected one. The original subjects file would have added the 2 unused placeholder subjects.

## Records verified in the application after import
| Item | Count | Duplicates |
|---|---|---|
| Rooms | 11 | none |
| Subjects | 24 | none |
| Curriculum lines | Sem3 8, Sem5 8, Sem7 6 (all UNVERIFIED) | none |
| Students | 48 (4 in each of 12 divisions) | none |
| Elective assignments | 16 (8 + 8) | none |
| Faculty profiles | 0 | n/a, faculty import is blocked |

## Readiness after import
| Rule | Status | Messages | Examples |
|---|---|---|---|
| TERM-STRUCTURE | BLOCKER | 2 | Department 1 has no time policy; Time slots have not been generated for Department 1 in this term |
| ROOMS | WARNING | 23 | Room LAB1 has no availability recorded for this term; Room LAB2 has no availability recorded for this term |
| CURRICULUM | WARNING | 25 | 24EMAB201 has no components yet; 25ECSC208 has no components yet |
| CURR-GATE | BLOCKER | 22 | 24EMAB201: Curriculum values are not verified by the administrator; No components with entered hours; 25ECSC208: Curriculum values are not verified by the administrator; No components with entered hours |
| OFFERINGS | BLOCKER | 5 | Slot PE1: seats are not entered for every option; Slot PE4 has 0 option(s); a choice needs at least two |
| ALLOCATION | PASSED | 0 |  |
| WORKLOAD | PASSED | 0 |  |
| FACULTY-DATA | PASSED | 0 |  |

ALLOCATION passes only because no offerings exist yet; it is not a real pass.

## Timetable generation attempt (as a test coordinator of department CS)
`POST /api/timetable/terms/{term}/generate` (dry run) → **HTTP 409 NOT_READY**: 3 blocker(s) must be fixed first.
Blockers: TERM-STRUCTURE (2), CURR-GATE (22), OFFERINGS (5).

Generation was not pushed further. It needs data that is not in these sheets: time policy and slots, verified
curriculum with component hours, elective seats and options, offerings, and, above all, **faculty**, who cannot be
imported until designations and emails are supplied. Faking any of these would produce a meaningless timetable.
See MISSING_INFORMATION.md.
