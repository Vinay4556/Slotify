# Faculty Data Report (Part B)

## Result
| Item | Count |
|---|---|
| Records checked | **25** |
| Complete and verified records (importable) | **0** |
| Records with designation filled | 0 |
| Records with an official email filled | 0 |
| Duplicate names / staff codes / emails | 0 / 0 / none to check (all blank) |
| Gaps in the staff-code sequence | 1 (**CSF022**) |

**Nothing was filled in, because nothing could be verified.** Slotify's faculty import needs Staff Code,
Faculty Name, Designation and an `@kletech.ac.in` College Email for every row. All 25 rows still lack the
designation and the email, so the department must supply them. The faculty import (Part C) has **not** been
started, as instructed.

## Where I looked for verified information
| Source | What it contains | Usable? |
|---|---|---|
| Your package (`02_faculty.csv`, its README) | Names, short names, codes CSF001–CSF026; designation and email blank | Names only. Its README says staff codes and names are test data that "must be verified" |
| Slotify designation master (`backend/data/designations.json`) | **0 records** | Designations must be created in Slotify before any import |
| Project requirements (`docs/phases/AMENDMENT_03/06/07`, `OPEN_QUESTIONS.md`) | Designation categories: Associate Professor (20 h, confirmed), Assistant Professor (18 h, confirmed), Guest Lecturer (12–14 h); "Professor?" is an open question (Q10) | Gives the list of valid designations, but not who holds which |
| `backend/tests/fixtures/faculty_sem5B_UNVERIFIED.csv` | 15 test rows with emails for 4–8 similar names | **No**. See below |
| `docs/sheet-formats/faculty_example.csv` | Two invented example people | No |
| All other code, tests, docs, fixtures | No staff codes, emails or designations for these 25 people | — |

### Why the test fixture was not used
`faculty_sem5B_UNVERIFIED.csv` is a **test fixture** written to exercise the importer:
* Its file name says UNVERIFIED.
* Every row has the same designation, "Associate Professor".
* Its staff codes are S-01…S-15, not CSF0xx.
* Its emails follow a mechanical firstname.lastname / firstname.initial pattern.

It overlaps by name with Amey Muchandi, Santosh Pattar, Priyanka Patil and Sushmita P, and possibly with
Salma Shahapur ("Salma S"), Soumya Malagi ("Soumya M"), Madhu Rani ("Madhurani S") and Tahassum ("Tabassum J").
These are **leads for the department to check, not facts**. None of these values were copied into the sheet.

## Checks performed
* **Names:** 25 unique. Notes that were inside names ("(MCA)", "(new staff)", "(APP)") were moved to `remarks`.
  "Niranjan Muchandi" and "Amey Muchandi" share a surname but are separate people.
* **Staff codes:** 25 unique, same format CSF + 3 digits; **CSF022 is absent** (between Sushmita P, CSF021, and
  Anjana M. Jalannavar, CSF023). CSF022 appears nowhere in the project or the package. It was **not** assigned to
  anyone.
* **Designations:** none given. They must match a designation set up in Slotify (code or name).
* **Emails:** none given. The importer requires a unique, valid address ending in `@kletech.ac.in`.
* **Possible spelling issues to confirm:** "Ms. Tahassum" (maybe Tabassum?), "Ms. Madhu Rani" (maybe Madhurani?),
  "Ms. Seema K." and "Mrs. Renuka" (full names?).

## Files
| File | Purpose |
|---|---|
| `02_faculty_PREPARED.xlsx` | **Fill-in workbook.** Importer-ready headings (`Staff Code, Faculty Name, Designation, College Email ID, short_name`). Pending cells are yellow. The Designation column has a dropdown (Associate Professor, Assistant Professor, Guest Lecturer; other values allowed with a warning). Live check columns flag a missing or invalid email and duplicate codes or emails. An Instructions sheet explains each step. Verified by test: Slotify maps exactly the 5 import columns and ignores the helper columns. |
| `02_faculty_PREPARED.csv` | Same data as CSV. |
| `original/` | Your original file (untouched) and the previous corrected copy. |

## Exact information the department must provide
**For the whole department:**
1. The **designation list** to set up in Slotify. Confirm Associate Professor, Assistant Professor and Guest
   Lecturer, and say whether **Professor** (or any other) is needed.
2. Whether **CSF001–CSF026 are the official staff codes**. If not, the official code for each person.
3. **Who CSF022 is**, or confirmation that the number was intentionally left unused.

**For each of the 25 faculty:** designation and official `@kletech.ac.in` email (both required).

| # | Staff code | Name | Short name | Designation | Official email | Also confirm |
|---|---|---|---|---|---|---|
| 1 | CSF001 | Dr. Rajashri Khanai | Rajashri Khanai | PENDING | PENDING | Confirm official staff code |
| 2 | CSF002 | Dr. Prema T. Akkasligar | Prema Akkasligar | PENDING | PENDING | Confirm official staff code |
| 3 | CSF003 | Dr. Manisha Tapale | Manisha Tapale | PENDING | PENDING | Confirm official staff code |
| 4 | CSF004 | Dr. Priyanka Gavade | Priyanka Gavade | PENDING | PENDING | Confirm official staff code |
| 5 | CSF005 | Dr. Ryan D | Ryan D | PENDING | PENDING | Confirm official staff code |
| 6 | CSF006 | Dr. Salma Shahapur | Salma Shahapur | PENDING | PENDING | Confirm official staff code |
| 7 | CSF007 | Dr. Niranjan Muchandi | Niranjan Muchandi | PENDING | PENDING | Confirm official staff code |
| 8 | CSF008 | Dr. Santosh Pattar | Santosh Pattar | PENDING | PENDING | Confirm official staff code |
| 9 | CSF009 | Mr. Gambhir Halse | Gambhir Halse | PENDING | PENDING | Confirm official staff code |
| 10 | CSF010 | Mr. U. V. Somanatti | U V Somanatti | PENDING | PENDING | Confirm official staff code |
| 11 | CSF011 | Mrs. Vaishali Parab | Vaishali Parab | PENDING | PENDING | Confirm official staff code |
| 12 | CSF012 | Miss. Savita Bagewadi | Savita Bagewadi | PENDING | PENDING | Confirm official staff code |
| 13 | CSF013 | Mrs. Priyanka Patil | Priyanka Patil | PENDING | PENDING | Confirm official staff code |
| 14 | CSF014 | Mr. Amey Muchandi | Amey Muchandi | PENDING | PENDING | Confirm official staff code |
| 15 | CSF015 | Ms. Madhu Rani | Madhu Rani | PENDING | PENDING | Confirm official staff code |
| 16 | CSF016 | Ms. Tahassum | Tahassum | PENDING | PENDING | Confirm official staff code |
| 17 | CSF017 | Mrs. Veena Badiger | Veena Badiger | PENDING | PENDING | Confirm official staff code |
| 18 | CSF018 | Ms. Supriya Belkar | Supriya Belkar | PENDING | PENDING | Confirm official staff code |
| 19 | CSF019 | Ms. Shrigouri Mullur | Shrigouri Mullur | PENDING | PENDING | Confirm official staff code |
| 20 | CSF020 | Ms. Soumya Malagi | Soumya Malagi | PENDING | PENDING | Confirm official staff code |
| 21 | CSF021 | Ms. Sushmita P | Sushmita P | PENDING | PENDING | Confirm official staff code |
| 22 | CSF023 | Ms. Anjana M. Jalannavar | Anjana Jalannavar | PENDING | PENDING | Confirm official staff code |
| 23 | CSF024 | Ms. Laxmi Payannavar | Laxmi Payannavar | PENDING | PENDING | Confirm official staff code |
| 24 | CSF025 | Ms. Seema K. | Seema K | PENDING | PENDING | Confirm official staff code; Full name |
| 25 | CSF026 | Mrs. Renuka | Renuka | PENDING | PENDING | Confirm official staff code; Full name |

Once these are supplied, I will validate the sheet again (format, duplicates, designation master), and then,
with your approval, run Part C in an isolated test copy.
