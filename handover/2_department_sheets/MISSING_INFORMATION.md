# MISSING_INFORMATION

Nothing below was invented. Each item must come from the department or college office.

## A. Blocks an import
### A1. Faculty designation and official email (all 25 faculty)
Without these, the faculty import accepts **zero rows**. Without faculty there is no allocation (FAFA) and no
timetable. Fill in the yellow cells in `corrected/xlsx/02_faculty.xlsx` (or the CSV), and make sure every
designation already exists in Slotify (Faculty → Designations).

| Staff code | Name | Designation | Email (@kletech.ac.in) | Note moved out of name |
|---|---|---|---|---|
| CSF001 | Dr. Rajashri Khanai | _missing_ | _missing_ |  |
| CSF002 | Dr. Prema T. Akkasligar | _missing_ | _missing_ |  |
| CSF003 | Dr. Manisha Tapale | _missing_ | _missing_ |  |
| CSF004 | Dr. Priyanka Gavade | _missing_ | _missing_ |  |
| CSF005 | Dr. Ryan D | _missing_ | _missing_ |  |
| CSF006 | Dr. Salma Shahapur | _missing_ | _missing_ |  |
| CSF007 | Dr. Niranjan Muchandi | _missing_ | _missing_ |  |
| CSF008 | Dr. Santosh Pattar | _missing_ | _missing_ |  |
| CSF009 | Mr. Gambhir Halse | _missing_ | _missing_ |  |
| CSF010 | Mr. U. V. Somanatti | _missing_ | _missing_ |  |
| CSF011 | Mrs. Vaishali Parab | _missing_ | _missing_ |  |
| CSF012 | Miss. Savita Bagewadi | _missing_ | _missing_ |  |
| CSF013 | Mrs. Priyanka Patil | _missing_ | _missing_ |  |
| CSF014 | Mr. Amey Muchandi | _missing_ | _missing_ |  |
| CSF015 | Ms. Madhu Rani | _missing_ | _missing_ |  |
| CSF016 | Ms. Tahassum | _missing_ | _missing_ |  |
| CSF017 | Mrs. Veena Badiger | _missing_ | _missing_ |  |
| CSF018 | Ms. Supriya Belkar | _missing_ | _missing_ |  |
| CSF019 | Ms. Shrigouri Mullur | _missing_ | _missing_ | MCA |
| CSF020 | Ms. Soumya Malagi | _missing_ | _missing_ |  |
| CSF021 | Ms. Sushmita P | _missing_ | _missing_ |  |
| CSF023 | Ms. Anjana M. Jalannavar | _missing_ | _missing_ |  |
| CSF024 | Ms. Laxmi Payannavar | _missing_ | _missing_ |  |
| CSF025 | Ms. Seema K. | _missing_ | _missing_ | new staff |
| CSF026 | Mrs. Renuka | _missing_ | _missing_ | APP |

Also confirm:
* Staff code **CSF022** is absent. Was someone left out?
* The staff codes CSF001–CSF026 are labelled test codes. Replace them with the official staff codes.
* "Ms. Seema K." and "Mrs. Renuka": the full names as they should appear on the timetable.
* What the notes "MCA", "APP" and "new staff" mean (now in the `remarks` column, which the importer ignores).

## B. Blocks timetable generation (confirmed by Slotify readiness / generate)
| # | Missing | Where it is entered |
|---|---|---|
| B1 | Department time policy (day start, latest end, period length, working days, breaks/lunch), then generate the slots | Academic Setup |
| B2 | Admin verification of all 22 curriculum lines | Curriculum Setup |
| B3 | Component hours per subject (theory/tutorial/lab hours, session length, lab room type). L-T-P figures are kept as printed text and need the department's confirmation of how to read them. | Curriculum Setup (Suggest hours helper) |
| B4 | Seat numbers for PE1 options 25ECSE347 and 26ECSE346 | Curriculum → Elective options |
| B5 | Sem VII PE4 and PE5: the real elective options (at least 2 per slot) and official codes replacing TESTPE4S7 / TESTPE5S7 | Subject catalogue + elective options |
| B6 | Division strengths (students per division A–D) for Sem 3, 5, 7 | Academic Setup → Divisions |
| B7 | Offerings and division audiences for each component, then faculty preferences, allocation and finalization | Curriculum / Allocation |

## C. Needs confirmation (imported, but unverified)
| # | Item |
|---|---|
| C1 | Room capacities (all classrooms 65, all labs 60), equipment, and whether CS owns all 11 rooms |
| C2 | Room availability windows for the term, and each division's home room (readiness warnings) |
| C3 | Course code `26ECP309` (Deep Learning Lab), which looks like a missing "S" but matches the scanned curriculum |
| C4 | Elective options 25ECSE347 (Cyber Security) and 26ECSE346 (AI Assisted Software Development) for PE1 |
| C5 | `24EMAB201` is a Mathematics code. Confirm whether CS should own it in the subject catalogue. |
| C6 | Students: the 48 records are synthetic. Real roll numbers, names and divisions are needed for real use. |
| C7 | Even term (Sem IV, VI, VIII): subject catalogue, curricula and student lists are header-only templates |
| C8 | Academic year and term dates (the test used 2026-07-01..2027-06-30 and an ODD term 2026-08-01..2026-12-15, which were invented for the isolated test only) |
