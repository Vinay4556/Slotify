# PostgreSQL store behind the existing JSON-store contract

The change adds `PgStore` and `PgTx` implementing the JsonStore surface (`ensureTables`, `list`, `get`, `transaction` with a tx exposing `list`, `get`, `insert`, `update`, `remove`), generates Postgres DDL from the shared schema declarations, and wires `server.ts` to pick `PgStore` when `DATABASE_URL` is set and `JsonStore` otherwise. A one-shot migration script reads every JSON table file and replays it into Postgres in FK-dependency order with ids, versions, and timestamps preserved. Every query is parameterized; only schema-derived identifiers are interpolated.

**Watch for:** Two confirmed blockers sit in the Pg-only path. `ensureTables` emits inline `FOREIGN KEY` clauses while creating tables in schema declaration order, and `users`/`sessions` reference tables (`departments`, `terms`, `sections`, `semesters`) that are declared later, so bootstrapping an empty database fails outright. Separately, the pg driver returns `DATE` columns as JS `Date` objects and `NUMERIC` columns as strings, while `validateRecord` requires `YYYY-MM-DD` strings and `typeof number`; since `PgTx.update` re-validates the row it just read back, every update touching a date or numeric field throws a spurious `VALIDATION` error. Nothing exercises the Pg path — the entire suite still runs against `JsonStore` — so neither failure was visible to the coder's compile-only check.

**Verdict**: NEEDS_CHANGES

---

## High-level view

Backend selection meets the fallback requirement with no collateral change: one ternary on `DATABASE_URL`, JsonStore branch untouched. The `Store`/`StoreTx` interfaces added in `pgStore.ts` are the right idea, but every downstream signature (`createApp`, `authenticate`, `ensureDefaultGrants`, the service and route layers) still types its parameter as `JsonStore`, and `server.ts` bridges the gap with `as unknown as JsonStore` double-casts. The interface therefore documents parity instead of enforcing it; nothing fails to compile if the two stores drift.

DDL is generated from the same schema constants that drive JsonStore validation, which keeps column typing and reference metadata in one place. The generation itself has the ordering bug described in the summary: inline FK constraints require the referenced table to already exist, and creation follows declaration order rather than dependency order. The migration script's hand-maintained dependency list proves the author knows the correct order; `ensureTables` just doesn't use it.

Row-shape parity is where the store silently diverges. `coerceRow` handles JSONB and `version`, but not `TIMESTAMPTZ` (returned as `Date`), `DATE` (returned as `Date`), or `NUMERIC` (returned as string). Reads hand callers objects of different shapes than JsonStore does, and the update path re-validates those values, converting benign reads into hard failures on year/term patches, workload rules, subject credits, and assignment hours.

Integrity enforcement stays entirely in JavaScript: reference checks, unique checks, and still-referenced checks are pre-SELECTs inside the transaction, mirroring JsonStore's semantics including optimistic locking via `SELECT ... FOR UPDATE`. The DDL emits no `UNIQUE` constraints at all, so nothing backs those checks at the database level, and a concurrent-insert race that slips past a pre-check surfaces as a raw pg error, which the Express error handler turns into a 500 instead of a 409/422 `StoreError`.

The migration script is the strongest part of the change: all 52 tables appear in a parent-before-child list, rows insert with explicit ids and original `version`/`created_at`/`updated_at`, conflicts on the primary key are skipped rather than aborting, and serial sequences are reset to `MAX(id)` after import so later inserts don't collide. The whole run is one transaction with rollback on failure, and the connection string is credential-masked before logging.

Lifecycle has one gap: `PgStore.close()` exists but `startServer`'s returned `close()` only stops the HTTP server, so under Postgres the pool's open sockets keep the process alive after shutdown is requested.

---

<details>
<summary>Issues (7)</summary>

1. **Fresh-database bootstrap fails on FK order** — `ensureTables` creates tables in schema declaration order with inline `FOREIGN KEY` clauses; `users.department_id` references `departments` and `sessions` references `academic_years`/`terms`/`semesters`/`sections`, all declared later, so `CREATE TABLE users` errors on an empty database. Create tables in the migration script's dependency order (or topologically sorted), or create bare tables first and attach FKs with `ALTER TABLE ... ADD CONSTRAINT` afterwards.

2. **Date and numeric values fail their own revalidation on update** — pg returns `DATE` as `Date` and `NUMERIC` as string; `PgTx.update` merges the row read via `SELECT ... FOR UPDATE` and passes it through `validateRecord`, which rejects non-string dates and non-number numerics. Any patch to years, terms, curriculum schemes, room/faculty availability, workload rules, subject components, or assignments throws a spurious `VALIDATION` `StoreError` (HTTP 422). Normalize in `coerceRow`: date/timestamp columns to the string forms JsonStore produces (`YYYY-MM-DD` for date fields, ISO strings for `created_at`/`updated_at`), `NUMERIC` to `Number`.

3. **No database-level UNIQUE constraints; pg races become 500s** — `buildDdl` never emits `UNIQUE` for `fd.unique` fields, so uniqueness rests solely on the pre-SELECT check inside `PgTx.insert`/`update`; two concurrent transactions can both pass the check and the loser's raw `23505` reaches the Express handler as `SERVER_ERROR` 500. Emit unique constraints in the DDL and map pg error codes (`23505` → `UNIQUE`, `23503` → `REFERENCE`) to `StoreError` so clients keep receiving 409/422.

4. **list() returns unordered rows** — `SELECT *` with no `ORDER BY`; JsonStore returns rows in insertion order, which for auto tables equals ascending id. Audit pagination filters `list('audit_log')` by `before_id` in JavaScript, so unordered reads degrade that paging contract. Add `ORDER BY "<pk>"` to both `PgStore.list` and `PgTx.list`.

5. **Pool never closed on shutdown** — `startServer`'s `close()` stops the HTTP server only; with `DATABASE_URL` set the `pg.Pool` keeps sockets open and holds the process open. Track the store instance and call `PgStore.close()` when it exists.

6. **Store contract unenforced at call sites** — `server.ts` double-casts `store as unknown as JsonStore` into `createApp` and `ensureDefaultGrants`, and every service/route signature still types against `JsonStore`. Add `implements Store` to `JsonStore`/`Tx`, export `Store`/`StoreTx` from `index.ts`, and retype the consumers so divergence between the two backends fails compilation instead of being suppressed.

7. **No PgStore test coverage** — every test constructs `JsonStore`; the two confirmed blockers above are exactly the kind of failure a single integration test (fresh database → `ensureTables` → insert → update a row with a date field → assert row shape) would have caught.

</details>

<details>
<summary>Details</summary>

### Backend selection and the unenforced Store contract

`startServer` selects the backend from `process.env.DATABASE_URL`, runs `ensureTables()`, then hands the store to `ensureDefaultGrants` and `createApp`; with the variable unset the JsonStore path is unchanged, and PgStore exposes every method those consumers call.

The compile-time story is weaker. `pgStore.ts` defines `Store` and `StoreTx` with exactly the JsonStore signatures, but nothing references them past `server.ts`. `identity/service.ts` declares `ensureDefaultGrants(store: JsonStore)`, `http/app.ts` declares `createApp(store: JsonStore)`, `http/middleware.ts` types `authenticate(store: JsonStore)`, and the route modules and services follow suit. The two `as unknown as JsonStore` casts in `server.ts` suppress every mismatch TypeScript would otherwise report, so renaming a PgStore method or drifting a signature produces a runtime `TypeError` in the Pg deployment only, with no compile symptom. Making `JsonStore`/`Tx` declare `implements Store`/`StoreTx` and retyping the consumers turns the interface into the contract it was written to be; that is also the natural moment to export the types from `index.ts`, since tests and scripts import the store surface from there.

### DDL generation and the FK ordering failure

`buildDdl` walks `def.fields`, maps field types to SQL types (`int` → `INTEGER`, `number` → `NUMERIC`, `date` → `DATE`, `time` → `TIME`, `json` → `JSONB`, enums to a `TEXT CHECK (IN (...))`), appends `version`/`created_at`/`updated_at`, and collects one `FOREIGN KEY ("col") REFERENCES "ref" ("refpk")` clause per `fd.ref`. Enum values are dollar-quoted (`$$ODD$$`), which is valid SQL and safe here because values come from schema constants; single-quote escaping would be more conventional but nothing rides on it.

`ensureTables` iterates `TABLE_NAMES`, which is `Object.keys(SCHEMA)` — declaration order. The schema declares `users` and `sessions` before `departments`, `academic_years`, `terms`, `semesters`, and `sections`, all of which those two tables reference (`users.department_id`; `sessions.user_id`/`year_id`/`term_id`/`department_id`/`semester_id`/`section_id`). Postgres rejects a `CREATE TABLE` whose FK names a relation that does not exist yet, so `ensureTables` throws partway through its loop on any database that lacks the tables — precisely the situation `ensureTables` exists to handle. The migration script's `MIGRATION_ORDER` constant already encodes a verified parent-before-child sequence for all 52 tables; reusing that order for DDL (or splitting creation from constraint attachment) closes the gap without new analysis. Note also that re-running `ensureTables` against a live migrated database succeeds only because `CREATE TABLE IF NOT EXISTS` short-circuits before the FK clauses are evaluated against missing parents — the failure is invisible once the migration has run.

### Row-shape drift between the two stores

`coerceRow` parses JSONB strings, copies `id` from the pk column for key-pk tables, and coerces `version` to `Number`. It leaves three column families untouched: `TIMESTAMPTZ` (`created_at`, `updated_at`), `DATE` (`start_date`, `end_date`, `effective_from`, `effective_to` across years, terms, curriculum schemes, room and faculty availability windows, workload and assignment rows), and `NUMERIC` (`weekly_hours`, `credits`, `min_weekly_hours`, `tolerance_hours` in workload rules, engagements, components, and assignments). The pg driver materializes these as `Date` objects, `Date` objects, and decimal strings respectively, where JsonStore hands callers ISO strings, `YYYY-MM-DD` strings, and numbers.

The read-side drift alone changes what services receive — date-window comparisons that expect strings, and arithmetic on `credits`/`weekly_hours` that expects numbers. The update path turns drift into refusal: `PgTx.update` reads the current row with `SELECT ... FOR UPDATE`, merges the patch over `coerceRow`'s output, strips only `id`/pk/`version`/`created_at`/`updated_at`, and runs the full merged record through `validateRecord`. That function's `date` branch demands a `YYYY-MM-DD` string and its `number` branch demands `typeof value === 'number'`, so a routine patch of a term's `end_date` or a component's `weekly_hours` fails with `VALIDATION` before any SQL is written. `TIME` columns survive because pg returns `HH:MM:SS` strings that still satisfy the time regex. The fix belongs in `coerceRow`: stringify `Date` instances per column kind (ISO for timestamps, `YYYY-MM-DD` for date-typed fields) and apply `Number()` to NUMERIC-backed fields, restoring JsonStore's row shape at the single boundary where rows enter JavaScript.

Insert-side validation is unaffected — inputs arrive as HTTP strings and numbers, matching what `validateRecord` expects — which is why creation flows would appear to work while edit flows fail.

### Integrity enforcement stays in JavaScript

`assertReferences`, `assertUnique`, and the still-referenced sweep in `remove` reproduce JsonStore's checks query-for-query inside the transaction, and optimistic locking is done well: the row is locked with `SELECT ... FOR UPDATE` before the version comparison, so a conflicting writer serializes rather than racing. What is missing is database backing for uniqueness. `buildDdl` emits primary keys and FKs but no `UNIQUE` constraints or indexes for the fields marked `unique` (`users.username`, `sessions.token_hash`, `permission_catalogue.permission`, department codes, year labels, and the rest). The JS pre-check runs and commits inside the same transaction, but two transactions inserting the same username concurrently can both pass the check before either commits; the loser's insert then violates nothing at the database level — the row simply lands, and uniqueness is silently lost. Adding the constraints makes the database the enforcing layer and reduces the pre-checks to friendly-error generators; that in turn requires mapping pg error codes to `StoreError` in the query paths, since a constraint violation will otherwise surface as `SERVER_ERROR` 500 rather than the 409 `UNIQUE` clients get today from JsonStore. The same mapping covers FK races between `assertReferences` and the insert.

One further parity nit in the same area: `PgStore.list`/`PgTx.list` issue bare `SELECT *`. JsonStore returns rows in insertion order, which for auto-id tables is ascending id order; Postgres returns rows in whatever order the plan chooses. Audit pagination is implemented in JavaScript over `list('audit_log')` filtered by `before_id`, so its output ordering follows whatever `list` returns. An explicit `ORDER BY "<pk>"` restores the invariant for both stores' consumers.

### Migration script: dependency order, conflict handling, sequences

`MIGRATION_ORDER` lists all 52 schema tables, parents strictly before children, matching the FK graph implied by the schema's `ref` fields (departments before users, terms and programs before term_program_semesters, curriculum lines and subjects before components, timetable versions before sessions). Serial sequences are reset with `setval(pg_get_serial_sequence(...), COALESCE(MAX("id"), 1))` after each auto table's inserts, so post-migration inserts continue past the imported ids rather than colliding with them. Because `setval` is non-transactional, a rollback leaves earlier resets in place; since resets are max-based this can only leave a sequence ahead of the table, which is harmless but worth a comment in the script.

One smaller note: conflict handling keys only on the primary key. Once issue 3 adds real `UNIQUE` constraints, a re-run that hits a duplicate on a unique column (not the pk) will abort the whole transaction rather than skip — decide deliberately when the constraints land, e.g. `ON CONFLICT DO NOTHING` without a target, or catching `23505` per row.

### Lifecycle and shutdown

`PgStore.close()` ends the pool, but nothing calls it: `startServer` resolves with a `close()` that stops the HTTP server only. Under JsonStore that was complete — the file store holds no sockets — but under Postgres the pool's open connections keep the event loop busy, so a caller that closes the server and expects the process to exit will hang until the pool times out or the process is killed. Keeping a reference to the store and awaiting `close()` when it exposes one is a two-line fix.

### Test coverage

The suite is broad on the JsonStore side — store semantics, identity, rooms, curriculum, preferences, allocation, timetable — and all of it constructs `JsonStore` via the shared helpers. Nothing constructs `PgStore`, runs `ensureTables` against a real server, or exercises `PgTx` CRUD. The contract this change claims to uphold (identical public interface, identical row shapes, identical error behavior) is precisely the kind of property a thin parity harness catches: point the existing store-level tests at a `PgStore` over a scratch database and the FK-order bootstrap failure and the date/number revalidation failure both reproduce immediately. Until such a harness exists, the Pg backend ships with its only verification having been `tsc --noEmit`.

</details>

---

<details>
<summary>File map</summary>

- `src/store/pgStore.ts` — new: `Store`/`StoreTx` interfaces; `PgStore` (DDL builder, `ensureTables`, `list`, `get`, `transaction`, `close`); `PgTx` (reference/unique pre-checks, `insert`, `update` with `FOR UPDATE` locking, `remove` with still-referenced sweep); all queries parameterized.
- `src/server.ts` — backend selection on `DATABASE_URL` with JsonStore fallback; store passed to `ensureDefaultGrants` and `createApp` via double-casts.
- `scripts/migrate-json-to-pg.ts` — new: reads JSON table files, inserts in FK-dependency order preserving ids/versions/timestamps, skips pk conflicts, resets serial sequences, single transaction with rollback, credential-masked logging.

</details>
