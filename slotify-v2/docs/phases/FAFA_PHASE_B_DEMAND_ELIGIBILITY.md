# FAFA Phase B: Demand and Eligibility

## Storage compatibility

Phase B continues to use the JSON virtual database. It adds an optional nullable
`teaching_role` field to `faculty_profiles`, with values `PRIMARY` and
`TEACHING_ASSISTANT`. Existing records without this field remain readable and are
treated as unclassified. There is no data rewrite or upgrade command; the field is
stored when a profile is created or updated with an explicit teaching role through
the existing faculty API.
Unclassified profiles are not eligible for primary lab roles until classified.

No tables were added, existing records were not reset, and no database or ORM was
introduced.

## Read-only allocation APIs

- `GET /api/allocation/terms/:termId/demand?department_id=...&semester_ids=1,2`
- `GET /api/allocation/terms/:termId/audiences/:audienceId/eligible-faculty?admin_override=true`
- `GET /api/allocation/terms/:termId/readiness?department_id=...&semester_ids=1,2`
- `GET /api/allocation/faculty/:id/workload?year_id=...`

Department-scoped users are always restricted to their authenticated department.
Requested semesters must be active term links owned by that department. The APIs
do not create, modify, or finalize assignments. Read permission follows the existing
`assignments.manage` grant.

Demand uses configured component weekly hours, batch mode, and audience rows. It
reports assignments and outstanding hours separately. Duplicate rows for the same
division/batch audience are counted once and reported. Workload includes
non-superseded assignments from all terms in the academic year plus faculty duties.
Existing designation limits, tolerance, engagement maxima, and service-period rules
are reused. A tolerance result remains a warning; a hard limit rejects eligibility.

## Known model limits

There is no shared-session identifier on offerings or audiences, so delivery shared
across different divisions cannot be safely inferred. Those audiences are counted
separately and a limitation warning is returned. Lab assistant demand (such as the
number of assistants required per lab/batch) is also not represented in the current
model. Phase B classifies assistants and prevents them from being used in primary
roles; it does not invent assistant demand or assignment rules.

The existing manual assignment API also rejects explicitly classified teaching
assistants for primary teaching roles. The automatic allocation optimizer and any
preview/apply flow are outside Phase B.
