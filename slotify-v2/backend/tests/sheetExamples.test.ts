import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ex = (name: string) => fs.readFile(path.join(here, '..', '..', 'docs', 'sheet-formats', name));
const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64');

test('every example sheet is accepted by its import tool, in the order a college uses them', async () => {
  const w = await freshApp('examples');
  try {
  const a = await signIn(w.base, 'admin', ADMIN_PASSWORD);
  const cs = (await a.post('/api/academic/departments', { code: 'CS', name: 'Computer Science and Engineering' })).body.data;
  await a.post('/api/faculty/designations', { code: 'ASSOC_PROF', name: 'Associate Professor' });
  await a.post('/api/faculty/designations', { code: 'ASST_PROF', name: 'Assistant Professor' });
  await a.post('/api/rooms/room-types', { type_code: 'CLASSROOM', type_name: 'Classroom' });
  await a.post('/api/rooms/room-types', { type_code: 'LAB', type_name: 'Laboratory', supports_practical: true });
  const year = (await a.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await a.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const prog = (await a.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'B.E. Computer Science' })).body.data;
  const sch = (await a.post('/api/academic/schemes', { program_id: prog.id, scheme_code: '2024-28', effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
  const sem = (await a.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 5 })).body.data;
  await a.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
  await a.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'A', strength: 60 });
  await a.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'B', strength: 60 });

  // 1. Rooms
  const rooms = await a.post('/api/import/rooms/uploads', { filename: 'rooms.csv', dept_id: cs.id, content_base64: b64(await ex('rooms_example.csv')) });
  assert.equal(rooms.status, 200, JSON.stringify(rooms.body));
  assert.equal(rooms.body.data.preview.counts.problems, 0, JSON.stringify(rooms.body.data.preview.problems));
  assert.equal(rooms.body.data.preview.counts.new, 9);
  assert.equal((await a.post(`/api/import/rooms/uploads/${rooms.body.data.id}/apply`, { create_new: true, change_ids: [] })).body.data.created, 9);

  // 2. Curriculum (Semester V, credit units)
  const curr = await a.post('/api/import/curriculum/uploads', { filename: 'curriculum.csv', semester_id: sem.id, printed_notation: 'CREDIT_UNITS', content_base64: b64(await ex('curriculum_SemV_example.csv')) });
  assert.equal(curr.status, 200, JSON.stringify(curr.body));
  assert.equal(curr.body.data.preview.counts.problems, 0, JSON.stringify(curr.body.data.preview.problems));
  assert.equal(curr.body.data.preview.counts.new, 8);
  assert.equal((await a.post(`/api/import/curriculum/uploads/${curr.body.data.id}/apply`, { create_new: true, change_ids: [] })).body.data.lines_created, 8);

  // 3. Subject catalogue
  const subj = await a.post('/api/import/subjects/uploads', { filename: 'subjects.csv', dept_id: cs.id, content_base64: b64(await ex('subjects_example.csv')) });
  assert.equal(subj.body.data.preview.counts.problems, 0, JSON.stringify(subj.body.data.preview.problems));
  // The curriculum upload already created these subjects; the subject list matches all seven.
  // Changes are the short names the curriculum did not carry (shown for approval, not applied silently).
  assert.equal(subj.body.data.preview.counts.new, 0);
  assert.equal(subj.body.data.preview.counts.same + subj.body.data.preview.counts.changed, 7);
  await a.post(`/api/import/subjects/uploads/${subj.body.data.id}/apply`, { create_new: true, change_ids: [] });

  // 4. Faculty list (designations are explicit reference data; staff codes are provided)
  const fac = await a.post('/api/import/faculty/uploads', { filename: 'faculty.csv', dept_id: cs.id, content_base64: b64(await ex('faculty_example.csv')) });
  assert.equal(fac.body.data.preview.counts.problems, 0, JSON.stringify(fac.body.data.preview.problems));
  assert.equal(fac.body.data.preview.counts.new, 2);
  await a.post(`/api/import/faculty/uploads/${fac.body.data.id}/apply`, { create_new: true, change_ids: [] });

  // 5. Student list (EXAMPLE ONLY: the scan has no students)
  const stu = await a.post('/api/import/students/uploads', { filename: 'students.csv', term_id: term.id, semester_id: sem.id, content_base64: b64(await ex('students_EXAMPLE_ONLY.csv')) });
  assert.equal(stu.body.data.preview.counts.problems, 0, JSON.stringify(stu.body.data.preview.problems));
  assert.equal(stu.body.data.preview.counts.new, 3);
  await a.post(`/api/import/students/uploads/${stu.body.data.id}/apply`, { create_new: true, change_ids: [] });

  // 6. Elective options for the placeholder slot PE1 (seats: EXAMPLE ONLY, the college gives the real numbers)
  const slotLine = (await a.get(`/api/curriculum/semesters/${sem.id}/lines`)).body.data.find((l: any) => l.elective_group === 'PE1');
  assert.ok(slotLine, 'the placeholder line PE1 exists after the curriculum is applied');
  for (const code of ['25ECSE347', '26ECSE346']) {
    const s = (await a.post('/api/curriculum/subjects', { dept_id: cs.id, course_code: code, course_name: code })).body.data;
    await a.post('/api/curriculum/elective-options', { term_id: term.id, semester_id: sem.id, elective_group: 'PE1', subject_id: s.id, seats: 60 });
  }

  // 7. Elective choices (EXAMPLE ONLY responses)
  const ch = await a.post('/api/import/electives/uploads', { filename: 'choices.csv', term_id: term.id, semester_id: sem.id, content_base64: b64(await ex('elective_choices_EXAMPLE_ONLY.csv')) });
  assert.equal(ch.status, 200, JSON.stringify(ch.body));
  assert.equal(ch.body.data.preview.counts.assigned, 3, JSON.stringify(ch.body.data.preview.problems));
  assert.equal(ch.body.data.preview.counts.problems, 0);

  // 8. Timetable heading: the class and the lecture hall are read; the division is matched
  const tt = await a.post('/api/import/timetable/suggest-home-rooms', { term_id: term.id, semester_id: sem.id, filename: 'tt.csv', content_base64: b64(await ex('timetable_SemV_B_example.csv')) });
  assert.equal(tt.status, 200, JSON.stringify(tt.body));
  assert.equal(tt.body.data.reading.division, 'B');
  assert.equal(tt.body.data.reading.semester_no, 5);
  assert.equal(tt.body.data.suggestion.room_code, 'MB204');
  assert.equal(tt.body.data.suggestion.confidence, 'MATCHED');
  assert.ok(tt.body.data.suggestion.section_id, 'division B is found');
  } finally {
    await w.close();
  }
});
