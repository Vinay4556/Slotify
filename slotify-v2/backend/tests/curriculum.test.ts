import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';
import { parseCsv } from '../src/import/read.js';

const here = path.dirname(fileURLToPath(import.meta.url));

async function world() {
  const app = await freshApp('curriculum');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS' })).body.data;
  const ec = (await admin.post('/api/academic/departments', { code: 'EC', name: 'EC' })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01', effective_to: '2025-06-30' })).body.data;
  const sch25 = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS25', effective_from: '2025-07-01', effective_to: '2029-06-30' })).body.data;
  const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 5 })).body.data;
  const sem25 = (await admin.post('/api/academic/semesters', { scheme_id: sch25.id, semester_no: 5 })).body.data;
  const lab = (await admin.post('/api/rooms/room-types', { type_code: 'LAB', type_name: 'Laboratory', supports_practical: true })).body.data;
  const coord = (await admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: cs.id })).body.data;
  const coordC = await signIn(app.base, 'coord.cs', coord.temporaryPassword);
  await admin.put('/api/admin/roles/COORDINATOR', { permissions: ['academic.read', 'academic.write', 'faculty.manage', 'timetable.generate', 'assignments.manage', 'preferences.review', 'reports.generate', 'timetable.view_drafts', 'timetable.view_published', 'assignments.finalize'] });
  return { ...app, admin, cs, ec, sem, sem25, sch, sch25, lab, coordC };
}

const addLine = (w: any, semId: number, subjectId: number, extra: Record<string, unknown> = {}) =>
  w.admin.post('/api/curriculum/lines', { semester_id: semId, subject_id: subjectId, ...extra });

test('a subject is added with its parts to a curriculum line; the plan of each part is shown', async () => {
  const w = await world();
  const s = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: '26ecsc201', course_name: 'Database Management System' })).body.data;
  const line = (await addLine(w, w.sem.id, s.id)).body.data;
  assert.equal(line.course_code, '26ECSC201');
  assert.equal(line.verification, 'UNVERIFIED');
  const t = await w.admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE' });
  assert.equal(t.body.data.plan.total_sessions_per_division, 3);
  const bad = await w.admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE', batches_per_division: 2 });
  assert.equal(bad.body.error.code, 'BATCHES_DISABLED');
  await w.close();
});

test('FIX 1: components belong to each year\'s line; a change for the new year never alters last year', async () => {
  const w = await world();
  const s = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: 'CS-LAB1', course_name: 'Networks Lab' })).body.data;
  const oldLine = (await addLine(w, w.sem.id, s.id)).body.data;
  const newLine = (await addLine(w, w.sem25.id, s.id)).body.data;
  await w.admin.post('/api/curriculum/components', { curriculum_line_id: oldLine.id, component_type: 'LAB', weekly_hours: 2, session_minutes: 60, batch_mode: 'NONE', required_room_type_id: w.lab.id });
  await w.admin.post('/api/curriculum/components', { curriculum_line_id: newLine.id, component_type: 'LAB', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE', required_room_type_id: w.lab.id });
  const oldComps = (await w.admin.get(`/api/curriculum/lines/${oldLine.id}/components`)).body.data;
  const newComps = (await w.admin.get(`/api/curriculum/lines/${newLine.id}/components`)).body.data;
  assert.equal(oldComps[0].weekly_hours, 2, 'last year keeps 2 hours');
  assert.equal(newComps[0].weekly_hours, 3, 'the new year has 3 hours');
  await w.close();
});

test('FIX 2: a rename applies to one year\'s line only; the shared subject and the other year are unchanged', async () => {
  const w = await world();
  const s = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: 'CS-DB1', course_name: 'Old Name' })).body.data;
  const oldLine = (await addLine(w, w.sem.id, s.id)).body.data;
  const newLine = (await addLine(w, w.sem25.id, s.id)).body.data;
  const renamed = await w.admin.patch(`/api/curriculum/lines/${newLine.id}`, { course_name: 'New Name', credits: 4 });
  assert.equal(renamed.body.data.course_name, 'New Name');
  assert.equal(renamed.body.data.verification, 'UNVERIFIED', 'an edited line must be verified again');
  const oldAgain = (await w.admin.get(`/api/curriculum/semesters/${w.sem.id}/lines`)).body.data.find((l: any) => l.id === oldLine.id);
  assert.equal(oldAgain.course_name, 'Old Name');
  const shared = (await w.admin.get('/api/curriculum/subjects')).body.data.find((x: any) => x.id === s.id);
  assert.equal(shared.course_name, 'Old Name', 'the shared subject is not changed by a year\'s edit');
  await w.close();
});

test('FIX 3: hours are never worked out from the printed text; the printed text is kept as reference only', async () => {
  const w = await world();
  const s = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: 'CS-PR1', course_name: 'Project Lab' })).body.data;
  const line = (await addLine(w, w.sem.id, s.id, { printed_structure: '0-0-1.5' })).body.data;
  assert.equal(line.printed_structure, '0-0-1.5');
  const comps = (await w.admin.get(`/api/curriculum/lines/${line.id}/components`)).body.data;
  assert.equal(comps.length, 0, 'printed text creates no component by itself');
  const usable = (await w.admin.get(`/api/curriculum/lines/${line.id}/usable`)).body.data;
  assert.equal(usable.usable, false);
  assert.ok(usable.reasons.some((r: string) => /No components/.test(r)));
  await w.close();
});

test('FIX 4: a scheme records its notation; a new scheme has none until the admin sets it', async () => {
  const w = await world();
  assert.equal(w.sch.notation, null, 'not guessed');
  const set = await w.admin.patch(`/api/academic/schemes/${w.sch.id}`, { notation: 'CREDIT_UNITS' });
  assert.equal(set.body.data.notation, 'CREDIT_UNITS');
  const bad = await w.admin.patch(`/api/academic/schemes/${w.sch.id}`, { notation: 'PAGES' });
  assert.equal(bad.status, 422);
  await w.close();
});

test('FIX 6: only a verified line is usable by the timetable; the administrator verifies; a coordinator cannot', async () => {
  const w = await world();
  const s = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: 'CS-V1', course_name: 'Compilers' })).body.data;
  const line = (await addLine(w, w.sem.id, s.id)).body.data;
  await w.admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'THEORY', weekly_hours: 3, session_minutes: 60, batch_mode: 'NONE' });
  let usable = (await w.admin.get(`/api/curriculum/lines/${line.id}/usable`)).body.data;
  assert.equal(usable.usable, false, 'entered hours alone are not enough');
  assert.ok(usable.reasons.some((r: string) => /not verified/.test(r)));
  assert.equal((await w.coordC.patch(`/api/curriculum/lines/${line.id}`, { verification: 'VERIFIED' })).status, 403);
  await w.admin.patch(`/api/curriculum/lines/${line.id}`, { verification: 'VERIFIED' });
  usable = (await w.admin.get(`/api/curriculum/lines/${line.id}/usable`)).body.data;
  assert.equal(usable.usable, true);
  await w.admin.patch(`/api/curriculum/lines/${line.id}`, { course_name: 'Compilers II' });
  usable = (await w.admin.get(`/api/curriculum/lines/${line.id}/usable`)).body.data;
  assert.equal(usable.usable, false, 'a change returns the line to unverified');
  await w.close();
});

test('FIX 5: mapping templates are per department; a layout saved for one department is not used by another', async () => {
  const w = await world();
  const csDept = w.cs.id;
  const ecDept = w.ec.id;
  const headers = 'Room,Kind,Seats\n';
  const first = (await w.admin.post('/api/import/rooms/uploads', { filename: 'a.csv', dept_id: csDept, content_base64: Buffer.from(headers + 'MB1,Classroom,60\n').toString('base64') })).body.data;
  await w.admin.put(`/api/import/rooms/uploads/${first.id}/mapping`, { columns: { '0': 'room_code', '1': 'room_type', '2': 'capacity' }, save_template: true });
  const sameDept = (await w.admin.post('/api/import/rooms/uploads', { filename: 'b.csv', dept_id: csDept, content_base64: Buffer.from(headers + 'MB2,Classroom,50\n').toString('base64') })).body.data;
  assert.equal(sameDept.used_saved_mapping, true, 'same department reuses its template');
  const otherDept = (await w.admin.post('/api/import/rooms/uploads', { filename: 'c.csv', dept_id: ecDept, content_base64: Buffer.from(headers + 'EC1,Classroom,50\n').toString('base64') })).body.data;
  assert.equal(otherDept.used_saved_mapping, false, 'another department does not inherit the layout');
  await w.close();
});

test('components are checked by the planner; a lab with no room type is a warning', async () => {
  const w = await world();
  const s = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: 'CS-L9', course_name: 'Lab Nine' })).body.data;
  const line = (await addLine(w, w.sem.id, s.id)).body.data;
  await w.admin.post('/api/curriculum/components', { curriculum_line_id: line.id, component_type: 'LAB', weekly_hours: 2, session_minutes: 60, batch_mode: 'NONE' });
  const checks = (await w.admin.get(`/api/curriculum/semesters/${w.sem.id}/checks`)).body.data;
  assert.ok(checks.some((c: any) => c.code === 'LAB_NO_ROOM_TYPE' && c.severity === 'WARNING'));
  await w.close();
});

test('a subject joins a semester once; another department\'s subject is refused', async () => {
  const w = await world();
  const s = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: 'CS501', course_name: 'Compilers' })).body.data;
  assert.equal((await addLine(w, w.sem.id, s.id)).status, 200);
  assert.equal((await addLine(w, w.sem.id, s.id)).body.error.code, 'DUPLICATE');
  const ecSub = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.ec.id, course_code: 'EC501', course_name: 'Signals' })).body.data;
  assert.equal((await addLine(w, w.sem.id, ecSub.id)).body.error.code, 'WRONG_DEPARTMENT');
  await w.close();
});

test('a coordinator cannot change another department\'s curriculum', async () => {
  const w = await world();
  const ecSub = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.ec.id, course_code: 'MA101', course_name: 'Mathematics' })).body.data;
  const ecSem = (await w.admin.post('/api/academic/semesters', { scheme_id: (await w.admin.post('/api/academic/schemes', { program_id: (await w.admin.post('/api/academic/programs', { dept_id: w.ec.id, program_code: 'BE', program_name: 'BE EC' })).body.data.id, scheme_code: 'EC24', effective_from: '2024-07-01' })).body.data.id, semester_no: 3 })).body.data;
  assert.equal((await w.coordC.post('/api/curriculum/lines', { semester_id: ecSem.id, subject_id: ecSub.id })).status, 404);
  await w.close();
});

test('checks warn about a subject without parts, a repeated code and a one-option elective; no check is an error', async () => {
  const w = await world();
  const bare = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: 'CS502', course_name: 'Networks Lab' })).body.data;
  await addLine(w, w.sem.id, bare.id, { elective_group: 'PE1' });
  const twin = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: 'CS502', course_name: 'Networks Lab (copy)' })).body.data;
  await addLine(w, w.sem.id, twin.id);
  const checks = (await w.admin.get(`/api/curriculum/semesters/${w.sem.id}/checks`)).body.data;
  const codes = checks.map((c: any) => c.code);
  assert.ok(codes.includes('SUBJECT_HAS_NO_COMPONENTS'));
  assert.ok(codes.includes('DUPLICATE_CODE_IN_SEMESTER'));
  assert.ok(codes.includes('ELECTIVE_GROUP_SINGLE_OPTION'));
  assert.ok(checks.every((c: any) => c.severity !== 'ERROR'));
  await w.close();
});

test('the transcribed Semester V curriculum loads as unverified lines; printed totals agree with the rows', async () => {
  const w = await world();
  const text = await fs.readFile(path.join(here, 'fixtures', 'semV_curriculum_UNVERIFIED.csv'), 'utf8');
  const [header, ...rows] = parseCsv(text);
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  for (const r of rows) {
    const subject = (await w.admin.post('/api/curriculum/subjects', { dept_id: w.cs.id, course_code: r[idx.course_code], course_name: r[idx.course_name], category: r[idx.category] })).body.data;
    await addLine(w, w.sem.id, subject.id, { serial_no: Number(r[idx.serial]), printed_structure: r[idx.printed_structure],
      elective_group: r[idx.elective_group] || null, credits: Number(r[idx.credits]), category: r[idx.category] });
  }
  const lines = (await w.admin.get(`/api/curriculum/semesters/${w.sem.id}/lines`)).body.data;
  assert.equal(lines.length, 8);
  assert.ok(lines.every((l: any) => l.verification === 'UNVERIFIED'));
  const sum = (col: number) => rows.reduce((a, r) => a + Number(r[col]), 0);
  assert.equal(sum(idx.credits), 23.5);
  assert.equal(sum(idx.contact_hours), 29);
  assert.equal(sum(idx.total), 800);
  await w.close();
});
