import test from 'node:test';
import assert from 'node:assert/strict';
import { freshApp, signIn, ADMIN_PASSWORD, Client } from './helpers.js';
import { DEFAULT_GRANTS } from '../src/security/permissions.js';

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64');

async function setup(label: string) {
  const app = await freshApp(label);
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const dept = (await admin.post('/api/academic/departments', { code: 'CS', name: 'CS Department' })).body.data;
  const year = (await admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const prog = (await admin.post('/api/academic/programs', { dept_id: dept.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01', notation: 'CREDIT_UNITS' })).body.data;
  const sem = (await admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 5 })).body.data;
  await admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
  await admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'A' });
  await admin.post('/api/rooms/room-types', { type_code: 'CLASSROOM', type_name: 'Classroom' });
  return { ...app, admin, dept, term, sem };
}

type W = Awaited<ReturnType<typeof setup>>;

/** One upload per import category, as the Import Centre sends it. */
const CATEGORIES: Record<string, (w: W) => [string, Record<string, unknown>]> = {
  rooms: w => ['/api/import/rooms/uploads', { filename: 'rooms.csv', content_base64: b64('room_code,room_type\nR1,Classroom\n'), dept_id: w.dept.id }],
  faculty: w => ['/api/import/faculty/uploads', { filename: 'faculty.csv', dept_id: w.dept.id,
    content_base64: b64('Staff Code,Faculty Name,Designation,College Email ID\nEX-001,Example Faculty One,Assistant Professor,example.one@kletech.ac.in\n') }],
  subjects: w => ['/api/import/subjects/uploads', { filename: 'subjects.csv', content_base64: b64('course_code,course_name\nCS501,Compilers\n'), dept_id: w.dept.id }],
  curriculum: w => ['/api/import/curriculum/uploads', { filename: 'curr.csv', content_base64: b64('course_code,course_name\nCS501,Compilers\n'),
    semester_id: w.sem.id, printed_notation: 'CREDIT_UNITS' }],
  students: w => ['/api/import/students/uploads', { filename: 'students.csv', content_base64: b64('roll_no,name,division\nEXAMPLE001,Example Student,A\n'),
    term_id: w.term.id, semester_id: w.sem.id }],
  electives: w => ['/api/import/electives/uploads', { filename: 'choices.csv', content_base64: b64('timestamp,roll_no,option_code\n2026-08-01 10:00:00,EXAMPLE001,CS551\n'),
    term_id: w.term.id, semester_id: w.sem.id }],
  homeRooms: w => ['/api/import/timetable/suggest-home-rooms', { filename: 'tt.csv', content_base64: b64('Class: V Semester, B.E. - A DIV.\nLecture Hall No. R1\n'),
    term_id: w.term.id, semester_id: w.sem.id }],
};

/** The permissions each category needs (besides being an administrator). */
const NEEDS: Record<string, string[]> = {
  rooms: ['rooms.manage'],
  homeRooms: ['rooms.manage'],
  faculty: ['faculty.manage', 'users.manage'],
  subjects: ['academic.write'],
  curriculum: ['academic.write'],
  electives: ['academic.write'],
  students: ['academic.write', 'users.manage'],
};

async function statusOf(client: Client, w: W, category: string) {
  const [url, body] = CATEGORIES[category](w);
  return (await client.post(url, body)).status;
}

async function adminWithout(w: W, removed: string) {
  const grants = DEFAULT_GRANTS.ADMIN.filter(p => p !== removed);
  const r = await w.admin.put('/api/admin/roles/ADMIN', { permissions: grants });
  assert.equal(r.status, 200, JSON.stringify(r.body));
}

test('import permissions: an administrator with default grants can use every import category', async () => {
  const w = await setup('impperm0');
  for (const c of Object.keys(CATEGORIES)) {
    const s = await statusOf(w.admin, w, c);
    assert.notEqual(s, 403, `${c} must be allowed for the administrator`);
    assert.notEqual(s, 401, c);
  }
});

for (const removed of ['rooms.manage', 'faculty.manage', 'academic.write']) {
  test(`import permissions: removing ${removed} from administrators blocks exactly the categories that need it`, async () => {
    const w = await setup(`impperm-${removed.replace('.', '')}`);
    await adminWithout(w, removed);
    for (const c of Object.keys(CATEGORIES)) {
      const s = await statusOf(w.admin, w, c);
      if (NEEDS[c].includes(removed)) assert.equal(s, 403, `${c} needs ${removed}`);
      else assert.notEqual(s, 403, `${c} does not need ${removed} (got ${s})`);
    }
  });
}

test('import permissions: coordinators, faculty and students cannot import, even when granted the matching permissions', async () => {
  const w = await setup('impperm-roles');
  const mk = async (username: string, role: string) => {
    const u = (await w.admin.post('/api/admin/users', { username, display_name: username, role, department_id: w.dept.id })).body.data;
    return signIn(w.base, username, u.temporaryPassword);
  };
  const coord = await mk('coord.cs', 'COORDINATOR');
  const fac = await mk('fac.cs', 'FACULTY');
  const stu = await mk('stu.cs', 'STUDENT');
  for (const [who, client] of [['coordinator', coord], ['faculty', fac], ['student', stu]] as const) {
    for (const c of Object.keys(CATEGORIES)) assert.equal(await statusOf(client, w, c), 403, `${who} must not import ${c}`);
  }
  // Grant the coordinator every permission an import needs: imports stay an administrator task.
  const grants = [...DEFAULT_GRANTS.COORDINATOR, 'rooms.manage', 'faculty.manage', 'academic.write', 'users.manage'];
  assert.equal((await w.admin.put('/api/admin/roles/COORDINATOR', { permissions: grants })).status, 200);
  for (const c of Object.keys(CATEGORIES)) assert.equal(await statusOf(coord, w, c), 403, `coordinator still must not import ${c}`);
});

test('import permissions: an upload can only be read, mapped or applied through its own category', async () => {
  const w = await setup('impperm-kind');
  const [url, body] = CATEGORIES.faculty(w);
  const facultyUpload = (await w.admin.post(url, body)).body.data;
  const viaRooms = await w.admin.get(`/api/import/rooms/uploads/${facultyUpload.id}`);
  assert.equal(viaRooms.status, 404, 'a faculty upload (with emails) must not be readable through the rooms endpoint');
  assert.ok(!JSON.stringify(viaRooms.body).includes('kletech.ac.in'));
  const mapViaRooms = await w.admin.put(`/api/import/rooms/uploads/${facultyUpload.id}/mapping`, { columns: { 0: 'room_code', 1: 'room_type' } });
  assert.equal(mapViaRooms.status, 404);
  const applyViaRooms = await w.admin.post(`/api/import/rooms/uploads/${facultyUpload.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal(applyViaRooms.status, 404);
  // The rooms upload is still readable through its own endpoint.
  const [rurl, rbody] = CATEGORIES.rooms(w);
  const roomUpload = (await w.admin.post(rurl, rbody)).body.data;
  assert.equal((await w.admin.get(`/api/import/rooms/uploads/${roomUpload.id}`)).status, 200);
  assert.equal((await w.admin.get(`/api/import/faculty/uploads/${roomUpload.id}`)).status, 404);
});

test('import permissions: reading an upload needs the same permission as creating it', async () => {
  const w = await setup('impperm-read');
  const [url, body] = CATEGORIES.faculty(w);
  const up = (await w.admin.post(url, body)).body.data;
  await adminWithout(w, 'faculty.manage');
  assert.equal((await w.admin.get(`/api/import/faculty/uploads/${up.id}`)).status, 403);
  assert.equal((await w.admin.post(`/api/import/faculty/uploads/${up.id}/apply`, { create_new: true, change_ids: [] })).status, 403);
});
