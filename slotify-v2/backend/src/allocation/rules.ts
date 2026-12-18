/**
 * Allocation rules (Phase 8). Pure.
 *  - a teaching assignment belongs to one audience (a division, or a batch of a division) and one role;
 *  - one faculty member per audience and role (a second assignment needs a replacement);
 *  - up to `maxFaculty` distinct faculty per subject, per semester, per term (owner's rule, Amendment 24);
 *  - weekly hours are the component's hours for that audience (a lab batch gets the full hours, and each
 *    person assigned to a session is credited the full session time, Amendment 06/07).
 */
export interface Live { audience_id: number; faculty_id: number; subject_id: number; semester_id: number }

export function distinctFacultyForSubject(live: Live[], subjectId: number, semesterId: number, exceptAudienceId?: number): Set<number> {
  return new Set(live.filter(a => a.subject_id === subjectId && a.semester_id === semesterId && a.audience_id !== exceptAudienceId).map(a => a.faculty_id));
}

export function subjectCapExceeded(live: Live[], subjectId: number, semesterId: number, facultyId: number, maxFaculty: number): boolean {
  const current = distinctFacultyForSubject(live, subjectId, semesterId);
  if (current.has(facultyId)) return false;
  return current.size >= maxFaculty;
}

/** An audience is filled when it has a live assignment for each required role. */
export function unfilledRoles(requiredRoles: string[], live: Array<{ role: string }>): string[] {
  const have = new Set(live.map(a => a.role));
  return requiredRoles.filter(r => !have.has(r));
}
