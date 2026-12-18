import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const baseUrl = 'http://127.0.0.1:4101';
const termId = 1;
const departmentId = 1;
const yearId = 1;
const days = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const summary: Record<string, unknown> = { assumptions: ['Test-only 1-hour weekly components for each nonzero L-T-P part; zero-hour lines set to one theory hour', 'Test-only workload limit set to 40 hours', 'Four divisions of strength 40 for each active semester'] };

async function request<T = any>(method: string, route: string, body?: unknown, cookie?: string): Promise<T> {
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  const parsed = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new Error(`${method} ${route} failed (${response.status}): ${JSON.stringify(parsed?.error ?? parsed)}`);
  }
  return parsed?.data as T;
}

async function login(username: string, password: string): Promise<{ cookie: string; user: any }> {
  const response = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const parsed = await response.json() as { data?: { user?: any }; error?: unknown };
  if (!response.ok) throw new Error(`Test login failed: ${JSON.stringify(parsed.error)}`);
  const cookie = (response.headers.get('set-cookie') ?? '').split(';', 1)[0];
  if (!cookie) throw new Error('Test login did not return a session cookie.');
  return { cookie, user: parsed.data?.user };
}

const adminLogin = await login('slotify.test.admin', 'TestOnlyPass2026!');
const adminCookie = adminLogin.cookie;

const terms = await request<any[]>('GET', '/api/academic/terms', undefined, adminCookie);
const term = terms.find(t => Number(t.id) === termId);
if (!term || term.parity !== 'ODD') throw new Error('The copied test data has no ODD term 1.');

const semesters = await request<any[]>('GET', '/api/academic/semesters', undefined, adminCookie);
const programs = await request<any[]>('GET', '/api/academic/programs', undefined, adminCookie);
const schemes = await request<any[]>('GET', '/api/academic/schemes', undefined, adminCookie);
const program = programs.find(p => Number(p.dept_id) === departmentId);
const scheme = schemes.find(s => Number(s.program_id) === Number(program?.id));
if (!scheme) throw new Error('No synthetic curriculum scheme exists for the selected department.');
let subjects = await request<any[]>('GET', '/api/curriculum/subjects', undefined, adminCookie);
const targetSemesterIds = new Map<number, number>();
for (const semesterNo of [3, 5, 7]) {
  const targetSemester = semesters.find(s => Number(s.scheme_id) === Number(scheme.id) && Number(s.semester_no) === semesterNo);
  if (!targetSemester) throw new Error(`No Semester ${semesterNo} record exists in the selected department's scheme.`);
  const targetId = Number(targetSemester.id);
  targetSemesterIds.set(semesterNo, targetId);
  let targetLines = await request<any[]>('GET', `/api/curriculum/semesters/${targetId}/lines`, undefined, adminCookie);
  if (targetLines.length === 0) {
    const sourceSemester = semesters.find(s => Number(s.semester_no) === semesterNo && Number(s.id) !== targetId);
    if (!sourceSemester) throw new Error(`No imported source curriculum exists for Semester ${semesterNo}.`);
    const sourceLines = await request<any[]>('GET', `/api/curriculum/semesters/${sourceSemester.id}/lines`, undefined, adminCookie);
    if (sourceLines.length === 0) throw new Error(`No source curriculum lines exist for Semester ${semesterNo}.`);
    for (const line of sourceLines) {
      let subject = subjects.find(s => Number(s.dept_id) === departmentId && s.course_code === line.course_code);
      if (!subject) {
        subject = await request('POST', '/api/curriculum/subjects', {
          dept_id: departmentId, course_code: line.course_code, course_name: line.course_name,
          category: line.category, credits: line.credits,
        }, adminCookie);
        subjects.push(subject);
      }
      await request('POST', '/api/curriculum/lines', {
        semester_id: targetId, subject_id: subject.id, course_code: line.course_code,
        course_name: line.course_name, category: line.category, credits: line.credits,
        serial_no: line.serial_no, elective_group: line.elective_group,
        printed_structure: line.printed_structure,
      }, adminCookie);
    }
    targetLines = await request<any[]>('GET', `/api/curriculum/semesters/${targetId}/lines`, undefined, adminCookie);
    summary['curriculum_copied_to_department_scheme'] = Number(summary['curriculum_copied_to_department_scheme'] ?? 0) + sourceLines.length;
  }
}

const links = await request<any[]>('GET', `/api/academic/term-semesters?term_id=${termId}`, undefined, adminCookie);
for (const link of links) {
  const semesterNo = Number(semesters.find(s => Number(s.id) === Number(link.semester_id))?.semester_no);
  const active = [...targetSemesterIds.values()].includes(Number(link.semester_id));
  await request('PATCH', `/api/academic/term-semesters/${link.id}`, {
    is_active: active,
    planned_division_count: active ? 4 : link.planned_division_count,
  }, adminCookie);
  if (!active && semesterNo % 2 === 1) summary['inactive_duplicate_links'] = Number(summary['inactive_duplicate_links'] ?? 0) + 1;
}

const sections = await request<any[]>('GET', `/api/academic/sections?term_id=${termId}`, undefined, adminCookie);
const sectionsBySemester = new Map<number, any[]>();
for (const [semesterNo, semesterId] of targetSemesterIds) {
  const own = sections.filter(s => Number(s.semester_id) === semesterId);
  for (const division of ['A', 'B', 'C', 'D']) {
    let section = own.find(s => s.section_name === division);
    if (!section) {
      section = await request('POST', '/api/academic/sections', {
        term_id: termId, semester_id: semesterId, section_name: division, strength: 40,
      }, adminCookie);
      own.push(section);
    } else if (Number(section.strength) !== 40) {
      section = await request('PATCH', `/api/academic/sections/${section.id}`, { strength: 40 }, adminCookie);
      own[own.findIndex(s => s.id === section.id)] = section;
    }
  }
  sectionsBySemester.set(semesterId, own);
}
summary['active_semesters'] = [...targetSemesterIds.keys()];
summary['divisions'] = [...sectionsBySemester.values()].reduce((sum, rows) => sum + rows.length, 0);

await request('PUT', `/api/academic/departments/${departmentId}/time-policy`, {
  day_start: '09:00', latest_end: '16:30', period_minutes: 60, working_days: days,
  unavailable_windows: [], morning_break_start: '11:00', lunch_start: '12:30',
}, adminCookie);
await request('POST', `/api/academic/departments/${departmentId}/terms/${termId}/slots/generate`, {}, adminCookie);
const roomTypes = await request<any[]>('GET', '/api/rooms/room-types', undefined, adminCookie);
const classroomType = roomTypes.find(t => /classroom/i.test(t.type_name));
const labType = roomTypes.find(t => t.supports_practical) ?? roomTypes.find(t => /lab/i.test(t.type_name));
if (!classroomType || !labType) throw new Error('Test data needs classroom and practical room types.');
const rooms: any[] = [];
for (let i = 1; i <= 8; i++) {
  rooms.push(await request('POST', '/api/rooms/rooms', {
    room_code: `SYN-CR-${String(i).padStart(2, '0')}`, room_name: `Synthetic classroom ${i}`,
    room_type_id: classroomType.id, capacity: 70, location: 'Synthetic Test Block',
    owner_dept_id: departmentId,
  }, adminCookie));
}
for (let i = 1; i <= 3; i++) {
  const room = await request<any>('POST', '/api/rooms/rooms', {
    room_code: `SYN-LAB-${String(i).padStart(2, '0')}`, room_name: `Synthetic laboratory ${i}`,
    room_type_id: labType.id, capacity: 70, batch_capacity: 1, location: 'Synthetic Test Block',
    owner_dept_id: departmentId,
  }, adminCookie);
  rooms.push(await request('PATCH', `/api/rooms/rooms/${room.id}`, { practical_approved: true }, adminCookie));
}
for (const room of rooms) {
  const windows = days.map(day_name => ({ day_name, start_time: '09:00', end_time: '16:30', status: 'AVAILABLE' }));
  await request('PUT', `/api/rooms/rooms/${room.id}/availability`, { term_id: termId, windows }, adminCookie);
}

const facultyPool = (await request<any[]>('GET', '/api/faculty/profiles', undefined, adminCookie))
  .filter(f => Number(f.dept_id) === departmentId && f.is_active);
const designations = await request<any[]>('GET', '/api/faculty/designations', undefined, adminCookie);
for (let i = facultyPool.length + 1; i <= 20; i++) {
  const designation = designations[(i - 1) % designations.length];
  const profile = await request('POST', '/api/faculty/profiles', {
    dept_id: departmentId, name: `Synthetic Faculty ${String(i).padStart(2, '0')}`,
    short_name: `Test F${i}`, staff_code: `SYN-CS101-F${String(i).padStart(2, '0')}`,
    designation_id: designation.id, teaching_role: 'PRIMARY',
  }, adminCookie);
  facultyPool.push(profile);
}
if (facultyPool.length < 3) throw new Error(`Only ${facultyPool.length} synthetic faculty profiles are available.`);
for (const f of facultyPool) {
  if (f.teaching_role !== 'PRIMARY') await request('PATCH', `/api/faculty/profiles/${f.id}`, { teaching_role: 'PRIMARY' }, adminCookie);
  const service = await request<any[]>('GET', `/api/faculty/profiles/${f.id}/service`, undefined, adminCookie);
  if (!service.length) {
    await request('POST', '/api/faculty/service', {
      faculty_id: f.id, status: 'IN_SERVICE', effective_from: term.start_date,
      effective_to: null, reason: 'Synthetic test setup',
    }, adminCookie);
  }
  for (const day_name of days) {
    await request('POST', `/api/faculty/profiles/${f.id}/availability/corrections`, {
      term_id: termId, day_name, start_time: '09:00', end_time: '16:30',
      status: 'AVAILABLE', reason: 'Synthetic test availability',
    }, adminCookie);
  }
}
for (const designation of designations) {
  await request('PUT', '/api/faculty/workload-rules', {
    designation_id: designation.id, year_id: yearId, max_weekly_hours: 40,
    tolerance_hours: 0, status: 'VERIFIED',
  }, adminCookie);
}

let electives = subjects.filter(s => s.category === 'PE' && Number(s.dept_id) === departmentId);
for (let i = electives.length + 1; i <= 6; i++) {
  const option = await request('POST', '/api/curriculum/subjects', {
    dept_id: departmentId, course_code: `SYN-PE-${String(i).padStart(2, '0')}`,
    course_name: `Synthetic Professional Elective ${i}`, category: 'PE', credits: 3,
  }, adminCookie);
  subjects.push(option);
  electives.push(option);
}
const usedElectiveGroups = new Map<number, Set<string>>();
const courseComponents: Array<{ semesterId: number; lineId: number; subjectId: number; componentId: number; componentType: string; hours: number }> = [];
for (const semesterId of targetSemesterIds.values()) {
  const lines = await request<any[]>('GET', `/api/curriculum/semesters/${semesterId}/lines`, undefined, adminCookie);
  const existingGroups = new Set(lines.filter(line => line.elective_group).map(line => String(line.elective_group)));
  usedElectiveGroups.set(semesterId, existingGroups);
  for (const line of lines) {
    const [lecture = 0, tutorial = 0, practical = 0] = String(line.printed_structure ?? '').split('-').map(Number);
    const parts: Array<{ type: string; hours: number; roomTypeId: number | null; minutes: number; consecutive: boolean }> = [];
    if (line.category === 'PW') {
      parts.push({ type: 'PROJECT', hours: 1, roomTypeId: null, minutes: 60, consecutive: false });
    } else {
      if (lecture > 0) parts.push({ type: 'THEORY', hours: 1, roomTypeId: null, minutes: 60, consecutive: false });
      if (tutorial > 0) parts.push({ type: 'TUTORIAL', hours: 1, roomTypeId: null, minutes: 60, consecutive: false });
      if (practical > 0) parts.push({ type: 'LAB', hours: 1, roomTypeId: Number(labType.id), minutes: 60, consecutive: false });
      if (parts.length === 0) parts.push({ type: 'THEORY', hours: 1, roomTypeId: null, minutes: 60, consecutive: false });
    }
    for (const part of parts) {
      const created = await request<any>('POST', '/api/curriculum/components', {
        curriculum_line_id: line.id, component_type: part.type, weekly_hours: part.hours,
        session_minutes: part.minutes, must_be_consecutive: part.consecutive,
        required_room_type_id: part.roomTypeId, batch_mode: 'NONE', batches_per_division: 1,
      }, adminCookie);
      const component = created.component ?? created;
      courseComponents.push({
        semesterId, lineId: Number(line.id), subjectId: Number(line.subject_id),
        componentId: Number(component.id), componentType: part.type, hours: part.hours,
      });
    }
    await request('PATCH', `/api/curriculum/lines/${line.id}`, { verification: 'VERIFIED' }, adminCookie);
  }
}
summary['verified_curriculum_lines'] = courseComponents.map(x => x.lineId).filter((x, i, all) => all.indexOf(x) === i).length;
summary['components'] = courseComponents.length;

for (const [semesterId, groups] of usedElectiveGroups) {
  let offset = 0;
  for (const group of groups) {
    const options = electives.slice(offset, offset + 2);
    if (options.length < 2) throw new Error(`Not enough test elective subjects for ${group}.`);
    for (const option of options) {
      await request('POST', '/api/curriculum/elective-options', {
        term_id: termId, semester_id: semesterId, elective_group: group,
        subject_id: option.id, seats: 200,
      }, adminCookie);
    }
    offset += 2;
  }
}

let audienceCount = 0;
let assignmentCount = 0;
const uniqueSubjects = new Map<number, number>();
for (let index = 0; index < courseComponents.length; index++) {
  const component = courseComponents[index];
  const offering = await request<any>('POST', '/api/curriculum/offerings', {
    term_id: termId, component_id: component.componentId,
  }, adminCookie);
  const divisions = sectionsBySemester.get(component.semesterId) ?? [];
  for (const section of divisions) {
    const audience = await request<any>('POST', '/api/curriculum/audiences', {
      offering_id: offering.id, section_id: section.id,
    }, adminCookie);
    audienceCount++;
    const countForSubject = uniqueSubjects.get(component.subjectId) ?? 0;
    const facultyIndex = (component.subjectId * 3 + (component.componentType === 'LAB' ? 1 : component.componentType === 'PROJECT' ? 2 : 0)) % facultyPool.length;
    const facultyProfile = facultyPool[facultyIndex];
    await request('POST', '/api/allocation/assignments', {
      audience_id: audience.id, faculty_id: facultyProfile.id,
      override_reason: 'Synthetic test assignment; no faculty preferences were collected',
    }, adminCookie);
    uniqueSubjects.set(component.subjectId, countForSubject);
    assignmentCount++;
  }
}
summary['offerings_audiences'] = audienceCount;
summary['draft_assignments'] = assignmentCount;

const coordinatorName = `slotify.test.coord.${Date.now()}`;
const coordinator = await request<any>('POST', '/api/admin/users', {
  username: coordinatorName, display_name: 'Synthetic Test Coordinator',
  role: 'COORDINATOR', department_id: departmentId,
}, adminCookie);
const coordinatorPassword = 'TestOnlyCoord2026!';
const coordinatorLogin = await login(coordinatorName, coordinator.temporaryPassword);
await request('POST', '/api/auth/change-password', {
  current_password: coordinator.temporaryPassword, new_password: coordinatorPassword,
}, coordinatorLogin.cookie);
const coord = await login(coordinatorName, coordinatorPassword);
await request('PUT', '/api/context', {
  year_id: yearId, term_id: termId, department_id: departmentId,
}, coord.cookie);

const finalized = await request<any>('POST', `/api/allocation/terms/${termId}/finalize`, {}, coord.cookie);
summary['finalized_assignments'] = finalized.finalized ?? finalized.count ?? assignmentCount;
const readinessBefore = await request<any>('GET', `/api/readiness/terms/${termId}`, undefined, coord.cookie);
summary['readiness_before_generate'] = readinessBefore.summary;
const blockerCount = readinessBefore.summary?.counts?.blockers ?? readinessBefore.summary?.blockers?.length ?? 0;
if (blockerCount > 0) {
  const blockers = (readinessBefore.rules ?? []).filter((r: any) => r.status === 'BLOCKER').map((r: any) => ({ rule: r.rule_id, messages: r.messages }));
  throw new Error(`Readiness has ${blockerCount} blockers: ${JSON.stringify(blockers)}`);
}

const generated = await request<any>('POST', `/api/timetable/terms/${termId}/generate`, { save: true }, coord.cookie);
summary['generation'] = {
  version_id: generated.version_id, version_no: generated.version_no,
  requested: generated.requested, placed: generated.placed,
  unplaced_count: generated.unplaced?.length ?? 0, budget_reached: generated.budget_reached,
  quality: generated.quality,
};
const validation = await request<any>('GET', `/api/timetable/versions/${generated.version_id}/validation`, undefined, coord.cookie);
summary['validation'] = { violations: validation.violations?.length ?? 0, quality: validation.quality };
const readinessAfter = await request<any>('GET', `/api/readiness/terms/${termId}`, undefined, coord.cookie);
summary['readiness_after_generate'] = readinessAfter.summary;
const outputDir = process.env.SLOTIFY_DATA;
if (!outputDir) throw new Error('SLOTIFY_DATA is unset.');
await writeFile(path.join(outputDir, 'test-run-summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
console.log(JSON.stringify(summary, null, 2));
