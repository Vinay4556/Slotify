# Phase 00 — Foundation and virtual database

## Goal
Storage, schema, integrity, audit, backup and restore — the base every later phase uses.

## Built
- `backend/src/store/schema.ts` — declarations for users, departments, academic years, terms, time slots, audit log.
- `backend/src/store/validate.ts` — record checks: types, required, enums, dates, times, unknown fields.
- `backend/src/store/jsonStore.ts` — one JSON file per table; atomic transactions; references and unique keys
  checked on write; record versions with stale-write refusal; delete refused while referenced.
- `backend/src/store/integrity.ts` — full check of all tables.
- `backend/src/store/upgrade.ts` — format check; upgrade hook placeholder (format 1 only).
- `backend/src/audit/audit.ts` — audit entry written in the same transaction as the change.
- `backend/src/backup/backup.ts` — backup with SHA-256 manifest; restore only after full verification.
- `backend/scripts/` — init (empty tables, no seeding), backup.

## Tests (run: `npm test` in backend)
18 tests, all passing:
- creation never overwrites; ids and versions; validation reports all problems;
- references and unique keys enforced; stale-version refusal; delete protection;
- all-or-nothing transactions; fault injection: a disk failure in the middle of a save restores
  the earlier file and leaves the store usable;
- corrupt file detection; audit with commit and rollback; 25 parallel writes serialised;
- integrity check finds a hand-broken reference;
- backup/restore round trip; restore refuses tampered and reference-broken backups.

## Verification
- `npm run typecheck`: pass.
- `npm test`: 18/18 pass.
- `scripts/init-data.ts`: creates empty tables.

## Not in this phase
- No HTTP API, no login, no UI (Phase 1 and the design foundation).
- No college data.

## Known limits (honest)
- Whole-table rewrite on each commit: fine for a campus-sized dataset, not for millions of rows.
- Reference and unique checks read the whole table: linear cost. Acceptable for now; revisit in Phase 15.
- Writes are serialised inside one process. A second server process must not write the same folder.
- Single-file audit entries grow the audit file; archiving is a later task.

## Next
Phase 1 — identity, roles and academic context (Amendments 03, 05, 14).
