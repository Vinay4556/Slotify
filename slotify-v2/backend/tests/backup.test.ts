import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JsonStore, StoreError, backupData, restoreData, checkIntegrity } from '../src/index.js';
import { tempDir } from './helpers.js';

test('backup then restore reproduces the same data', async () => {
  const dir = await tempDir('backup');
  const store = new JsonStore(path.join(dir, 'data'));
  await store.ensureTables();
  await store.transaction(tx => tx.insert('departments', { code: 'CS', name: 'Computer Science' }));
  const snap = await backupData(store.dataDir, path.join(dir, 'backups'));
  await store.transaction(tx => tx.insert('departments', { code: 'EC', name: 'Electronics' }));
  assert.equal((await store.list('departments')).length, 2);
  await restoreData(snap, store.dataDir);
  const after = await store.list('departments');
  assert.deepEqual(after.map(r => r.code), ['CS']);
});

test('restore refuses a backup whose file was altered after backup', async () => {
  const dir = await tempDir('backup-tamper');
  const store = new JsonStore(path.join(dir, 'data'));
  await store.ensureTables();
  await store.transaction(tx => tx.insert('departments', { code: 'CS', name: 'A' }));
  const snap = await backupData(store.dataDir, path.join(dir, 'backups'));
  await fs.writeFile(path.join(snap, 'departments.json'), '{"format":1,"table":"departments","seq":9,"rows":{}}');
  await assert.rejects(restoreData(snap, store.dataDir), (e: any) => e instanceof StoreError && e.code === 'CORRUPT_FILE');
  assert.equal((await store.list('departments')).length, 1, 'live data untouched');
});

test('restore refuses a backup that passes the hash but breaks a reference', async () => {
  const dir = await tempDir('backup-ref');
  const store = new JsonStore(path.join(dir, 'data'));
  await store.ensureTables();
  const y = await store.transaction(tx => tx.insert('academic_years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' }));
  await store.transaction(tx => tx.insert('terms', { year_id: y.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }));
  const snap = await backupData(store.dataDir, path.join(dir, 'backups'));
  // Break the reference inside the backup and update the manifest so the hash matches.
  const yearsFile = path.join(snap, 'academic_years.json');
  await fs.writeFile(yearsFile, JSON.stringify({ format: 1, table: 'academic_years', seq: 1, rows: {} }, null, 2));
  const manifestPath = path.join(snap, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  const { createHash } = await import('node:crypto');
  manifest.files['academic_years.json'] = createHash('sha256').update(await fs.readFile(yearsFile)).digest('hex');
  await fs.writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(restoreData(snap, store.dataDir), (e: any) => e.code === 'CORRUPT_FILE');
  assert.equal((await store.list('academic_years')).length, 1, 'live years untouched');
  assert.deepEqual(await checkIntegrity(store), []);
});

test('the data folder carries a format marker in every table file', async () => {
  const dir = await tempDir('format');
  const store = new JsonStore(path.join(dir, 'data'));
  await store.ensureTables();
  const file = JSON.parse(await fs.readFile(path.join(store.dataDir, 'users.json'), 'utf8'));
  assert.equal(file.format, 1);
  assert.equal(file.table, 'users');
});
