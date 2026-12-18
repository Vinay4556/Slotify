import { freshApp, signIn, ADMIN_PASSWORD, Client } from '../helpers.js';

/**
 * Two departments (CS and EC) in one ODD term. Neither department owns a room, so both schedule into the
 * same shared rooms (owner_dept = null). Each department has one division, one subject with three
 * one-hour theory sessions, one teacher and a coordinator. The day is MON 08:00-11:00 (three periods),
 * so with one shared room the two departments cannot both be placed.
 */
export interface Dept {
  dept: any; sem: any; section: any; subject: any; teacher: any; coord: Client; coordUser: any;
}

export async function twoDepartments(options: { sharedRooms?: number; label?: string } = {}) {
  const app = await freshApp(options.label ?? 'xdept');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const rtC = (await admin.post('/api/rooms/room-types', { type_code: 'CLASSROOM', type_name: 'Classroom' })).body.data;
  const desig = (await admin.post('/api/faculty/designations', { code: 'ASST_PROF', name: 'Assistant Professor' })).body.data;
  const rooms: any[] = [];
  for (let i = 0; i < (options.sharedRooms ?? 1); i++) {
    const room = (await admin.post('/api/rooms/rooms', { room_code: `SH${101 + i}`, room_type_id: rtC.id, capacity: 70 })).body.data;
    await admin.put(`/api/rooms/rooms/${room.id}/availability`, { term_id: term.id, windows: [{ day_name: 'MON', start_time: '08:00', end_time: '11:00', status: 'AVAILABLE' }] });
    rooms.push(room);
  }

  async function department(code: string, subjectCode: string, teacherName: string): Promise<Dept> {
    const dept = (await admin.post('/api/academic/departments', { code, name: `${code} Department` })).body.data;
    const prog = (await admin.post('/api/academic/programs', { dept_id: dept.id, program_code: `BE-${code}`, program_name: `BE ${code}` })).body.data;
    const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: `${code}24`, effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
    const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 5 })).body.data;
    await admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
    await admin.put(`/api/academic/departments/${dept.id}/time-policy`, {
      day_start: '08:00', latest_end: '11:00', period_minutes: 60, working_days: ['MON'], unavailable_windows: [],
    });
    await admin.post(`/api/academic/departments/${dept.id}/terms/${term.id}/slots/generate`);
    const section = (await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'A', strength: 50 })).body.data;
    const subject = (await admin.post('/api/curriculum/subjects', { dept_id: dept.id, course_code: subjectCode, course_name: `${code} Subject` })).body.data;
    const line = (await admin.post('/api/curriculum/lines', { semester_id: sem.id, subject_id: subject.id })).body.data;
    const theory = (await admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE' })).body.data.component;
    await admin.patch(`/api/curriculum/lines/${line.id}`, { verification: 'VERIFIED' });
    const off = (await admin.post('/api/curriculum/offerings', { term_id: term.id, component_id: theory.id })).body.data;
    const aud = (await admin.post('/api/curriculum/audiences', { offering_id: off.id, section_id: section.id })).body.data;
    const teacher = (await admin.post('/api/faculty/profiles', { dept_id: dept.id, name: teacherName, designation_id: desig.id })).body.data;
    const assigned = await admin.post('/api/allocation/assignments', { audience_id: aud.id, faculty_id: teacher.id, override_reason: 'Assigned for this test' });
    if (assigned.status !== 200) throw new Error(`assignment failed: ${JSON.stringify(assigned.body)}`);
    const coordUser = (await admin.post('/api/admin/users', { username: `coord.${code.toLowerCase()}`, display_name: `${code} Coordinator`, role: 'COORDINATOR', department_id: dept.id })).body.data;
    const coord = await signIn(app.base, `coord.${code.toLowerCase()}`, coordUser.temporaryPassword);
    const fin = await coord.post(`/api/allocation/terms/${term.id}/finalize`);
    if (fin.status !== 200) throw new Error(`finalize failed: ${JSON.stringify(fin.body)}`);
    return { dept, sem, section, subject, teacher, coord, coordUser };
  }

  const cs = await department('CS', 'CS501', 'CS Teacher Alpha');
  const ec = await department('EC', 'EC501', 'EC Teacher Beta');
  return { ...app, admin, year, term, rooms, cs, ec };
}

/** Generates and saves a draft for a department; returns the saved result. */
export async function saveDraft(coord: Client, termId: number) {
  const r = await coord.post(`/api/timetable/terms/${termId}/generate`, { save: true });
  if (r.status !== 200) throw new Error(`generate failed: ${JSON.stringify(r.body)}`);
  return r.body.data;
}

/** Submit, approve and publish a version from the term start. */
export async function publishVersion(world: { admin: Client; term: any }, coord: Client, versionId: number) {
  const s = await coord.post(`/api/timetable/versions/${versionId}/submit`);
  if (s.status !== 200) throw new Error(`submit failed: ${JSON.stringify(s.body)}`);
  const a = await world.admin.post(`/api/timetable/versions/${versionId}/review`, { decision: 'APPROVE' });
  if (a.status !== 200) throw new Error(`approve failed: ${JSON.stringify(a.body)}`);
  const p = await world.admin.post(`/api/timetable/versions/${versionId}/publish`, { effective_from: '2026-07-01' });
  if (p.status !== 200) throw new Error(`publish failed: ${JSON.stringify(p.body)}`);
  return p.body.data;
}

export const overlaps = (a: { day_name: string; start_time: string; end_time: string }, b: { day_name: string; start_time: string; end_time: string }) =>
  a.day_name === b.day_name && a.start_time < b.end_time && b.start_time < a.end_time;
