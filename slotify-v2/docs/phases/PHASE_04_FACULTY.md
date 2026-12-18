# Phase 04 — Faculty

## Built
- Designations (admin-defined; none pre-loaded), faculty profiles (department, name, short name,
  staff code, designation), explicit admin-only login linking (faculty login, same department,
  one profile per login).
- Service periods: in service, on leave, relieved; dated; same-status periods may not overlap.
- Engagement terms (guest lecturers and similar): minimum and maximum weekly hours, maximum teaching
  days, dated. A maximum is a hard limit with no tolerance.
- Workload rules per designation per academic year: weekly limit, tolerance, status (verified or not).
- Duty types (admin-defined) and duties per faculty member per year; every duty counts toward hours.
- Availability: faculty submit their own (a new submission replaces the last one); admin corrections
  need a reason and are kept as separate records; a correction removes only the time it covers.
- Workload view per faculty member; teaching hours are reported as pending until Phase 8.
- Access: admin sees all; coordinator sees own department; faculty see only their own profile.

## Assumptions (to confirm with the college)
1. Designations are entered by the admin; none are assumed.
2. Associate 20 h and Assistant 18 h, tolerance 2 h, as given; guest limits per person.
3. A missing tolerance counts as zero.
4. A guest maximum, when entered, is hard.
5. Every duty counts in full.
6. A faculty member sees their profile only after the admin links their login.

## Not built yet
- Teaching hours (Phase 8). Faculty eligibility for subjects (Phase 5).
- Faculty import through the import centre (mechanism exists; faculty sheet type not yet added).
- One-coordinator-per-department rule is not enforced in code.

## Tests: 163 passing
- Rules (8): service states, limit and tolerance, engagement maximum, teaching days, duty sums,
  correction precedence, availability nesting.
- Faculty over HTTP (13): department visibility, login linking rules, service overlap, workload
  verdicts, guest maximum, admin-only settings, availability submission and replacement, submission
  rules, conflicts, admin corrections, honest workload view, no secrets in responses.
- Earlier phases: 141.
