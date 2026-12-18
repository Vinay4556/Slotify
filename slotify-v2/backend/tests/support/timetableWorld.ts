import { freshApp, signIn, ADMIN_PASSWORD } from '../helpers.js';

export const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI'];

export async function world(options: { parity?: 'ODD' | 'EVEN'; semesterNo?: number } = {}) {
  const parity = options.parity ?? 'ODD';
  const semesterNo = options.semesterNo ?? 5;
  const app = await freshApp('timet');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const termDates = parity === 'ODD'
    ? { start_date: '2026-07-01', end_date: '2026-12-31' }
    : { start_date: '2027-01-01', end_date: '2027-06-30' };
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity, ...termDates })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
  const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: semesterNo })).body.data;
  await admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
  // Department timing is shared by every linked semester and division in the department.
  await admin.put(`/api/academic/departments/${cs.id}/time-policy`, {
    day_start: '08:00', latest_end: '13:00', period_minutes: 60, working_days: DAYS,
    unavailable_windows: DAYS.map(day_name => ({ day_name, start: '12:00', end: '13:00', label: 'Lunch', kind: 'LUNCH' })),
  });
  await admin.post(`/api/academic/departments/${cs.id}/terms/${term.id}/slots/generate`);
  const A = (await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'A', strength: 50 })).body.data;
  const subj = (await admin.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: 'CS501', course_name: 'Compilers' })).body.data;
  const line = (await admin.post('/api/curriculum/lines', { semester_id: sem.id, subject_id: subj.id })).body.data;
  const rtC = (await admin.post('/api/rooms/room-types', { type_code: 'CLASSROOM', type_name: 'Classroom' })).body.data;
  const rtL = (await admin.post('/api/rooms/room-types', { type_code: 'LAB', type_name: 'Laboratory', supports_practical: true })).body.data;
  const theory = (await admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE' })).body.data.component;
  const lab = (await admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'LAB', weekly_hours: 2, session_minutes: 60, batch_mode: 'NONE', required_room_type_id: rtL.id })).body.data.component;
  await admin.patch(`/api/curriculum/lines/${line.id}`, { verification: 'VERIFIED' });
  const tOff = (await admin.post('/api/curriculum/offerings', { term_id: term.id, component_id: theory.id })).body.data;
  const lOff = (await admin.post('/api/curriculum/offerings', { term_id: term.id, component_id: lab.id })).body.data;
  const tA = (await admin.post('/api/curriculum/audiences', { offering_id: tOff.id, section_id: A.id })).body.data;
  const lA = (await admin.post('/api/curriculum/audiences', { offering_id: lOff.id, section_id: A.id })).body.data;
  // Rooms: a classroom and a lab room sized for the complete division; both available all week.
  const room = (await admin.post('/api/rooms/rooms', { room_code: 'R101', room_type_id: rtC.id, capacity: 70 })).body.data;
  const labRoom = (await admin.post('/api/rooms/rooms', { room_code: 'LAB1', room_type_id: rtL.id, capacity: 70 })).body.data;
  await admin.patch(`/api/rooms/rooms/${labRoom.id}`, { practical_approved: true });
  const windows = DAYS.map(d => ({ day_name: d, start_time: '08:00', end_time: '13:00', status: 'AVAILABLE' }));
  await admin.put(`/api/rooms/rooms/${room.id}/availability`, { term_id: term.id, windows });
  await admin.put(`/api/rooms/rooms/${labRoom.id}/availability`, { term_id: term.id, windows });
  // Three teachers, each available all week (recorded by the administrator with a reason).
  const desig = (await admin.post('/api/faculty/designations', { code: 'ASSOC_PROF', name: 'Associate Professor' })).body.data;
  const fac: any[] = [];
  for (let i = 1; i <= 3; i++) {
    const p = (await admin.post('/api/faculty/profiles', { dept_id: cs.id, name: `Teacher ${i}`, designation_id: desig.id })).body.data;
    for (const d of DAYS) {
      await admin.post(`/api/faculty/profiles/${p.id}/availability/corrections`, { term_id: term.id, day_name: d, start_time: '08:00', end_time: '13:00', status: 'AVAILABLE', reason: 'Availability recorded for the term' });
    }
    fac.push(p);
  }
  // The theory and whole-division lab use distinct teachers.
  await admin.post('/api/allocation/assignments', { audience_id: tA.id, faculty_id: fac[0].id, override_reason: 'Assigned for this test' });
  await admin.post('/api/allocation/assignments', { audience_id: lA.id, faculty_id: fac[1].id, override_reason: 'Assigned for this test' });
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coord.temporaryPassword);
  const finalized = await coordC.post(`/api/allocation/terms/${term.id}/finalize`);
  if (finalized.status !== 200) throw new Error(`test world allocation did not finalize: ${JSON.stringify(finalized.body)}`);
  return { ...app, admin, coordC, year, term, A, fac, room, labRoom, line, subj };
}
