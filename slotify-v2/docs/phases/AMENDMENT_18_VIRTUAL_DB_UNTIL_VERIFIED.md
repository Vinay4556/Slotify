# Amendment 18 — Virtual database during the build; final database designed after verification

## Owner decision (recorded)
Use a virtual database for the whole build. The final database structure is decided only after
the entire project is complete and end-to-end verified, because many things change while
building.

## What this means
1. The virtual database (JSON files behind the repository layer) is the working database for
   every phase. It is not a temporary stand-in for a fixed design.
2. No real database schema is frozen during the build. Table shapes, fields and relationships
   may change phase by phase, and each change is recorded in that phase's log.
3. Schema changes are handled by the schema declarations and a data-version marker in each
   data file, with a simple upgrade step, so existing virtual data is not lost when a shape changes.
4. The earlier SQL migration files (012 and 013 in the old project and in the plan) are
   reference drafts only. They are not applied anywhere and are not the final structure.
5. The MySQL design is produced at the end (Phase 16), from the verified virtual schema, and
   is then checked by parity tests and the college DBA.

## Effect on the plan
- Phase 0: the virtual store includes a data-version marker and an upgrade hook.
- Phases 1 to 15: no real database work; each phase's log lists its schema changes.
- Phase 16: "design the final database from the verified schema" comes first, then the MySQL
  adapter and parity tests.

## Phase 0 start conditions
- Virtual database is JSON files (confirmed by the owner's decision above).
- Stack: React frontend, Node.js backend, OCR for extraction (Amendment 15).
