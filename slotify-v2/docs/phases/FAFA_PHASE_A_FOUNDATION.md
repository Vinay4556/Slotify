# FAFA Phase A — safety foundations

## Scope delivered

- Kept the existing JSON virtual database and store transaction model. No SQL database, ORM, table, or schema change was introduced.
- Added `allocation/validation.ts`, a storage-independent hard-constraint validator that accepts an allocation snapshot. Preview and apply services can reuse the same checks without embedding those rules in JSON file access.
- Coordinator finalization now rebuilds the selected department's requirements and assignment facts inside the serialized store transaction. It rechecks coverage, department ownership, faculty active/service status, accepted preference or reasoned override, subject faculty cap, duplicate role coverage, and current year workload limits before changing any draft to final.
- Finalization updates only assignments belonging to the coordinator's department. Administrators retain their existing all-department behavior.
- Timetable readiness treats a draft assignment as unfinalized and blocks generation. Timetable input now includes only `FINAL` assignments.

## JSON compatibility and upgrade notes

There are no new tables or fields, so existing JSON records require no migration or rewrite. No data initialization step is required. The current store's atomic, serialized transaction behavior is preserved. Rollback consists of restoring the changed TypeScript files; no data rollback is needed because this phase changes no stored representation.

Future FAFA preview persistence should continue through the existing JSON schema and `JsonStore` upgrade path. Any new optional field must have a compatible default or a safe reader fallback for records written by older versions. New files/tables should be created through `ensureTables()` and must not overwrite existing data.

## Follow-up work

This phase establishes validation and apply safety, but does not add preview persistence or preview/apply APIs, automatic demand calculation, optimization, assignment locks, partial regeneration, manual preview editing, or an allocation history UI. These remain subsequent FAFA phases and must not be treated as completed functionality.
