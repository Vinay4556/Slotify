import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, readUpload } from '../src/import/read.js';
import { suggestRoomMapping, validateMapping, headerSignature } from '../src/import/mapping.js';
import { readTimetable, matchRoom, suggestHomeRoom } from '../src/import/timetable.js';
import { HttpError } from '../src/http/errors.js';

test('CSV: quoted commas, doubled quotes, CRLF, BOM and semicolons are read correctly', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, y","say ""hi"""\r\n'), [['a', 'b'], ['x, y', 'say "hi"']]);
  assert.deepEqual(parseCsv('\uFEFFroom;type\nR1;Classroom\n'), [['room', 'type'], ['R1', 'Classroom']]);
  assert.deepEqual(parseCsv('a,b\n\n\nc,d\n'), [['a', 'b'], ['c', 'd']], 'empty lines skipped');
  assert.throws(() => parseCsv('a,"open'), (e: any) => e.code === 'CSV_UNCLOSED_QUOTE');
});

test('file checks: type by name and content, size, empty', async () => {
  await assert.rejects(readUpload('rooms.pdf', Buffer.from('x')), (e: any) => e.code === 'UNSUPPORTED_TYPE');
  await assert.rejects(readUpload('rooms.csv', Buffer.alloc(0)), (e: any) => e.code === 'EMPTY_FILE');
  await assert.rejects(readUpload('rooms.csv', Buffer.concat([Buffer.from('PK'), Buffer.from('zz')])), (e: any) => e.code === 'BAD_FILE');
  await assert.rejects(readUpload('rooms.xlsx', Buffer.from('a,b,c')), (e: any) => e.code === 'BAD_FILE');
  await assert.rejects(readUpload('big.csv', Buffer.alloc(5 * 1024 * 1024 + 1, 0x61)), (e: any) => e.status === 413);
  const ok = await readUpload('rooms.csv', Buffer.from('room_code,capacity\nR1,60\n'));
  assert.deepEqual(ok[0].rows, [['room_code', 'capacity'], ['R1', '60']]);
});

test('column matching recognises common headings in any spelling', () => {
  const s = suggestRoomMapping(['Room No.', 'Room Type', 'Seats', 'Batches at once', 'Dept', 'Practical approved', 'Notes']);
  assert.deepEqual(s.mapping.columns, { '0': 'room_code', '1': 'room_type', '2': 'capacity', '3': 'batch_capacity', '4': 'owner_dept', '5': 'practical_approved' });
  assert.deepEqual(s.unrecognized, ['Notes']);
  assert.deepEqual(s.missingRequired, []);
  const none = suggestRoomMapping(['Capacity', 'Floor']);
  assert.deepEqual(none.missingRequired, ['room_code', 'room_type']);
});

test('a mapping must cover the required fields and never map one field twice', () => {
  const headers = ['Code', 'Type', 'Type2'];
  assert.deepEqual(validateMapping({ columns: { '0': 'room_code' } }, headers).length > 0, true);
  assert.ok(validateMapping({ columns: { '0': 'room_code', '1': 'room_type', '2': 'room_type' } }, headers).some(p => p.includes('Two columns')));
  assert.deepEqual(validateMapping({ columns: { '0': 'room_code', '1': 'room_type' } }, headers), []);
});

test('the saved-mapping key ignores case, spaces and punctuation', () => {
  assert.equal(headerSignature(['Room No.', 'Type']), headerSignature(['room_no', 'TYPE']));
  assert.notEqual(headerSignature(['Room No.']), headerSignature(['Room No', 'Type']));
});

test('timetable reading: division, semester and lecture hall from the heading', () => {
  const rows = [
    ['KLE Technological University'],
    ['Class: III Semester, B.E. - A DIV.'],
    ['Lecture Hall No. MB107'],
    ['Mon', 'Lab 1', 'LAB 3'],
  ];
  const r = readTimetable(rows);
  assert.equal(r.semester_no, 3);
  assert.equal(r.division, 'A');
  assert.equal(r.lecture_hall, 'MB107');
  assert.ok(r.room_mentions.includes('Lab 1') && r.room_mentions.includes('LAB 3'));
});

test('room names match ignoring case and spacing; unmatched names are reported, not guessed', () => {
  const lookup = { rooms: [{ id: 1, room_code: 'MB107', room_name: null }, { id: 2, room_code: 'LAB3', room_name: 'Lab 3' }] };
  assert.equal(matchRoom('mb 107', lookup)?.id, 1);
  assert.equal(matchRoom('LAB-3', lookup)?.id, 2);
  assert.equal(matchRoom('Project Lab', lookup), null);
  const sug = suggestHomeRoom({ semester_no: 3, division: 'A', lecture_hall: 'MB999', room_mentions: ['Lab 3', 'Project Lab'] }, lookup);
  assert.equal(sug.suggestion.confidence, 'UNMATCHED');
  assert.deepEqual(sug.unmatched_mentions, ['Project Lab']);
  void HttpError;
});
