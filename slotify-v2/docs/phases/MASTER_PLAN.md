# Slotify v2 — Master plan (fresh project, virtual database first)

## 0. Decisions this plan assumes (change any and the plan is updated)

| Topic | Assumption |
|---|---|
| Stack | TypeScript on Node.js for backend and tests; React + TypeScript for screens |
| Virtual database | Repository layer over JSON files in `data/`, one file per table, atomic writes, file lock. Readable in VS Code. |
| Real database later | MySQL adapter implementing the same repository interface (Phase 16). Nothing else changes. |
| Schema source | One declaration per table (fields, types, required, references, dated or not). Storage, validation and migration scripts are generated from it. |
| College rules | None hardcoded. Every rule is an admin-entered record. Sample scans are test examples only. |
| Existing project | Not reused as code. Phase 1 report layout code is carried over as a tested module (no database dependency). |
| Real database | Never touched during build. Real connection only after Phase 16 parity tests pass. |

## 1. Principles (apply to every phase)

1. **Records, not constants.** Anything that changes by year, term, semester, or date is a record with an effective period.
2. **Change by new record.** Changes never overwrite history: a new dated record ends the previous one. Published outputs keep the facts they were built on.
3. **One rule, one implementation.** Workload, availability, room suitability, and conflicts each have one rules module used by validators, generator, reports and UI.
4. **Explicit unknowns.** Missing data is `UNKNOWN` or a blocker, never assumed available or zero.
5. **Backend enforces everything.** UI checks are convenience only. Every write goes through the service layer, validates, and writes an audit record.
6. **Small vertical slices.** Each phase is usable end to end for its scope, has tests, a log, and a zip.
7. **No real data in code.** Test fixtures live under `tests/fixtures/` and are labelled as examples.

## 2. Phase list at a glance

| # | Phase | Output zip |
|---|---|---|
| 0 | Foundation and virtual database | slotify-v2-phase-00-foundation.zip |
| 1 | Identity, roles, academic context | slotify-v2-phase-01-identity-context.zip |
| 2 | Academic structure and flexible time/room/division records | slotify-v2-phase-02-academic-structure.zip |
| 3 | Rooms and resource availability | slotify-v2-phase-03-rooms.zip |
| 4 | Faculty profiles, service periods, availability, workload rules | slotify-v2-phase-04-faculty.zip |
| 5 | Subjects, curriculum, offerings, components, audiences | slotify-v2-phase-05-curriculum.zip |
| 6 | Import center (workbooks and CSV) | slotify-v2-phase-06-import.zip |
| 7 | Faculty preferences and admin review | slotify-v2-phase-07-preferences.zip |
| 8 | Final allocation, replacements and finalization | slotify-v2-phase-08-allocation.zip |
| 9 | Shared rules engine and readiness | slotify-v2-phase-09-rules-readiness.zip |
| 10 | Timetable generation (preview, diagnostics, apply to draft) | slotify-v2-phase-10-generation.zip |
| 11 | Timetable editing and validation | slotify-v2-phase-11-editing.zip |
| 12 | Review, approval, publication, history | slotify-v2-phase-12-publication.zip |
| 13 | Official reports (configurable templates) | slotify-v2-phase-13-reports.zip |
| 14 | Portals: admin UI, faculty, student | slotify-v2-phase-14-portals.zip |
| 15 | Hardening, security, backup/export, performance | slotify-v2-phase-15-hardening.zip |
| 16 | Final database design from the verified schema, then MySQL adapter and cutover | slotify-v2-phase-16-mysql.zip |

---

## Phase 0 — Foundation and virtual database

**Goal:** a working skeleton where data can be created, read, validated, audited and backed up without any real database.

**Scope**
- Project structure: `backend/`, `frontend/`, `shared/` (types and rules used by both), `data/`, `docs/`, `tests/`.
- Config: data folder path, port, environment. No secrets committed.
- Schema declaration system: each table declared once (fields, types, required, unique keys, references, dated flag, data status).
- Repository interface: `get`, `list(filter)`, `insert`, `update` (versioned), `softDelete` (retire), `transaction(fn)`.
- JSON file adapter: one file per table, atomic write (temp file + rename), per-table lock, referential checks on write, id sequences.
- Audit log: every write records actor, action, table, record id, before/after summary.
- Error envelope and validation messages (one format for API and UI).
- Backup and restore of the `data/` folder (copy with timestamp; restore validates references).
- Test runner, lint, typecheck; a seed script that creates **empty** tables only.

**Deliverables:** repository layer, schema system, audit, backup/restore, test suite for storage (atomicity, locking, references, versioning).

**Exit criteria:** tests prove interrupted writes never corrupt a file; a dangling reference is rejected; restore reproduces the same data.

**Open decision:** none blocking.

---

## Phase 1 — Identity, roles and academic context

**Goal:** who can see and change what, and the context (year, term, department, semester, division, batch) that every screen works within.

**Scope**
- Users, password hashing, login/logout, sessions with expiry, change password. Admin creates users; no self-signup.
- Roles: ADMIN, COORDINATOR, FACULTY, STUDENT. Permissions are data (role → permission records), editable by admin.
- Context model: academic year → term → department; then semester → division → batch. Context is passed to every query; the backend filters by it.
- Context switching rules: changing a parent resets dependent selections; unsaved-change guard at the UI level later.
- Access rules: faculty see only their own profile and published data; students see only their assigned context.

**Exit criteria:** cross-context leakage tests (a record from another term/department never appears); permission denial tests for every endpoint.

**Open decision:** whether COORDINATOR can review or only approve (affects permission seed; configurable as data).

---

## Phase 2 — Academic structure and flexible records

**Goal:** the calendar and structure of the college, all as records that can change.

**Scope**
- Academic years and terms (odd/even parity, dates, status).
- Departments and programmes (degree label, course level as entered).
- Curriculum schemes (e.g. a scheme valid 2024-28) with effective dates.
- Semesters per scheme; term-to-semester mapping with **planned division count per term** (not a fixed number).
- Divisions: name, category (e.g. regular or diploma, configurable), strength, active period.
- Batches (lab/tutorial groups) under a division.
- **Term time policy**: teaching days, day start, period length, lunch window, closing times, Saturday rule — one record per term, changeable.
- Time slots per term per day (teaching, break, lunch), generated from the policy or entered directly.
- Parity rule as a configurable rule (default: odd semesters in odd terms), not a hardcoded check.

**Exit criteria:** changing the policy or planned division count for one term does not alter another term; a division keeps its history when its category changes.

**Open decisions:** confirm lunch length and Saturday rule from the college (sample sheets show 45 minutes and a 60-minute lunch in different places).

---

## Phase 3 — Rooms and resource availability

**Goal:** physical rooms with capacity, type, features, and dated availability.

**Scope**
- Room types (classroom, lab, others as entered), rooms with code, name, capacity, equipment list, location, owning department (optional, can be shared).
- Practical approval per room (a classroom may host practicals only if approved; default not approved).
- Weekly availability windows per term (available / unavailable / unknown; no default).
- Dated outages: maintenance, closure, reservation, with reason.
- Home room per division per period (lecture hall can change mid-term without losing history).
- Room suitability rule module: capacity ≥ strength, type matches component, practical approval, availability.

**Exit criteria:** outage and home-room changes keep history; suitability has unit tests for each rule.

**Open decision:** how many rooms and which are shared across departments (entered by admin; not assumed).

---

## Phase 4 — Faculty

**Goal:** faculty people, their service dates, and what they can teach.

**Scope**
- Faculty profiles: name, short name (for printed cells), staff code, designation (configurable list), department, employment type (entered, never inferred from title).
- Service periods: in-service, on leave, relieved, with dates (e.g. joining date).
- Login link: a faculty profile may link to a user; profile and login stay separate. Importing a profile never creates a login.
- Availability submissions per term (day, time, available/unavailable/unknown).
- Workload rules as records: maximum hours per designation, effective period, enforcement (hard or warning), counting rules per activity type — all entered by admin; unconfirmed counting stays marked UNCONFIRMED.
- Faculty eligibility rules (which courses a person may teach) as records.

**Exit criteria:** service state on any date is correct; a faculty member with no service records has no restriction; workload calculation is one module.

**Open decisions:** which activities count toward workload (lab assistant, project supervision, SDP, minor project).

---

## Phase 5 — Subjects, curriculum and offerings

**Goal:** the catalogue of subjects and exactly what each semester offers, with components.

**Scope**
- Subject catalogue: code (not globally unique unless configured), name, short name (for cells), category label as entered, credits.
- Components per subject: theory, tutorial, lab, project (and others as entered), weekly hours, periods per session, consecutive flag, lab meeting count, required room type.
- Curriculum: which subjects belong to which scheme and semester; elective groups.
- Printed structure values per curriculum line (L/T/P, or hours, as the college records them), stored as printed and never derived.
- Offerings: subject component offered in a term; audiences: which divisions and batches take it.
- Consistency checks: hours vs meeting count, audience belongs to curriculum, component type matches room type.

**Exit criteria:** a component can be offered only if its curriculum line exists in the audience's semester; batch audiences belong to their division.

**Open decisions:** course-code uniqueness scope (global, per department or per programme); how electives are grouped per term.

---

## Phase 6 — Import center

**Goal:** load the college's spreadsheets safely, with review, instead of typing everything.

**Scope**
- Upload workbook or CSV (size limit, type check, stored privately).
- Sheet and header detection; suggested column mapping; manual correction.
- Mapping saved as a reusable template per source type (so next year's sheet maps in one step).
- Validation: required fields, types, references to existing records, unknown columns listed.
- Diff preview: new, unchanged, updated (old vs new values shown), conflicting, invalid, missing reference.
- Approval required; transactional commit; import history and audit.
- Rules: never overwrite an existing record silently; missing rows never delete; re-validate before commit and detect changes made after preview.
- AI, if ever used, may only suggest mappings; it never approves or writes.

**Exit criteria:** re-importing the same file produces zero changes; a changed value appears as an update needing approval; a failed commit leaves no partial data.

**Open decisions:** which sheets are authoritative for which record types.

---

## Phase 7 — Faculty preferences and admin review

**Goal:** faculty choose subjects; admin reviews. Preferences are requests, not assignments.

**Scope**
- Faculty sees only eligible subjects for the selected term and department (from Phases 4–5).
- Ordered preference list with a configurable count (three per owner's rule). Each pick must be in a different semester. Subject booking lock when a pick is taken (rule still to confirm, AMENDMENT_03).
- States: draft → submitted (locked) → accepted, or returned with remarks → resubmitted.
- Admin review screen with remarks; self-review blocked.
- Accepting a preference never creates an assignment.
- Full history of each state change.

**Exit criteria:** only eligible subjects can be chosen; locked forms cannot change; each state change is audited.

**Open decision:** the required number of preferences.

---

## Phase 8 — Final allocation

**Goal:** decide who teaches each component of each audience, with checks.

**Scope**
- Allocation per offering audience and component role (lecturer, lab lead, lab assistant, tutor).
- Validation at plan time: eligibility, service state on the effective date, workload, availability, duplicate allocation, component compatibility.
- Finalize step with explicit approval; finalized assignments are versioned.
- **Replacement**: a new assignment names the one it replaces, takes effect from a date, and the old one ends that day. Both stay in history.
- Unfilled components are listed as blockers.

**Exit criteria:** every required component has valid coverage or an explicit blocker; a replacement never leaves two people active for the same slot on the same date.

**Open decisions:** whether leave overlapping an assignment blocks it or only warns; whether a change needs a new timetable version.

---

## Phase 9 — Shared rules engine and readiness

**Goal:** one place where every business rule lives, and a readiness report before generation.

**Scope**
- Rules modules (pure functions): time policy, slot grid, operating hours, period length, lunch, availability, service state, workload, room suitability, conflicts (faculty, room, audience), meeting count.
- Readiness report: blockers (must fix), warnings (review), and **unsupported checks listed explicitly** — never shown as passed.
- Each rule has an ID, plain-language message, and the records it refers to.
- Generators, validators, reports and UI all call these modules; no copies.

**Exit criteria:** every rule has unit tests including boundary cases; readiness never reports "ready" while a required check is unsupported.

---

## Phase 10 — Timetable generation

**Goal:** produce a candidate timetable from approved data, deterministically.

**Scope**
- Generation input snapshot: exact records used, stored with the run (so the result is reproducible).
- Constraint solver: required sessions, no faculty/room/audience clashes, availability, room suitability, lab consecutiveness, workload where enforceable, time preferences where recorded.
- Preview before saving; diagnostics for every unscheduled session (which rule blocked it).
- Same inputs produce the same timetable (deterministic seed and ordering).
- Apply preview to a new DRAFT version.
- Limits: search budget and time limit, reported in the result.

**Exit criteria:** repeat runs are identical; every session is either placed or explained; no placed session violates a hard rule (checked by the independent validator, not only the solver).

**Open decision:** solver quality target (feasibility only, or also balanced day load).

---

## Phase 11 — Timetable editing and validation

**Goal:** a person can adjust a draft; every change is checked.

**Scope**
- Add, move, delete sessions in DRAFT versions only.
- Each edit runs the full validator inside the same transaction; violations roll the edit back.
- Validation result separates errors (block), warnings, and unsupported checks.
- Version history: parent-child versions, comparison between two versions (what moved).
- Unknown-availability override only with recorded reason and an authorised user (explicit, audited).

**Exit criteria:** no edit can leave the draft in a hard-rule violation; version comparison matches actual differences.

---

## Phase 12 — Review, approval and publication

**Goal:** formal lifecycle with a single published version per term.

**Scope**
- States: DRAFT → VALIDATED → IN_REVIEW → APPROVED → PUBLISHED → ARCHIVED (REJECTED handled as request-changes back to DRAFT).
- Each transition re-runs validation on the current content.
- Publishing archives the previous published version atomically; only one PUBLISHED per term.
- Published versions are immutable; changes need a new version.
- Approval history records who, when, and comments.
- Effective date (w.e.f.) set on a draft and fixed at publication.

**Exit criteria:** concurrent publish attempts leave exactly one published version; a changed draft cannot be approved on stale validation.

**Open decision:** who may approve and who may publish (permissions as data).

---

## Phase 13 — Official reports

**Goal:** reproduce the college's own printed formats from current data.

**Scope**
- Carry over the Phase 1 (previous project) layout engine: one grid model rendered to XLSX, PDF, printable HTML, CSV.
- Report templates as data: headings, column order, row labels, signatories, letterhead, document-control box — editable by admin, so a format change needs no code.
- Reports: division timetable, subject allotment, and later curriculum structure and department workload.
- Every report is generated from a named context (version, division, term, semester) and stored in an append-only generation history.
- Warnings list any data missing for the layout; drafts are marked.
- Structure tests compare headings, order, merges and totals with the template definition.

**Exit criteria:** a template edit changes output without code changes; history cannot be altered.

---

## Phase 14 — Portals

**Goal:** the three user experiences, built on the verified backend.

**Scope**
- Admin: context selector, all setup screens, import center, preferences review, allocation planner, rules/readiness, generation, editing, approval, reports, settings, audit view.
- Faculty: profile, eligible preferences, status and remarks, availability, workload, assigned subjects, published timetable only.
- Student: own division/batch context, published timetable only, subject list for that context, print/download.
- Shared UI: consistent layout, loading/empty/error states, confirmation for destructive actions, unsaved-change protection.
- Accessibility basics and responsive layout.

**Exit criteria:** each screen works against the API; role tests confirm no screen or endpoint leaks another role's data.

---

## Phase 15 — Hardening

**Goal:** make it safe to rely on.

**Scope**
- Security review: input validation everywhere, file upload limits and type checks, rate limiting on login, CSRF/origin protection for browser sessions, secrets outside the repo.
- Backup and restore of the virtual database, with restore verification.
- Audit completeness check: every write endpoint writes an audit record (automated test that scans routes).
- Performance: test with a realistic volume (for example 60 divisions, 300 faculty, 150 rooms) and record timings.
- Full test pyramid: unit, service, API, end-to-end browser tests.
- Documentation: user guide per role, admin setup order, known limitations.

**Exit criteria:** all tests green; audit-completeness test green; performance numbers recorded and accepted.

---

## Phase 16 — MySQL adapter and cutover

**Goal:** move from the virtual database to a real one without changing business code.

**Scope**
- MySQL adapter implementing the same repository interface.
- Generate migrations from the schema declarations (so the real schema matches the virtual one).
- Parity test suite: run the same test scenarios against the JSON adapter and the MySQL adapter; results must match.
- Migration of data: export from virtual store, import through the Phase 6 import path (not raw copy), reconcile counts and checksums.
- Runs only against a disposable database first, then a staging database approved by the college DBA, then production.
- Rollback plan and backup before cutover.

**Exit criteria:** parity suite identical on both adapters; a dry-run migration reconciles 100%; DBA sign-off recorded.

---

## 3. Working method for every phase

1. Read the phase scope and open decisions. Ask only about decisions that block the phase.
2. Write the phase log (`docs/phases/PHASE_NN.md`) first: goal, scope, what changes, tests planned.
3. Build, then run typecheck and the full test suite.
4. Update the log with results, what is not verified, and open decisions.
5. Package a zip of the whole project (no `node_modules`) named as in section 2.

## 4. Later amendments
- AMENDMENT_23: electives are chosen by students, first come first served within seat limits; the curriculum holds only a placeholder slot.
- AMENDMENT_22: room list from a rooms sheet via the import centre; timetable sheets guide-only for home rooms, confirmed by admin.
- AMENDMENT_01: smart import moved to Phase 2A.
- AMENDMENT_02: any department, not CSE only.
- AMENDMENT_03: categories, booking, notification after publication, coordinator-only generation.
- AMENDMENT_04: booking, allocation, workload, faculty sheets.
- AMENDMENT_05: context fixed at start, admin override with reason, coordinator finalizes, workload per academic year, all duties counted.
- AMENDMENT_20: UX screenshots are visual reference only; coordinator uses the admin layout with fewer menu items.
- AMENDMENT_19: UX reference adopted for the new frontend; mock-only labels and build-status text must not reach the product.
- AMENDMENT_18: virtual database during the whole build; final database designed only after end-to-end verification (Phase 16 starts with that design).
- AMENDMENT_17: guest lecturer rules are no longer fixed; limits are entered per person (supersedes 07, 08, 09 as rules).
- AMENDMENT_16: day-level substitution and republish; substitute must be free in all semesters; unresolved cases notify admin and log a rule gap.
- AMENDMENT_13: conflict-free hard rules H1–H10, soft quality rules Q1–Q7, readable student view.
- AMENDMENT_09: guest lecturers teach at most 4 days a week and only for their assigned divisions.
- AMENDMENT_08: guest lecturer 14 h is a hard maximum; guest lecturers scheduled only in the morning window.
- AMENDMENT_07: Guest lecturer band 12–14 h; shared lab session credited in full to each assigned person.
- AMENDMENT_06: Associate 20 h, Assistant 18 h (to confirm), ±2 h tolerance, lab coordination counted as assigned time.

## 5. What I need from you before Phase 0

1. Confirm the stack in section 0 (TypeScript and Node, React) or name a change.
2. Confirm JSON files as the virtual database (SQLite is the alternative).
3. Confirm "no fixed rules; admin enters every rule".
