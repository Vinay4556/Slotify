/**
 * Storage-independent hard-constraint checks for an allocation snapshot.
 * Callers build this value from either a read snapshot or a transaction so the
 * same rules can be reused by preview and apply workflows.
 */
export interface AllocationRequirement {
  audience_id: number;
  subject_id: number;
  semester_id: number;
  department_id: number | null;
  role: string;
}

export interface ProposedTeachingAssignment {
  id: number;
  audience_id: number;
  faculty_id: number;
  role: string;
  status: string;
  source: string;
  override_reason: string | null;
  /** Explicit, audited reason for exceeding the distinct-subject limit. */
  subject_limit_override_reason?: string | null;
  has_approved_eligibility: boolean;
}

export interface AllocationFacultyFact {
  id: number;
  department_id: number;
  active: boolean;
  service_state: string;
  workload_verdict: string;
}

export function validateAllocationSnapshot(input: {
  requirements: AllocationRequirement[];
  assignments: ProposedTeachingAssignment[];
  faculty: AllocationFacultyFact[];
  max_faculty_per_subject: number;
  /** Distinct subjects per faculty member across the cycle; null = not checked. */
  max_subjects_per_faculty?: number | null;
}): string[] {
  const errors: string[] = [];
  const facultyById = new Map(input.faculty.map(f => [f.id, f]));
  const requirements = new Map(input.requirements.map(r => [r.audience_id, r]));
  const byAudienceRole = new Map<string, ProposedTeachingAssignment[]>();
  const subjectFaculty = new Map<string, Set<number>>();

  for (const assignment of input.assignments) {
    const req = requirements.get(assignment.audience_id);
    if (!req) continue;
    const label = `audience ${req.audience_id}`;
    const key = `${assignment.audience_id}:${assignment.role}`;
    byAudienceRole.set(key, [...(byAudienceRole.get(key) ?? []), assignment]);
    if (assignment.role !== req.role) errors.push(`${label}: assigned role ${assignment.role} does not match required role ${req.role}`);

    const faculty = facultyById.get(assignment.faculty_id);
    if (!faculty) {
      errors.push(`${label}: assigned faculty ${assignment.faculty_id} no longer exists`);
      continue;
    }
    if (faculty.department_id !== req.department_id) errors.push(`${label}: faculty ${assignment.faculty_id} belongs to another department`);
    if (!faculty.active) errors.push(`${label}: faculty ${assignment.faculty_id} is inactive`);
    if (faculty.service_state === 'ON_LEAVE' || faculty.service_state === 'RELIEVED' || faculty.service_state === 'NOT_IN_SERVICE') {
      errors.push(`${label}: faculty ${assignment.faculty_id} is ${faculty.service_state.toLowerCase().replace(/_/g, ' ')}`);
    }
    if ((assignment.source === 'PREFERENCE' || assignment.source === 'ELIGIBILITY') && !assignment.has_approved_eligibility) {
      errors.push(`${label}: faculty ${assignment.faculty_id} has no approved eligibility for this subject`);
    }
    if (assignment.source === 'OVERRIDE' && !assignment.override_reason?.trim()) {
      errors.push(`${label}: faculty ${assignment.faculty_id} override has no reason`);
    }
    if (faculty.workload_verdict === 'BLOCKED') errors.push(`${label}: faculty ${assignment.faculty_id} exceeds the workload hard limit`);

    const sfKey = `${req.subject_id}:${req.semester_id}`;
    const set = subjectFaculty.get(sfKey) ?? new Set<number>();
    set.add(assignment.faculty_id);
    subjectFaculty.set(sfKey, set);
  }

  for (const req of input.requirements) {
    const key = `${req.audience_id}:${req.role}`;
    const matches = byAudienceRole.get(key) ?? [];
    if (matches.length === 0) errors.push(`audience ${req.audience_id}: required ${req.role} assignment is missing`);
    if (matches.length > 1) errors.push(`audience ${req.audience_id}: duplicate ${req.role} assignments exist`);
  }
  if (input.max_subjects_per_faculty != null) {
    const subjectsByFaculty = new Map<number, Set<number>>();
    const overridden = new Set<number>();
    for (const a of input.assignments) {
      const req = requirements.get(a.audience_id);
      if (!req) continue;
      subjectsByFaculty.set(a.faculty_id, new Set([...(subjectsByFaculty.get(a.faculty_id) ?? []), req.subject_id]));
      if (a.subject_limit_override_reason?.trim()) overridden.add(a.faculty_id);
    }
    for (const [facultyId, subjects] of subjectsByFaculty) {
      if (subjects.size > input.max_subjects_per_faculty && !overridden.has(facultyId))
        errors.push(`faculty ${facultyId}: ${subjects.size} distinct subjects exceed the limit of ${input.max_subjects_per_faculty}`);
    }
  }
  for (const [key, faculty] of subjectFaculty) {
    if (faculty.size > input.max_faculty_per_subject) errors.push(`subject/semester ${key}: faculty cap ${input.max_faculty_per_subject} is exceeded`);
  }
  return [...new Set(errors)];
}
