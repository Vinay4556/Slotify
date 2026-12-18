import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { JsonStore } from '../src/index.js';
import { createApp } from '../src/http/app.js';
import { seedDemo, DEMO_ACCOUNTS } from '../scripts/seed-demo.js';
import { tempDir, Client } from './helpers.js';

test('each demo account signs in with its role, and the faculty and student records are linked', async () => {
  const dir = path.join(await tempDir('demo'), 'data');
  await seedDemo(dir);
  const server = createApp(new JsonStore(dir)).listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const a of DEMO_ACCOUNTS) {
      const c = new Client(base);
      const r = await c.post('/api/auth/login', { username: a.username, password: a.password });
      assert.equal(r.status, 200, `${a.username}: ${JSON.stringify(r.body)}`);
      const me = (await c.get('/api/auth/me')).body.data;
      assert.equal(me.user.role, a.role);
      assert.equal(me.user.must_change_password, false);
    }
    const fac = new Client(base);
    await fac.post('/api/auth/login', { username: 'demo.faculty', password: 'DemoFaculty2026' });
    assert.equal((await fac.get('/api/faculty/profiles')).body.data.length, 1, 'the faculty member sees their own record');
  } finally {
    await new Promise<void>(r => server.close(() => r()));
  }
});

test('the demo accounts are refused on an installation that already has accounts', async () => {
  const dir = path.join(await tempDir('demo2'), 'data');
  await seedDemo(dir);
  await assert.rejects(seedDemo(dir), /already exist/);
});
