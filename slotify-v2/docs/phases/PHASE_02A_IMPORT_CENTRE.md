# Phase 2A — Import centre (rooms first)

## Goal
Load a department's sheets without typing, with a preview and an explicit approval. This phase builds
the import centre and its first use: the room list and the home-room suggestions from timetable sheets.

## Built
- Reading (`import/read.ts`): CSV (quotes, CRLF, BOM, comma, semicolon or tab) and Excel (.xlsx, read
  with SheetJS). Limits: 5 MB, 2000 rows, 60 columns. File type is checked by name AND by content
  (an .xlsx must be a zip package; a .csv must be plain text).
- Column matching (`import/mapping.ts`): headings are compared ignoring case, spaces and punctuation
  ("Room No.", "room_no", "ROOM NO" are the same). Suggestions only; the admin confirms or corrects.
  A saved mapping is reused when the same headings come again.
- Room preview (`import/rooms.ts`): each row is NEW, CHANGED (old and new values shown),
  UNCHANGED, or a PROBLEM with its row number. Rooms missing from the file are listed, never removed.
- Approval (`import/service.ts`): one transaction. New rooms are created; selected changes are applied;
  problem rows are never applied. Before saving, every selected change is checked against the room's
  current version: if the room was edited after the preview, the whole approval is refused (409).
- Timetable sheets (`import/timetable.ts`): reads the division ("Class: III Semester ... - A DIV."),
  the lecture hall ("Lecture Hall No. MB107") and room names inside the grid. Suggests a home room per
  division. Guide only: nothing is saved until the admin confirms, and confirmation goes through the
  normal dated home-room rules.
- Routes (`/api/import`): room uploads (create, view, set mapping, apply), saved mapping templates,
  timetable suggestions, timetable confirmation. Admin only.
- Schema: import_batches (stores the rows, headers, mapping and preview, plus the file's hash),
  import_mappings (saved column matches).

## Rules applied
- Re-uploading the same file changes nothing: every room is UNCHANGED.
- An existing room is never overwritten without approval.
- Unknown room types and departments are problems, never created by the import.
- Practical approval for a type that cannot host practicals is a problem.
- An upload is applied once; a second approval is refused.
- Coordinators and faculty cannot upload (admin only).
- A timetable name that matches no room is listed as unmatched, never guessed.
- A division that does not exist yet is reported; the import never creates divisions.

## Defects found and fixed while testing
- The Excel reader package does not load on this Node version (a package conflict through its
  dependency chain). Replaced with SheetJS (`xlsx`), which loads cleanly.
- The global 100 kB body limit blocked import requests. Import routes now parse their own body
  (up to 8 MB; the file itself is capped at 5 MB).
- The approval route did not read its body. Fixed by attaching the parser to the whole import router.
- Lecture-hall headings were reported as unmatched room names. Headings are now excluded.

## Tests: 141 passing (npm test in backend)
- Parsing and matching (7): CSV quoting and line endings; file type and size checks; heading
  recognition; mapping rules; saved-mapping key; timetable reading; room-name matching.
- Import end to end (13): preview with row-numbered problems and no saving; approval creates rooms;
  re-upload is unchanged; changes shown and applied only on approval; a room edited after the preview
  blocks approval with nothing saved; problem rows skipped and rooms not in the file kept; single
  application; Excel workbook; file rules; mapping required fields; saved mapping reuse; admin only;
  timetable suggestion and confirmation; missing division reported.

## Known limits (honest)
- Only the room kind exists. Subjects, faculty, students and curriculum sheets use the same
  mechanism but are built in their own phases.
- Excel formulas: only values saved in the file are read. A formula cell with no saved value appears
  empty; the preview shows the empty value as a problem where it is required.
- The file itself is not kept, only its hash and the rows read. A re-check needs the original file.
- A room type must already exist; a sheet that says "Lab" when the type is "Laboratory" gives a
  problem row, which the admin resolves by fixing the sheet or adding the type.
- Timetable suggestions are not stored; they are recomputed when the sheet is uploaded again.
- No upload screen yet (Phase 14). The routes are complete and tested.

## Next
Phase 4: faculty profiles, service periods, availability submissions, workload rules. The faculty list
will use this same import centre.
