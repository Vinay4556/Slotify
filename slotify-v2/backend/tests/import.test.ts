import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64');
const HEAD = 'Room No.,Room Type,Seats,Batches at once,Dept,Practical approved,Location';

async function world() {
  const app = await freshApp('import');
  const admin = await signIn(app.base, 'admin', ADMIN_PASSWORD);
  const cs = (await admin.post('/api/academic/departments', { code: 'CS', name: 'Computer Science' })).body.data;
  await admin.post('/api/rooms/room-types', { type_code: 'CLASSROOM', type_name: 'Classroom' });
  await admin.post('/api/rooms/room-types', { type_code: 'LAB', type_name: 'Laboratory', supports_practical: true });
  return { ...app, admin, cs };
}

const upload = (w: any, name: string, content: string | Buffer, extra: Record<string, unknown> = {}) =>
  w.admin.post('/api/import/rooms/uploads', { filename: name, content_base64: b64(content), ...extra });

test('preview shows new rooms, problems with row numbers, and saves nothing', async () => {
  const w = await world();
  const csv = [HEAD,
    'MB101,Classroom,60,,CS,no,Block B',
    'LAB1,Laboratory,30,2,CS,yes,Block C',
    'MB101,Classroom,60,,CS,no,Block B',
    'X9,Gymnasium,300,,CS,no,',
    'LAB2,Laboratory,abc,,CS,no,',
  ].join('\n');
  const r = await upload(w, 'rooms.csv', csv);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.preview.counts.new, 2);
  const problems = r.body.data.preview.problems.map((p: any) => `${p.row}:${p.message}`).join(' | ');
  // Row numbers count the heading as row 1, so the duplicate on the fourth line is row 4.
  assert.ok(problems.includes('4:Room MB101 is listed twice'), problems);
  assert.ok(problems.includes('5:Room type "Gymnasium" is not set up'), problems);
  assert.ok(problems.includes('6:Capacity "abc" is not a whole number'), problems);
  assert.equal((await w.admin.get('/api/rooms/rooms')).body.data.length, 0, 'nothing saved at preview');
  await w.close();
});

test('approval creates the new rooms; uploading the same file again changes nothing', async () => {
  const w = await world();
  const csv = [HEAD, 'MB101,Classroom,60,,CS,no,Block B', 'LAB1,Laboratory,30,2,CS,yes,Block C'].join('\n');
  const first = (await upload(w, 'rooms.csv', csv)).body.data;
  const applied = await w.admin.post(`/api/import/rooms/uploads/${first.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal(applied.body.data.created, 2);
  const rooms = (await w.admin.get('/api/rooms/rooms')).body.data;
  assert.deepEqual(rooms.map((r: any) => r.room_code).sort(), ['LAB1', 'MB101']);
  assert.equal(rooms.find((r: any) => r.room_code === 'LAB1').batch_capacity, 2);
  assert.equal(rooms.find((r: any) => r.room_code === 'LAB1').practical_approved, true);
  const again = (await upload(w, 'rooms.csv', csv)).body.data;
  assert.equal(again.preview.counts.new, 0);
  assert.equal(again.preview.counts.unchanged, 2, 'the same file is recognised as unchanged');
  await w.close();
});

test('a changed value is shown with old and new values and is not applied until approved', async () => {
  const w = await world();
  await upload(w, 'a.csv', [HEAD, 'MB101,Classroom,60,,CS,no,Block B'].join('\n')).then(async (r: any) =>
    w.admin.post(`/api/import/rooms/uploads/${r.body.data.id}/apply`, { create_new: true, change_ids: [] }));
  const changed = (await upload(w, 'b.csv', [HEAD, 'MB101,Classroom,80,,CS,no,Block B'].join('\n'))).body.data;
  const c = changed.preview.changed[0];
  assert.equal(c.code, 'MB101');
  assert.deepEqual(c.changes.map((x: any) => x.field), ['capacity']);
  assert.equal(c.changes[0].from, 60);
  assert.equal(c.changes[0].to, 80);
  assert.equal((await w.admin.get('/api/rooms/rooms')).body.data[0].capacity, 60, 'not yet overwritten');
  await w.admin.post(`/api/import/rooms/uploads/${changed.id}/apply`, { create_new: false, change_ids: [c.existing_id] });
  assert.equal((await w.admin.get('/api/rooms/rooms')).body.data[0].capacity, 80, 'applied after approval');
  await w.close();
});

test('a room edited after the preview blocks the approval; nothing is saved from it', async () => {
  const w = await world();
  await upload(w, 'a.csv', [HEAD, 'MB101,Classroom,60,,CS,no,Block B'].join('\n')).then(async (r: any) =>
    w.admin.post(`/api/import/rooms/uploads/${r.body.data.id}/apply`, { create_new: true, change_ids: [] }));
  const changed = (await upload(w, 'b.csv', [HEAD, 'MB101,Classroom,80,,CS,no,Block B', 'NEW1,Classroom,40,,CS,no,'].join('\n'))).body.data;
  const room = (await w.admin.get('/api/rooms/rooms')).body.data[0];
  await w.admin.patch(`/api/rooms/rooms/${room.id}`, { location: 'Block A' });
  const r = await w.admin.post(`/api/import/rooms/uploads/${changed.id}/apply`, { create_new: true, change_ids: [room.id] });
  assert.equal(r.body.error.code, 'CONFLICT');
  const rooms = (await w.admin.get('/api/rooms/rooms')).body.data;
  assert.equal(rooms.length, 1, 'the new room was not created either');
  assert.equal(rooms[0].capacity, 60);
  assert.equal(rooms[0].location, 'Block A', 'the manual edit is kept');
  await w.close();
});

test('problem rows are never created; valid rows still apply; rooms not in the file are never removed', async () => {
  const w = await world();
  await upload(w, 'a.csv', [HEAD, 'OLD1,Classroom,50,,CS,no,', 'MB101,Classroom,60,,CS,no,'].join('\n')).then(async (r: any) =>
    w.admin.post(`/api/import/rooms/uploads/${r.body.data.id}/apply`, { create_new: true, change_ids: [] }));
  const batch = (await upload(w, 'b.csv', [HEAD, 'MB101,Classroom,60,,CS,no,', 'BAD,Gymnasium,10,,CS,no,', 'OK2,Classroom,30,,CS,no,'].join('\n'))).body.data;
  const r = await w.admin.post(`/api/import/rooms/uploads/${batch.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal(r.body.data.created, 1);
  assert.equal(r.body.data.problems_skipped, 1);
  const codes = (await w.admin.get('/api/rooms/rooms')).body.data.map((x: any) => x.room_code).sort();
  assert.deepEqual(codes, ['MB101', 'OK2', 'OLD1'], 'OLD1 is not in the file but was not removed');
  await w.close();
});

test('an upload can be applied only once', async () => {
  const w = await world();
  const u = (await upload(w, 'a.csv', [HEAD, 'MB101,Classroom,60,,CS,no,'].join('\n'))).body.data;
  await w.admin.post(`/api/import/rooms/uploads/${u.id}/apply`, { create_new: true, change_ids: [] });
  const again = await w.admin.post(`/api/import/rooms/uploads/${u.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'ALREADY_APPLIED');
  await w.close();
});

test('an Excel workbook is read the same way as a CSV', async () => {
  const w = await world();
  const ws = XLSX.utils.aoa_to_sheet([HEAD.split(','), ['MB201', 'Classroom', 70, '', 'CS', 'no', 'Block D']]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Rooms');
  const bytes = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
  const r = await upload(w, 'rooms.xlsx', bytes);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.sheet_name, 'Rooms');
  assert.equal(r.body.data.preview.counts.new, 1);
  await w.close();
});

test('a file that is not what its name says is refused', async () => {
  const w = await world();
  const pdf = await upload(w, 'rooms.pdf', 'hello');
  assert.equal(pdf.body.error.code, 'UNSUPPORTED_TYPE');
  const fake = await upload(w, 'rooms.xlsx', 'not really excel');
  assert.equal(fake.body.error.code, 'BAD_FILE');
  const big = await upload(w, 'big.csv', Buffer.alloc(5 * 1024 * 1024 + 10, 0x61));
  assert.equal(big.status, 413);
  await w.close();
});

test('a file without a room-type column cannot be previewed until the admin matches it', async () => {
  const w = await world();
  const u = (await upload(w, 'a.csv', 'Room,Group,Seats\nMB101,Classroom,60\n')).body.data;
  assert.ok(u.missing_required.includes('room_type'));
  assert.equal(u.preview.counts.new, 0);
  const fixed = await w.admin.put(`/api/import/rooms/uploads/${u.id}/mapping`, { columns: { '0': 'room_code', '2': 'capacity' } });
  assert.equal(fixed.status, 422, 'still missing room_type');
  const ok = await w.admin.put(`/api/import/rooms/uploads/${u.id}/mapping`, { columns: { '0': 'room_code', '1': 'room_type', '2': 'capacity' } });
  assert.equal(ok.status, 200);
  await w.close();
});

test('a saved mapping is reused for the next file with the same headings', async () => {
  const w = await world();
  const u = (await upload(w, 'a.csv', 'Room,Kind,Seats\nMB101,Classroom,60\n')).body.data;
  await w.admin.put(`/api/import/rooms/uploads/${u.id}/mapping`, { columns: { '0': 'room_code', '1': 'room_type', '2': 'capacity' }, save_template: true });
  const next = (await upload(w, 'b.csv', 'Room,Kind,Seats\nMB102,Classroom,50\n')).body.data;
  assert.equal(next.used_saved_mapping, true);
  assert.equal(next.preview.counts.new, 1);
  await w.close();
});

test('only the administrator can upload, and coordinators are refused', async () => {
  const w = await world();
  const coord = (await w.admin.post('/api/admin/users', { username: 'coord.cs', display_name: 'CS C', role: 'COORDINATOR', department_id: w.cs.id })).body.data;
  const c = await signIn(w.base, 'coord.cs', coord.temporaryPassword);
  await w.admin.put('/api/admin/roles/COORDINATOR', { permissions: ['academic.read', 'rooms.manage'] });
  const r = await c.post('/api/import/rooms/uploads', { filename: 'a.csv', content_base64: b64(HEAD) });
  assert.equal(r.status, 403);
  await w.close();
});

test('timetable sheet: suggests the lecture hall for a division; confirmation stores a dated home room', async () => {
  const w = await world();
  const year = (await w.admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await w.admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const prog = (await w.admin.post('/api/academic/programs', { dept_id: w.cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await w.admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01' })).body.data;
  const sem = (await w.admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 3 })).body.data;
  await w.admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
  const sec = (await w.admin.post('/api/academic/sections', { term_id: term.id, semester_id: sem.id, section_name: 'A' })).body.data;
  await upload(w, 'rooms.csv', [HEAD, 'MB107,Classroom,60,,CS,no,Block B', 'LAB 3,Laboratory,30,2,CS,yes,'].join('\n')).then(async (r: any) =>
    w.admin.post(`/api/import/rooms/uploads/${r.body.data.id}/apply`, { create_new: true, change_ids: [] }));
  const tt = [
    'KLE Technological University',
    'Class: III Semester, B.E. - A DIV.',
    'Lecture Hall No. MB107',
    'Mon,Lab 3,Project Lab',
  ].join('\n');
  const s = await w.admin.post('/api/import/timetable/suggest-home-rooms', { term_id: term.id, semester_id: sem.id, filename: 'tt.csv', content_base64: b64(tt) });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.data.guide_only, true);
  assert.equal(s.body.data.suggestion.room_code, 'MB107');
  assert.equal(s.body.data.suggestion.section_id, sec.id);
  assert.equal(s.body.data.suggestion.confidence, 'MATCHED');
  assert.deepEqual(s.body.data.unmatched_room_mentions, ['Project Lab']);
  assert.equal((await w.admin.get(`/api/rooms/division-rooms?section_id=${sec.id}`)).body.data.length, 0, 'suggestion saves nothing');
  const roomId = (await w.admin.get('/api/rooms/rooms')).body.data.find((r: any) => r.room_code === 'MB107').id;
  const confirmed = await w.admin.post('/api/import/timetable/confirm-home-rooms', { term_id: term.id, accepted: [{ section_id: sec.id, room_id: roomId }] });
  assert.equal(confirmed.body.data.results[0].ok, true);
  const homes = (await w.admin.get(`/api/rooms/division-rooms?section_id=${sec.id}`)).body.data;
  assert.equal(homes.length, 1);
  assert.equal(homes[0].effective_from, '2026-07-01', 'dated from the term start');
  await w.close();
});

test('timetable sheet: a division that does not exist yet is reported, not created', async () => {
  const w = await world();
  const year = (await w.admin.post('/api/academic/years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' })).body.data;
  const term = (await w.admin.post('/api/academic/terms', { year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' })).body.data;
  const prog = (await w.admin.post('/api/academic/programs', { dept_id: w.cs.id, program_code: 'BE', program_name: 'BE CS' })).body.data;
  const sch = (await w.admin.post('/api/academic/schemes', { program_id: prog.id, scheme_code: 'CS24', effective_from: '2024-07-01' })).body.data;
  const sem = (await w.admin.post('/api/academic/semesters', { scheme_id: sch.id, semester_no: 3 })).body.data;
  await w.admin.post('/api/academic/term-semesters', { term_id: term.id, semester_id: sem.id });
  const s = await w.admin.post('/api/import/timetable/suggest-home-rooms', { term_id: term.id, semester_id: sem.id, filename: 'tt.csv',
    content_base64: b64('Class: III Semester, B.E. - D DIV.\nLecture Hall No. MB107\n') });
  assert.equal(s.body.data.suggestion.section_id, null);
  assert.match(s.body.data.suggestion.problem, /does not exist/);
  assert.equal((await w.admin.get(`/api/academic/sections?term_id=${term.id}`)).body.data.length, 0);
  await w.close();
});
