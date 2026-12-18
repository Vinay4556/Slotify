/**
 * One-shot migration: reads every JSON table file from dataDir and inserts all rows into
 * Postgres in FK-dependency order.
 *
 * Run with:
 *   tsx scripts/migrate-json-to-pg.ts
 *
 * Requires DATABASE_URL to be set in the environment (or in a .env file if dotenv is available).
 */

// Load .env if dotenv is installed (best-effort)
try {
  const { config } = await import('dotenv');
  config();
} catch {
  // dotenv not installed; rely on process.env
}

import fs from 'node:fs/promises';
import path from 'node:path';
import pg from 'pg';
import { SCHEMA, TableName, TableDef, tableCreationOrder } from '../src/store/schema.js';
import { PgStore } from '../src/store/pgStore.js';

const { Pool } = pg;

// ---------------------------------------------------------------------------
// FK dependency order (parent before child). Derived from the schema's ref graph, the same
// topological order ensureTables uses for CREATE TABLE, so there is no second list to maintain.
// ---------------------------------------------------------------------------
const MIGRATION_ORDER: TableName[] = tableCreationOrder();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface TableFile {
  format: number;
  table: string;
  seq: number;
  rows: Record<string, Record<string, unknown>>;
}

function jsonbCols(def: TableDef): Set<string> {
  const cols = new Set<string>();
  for (const [col, fd] of Object.entries(def.fields)) {
    if (fd.type === 'json') cols.add(col);
  }
  return cols;
}

function prepareValue(v: unknown, isJson: boolean): unknown {
  if (isJson) {
    if (v === null || v === undefined) return null;
    return JSON.stringify(v);
  }
  return v === undefined ? null : v;
}

async function readTableFile(dataDir: string, name: string): Promise<TableFile | null> {
  const file = path.join(dataDir, `${name}.json`);
  try {
    const text = await fs.readFile(file, 'utf8');
    return JSON.parse(text) as TableFile;
  } catch (e: any) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

async function migrateTable(
  client: pg.PoolClient,
  name: TableName,
  dataDir: string,
): Promise<void> {
  const def = SCHEMA[name] as TableDef;
  const pk = def.pk;
  const jCols = jsonbCols(def);
  const isAuto = def.idType === 'auto';

  const tableFile = await readTableFile(dataDir, name);
  if (!tableFile) {
    console.log(`  Skipping ${name}: file not found`);
    return;
  }

  const rows = Object.values(tableFile.rows);
  if (rows.length === 0) {
    console.log(`  Migrated ${name}: 0 rows`);
    return;
  }

  let inserted = 0;
  let skipped = 0;

  for (const row of rows) {
    // Build column/value lists from all fields + system columns
    const colNames: string[] = [];
    const vals: unknown[] = [];

    // For auto-pk tables, include the id explicitly (preserve original id)
    if (isAuto) {
      colNames.push('"id"');
      vals.push(row['id']);
    }

    for (const col of Object.keys(def.fields)) {
      colNames.push(`"${col}"`);
      vals.push(prepareValue(row[col], jCols.has(col)));
    }

    // system columns
    colNames.push('"version"', '"created_at"', '"updated_at"');
    vals.push(
      row['version'] ?? 1,
      row['created_at'] ?? new Date().toISOString(),
      row['updated_at'] ?? new Date().toISOString(),
    );

    const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
    // No conflict target on purpose: the schema now also carries UNIQUE constraints (beyond the
    // primary key), so a re-run may meet a duplicate on a unique column as well as on the pk.
    // Plain DO NOTHING deliberately skips both, keeping re-runs idempotent instead of aborting.
    const sql = `INSERT INTO "${name}" (${colNames.join(', ')}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;

    try {
      const res = await client.query(sql, vals);
      if ((res.rowCount ?? 0) === 0) {
        skipped++;
        console.log(`  ${name}: skipped ${pk}=${row[pk]} (already exists)`);
      } else {
        inserted++;
      }
    } catch (err: any) {
      console.error(`  ${name}: error inserting ${pk}=${row[pk]}: ${err.message}`);
      throw err;
    }
  }

  // For auto-pk tables, reset the sequence to MAX(id) so future inserts don't collide. setval is
  // not transactional: if the run rolls back, resets from tables already processed stay applied.
  // Because every reset is MAX(id)-based, a surviving reset can only leave a sequence ahead of
  // the table's rows, which is harmless (ids continue past it); it never falls behind.
  if (isAuto) {
    await client.query(
      `SELECT setval(pg_get_serial_sequence('"${name}"', 'id'), COALESCE(MAX("id"), 1)) FROM "${name}"`,
    );
  }

  console.log(`  Migrated ${name}: ${inserted} rows inserted, ${skipped} skipped`);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('ERROR: DATABASE_URL environment variable is not set.');
    process.exit(1);
  }

  const dataDir = path.resolve(process.env.SLOTIFY_DATA ?? path.join(process.cwd(), 'data'));
  console.log(`Data directory: ${dataDir}`);
  console.log(`Target database: ${databaseUrl.replace(/:\/\/[^@]+@/, '://<credentials>@')}`);

  // Bootstrap the schema first (CREATE TABLE IF NOT EXISTS in FK-dependency order) so the
  // migration also works against a brand-new empty database.
  const schemaStore = new PgStore(databaseUrl);
  await schemaStore.ensureTables();
  await schemaStore.close();

  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    try {
      for (const name of MIGRATION_ORDER) {
        await migrateTable(client, name, dataDir);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
    console.log('\nMigration complete.');
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(err => {
  console.error('Migration failed:', err);
  process.exit(1);
});
