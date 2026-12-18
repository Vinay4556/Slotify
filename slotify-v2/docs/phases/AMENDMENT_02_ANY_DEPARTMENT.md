# Amendment 02 — Every department, not only CSE

## Correction
The scanned pages are one department's (Computer Science and Engineering) reference of the
college's format. They are not the data for all departments and not a fixed template.
Other departments prepare similar documents with different subjects, codes, staff, rooms,
divisions, counts and sometimes different column layouts. Slotify must not assume any of
those values.

## What this changes

1. **No fixed data in code.** Department names, codes, subject lists, staff, room numbers and
   division counts are never written into the program. Test fixtures may use CSE examples, but
   they are labelled "example for tests, one department" and are never loaded into a real term.

2. **Department is a context, not a default.** Every upload is tied to the department chosen
   by admin. Each department has its own letterhead, document titles, signatories and
   templates (already designed as records in Phase 13).

3. **Import recognises structure, not names.** The importer identifies a sheet's type from
   what it contains (for example: a column of codes next to hours, a column of names with
   "L T P" headers, a grid of days by time) using header keywords in several languages-style
   spellings and synonyms, not exact text. Unknown columns are kept and listed, never dropped.

4. **Several layouts per department are normal.** The same form number appeared with two
   different layouts in the reference set (one with a division-per-row staff list, one with a
   division column). The importer supports multiple layouts as separate saved mapping
   templates, selected by the admin or suggested by header match, per department.

5. **Mapping templates belong to a department.** A template learned from one upload is used
   for that department's next upload. It is never applied to another department without the
   admin confirming it.

6. **Unseen layouts are handled safely.** If a sheet does not match any known template, the
   importer shows the raw columns and asks the admin to map each one. It does not guess and
   load. A new template is saved only after the admin confirms it.

7. **Everything loaded is tagged with its department and source.** Records carry department,
   upload id, file, sheet and row, and start as VERIFY.

## Consequences for the plan
- Phase 2A (smart import) is still first, but its exit test now includes **two departments
  with different layouts**, not one.
- The sample files used for testing are created per test scenario, labelled with a
  department name that is clearly a test label.
- Phase 2 structure screens and Phase 5 curriculum follow the department the admin selected;
  nothing is shared across departments unless an admin links it.
- Subject codes are scoped to a department by default (matching decision P/S in the older
  notes, still to be confirmed by the college).

## Open questions for you (these block Phase 2A design, not the start)
1. Are department layouts similar enough to share one set of header synonyms, or should each
   department teach the importer its own headers on first upload?
2. Can a subject code appear in more than one department (shared courses such as mathematics
   or physics)? If yes, the shared record should be linked, not duplicated.
3. Do departments share rooms and faculty? If yes, rooms and faculty are college-wide records
   with department links, not department-owned copies.
4. Which department should be the first real test after the example scenarios?
