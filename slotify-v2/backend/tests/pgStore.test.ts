import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import pg from 'pg';
import { JsonStore, SCHEMA, StoreError, TABLE_NAMES, tableCreationOrder } from '../src/index.js';
import type { TableName } from '../src/store/schema.js';
import { PgStore, pgErrorToStoreError } from '../src/store/pgStore.js';
import { tempDir } from './helpers.js';

/**
 * Postgres coverage. The dependency-order and error-mapping checks run everywhere; the
 * database-backed checks run only when DATABASE_URL is available (they use a scratch
 * database that is created and dropped again) and skip cleanly otherwise.
 */
const DATABASE_URL = process.env.DATABASE_URL ?? '';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

const expectCode = async (p: Promise<unknown>, code: string) => {
  await assert.rejects(p, (e: any) => e instanceof StoreError && e.code === code, `expected ${code}`);
};

test('table creation order puts every referenced table before its referencing table', () => {
  const order = tableCreationOrder();
  assert.equal(order.length, TABLE_NAMES.length, 'creation order covers every schema table exactly once');
  assert.equal(new Set(order).size, TABLE_NAMES.length, 'no table appears twice');
  for (const name of TABLE_NAMES) {
    const def = SCHEMA[name] as { fields: Record<string, { ref?: string }> };
    for (const fd of Object.values(def.fields)) {
      if (!fd.ref || fd.ref === name) continue;
      assert.ok(order.indexOf(fd.ref as TableName) < order.indexOf(name),
        `${name} references ${fd.ref}, so ${fd.ref} must be created first`);
    }
  }
});

test('pg error codes map onto the store error taxonomy', () => {
  const dup = pgErrorToStoreError('departments', { code: '23505' });
  assert.ok(dup instanceof StoreError && dup.code === 'UNIQUE');
  const ref = pgErrorToStoreError('terms', { code: '23503' });
  assert.ok(ref instanceof StoreError && ref.code === 'REFERENCE');
  assert.equal(pgErrorToStoreError('rooms', { code: '42P01' }), null);
  assert.equal(pgErrorToStoreError('rooms', new Error('boom')), null);
});

test('PgStore bootstraps an empty database and returns JsonStore-shaped rows', { skip: !DATABASE_URL }, async () => {
  const admin = new pg.Pool({ connectionString: DATABASE_URL });
  const scratch = `slotify_test_${process.pid}_${Date.now()}`;
  await admin.query(`CREATE DATABASE "${scratch}"`);
  const scratchUrl = new URL(DATABASE_URL);
  scratchUrl.pathname = `/${scratch}`;
  const raw = new pg.Pool({ connectionString: scratchUrl.toString() });
  const store = new PgStore(scratchUrl.toString());
  try {
    // Bootstrap on an empty database: every FOREIGN KEY target must already exist.
    await store.ensureTables();

    const dept = await store.transaction(tx => tx.insert('departments', { code: 'CS', name: 'Computer Science' }));
    // users is declared before departments in the schema, so this insert is the FK-order proof.
    const user = await store.transaction(tx => tx.insert('users', {
      username: 'pgadmin', display_name: 'Pg Admin', role: 'ADMIN', department_id: dept.id,
    }));
    const year = await store.transaction(tx => tx.insert('academic_years', {
      label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30',
    }));
    const term = await store.transaction(tx => tx.insert('terms', {
      year_id: year.id, parity: 'ODD', start_date: '2026-07-01', end_date: '2026-12-30',
    }));
    const designation = await store.transaction(tx => tx.insert('designations', { code: 'PROF', name: 'Professor' }));
    const rule = await store.transaction(tx => tx.insert('workload_rules', {
      designation_id: designation.id, year_id: year.id, max_weekly_hours: 18, tolerance_hours: 2, status: 'VERIFIED',
    }));

    // Row shape must match JsonStore exactly.
    assert.equal(typeof dept.id, 'number');
    assert.equal(dept.version, 1);
    assert.match(String(dept.created_at), ISO);
    assert.equal(dept.is_active, true, 'default applied');
    assert.equal(typeof year.start_date, 'string');
    assert.match(String(year.start_date), DAY);
    assert.equal(year.start_date, '2026-07-01');
    assert.equal(year.end_date, '2027-06-30');
    assert.equal(user.department_id, dept.id);
    assert.equal(typeof rule.max_weekly_hours, 'number', 'NUMERIC columns come back as numbers');
    assert.equal(rule.max_weekly_hours, 18);
    assert.equal(typeof rule.tolerance_hours, 'number');

    // Updating a date field and a numeric field re-validates without spurious VALIDATION errors.
    const patchedTerm = await store.transaction(tx => tx.update('terms', term.id, { end_date: '2026-12-31' }));
    assert.equal(patchedTerm.end_date, '2026-12-31');
    assert.match(String(patchedTerm.end_date), DAY);
    assert.equal(patchedTerm.version, 2);
    const patchedRule = await store.transaction(tx => tx.update('workload_rules', rule.id, { tolerance_hours: 1.5 }));
    assert.equal(patchedRule.tolerance_hours, 1.5);
    assert.equal(typeof patchedRule.tolerance_hours, 'number');

    // Key-set and value-type parity with JsonStore for the same record.
    const jsonDir = await tempDir('pg-parity');
    const jsonStore = new JsonStore(path.join(jsonDir, 'data'));
    await jsonStore.ensureTables();
    const jsonYear = await jsonStore.transaction(tx => tx.insert('academic_years', {
      label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30',
    }));
    assert.deepEqual(Object.keys(year).sort(), Object.keys(jsonYear).sort());
    for (const key of Object.keys(jsonYear)) {
      assert.equal(typeof year[key], typeof jsonYear[key], `field ${key} has the same type in both stores`);
    }

    // list() keeps the primary-key (insertion) order the JSON store guarantees.
    await store.transaction(tx => tx.insert('departments', { code: 'EC', name: 'Electronics' }));
    await store.transaction(tx => tx.insert('departments', { code: 'ME', name: 'Mechanical' }));
    const listed = await store.list('departments');
    assert.deepEqual(listed.map(d => d.code), ['CS', 'EC', 'ME']);

    // Unique duplicates are refused with the same UNIQUE error clients get from JsonStore.
    await expectCode(store.transaction(tx => tx.insert('departments', { code: 'CS', name: 'Duplicate' })), 'UNIQUE');

    // The database itself enforces uniqueness and references; pg codes map to StoreError.
    await assert.rejects(raw.query(`INSERT INTO departments (code, name, version) VALUES ('CS', 'Dup', 1)`),
      (e: any) => e.code === '23505');
    const mapped = pgErrorToStoreError('departments', { code: '23505' });
    assert.ok(mapped instanceof StoreError && mapped.code === 'UNIQUE');
    await assert.rejects(raw.query(
      `INSERT INTO terms (year_id, parity, start_date, end_date, version) VALUES (999999, 'ODD', '2026-07-01', '2026-12-31', 1)`),
      (e: any) => e.code === '23503');
    assert.ok(pgErrorToStoreError('terms', { code: '23503' })?.code === 'REFERENCE');
  } finally {
    await store.close();
    await raw.end();
    try {
      await admin.query(`DROP DATABASE "${scratch}"`);
    } finally {
      await admin.end();
    }
  }
});
