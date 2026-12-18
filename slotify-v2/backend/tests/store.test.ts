import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { JsonStore, StoreError, checkIntegrity } from '../src/index.js';
import { audit } from '../src/audit/audit.js';
import { tempDir } from './helpers.js';

async function freshStore() {
  const dir = await tempDir('store');
  const store = new JsonStore(path.join(dir, 'data'));
  await store.ensureTables();
  return { store, dir };
}

const expectCode = async (p: Promise<unknown>, code: string) => {
  await assert.rejects(p, (e: any) => e instanceof StoreError && e.code === code, `expected ${code}`);
};

test('ensureTables creates empty tables and never overwrites existing data', async () => {
  const { store } = await freshStore();
  assert.deepEqual(await store.list('departments'), []);
  await store.transaction(tx => tx.insert('departments', { code: 'CS', name: 'Computer Science' }));
  await store.ensureTables();
  assert.equal((await store.list('departments')).length, 1, 'existing data survives ensureTables');
});

test('insert assigns ids and versions; get and list read them back', async () => {
  const { store } = await freshStore();
  const a = await store.transaction(tx => tx.insert('departments', { code: 'CS', name: 'Computer Science' }));
  const b = await store.transaction(tx => tx.insert('departments', { code: 'EC', name: 'Electronics' }));
  assert.equal(a.id, 1);
  assert.equal(b.id, 2);
  assert.equal(a.version, 1);
  assert.equal(a.is_active, true, 'default applied');
  assert.equal((await store.get('departments', 2))?.code, 'EC');
  assert.equal((await store.list('departments')).length, 2);
});

test('validation reports every problem at once and rejects unknown fields', async () => {
  const { store } = await freshStore();
  try {
    await store.transaction(tx => tx.insert('terms', { year_id: 1, parity: 'SUMMER', start_date: '2026/01/01', extra: 1 }));
    assert.fail('should reject');
  } catch (e: any) {
    assert.equal(e.code, 'VALIDATION');
    const text = e.details.problems.map((p: any) => p.field);
    assert.ok(text.includes('parity') && text.includes('start_date') && text.includes('extra'));
  }
});

test('a reference to a missing record is rejected and nothing is written', async () => {
  const { store } = await freshStore();
  await expectCode(store.transaction(tx => tx.insert('terms', {
    year_id: 99, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31',
  })), 'REFERENCE');
  assert.deepEqual(await store.list('terms'), []);
});

test('unique fields reject duplicates', async () => {
  const { store } = await freshStore();
  await store.transaction(tx => tx.insert('departments', { code: 'CS', name: 'A' }));
  await expectCode(store.transaction(tx => tx.insert('departments', { code: 'CS', name: 'B' })), 'UNIQUE');
  assert.equal((await store.list('departments')).length, 1);
});

test('update refuses a stale version and keeps the stored record unchanged', async () => {
  const { store } = await freshStore();
  const d = await store.transaction(tx => tx.insert('departments', { code: 'CS', name: 'A' }));
  await store.transaction(tx => tx.update('departments', d.id, { name: 'B' }, 1));
  await expectCode(store.transaction(tx => tx.update('departments', d.id, { name: 'C' }, 1)), 'VERSION_CONFLICT');
  const now = await store.get('departments', d.id);
  assert.equal(now?.name, 'B');
  assert.equal(now?.version, 2);
});

test('a record still in use cannot be removed; an unused one can', async () => {
  const { store } = await freshStore();
  const y = await store.transaction(tx => tx.insert('academic_years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' }));
  const t = await store.transaction(tx => tx.insert('terms', { year_id: y.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }));
  await expectCode(store.transaction(tx => tx.remove('academic_years', y.id)), 'REFERENCED');
  await store.transaction(tx => tx.remove('terms', t.id));
  await store.transaction(tx => tx.remove('academic_years', y.id));
  assert.deepEqual(await store.list('academic_years'), []);
});

test('a failed transaction writes nothing, even for earlier steps in it', async () => {
  const { store } = await freshStore();
  await expectCode(store.transaction(async tx => {
    await tx.insert('departments', { code: 'CS', name: 'A' });
    await tx.insert('departments', { code: 'EC', name: 'B' });
    await tx.insert('terms', { year_id: 42, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' });
  }), 'REFERENCE');
  assert.deepEqual(await store.list('departments'), []);
});

test('a failure while saving leaves already-saved files as they were', async () => {
  const dir = await tempDir('fault');
  let failOn: string | null = null;
  const store = new JsonStore(path.join(dir, 'data'), {
    beforeRename: file => { if (failOn && file.endsWith(failOn)) throw new Error('simulated disk failure'); },
  });
  await store.ensureTables();
  const d = await store.transaction(tx => tx.insert('departments', { code: 'CS', name: 'A' }));
  const deptBefore = await fs.readFile(path.join(store.dataDir, 'departments.json'), 'utf8');
  const termsBefore = await fs.readFile(path.join(store.dataDir, 'academic_years.json'), 'utf8');
  failOn = 'academic_years.json';
  await expectCode(store.transaction(async tx => {
    await tx.update('departments', d.id, { name: 'CHANGED' });
    await tx.insert('academic_years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' });
  }), 'COMMIT_FAILED');
  assert.equal(await fs.readFile(path.join(store.dataDir, 'departments.json'), 'utf8'), deptBefore, 'departments rolled back');
  assert.equal(await fs.readFile(path.join(store.dataDir, 'academic_years.json'), 'utf8'), termsBefore, 'years unchanged');
  failOn = null;
  await store.transaction(tx => tx.update('departments', d.id, { name: 'OK' }));
  assert.equal((await store.get('departments', d.id))?.name, 'OK', 'store still works after a failed commit');
});

test('a corrupt table file is reported, not silently replaced', async () => {
  const { store } = await freshStore();
  await fs.writeFile(path.join(store.dataDir, 'departments.json'), '{ broken');
  await expectCode(store.list('departments'), 'CORRUPT_FILE');
});

test('audit entries are written in the same commit as the change', async () => {
  const { store } = await freshStore();
  await store.transaction(async tx => {
    const d = await tx.insert('departments', { code: 'CS', name: 'A' });
    await audit(tx, null, 'DEPARTMENT_CREATED', 'departments', d.id, { code: 'CS' });
  });
  const logs = await store.list('audit_log');
  assert.equal(logs.length, 1);
  assert.equal(logs[0].action, 'DEPARTMENT_CREATED');
  assert.equal(logs[0].record_id, '1');
});

test('rolled-back changes leave no audit entry', async () => {
  const { store } = await freshStore();
  await expectCode(store.transaction(async tx => {
    const d = await tx.insert('departments', { code: 'CS', name: 'A' });
    await audit(tx, null, 'DEPARTMENT_CREATED', 'departments', d.id);
    throw new StoreError('VALIDATION', 'stop');
  }), 'VALIDATION');
  assert.deepEqual(await store.list('audit_log'), []);
});

test('parallel transactions are serialised: every insert succeeds with a unique id', async () => {
  const { store } = await freshStore();
  const jobs = Array.from({ length: 25 }, (_, i) =>
    store.transaction(tx => tx.insert('departments', { code: `D${i}`, name: `Dept ${i}` })));
  const rows = await Promise.all(jobs);
  assert.equal(new Set(rows.map(r => r.id)).size, 25);
  assert.equal((await store.list('departments')).length, 25);
});

test('integrity check finds a reference broken by editing a file by hand', async () => {
  const { store } = await freshStore();
  const y = await store.transaction(tx => tx.insert('academic_years', { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' }));
  await store.transaction(tx => tx.insert('terms', { year_id: y.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-31' }));
  assert.deepEqual(await checkIntegrity(store), []);
  const file = path.join(store.dataDir, 'academic_years.json');
  const data = JSON.parse(await fs.readFile(file, 'utf8'));
  data.rows = {};
  await fs.writeFile(file, JSON.stringify(data));
  const problems = await checkIntegrity(store);
  assert.ok(problems.some(p => p.table === 'terms' && /missing academic_years/.test(p.message)));
});
