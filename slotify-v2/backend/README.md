# Slotify

Slotify is an academic timetable application with a React + TypeScript frontend and a Node.js +
TypeScript API. It supports academic setup, room and faculty management, curriculum imports,
teaching allocations, timetable readiness and generation, draft editing, approval, publication,
and reports.

## PostgreSQL Setup

The server uses PostgreSQL when `DATABASE_URL` is set, and falls back to the JSON file store when it is not.

**Install PostgreSQL and create a database:**

```powershell
createdb slotify
```

**Configure the connection:**

Copy `.env.example` to `.env` and set `DATABASE_URL` to your Postgres connection string:

```
DATABASE_URL=postgresql://user:password@localhost:5432/slotify
```

**Migrate existing JSON data into Postgres:**

```powershell
cd backend
npm run migrate-to-pg
```

This reads every JSON table file from `data/` and inserts the rows into Postgres in FK dependency
order. Rows that already exist (by primary key) are skipped. After migration, integer-pk sequences
are reset to avoid collisions with existing ids.

**Start the server:**

```powershell
npm start
```

Without `DATABASE_URL` set the server falls back to the JSON file store (`data/` directory),
which is suitable for local development without a Postgres installation.

## Run locally

Use Node.js 20 or newer. Install dependencies in each package directory, then run the API and
frontend in separate terminals:

```powershell
cd backend
npm ci
npm run start
```

```powershell
cd frontend
npm ci
npm run dev
```

The API listens on port 4000 by default. The Vite development server listens on port 5173 and
proxies `/api` requests to the API. Open the URL printed by Vite.

## Roles

The application-facing role names differ from the internal role keys:

| Internal key | Display name | Default scope and permissions |
|---|---|---|
| `ADMIN` | Coordinator | Cross-department administration, user and role management, and approval/publishing |
| `COORDINATOR` | Administrator | Department-scoped setup, allocation, and timetable generation |
| `FACULTY` | Faculty | Own preferences and published timetable |
| `STUDENT` | Student | Published timetable for the student's division |

Permissions are stored as role grants and can be changed in the app. In the CSE test workspace,
`timetable.generate` was explicitly granted to the Coordinator account to support the approved
test workflow; this is a workspace-specific grant, not the default `ADMIN` grant.

## Current CSE test-workspace status

The imported test dataset covers academic year 2026–27, Odd term, Semesters III, V, and VII, with
12 divisions. It contains 11 rooms, 25 faculty, 26 subjects, 22 curriculum lines, and 48 students.
The timetable was generated from provisional faculty assignments and includes synthetic Semester
VII elective alternatives. Three zero-hour curriculum lines were excluded from generation only.

Version 1 is saved as a **draft** with 256 of 256 classes placed and no hard validation violations.
Generation reported 20 same-subject-twice-in-one-day warnings and one case of the same subject
appearing three or more times consecutively. Weekday teaching periods run 08:00–16:30 within the
configured 08:00–17:00 window, leaving a 30-minute unusable gap; Saturday teaching ends at 12:30.
The schedule uses 60-minute periods, a 10:00 morning break, and weekday lunch from 12:30 to 13:30.

The faculty-subject reference matrix was not confirmed, and the synthetic elective options are
test data. Keep this version unpublished and do not treat its allocations as production-approved.
The imported records and saved draft are workspace data; they are not created by the commands
below and may not exist in a fresh checkout.

During timetable generation, each division's active `HOME_ROOM` assignment is a hard constraint
for classroom-based theory, tutorial, and project sessions. If no assignment applies to the term,
the generator derives a balanced home-room assignment; test runs do not save it, while saving a
draft stores it as a dated, audited division-room assignment. Labs continue to use their required
lab room type. A project with an explicitly required room type uses that type instead of the home
classroom. Divisions may share a home room when their sessions do not overlap; blocked home-room
sessions are reported with the division, subject, and room/time reason rather than moved elsewhere.

## API Endpoints

### Timetable Export

**Excel Export:**
```
GET /api/timetable/versions/:id/export/excel
```

Exports a timetable version as an Excel workbook with three sheets:
- **Class Timetable**: Day, time, subject, section, faculty, room, component, batch
- **Faculty Schedule**: Faculty name, session count, weekly hours, teaching days
- **Instructions**: Term info, department, version status, export date, usage notes

**Security:**
- Requires `timetable.view_drafts` permission
- STUDENT and FACULTY roles are rejected (403 Forbidden)
- COORDINATOR role scoped to own department only
- ADMIN role can access all departments
- Formula injection protection applied to all user-provided fields
- Negative numbers preserved as numeric values

**Response Headers:**
```
Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet
Content-Disposition: attachment; filename="timetable_v{id}.xlsx"
```

## Backend commands

Run these from `backend/`:

```powershell
npm run typecheck
npm test
npx tsx scripts/init-data.ts
npx tsx scripts/backup-data.ts
npm run create-admin -- ./data
```

`init-data.ts` creates missing empty table files and does not overwrite existing data. The backup
command writes a verified copy under `backups/`. `create-admin` interactively creates the initial
Coordinator account.

**Run specific tests:**
```powershell
npx tsx --test tests/excelGeneration.test.ts
npx tsx --test tests/excelExport.integration.test.ts
npx tsx --test tests/breakConstraints-regression.test.ts
```

## Frontend checks

Run these from `frontend/`:

```powershell
npm run typecheck
npm test
npm run build
```

## Implementation and data

Development storage is a virtual database with one JSON file per table under the backend's active
data directory. It is intended for development, testing, and end-to-end verification; the
production MySQL adapter remains a roadmap item. Back up persistent data before moving or
replacing it. Every write goes through `store.transaction(...)`.

- `backend/src/store/schema.ts` declares table fields, types, references, and unique keys.
- `backend/src/store/validate.ts` validates records against their declarations.
- `backend/src/store/jsonStore.ts` implements atomic transactions and integrity checks.
- `backend/src/store/integrity.ts` checks the full dataset, including after restore.
- `backend/src/store/upgrade.ts` handles data-format checks and upgrades.
- `backend/src/audit/audit.ts` records audit entries in the same transaction as each change.
- `backend/src/backup/backup.ts` verifies backups using a SHA-256 manifest before restore.

See [the master plan](../docs/phases/MASTER_PLAN.md) and
[requirements status](../docs/phases/REQUIREMENTS_STATUS.md) for roadmap status and open decisions.
Security/performance hardening and the production database adapter remain separate planned phases.
