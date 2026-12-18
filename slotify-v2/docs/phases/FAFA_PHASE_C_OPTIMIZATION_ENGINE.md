# FAFA Phase C: Optimization Engine

## Scope

Phase C adds a deterministic, bounded, pure TypeScript allocation optimizer. It
accepts requirements and eligibility facts as inputs and returns proposed
assignments, protected final assignments, warnings, and unresolved exceptions. It
does not read or write JSON files, call HTTP endpoints, create previews, or modify
assignments. Those integration and preview/apply responsibilities belong to Phase D.

Semester and audience identifiers are data only. The engine iterates over the
requirements passed to it and supports any selected semester combination and any
number of divisions, batches, or subjects.

## Hard constraints

- Faculty and requirement departments must match.
- Faculty must be active and not on leave or relieved on the relevant date; an
  unrecorded service state follows the existing no-restriction policy.
- A subject preference must be accepted unless the input records an authorized
  administrator override with a reason of at least three characters.
- Faculty role compatibility must include the required role. Teaching assistants
  cannot fill a primary role.
- Projected workload must stay under the engagement maximum (hard, no tolerance) or
  the designation limit plus the configured tolerance. Exceeding a designation
  limit within tolerance is returned as a warning. Falling below an engagement
  minimum is also a warning, matching the existing workload policy.
- Each audience-role requirement has one assignment; duplicate input requirements
  are rejected. The configured per-subject faculty cap is enforced.
- Final assignments are preserved as protected inputs and are never rewritten.

## Optimization order

Among feasible assignments, the objective is lexicographic:

1. Minimize the total number of distinct faculty used per department, semester, and
   subject.
2. Minimize squared deviation in projected workload across eligible faculty.
3. Prefer better-ranked accepted preferences.
4. Minimize changes from a valid current assignment.

Candidate ordering is deterministic. The depth-first search has a default budget of
100,000 visited nodes; callers may provide another positive budget. A budget-limited
result is marked `BUDGET_EXHAUSTED` and is never claimed to be optimal. Infeasible
requirements include structured reasons, and feasible parts can still be returned
alongside exceptions without being labeled complete.

The engine input contract requires the future Phase D adapter to supply consistent
year-wide workload baselines across requirements and eligibility facts produced by
Phase B. The engine rechecks the facts that it receives but does not replace the
transactional revalidation required when previews are applied.

## JSON schema and API changes

No schema or JSON data changes were made. Phase C adds no API or assignment writes.
