# Amendment 15 — Confirmed technology stack and OCR data extraction

## Owner confirmation (recorded)
- Frontend: React.
- Backend: Node.js.
- Data extraction: OCR (optical character recognition) for scanned pages and photos.

## Stack (DECIDED)
| Layer | Technology |
|---|---|
| Frontend | React with TypeScript |
| Backend | Node.js with TypeScript |
| Data extraction | OCR for images and scanned PDFs, plus the existing CSV and Excel parsers |
| Virtual database | JSON files per table, behind a repository layer (proposed, not yet explicitly confirmed) |
| Real database (later) | MySQL, behind the same repository layer (Phase 16) |

## OCR rules (DECIDED in principle)

1. **OCR only reads; it never writes records.** OCR output goes to the staging area and the
   preview, like any other import. Nothing reaches the live data without admin approval.

2. **Every value carries a confidence score.** Low-confidence values are marked
   "needs check" and shown next to the scanned image crop, so the admin can compare
   against the original.

3. **Structure first, then text.** The table grid (rows, columns, merged cells) is detected
   before reading text, so that a subject and its staff rows stay together.

4. **Dropdowns of known values.** Where a value must match an existing record (subject code,
   faculty name, room), OCR matches it to the closest known record and asks the admin to
   confirm. Unmatched values are never created silently.

5. **Numbers are checked.** Hours, credits and totals are checked against the rules
   (for example, L+T+P hours must match the component's weekly hours, and totals must add up).
   Mismatches are flagged.

6. **Photos are checked for quality first.** Blurred, skewed or cropped photos get a warning
   before OCR runs, with advice to re-photograph.

7. **Audit trail.** Every OCR run stores the source file, page, engine version and the raw
   text, so a result can always be traced back.

8. **Data stays on the college side.** The OCR engine runs locally on the server, not on an
   outside cloud service, unless the college approves otherwise.

## Expected accuracy (honest statement)
- Printed, straight, clear scans: usually good, with most values right first time.
- Phone photos, handwriting, stamps or signatures: lower accuracy; manual correction will be
  needed for some cells.
- The admin always has the final say. OCR reduces typing; it does not replace checking.

## Effect on the plan
- Phase 2A (smart import): add an OCR parser beside the CSV and Excel parsers, with the rules above.
- Phase 0: include an OCR module boundary (interface only) so the engine can be swapped later.
- Testing: use the scanned pages as examples, with expected values written by hand, to measure accuracy.

## OPEN (for your choice)
1. OCR engine: Tesseract (free, runs locally, recommended) or a paid cloud service (usually more
   accurate on photos, but data leaves the college)?
2. Database: confirm JSON files as the virtual database for now (SQLite is the alternative).
