# Amendment 01 — Smart import moves to the front

## Why
Creating curriculum, subjects, faculty, rooms and divisions by hand is slow. Admin uploads
CSV or Excel files; Slotify reads them, maps the columns, loads the records, and shows them in
the website. Later phases (curriculum, allocation, generation) work from that loaded data.

## New order
- Phase 0 — Foundation and virtual database (unchanged)
- Phase 1 — Identity and academic context (unchanged; needed for "which term/department is this upload for")
- **Phase 2A — Smart import (pulled forward from Phase 6)**
- Phase 2 — Academic structure review screens (now mostly edits to imported data)
- Remaining phases continue as in MASTER_PLAN.md

## What admin does
1. Choose academic year, term, and department.
2. Upload a .csv, .xlsx or .xls file (one or several sheets).
3. Slotify detects each sheet's type (subjects, curriculum, faculty, rooms, divisions,
   subject allotment, timetable grid) and shows the suggested column mapping.
4. Admin confirms or corrects the mapping once. The mapping is saved per source type, so the
   next upload in the same layout is mapped automatically.
5. Slotify loads the data into a **staging area** and shows a preview:
   - **New** — will be created (one button: "Create all new records").
   - **Unchanged** — already present, nothing to do.
   - **Changed** — existing record with a different value; old and new shown side by side; each
     change needs approval (per row or "approve all changes in this group").
   - **Needs attention** — missing required value, unknown code, or reference to a record that
     does not exist yet. Shown with the exact row and column.
   - **Not in this file** — existing records missing from the upload. Never deleted; listed only.
6. Admin approves. The load runs in one transaction; a failure leaves nothing half-written.
7. Every imported record stores its source: file name, sheet, row number, upload id, and
   `data_status = VERIFY` until an admin marks it verified.
8. The website shows the loaded data in tables filtered by the selected context, with a
   "source" link back to the upload row.

## Rules that stay fixed
- Automatic loading is only into new records. Existing records change only after approval.
- Deleting is never automatic.
- Reading and mapping may be automatic; approval is always a human action.
- Import never creates login accounts or passwords.
- Re-uploading the same file creates no duplicates and no changes.

## Parsing rules (applied automatically, all recorded in the preview)
- Blank cell is blank, never zero. A dash or "—" means blank.
- Hours written as "3-0-1" are split into L, T, P only when the sheet's header says so.
- "1*" and similar markers are kept as text and flagged, not converted.
- Merged cells used for grouped rows (for example one subject with several staff rows) are
  expanded by carrying the value down, and the expansion is shown in the preview.
- Codes are trimmed and kept as written; case is kept; duplicates inside one file are flagged.
- Staff names are kept as written. Short names are generated only if the sheet provides them.

## What is automatic and what is not
| Step | Automatic? |
|---|---|
| Read file, list sheets, read headers | Yes |
| Suggest sheet type and column mapping | Yes (rules, plus a saved template) |
| Normalise values and flag bad ones | Yes |
| Build preview (new / changed / attention) | Yes |
| Create new records after admin approval | Yes, after one click |
| Apply changes to existing records | Only after explicit approval |
| Decide which record is "the same" when names differ | No — shown as a suggestion for the admin |

No AI model is needed for the first version. Mapping uses header-name rules and saved
templates. An AI helper can be added later for suggesting mappings only, never approving.

## New phase content (Phase 2A)
- Upload endpoint with type and size checks, private storage, upload history.
- Parsers: CSV (with delimiter detection), XLSX and XLS (via a spreadsheet library).
- Sheet type detector and mapping suggester; saved mapping templates.
- Normaliser and validator with row-level messages.
- Staging tables (virtual store) and preview builder: new / unchanged / changed / attention / not in file.
- Approval and transactional commit; audit of every created or changed record.
- Website: Upload page, mapping review page, preview page, and read-only data tables for
  subjects, faculty, rooms, divisions and curriculum lines, with source links.

## Exit criteria for Phase 2A
- A sample CSV and a sample XLSX (created by us as test fixtures, labelled as examples) load
  end to end through the website.
- Uploading the same file twice produces zero changes the second time.
- A changed value shows as "Changed" and does not update until approved.
- A failed commit leaves the database exactly as before.
- Parser tests cover blanks, dashes, merged-cell expansion, "3-0-1" splitting and duplicates.

## What the college needs to provide (per department)
The uploaded materials so far are phone photos of one department's printed pages (CSE, reference only). Photos cannot be parsed
automatically. To load real data without typing, we need the same content as spreadsheets:

For each department, the same five items:

1. The curriculum structure per semester (code, title, category, L-T-P or hours, credits).
2. The subject allotment per semester (subject, code, hours, staff per division).
3. The faculty list with designation and department.
4. The room list with capacity and type.
5. The division list per semester per term.

Option A: the college's department staff export these from their existing files.
Option B: I transcribe the photos into CSV fixtures marked "transcribed, unverified", which
the import then loads and flags VERIFY. Option B is faster but must be checked line by line
against the photos before anything is verified.
