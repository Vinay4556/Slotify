import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { JsonStore } from '../src/index.js';
import { createApp } from '../src/http/app.js';
import { ensureDefaultGrants } from '../src/identity/service.js';
import { tempDir } from './helpers.js';

async function serveWith(webDir: string | undefined) {
  const dir = await tempDir('web');
  const store = new JsonStore(path.join(dir, 'data'));
  await store.ensureTables();
  await ensureDefaultGrants(store);
  const server = createApp(store, { webDir }).listen(0);
  await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise<void>(r => server.close(() => r())) };
}

test('the screens are served from the same address as the API; API errors stay JSON', async () => {
  const web = await tempDir('dist');
  await fs.writeFile(path.join(web, 'index.html'), '<!doctype html><title>Slotify</title><div id="root"></div>');
  await fs.mkdir(path.join(web, 'assets'));
  await fs.writeFile(path.join(web, 'assets', 'app.js'), 'console.log(1)');
  const s = await serveWith(web);
  try {
    const home = await fetch(`${s.base}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /<title>Slotify<\/title>/);
    const deep = await fetch(`${s.base}/academic`);
    assert.equal(deep.status, 200, 'a page address opens the app');
    assert.match(await deep.text(), /id="root"/);
    assert.equal(deep.headers.get('cache-control'), 'no-cache', 'the app page is always fresh');
    const asset = await fetch(`${s.base}/assets/app.js`);
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type') ?? '', /javascript/);
    const health = await fetch(`${s.base}/api/health`);
    assert.equal((await health.json()).data.ok, true);
    const missing = await fetch(`${s.base}/api/no-such-thing`);
    assert.equal(missing.status, 401, 'unsigned requests are refused before revealing which addresses exist');
    assert.match(missing.headers.get('content-type') ?? '', /json/, 'an unknown API address is a JSON error, not the app');
    const notes = await fetch(`${s.base}/api/notifications`);
    assert.equal(notes.status, 401, 'notices need a signed-in person, and say so rather than failing');
    const traversal = await fetch(`${s.base}/assets/..%2f..%2fpackage.json`);
    assert.ok(!(await traversal.text()).includes('"dependencies"'), 'no file outside the web folder is served');
  } finally {
    await s.close();
  }
});

test('without a web folder, only the API is served', async () => {
  const s = await serveWith(undefined);
  try {
    assert.equal((await fetch(`${s.base}/academic`)).status, 404);
    assert.equal((await (await fetch(`${s.base}/api/health`)).json()).data.ok, true);
  } finally {
    await s.close();
  }
});
