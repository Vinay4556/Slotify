# Pre-run inventory (TEST / SIMULATED DATA)

## 1. Academic records found in the project data (read-only copy)
| Record | Found | Used in test |
|---|---|---|
| Department | CS101 "computer science and engineering" | Yes. Sheets say owner `CS`; mapped to CS101 (assumed, to confirm) |
| Programme | CS0001 "B.E.Computer Science" (degree B.E) | Yes |
| Scheme | 2024-28 (notation not recorded) | Yes. Notation set to CREDIT_UNITS (inferred: every row has L+T+P = credits) |
| Academic year | 2026-27 (2026-09-15 to 2027-05-20) | Yes |
| ODD term | 2026-09-15 to 2026-12-29 | Yes |
| Semesters linked to term | 3, 5, 7 (planned 4 divisions each) | Yes |
| Divisions | A-D for Sem 3, 5, 7 (12 divisions) | Yes. Strength not recorded (left blank) |
| Legacy time settings | 08:00 start, weekday latest end 17:30, lunch 12:30-13:30, Saturday ends 12:30, 60-min periods | Used for the department time policy. Saturday not used (see limitations) |
| Designations | none | Provisional only (test environment) |
| Faculty profiles / logins | none | Created from department sheet 02 |
| Rooms / room types / subjects | none | From department sheets 01 and 03 |

## 2. Department sheets (corrected package)
* Faculty: 25 names (sheet 02). Designation and email blank in all rows.
* Subjects: 24 catalogue entries (after removing 2 unused placeholders).
* Curriculum: Sem 3 (8 lines), Sem 5 (8), Sem 7 (6).
* Students: 16 per semester in 4 divisions, i.e. 4 per division (test roster).
* Rooms: 11 (8 classrooms, 3 labs). Capacities are assumptions (65 and 60).
* Electives: 16 Sem 5 choices for 25ECSE347 and 26ECSE346 (PE1).

## 3. Faculty: what exists and what is missing
| Field | Source | Status |
|---|---|---|
| Name (25) | Sheet 02 | Present; used with the sheet's spelling |
| Staff code CSF001-026 | Sheet 02 | Labelled "test data, must be verified" in the package README. **Provisional** |
| CSF022 | none | Missing from sequence; not assigned to anyone |
| Designation | none | **Missing**. Test value "PROVISIONAL - Assistant Professor (TEST ONLY)"; workload 18 +/- 2 from project docs, marked unconfirmed |
| Official @kletech.ac.in email | none | **Missing**. Never invented. Test emails: faculty01@example.invalid ... faculty25@example.invalid (reserved domain, simulated) |
| Teaching role (lab eligibility) | none | Test value PRIMARY, provisional |

## 4. Missing timetable inputs and the test value used (all provisional)
| Input | Real value | Test value |
|---|---|---|
| Room capacities, equipment | not verified | Sheet values (65 classroom, 60 lab), provisional |
| Room availability windows | not recorded | Mon-Fri 08:00-17:30, provisional |
| Lab hours per subject | not verified | Printed L-T-P converted with the project's confirmed rule (P credit = 2 contact hours, one block) |
| Session length | not verified | Theory/tutorial 60 min; labs as one block, split into 120-min sessions if over 240 min (MINIPROJ, SDP) |
| Elective PE1 seats | not entered | Not used: PE1 is excluded from this timetable (see 5) |
| Preferences | none submitted | SIMULATED, labelled |

## 5. Scope decisions (documented, not hidden)
* Excluded from the timetable: CC, ATAR, CIPE (0-0-0 subjects, no contact hours in the sheets).
* Excluded: XXECSE3XX (PE1 placeholder), TESTPE4S7 and TESTPE5S7 (test-only placeholders). Their lines are not imported in this test copy because the system cannot deactivate a curriculum line through the API.
* PE1 elective options 25ECSE347 and 26ECSE346 are **not timetabled**: the system schedules each division as one unit and cannot run two elective options in parallel. This is a real design gap to report.
* Saturday not used: the department time policy has a single end time per day.
* Batches: not used (business rule).

## 6. Things the system will reject by design (to be shown, not bypassed)
* Import Centre faculty upload with example.invalid emails: rejected (only @kletech.ac.in accepted).
* Faculty profile provisioning from email: rejected for the same reason.
* Profile API has no email field; the test writes the simulated email through the storage layer in the isolated copy only.
