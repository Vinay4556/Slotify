# Slotify

Slotify is an academic timetable management application. It combines a React + TypeScript web
client with a Node.js + TypeScript API. The application supports academic setup, room and faculty
management, curriculum and student imports, teaching preferences and allocations, readiness checks,
timetable generation and editing, approvals, publication, audit history, and reports.

This workspace contains the application, its design and requirements documentation, imported
department test materials, and an archived earlier snapshot. The application itself is in
[`slotify-v2/`](./slotify-v2/).

## Project status

The current CSE test workspace is configured for academic year **2026-27**, Odd term, Semesters
III, V, and VII, across 12 divisions. Its imported test dataset includes 11 rooms, 25 faculty,
26 subjects, 22 curriculum lines, and 48 students.

**Version 1 is a saved draft, not a published timetable.** All 256 of 256 classes were placed, and
the saved version has no hard validation violations. Generation reported 20 same-subject-twice-in-
one-day warnings and one case where the same subject appears three or more times consecutively.
The department's weekday window is 08:00-17:00, with 60-minute periods, a 10:00 morning break,
and lunch from 12:30-13:30. Since the final full period ends at 16:30, the remaining 30 minutes
are unusable. Saturday teaching ends at 12:30.

This is test data: faculty assignments are provisional and based on an unconfirmed reference
matrix; the Semester VII elective alternatives are synthetic; and three zero-hour curriculum lines
were excluded from generation only. Review and confirm these assumptions and the quality warnings
before any production use. Keep this draft unpublished.

The imported records and saved draft are local workspace data. They are not recreated by the
development commands and may not be present in a fresh checkout. Back up persistent data before
resetting, replacing, or seeding it.

## Roles

The display names are intentionally swapped from the internal role keys:

| Internal key | Display name | Default role summary |
|---|---|---|
| `ADMIN` | Coordinator | Cross-department administration, users and roles, and approval/publication |
| `COORDINATOR` | Administrator | Department-scoped setup, allocation, and timetable generation |
| `FACULTY` | Faculty | Own preferences and published timetable |
| `STUDENT` | Student | Published timetable for the student's division |

Permissions are configurable. In the current CSE test workspace, `timetable.generate` was
explicitly granted to the Coordinator account for the approved test workflow; this is a
workspace-specific permission grant, not the default grant for the internal `ADMIN` role.

## Requirements

- Node.js 20 or newer
- npm
- Windows PowerShell examples below assume commands are started from this workspace directory.

## Run the application locally

Install dependencies and start the API in one terminal:

```powershell
Set-Location .\slotify-v2\backend
npm ci
npm run start
```

By default, the API listens on port 4000 and stores its JSON tables under `backend\data`. Set
`SLOTIFY_DATA` before starting the API if you need to use a different data directory. The server
also accepts `PORT` to change its port.

In a second terminal, start the frontend:

```powershell
Set-Location .\slotify-v2\frontend
npm ci
npm run dev
```

Open the local URL printed by Vite (port 5173 by default). Vite proxies `/api` requests to
`http://localhost:4000`. The frontend and backend are separate npm packages, each with its own
`package.json` and lockfile.

To build the frontend for a non-development run:

```powershell
Set-Location .\slotify-v2\frontend
npm run build
```

The backend serves the built frontend from `frontend\dist` by default when running outside the
Vite development server.

## Test and maintenance commands

Backend commands (run from `slotify-v2\backend`):

```powershell
npm run typecheck
npm test
npx tsx scripts/init-data.ts
npx tsx scripts/backup-data.ts
npm run create-admin -- ./data
```

`init-data.ts` creates missing empty table files without overwriting existing ones.
`backup-data.ts` writes a verified backup under `backups`. `create-admin` interactively creates an
initial Coordinator account.

Frontend commands (run from `slotify-v2\frontend`):

```powershell
npm run typecheck
npm test
npm run build
```

The backend test suite uses Node's test runner through `tsx`. The frontend suite uses Vitest; its
`npm test` command also runs the API-contract and login-layout checks in `slotify-v2\scripts`.

The backend also includes `npm run seed-demo` and `npm run seed-cs`. These commands write seed
records; use them only with a disposable or backed-up data directory.

## Data and production readiness

Development storage is a virtual database implemented as JSON files, one file per table. Its
location is selected by `SLOTIFY_DATA` and defaults to `backend\data`. It is for development,
testing, and end-to-end verification; the production MySQL adapter remains a roadmap item. The
backend `.gitignore` excludes local `data`, `backups`, and temporary files.

Do not store credentials or production records in source control. Imported faculty logins may
require an administrator reset before sign-in. Do not copy test passwords into this README.

## Repository and workspace map

```text
.
├── README.md                         Overall workspace guide
├── .vscode/                          Workspace editor settings
├── slotify-v2/                       Main application
│   ├── backend/                      Node.js + TypeScript API
│   │   ├── src/
│   │   │   ├── academic/             Years, terms, departments, academic context
│   │   │   ├── allocation/           Teaching eligibility, allocation, optimization
│   │   │   ├── audit/                Audit records
│   │   │   ├── backup/               JSON data backup and restore
│   │   │   ├── cli/                  Command-line support
│   │   │   ├── curriculum/           Curriculum, offerings, electives, hour suggestions
│   │   │   ├── faculty/              Faculty records and teaching rules
│   │   │   ├── http/                 API application and route handlers
│   │   │   ├── identity/             Authentication, users, roles, permissions
│   │   │   ├── import/               CSV/Excel import and parsing
│   │   │   ├── preferences/          Faculty preferences and review
│   │   │   ├── readiness/            Timetable readiness checks
│   │   │   ├── reports/              Report generation
│   │   │   ├── rooms/                Rooms, room types, availability
│   │   │   ├── security/             Permission catalogue and access checks
│   │   │   ├── store/                JSON database schema, transactions, validation
│   │   │   ├── timetable/            Generation, editing, validation, publication
│   │   │   ├── index.ts              Backend exports
│   │   │   └── server.ts             API startup
│   │   ├── scripts/                  Init, backup, seed, and account utilities
│   │   ├── tests/                    Backend unit and API integration tests
│   │   ├── package.json              Backend commands and dependencies
│   │   ├── tsconfig.json             Backend TypeScript configuration
│   │   └── README.md                 Backend-specific notes
│   ├── frontend/                     React + TypeScript web client
│   │   ├── public/                   Static assets
│   │   ├── src/
│   │   │   ├── api/                  API client
│   │   │   ├── components/           Shared layout, session, and UI components
│   │   │   ├── pages/                Setup, allocation, generation, reports, and user screens
│   │   │   ├── test/                 Frontend tests and test setup
│   │   │   ├── App.tsx               Application routes
│   │   │   └── main.tsx              Frontend entry point
│   │   ├── index.html                Vite HTML entry
│   │   ├── package.json              Frontend commands and dependencies
│   │   └── vite.config.ts            Vite and API proxy configuration
│   ├── docs/                         Product, requirements, design, and technical docs
│   │   ├── *.md                      Phase, UI redesign, and implementation reports
│   │   ├── phases/                   Master plan, requirements, phases, amendments
│   │   ├── sheet-formats/            Import formats and example sheets
│   │   └── ui-redesign-screenshots/  UI reference and before/after screenshots
│   └── scripts/                      API contract, login layout, and asset utilities
├── handover/                         Current handoff and source data material
│   ├── 1_code_changes/patches/       Patch files
│   ├── 2_department_sheets/          Corrected, original, reference, and template sheets
│   ├── 3_faculty_data/original/      Faculty source materials
│   ├── 4_end_to_end_test/            Test run materials
│   └── 5_odd_sem_run/                Odd-term test data and reports
└── archive/
    └── Slotify-Claude_archived_2026-11-23/
                                      Archived earlier project snapshot
```

Additional generated or local-only directories may appear after installing dependencies or running
the app, such as `node_modules`, `frontend\dist`, `backend\data`, and `backend\backups`. They are
not the source of truth for application code.

## Backend implementation

The backend is organized around these areas:

- Academic structure, identity and permissions, faculty, rooms, curriculum, and imports.
- Faculty preferences, teaching eligibility and allocation, and readiness checks.
- Timetable generation, editing, validation, approval, and publication.
- Reports, audit history, and verified JSON data backup and restore.

The JSON store uses one file per table. `schema.ts` declares table fields, types, references, and
unique keys; `validate.ts` checks records against those declarations; and `jsonStore.ts` provides
atomic transactions and reference/unique checks. Writes go through `store.transaction(...)`.
`integrity.ts` checks the full dataset, `upgrade.ts` handles data-format checks and upgrades, and
audit entries are written in the same transaction as changes. Backup manifests use SHA-256, and a
restore is allowed only after verification.

## Roadmap status

The application is intended for development, testing, and end-to-end verification with JSON
storage. The production PostgreSql adapter has not been implemented. Security and performance hardening
and the production database adapter remain separate planned work.
