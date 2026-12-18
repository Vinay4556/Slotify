import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { freshApp, signIn, ADMIN_PASSWORD } from './helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));

test('the room list transcribed from the scans imports through the import centre', async () => {
  const w = await freshApp('scans');
  const admin = await signIn(w.base, 'admin', ADMIN_PASSWORD);
  await admin.post('/api/academic/departments', { code: 'CS', name: 'Computer Science and Engineering' });
  await admin.post('/api/rooms/room-types', { type_code: 'CLASSROOM', type_name: 'Classroom' });
  await admin.post('/api/rooms/room-types', { type_code: 'LAB', type_name: 'Laboratory', supports_practical: true });
  const bytes = await fs.readFile(path.join(here, 'fixtures', 'rooms_from_scans_UNVERIFIED.csv'));
  const up = await admin.post('/api/import/rooms/uploads', { filename: 'rooms_from_scans_UNVERIFIED.csv', content_base64: bytes.toString('base64') });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  const d = up.body.data;
  assert.equal(d.preview.counts.new, 9);
  assert.equal(d.preview.counts.problems, 0, JSON.stringify(d.preview.problems));
  assert.deepEqual(d.missing_required, []);
  const apply = await admin.post(`/api/import/rooms/uploads/${d.id}/apply`, { create_new: true, change_ids: [] });
  assert.equal(apply.body.data.created, 9);
  const rooms = (await admin.get('/api/rooms/rooms')).body.data;
  assert.deepEqual(rooms.map((r: any) => r.room_code).sort(), ['LAB 1', 'LAB 2', 'LAB 3', 'MB104', 'MB105', 'MB106', 'MB107', 'MB204', 'PROJECT LAB']);
  assert.ok(rooms.filter((r: any) => r.room_code !== 'MB204').every((r: any) => r.capacity >= 60 && r.capacity <= 68));
  assert.equal(rooms.find((r: any) => r.room_code === 'MB204').capacity, null, 'no capacity invented for MB204');
  await w.close();
});
