/**
 * Permission catalogue (code) and default role grants (data, stored in role_permissions).
 * The coordinator can change grants in the app; the defaults are only the starting point.
 * Changing who may approve or publish is an open decision (Q5) and is marked below.
 */
export const ROLES = ['ADMIN', 'COORDINATOR', 'FACULTY', 'STUDENT'] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Coordinator',
  COORDINATOR: 'Administrator',
  FACULTY: 'Faculty',
  STUDENT: 'Student',
};

export const PERMISSIONS = [
  'academic.read',       // view departments, years, terms
  'academic.write',      // create/change departments, years, terms
  'users.manage',        // create users, reset passwords, deactivate
  'roles.manage',        // change role permission grants
  'timetable.generate',  // administrator only (Amendment 03)
  'timetable.view_drafts',
  'timetable.view_published',
  'timetable.approve',   // OPEN (Q5): who approves
  'timetable.publish',   // OPEN (Q5): who publishes
  'assignments.manage',  // allocation, with reasons for overrides
  'assignments.finalize',// administrator finalizes (Amendment 05)
  'preferences.submit',
  'preferences.review',
  'reports.generate',
  'audit.view',
  'rooms.manage',        // rooms, types, availability, outages, division rooms
  'faculty.manage',      // faculty profiles, service periods, workload rules, duties, engagements
  'timing.manage',       // department timing: start, regular end, morning break and lunch start (own department)
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const DEFAULT_GRANTS: Record<Role, Permission[]> = {
  ADMIN: [
    'academic.read', 'academic.write', 'users.manage', 'roles.manage',
    'timetable.view_drafts', 'timetable.view_published', 'timetable.approve', 'timetable.publish',
    'assignments.manage', 'assignments.finalize', 'preferences.review', 'reports.generate', 'rooms.manage', 'faculty.manage',
    'audit.view', 'timing.manage',
  ],
  COORDINATOR: [
    'academic.read', 'timetable.generate', 'timetable.view_drafts', 'timetable.view_published',
    'assignments.manage', 'assignments.finalize', 'preferences.review', 'reports.generate', 'timing.manage',
  ],
  FACULTY: ['academic.read', 'preferences.submit', 'timetable.view_published'],
  STUDENT: ['timetable.view_published'],
};

/** Roles whose data is limited to their own department (Amendment 13 / R3). Coordinator sees all. */
export const DEPARTMENT_SCOPED_ROLES: Role[] = ['COORDINATOR', 'FACULTY', 'STUDENT'];
