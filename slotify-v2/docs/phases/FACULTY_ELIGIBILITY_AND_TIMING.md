# Faculty eligibility, fair allocation and department timing

This enhancement replaces the compulsory three-ranked-preference workflow with a faculty subject
information form, makes coordinator-approved subject eligibility the only basis for allocation, and adds
structured department breaks with a Saturday cutoff. It extends the existing project; no architecture
was replaced. The JSON virtual database, permissions, department isolation, the FAFA allocation engine
and the timetable generator are all retained.

## 1. Faculty subject information form

- **Current capability:** any number of subjects, grouped by semester. Optional "preferred" marks are
  soft guidance for the allocator only.
- **Future interest:** a separate list. It never creates eligibility. The coordinator may approve one as
  current eligibility with a written reason (audited, source `COORDINATOR_FROM_FUTURE_INTEREST`).
- **Confirmation:** submitting requires the statement "I confirm that the subjects selected under current
  teaching capability are subjects I can teach."
- **Duplicates:** a submitted form is locked until returned. A second submit is refused (`SUBMISSION_LOCKED`).
  Drafts never create eligibility.
- **Period:** the coordinator opens or closes the form for a department and term. Opening notifies the
  department's active faculty. A closed period refuses new submissions, except a form returned for correction.
- **Resubmission:** after a return, approvals already given are kept, subjects the faculty member dropped
  are withdrawn, and rejected subjects return to pending.

## 2. Eligibility

Table `faculty_subject_eligibility`, one row per faculty, subject and semester in a term, with status
`PENDING`, `APPROVED`, `REJECTED` or `WITHDRAWN`, plus reviewer, timestamp and remarks. Stable ids are used;
names are never matched.

- Selection alone is `PENDING`. Only `APPROVED` rows allow allocation.
- The coordinator approves or removes subjects one at a time. Removing needs a reason, and removing a subject
  that backs a live assignment is refused (`ELIGIBILITY_IN_USE`).
- Department isolation is enforced in the service layer for every read and write.
- **Backward compatibility:** a faculty member with no eligibility rows in a term keeps any preference the
  coordinator had already accepted; that acceptance counts as approved eligibility. Old allocations stay valid.
  This was verified by building a dataset with the original code and opening it with the new code: integrity
  check clean, existing assignment still passes the new eligibility rule.

## 3. Allocation

The optimizer (`allocation/optimizer.ts`) was rewritten within the existing FAFA structure. Priority:

1. Cover as much valid demand as possible. Uncovered demand is reported, never hidden or faked.
2. Fair weekly hours against a dynamic target. Each target is poured over the faculty who can take demand,
   bounded by each person's ceiling and eligibility. It is not an equal split.
3. Prefer two to three distinct subjects per faculty member.
4. Faculty preference (soft).
5. Keep valid existing drafts.
6. Fewer teachers per subject (last tie-breaker only).

**Subject limit:** at most three distinct subjects per faculty across the whole cycle. The same subject in
several divisions counts once; all its hours count. Subjects held by existing assignments outside the preview
count toward the limit. Manual assignment enforces the same limit. An emergency override needs a written
reason, is shown as a warning, and is audited.

**Partial results:** status `PARTIAL` when coverage is incomplete. Applying a partial preview needs an explicit
confirmation (`accept_partial`). `BUDGET_EXHAUSTED` is never described as optimal. A preview with no proposed
new assignment cannot be applied.

**Report:** each preview carries a coverage report: required, proposed and uncovered hours; uncovered
requirements with reason codes; each teacher's hours, target, ceiling, subject count and reason for no
assignment. A workload summary endpoint shows the same for the whole department.

Finalization and validation revalidate eligibility and the subject limit inside the transaction.

## 4. Department timing

- Coordinators and administrators (permission `timing.manage`, plus existing `academic.write`) save start
  times only: college start, regular end, morning break start and lunch start.
- Morning break is 30 minutes and lunch is 60 minutes. End times are calculated by the server and never accepted
  from the client.
- **Saturday cutoff** = department start + 4 hours 30 minutes (08:00 → 12:30, 09:00 → 13:30). Weekday ends
  are unchanged. Nothing is hardcoded.
- The generator, the validator (used by manual edits and publication) and readiness all block both breaks for
  every division, teacher, room and lab. A lab never spans a break; a session that cannot fit is unplaced with a
  reason (`OVERLAPS_BREAK`, `AFTER_SATURDAY_CUTOFF`), never split.
- Breaks never count as teaching or workload.
- Existing policies without structured breaks keep their hand-entered windows.

## 5. Readiness

New rules: `DEPARTMENT-TIMING` (invalid timing, periods over a break or past the cutoff, a Saturday with no
period, missing lunch on some days as a warning) and `FACULTY-ELIGIBILITY` (assignments without approved
eligibility and subject-limit breaches are blockers; pending forms, subjects without approved faculty and
preview shortfalls are warnings).

## 6. API changes

| Route | Change |
|---|---|
| `PUT /api/preferences/terms/:id/draft`, `/submit`, `/mine` | Body takes `current_subjects`, `future_subjects`, `confirmed`. Earlier `picks` still accepted. |
| `GET /api/preferences/terms/:id/my-task` | New. Faculty's pending-form status. |
| `GET /api/preferences/terms/:id/eligibility` | New. Coordinator overview (department-scoped). |
| `POST /api/preferences/terms/:id/eligibility/decisions` | New. Approve or remove individual subjects. |
| `POST /api/preferences/terms/:id/eligibility/future-approvals` | New. Approve a future interest as current, with reason. |
| `GET/PUT /api/preferences/terms/:id/form-period` | New. Open or close a department's form. |
| `GET /api/allocation/terms/:id/workload-summary` | New. Hours, subject count and form state per teacher. |
| `POST /api/allocation/previews/:id/apply` | Accepts `accept_partial`. |
| `POST /api/allocation/assignments` | Accepts `subject_limit_override_reason`. |
| `PUT /api/academic/departments/:id/time-policy` | Accepts `morning_break_start` and `lunch_start`; break ends are derived. |

Permission catalogue gains `timing.manage` (administrator and coordinator by default).

## 7. Data and migration

All schema changes are additive and nullable: new optional fields on the time policy, preference submissions,
assignments and previews; two new tables (`faculty_form_periods`, `faculty_subject_eligibility`) that start empty;
new enum values (`ELIGIBILITY` source, `PARTIAL` status). `STORE_FORMAT_VERSION` is unchanged because no
existing field changed meaning. Old rows validate without rewriting.

## 8. Tests

- Backend: 425 existing and new tests pass, including:
  - preference form rules, confirmation, duplicates and resubmission (`preferences.test.ts`);
  - optimizer priorities, subject limit, partial results and determinism (`allocationOptimizer.test.ts`);
  - end-to-end eligibility, partial apply, manual limit override and readiness (`eligibilityAllocation.test.ts`);
  - break timing, Saturday cutoff, lab placement and validator (`departmentTiming.test.ts`).
- Frontend: 68 tests pass, including the new form, coordinator review, break fields with calculated ends,
  workload card, coverage report and partial-apply confirmation.
- API contract check: 207 calls against 191 routes, no problems.
- Login layout check and production build pass.
- Backward compatibility: legacy dataset built with the original code opens without integrity problems.

## 9. Known limits and decisions to confirm

- `faculty_subject_eligibility` is not guarded by a database-style unique constraint across all four keys; the
  service layer guarantees uniqueness by construction and tests check that resubmission creates no duplicates.
- Saturday's cutoff applies to every department, including timing saved before this change. Old Saturday breaks
  beyond the cutoff are clipped, not rejected.
- Coverage across departments remains per department, as before. Cross-department faculty clashes are still
  impossible through the normal workflow (faculty belong to one department).
- `Slotify-Claude/` (old duplicate frontend) was archived outside the project on 23 November 2026.
- The "preferred" mark is advisory only and never changes eligibility.
