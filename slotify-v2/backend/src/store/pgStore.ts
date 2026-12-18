/**
 * PostgreSQL-backed store implementing the shared Store contract (see types.ts).
 *
 * Public surface — identical to JsonStore's:
 *   PgStore.ensureTables()
 *   PgStore.list(name)
 *   PgStore.get(name, id)
 *   PgStore.transaction(fn)
 *   PgStore.close()
 *
 *   PgTx.list(name)
 *   PgTx.get(name, id)
 *   PgTx.insert(name, input)
 *   PgTx.update(name, id, patch, expectedVersion?)
 *   PgTx.remove(name, id)
 *
 * Row shape returned: { id, version, created_at, updated_at, ...fields } — coerced to exactly
 * the shapes JsonStore produces (dates as YYYY-MM-DD strings, timestamps as ISO strings,
 * numeric columns as numbers, JSONB parsed back into objects).
 */

import pg from 'pg';
const { Pool } = pg;
import { SCHEMA, TABLE_NAMES, tableCreationOrder, TableName, TableDef } from './schema.js';
import { validateRecord } from './validate.js';
import { StoreError } from './errors.js';
import type { Row, Store, StoreTx } from './types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const now = () => new Date().toISOString();

/** Returns the column name used as primary key for a table. */
function pkCol(def: TableDef): string {
  return def.pk;
}

/** Columns in this table that hold JSONB values. */
function jsonbCols(def: TableDef): Set<string> {
  const cols = new Set<string>();
  for (const [col, fd] of Object.entries(def.fields)) {
    if (fd.type === 'json') cols.add(col);
  }
  return cols;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Formats a DATE column the way JsonStore stores dates: YYYY-MM-DD. */
function dateToString(v: Date): string {
  return `${v.getFullYear()}-${pad2(v.getMonth() + 1)}-${pad2(v.getDate())}`;
}

/**
 * Coerces a raw pg row into the exact shape JsonStore returns. The pg driver materialises DATE
 * and TIMESTAMPTZ columns as JS Date objects and NUMERIC columns as decimal strings; the store
 * contract (and validateRecord) expect YYYY-MM-DD strings, ISO strings and numbers.
 */
function coerceRow(raw: Record<string, unknown>, def: TableDef): Row {
  const jCols = jsonbCols(def);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    const fd = def.fields[k];
    if (jCols.has(k)) {
      if (typeof v === 'string') {
        try { out[k] = JSON.parse(v); } catch { out[k] = v; }
      } else {
        out[k] = v;
      }
    } else if (fd && fd.type === 'date') {
      out[k] = v instanceof Date ? dateToString(v) : v;
    } else if (k === 'created_at' || k === 'updated_at') {
      out[k] = v instanceof Date ? v.toISOString() : v;
    } else if (fd && (fd.type === 'number' || fd.type === 'int')) {
      out[k] = v === null ? v : Number(v);
    } else {
      out[k] = v;
    }
  }
  // Ensure `id` is always present and set to the pk value
  const pkField = pkCol(def);
  if (pkField !== 'id' && out[pkField] !== undefined) {
    out['id'] = out[pkField];
  }
  // version must be a number
  if (out['version'] !== undefined) out['version'] = Number(out['version']);
  return out as Row;
}

/** Prepare a value for writing to PG: stringify JSON fields. */
function prepareValue(v: unknown, isJson: boolean): unknown {
  if (isJson) {
    if (v === null || v === undefined) return null;
    return JSON.stringify(v);
  }
  return v === undefined ? null : v;
}

/**
 * Maps pg constraint-violation codes onto the store's error taxonomy, so a race that slips past
 * a pre-check still reaches clients with the same UNIQUE (409) / REFERENCE (422) shape the
 * JSON store produces, instead of a raw 500.
 */
export function pgErrorToStoreError(table: TableName, err: unknown): StoreError | null {
  const code = (err as { code?: string } | null)?.code;
  if (code === '23505') {
    return new StoreError('UNIQUE', `${(SCHEMA[table] as TableDef).label} already has a record with that unique value`,
      { table, pgCode: code });
  }
  if (code === '23503') {
    return new StoreError('REFERENCE', `${(SCHEMA[table] as TableDef).label} refers to a record that does not exist`,
      { table, pgCode: code });
  }
  return null;
}

// ---------------------------------------------------------------------------
// DDL – CREATE TABLE IF NOT EXISTS
// ---------------------------------------------------------------------------

function buildDdl(name: string, def: TableDef): string {
  const cols: string[] = [];
  const fkClauses: string[] = [];
  const uniqueClauses: string[] = [];
  const pkField = def.pk;

  if (def.idType === 'auto') {
    cols.push(`"id" SERIAL PRIMARY KEY`);
  } else {
    // idType === 'key': the pk column will be declared below as part of fields
  }

  for (const [col, fd] of Object.entries(def.fields)) {
    // For key-pk tables the pk field IS in the fields definition — handle it specially
    let colDef: string;
    const isPk = def.idType === 'key' && col === pkField;

    let sqlType: string;
    switch (fd.type) {
      case 'int':
        sqlType = 'INTEGER';
        break;
      case 'number':
        sqlType = 'NUMERIC';
        break;
      case 'string':
        sqlType = fd.max ? `VARCHAR(${fd.max})` : 'TEXT';
        break;
      case 'bool':
        sqlType = 'BOOLEAN';
        break;
      case 'date':
        sqlType = 'DATE';
        break;
      case 'time':
        sqlType = 'TIME';
        break;
      case 'enum': {
        // Use $$-quoting to avoid single-quote injection if enum values ever contain quotes.
        const vals = (fd.values ?? []).map(v => `$$${v}$$`).join(', ');
        sqlType = `TEXT CHECK ("${col}" IN (${vals}))`;
        break;
      }
      case 'json':
        sqlType = 'JSONB';
        break;
      default:
        sqlType = 'TEXT';
    }

    const nullable = fd.nullable || !fd.required ? '' : ' NOT NULL';
    let defaultClause = '';
    if (fd.default !== undefined) {
      if (typeof fd.default === 'boolean') defaultClause = ` DEFAULT ${fd.default}`;
      else if (typeof fd.default === 'number') defaultClause = ` DEFAULT ${fd.default}`;
      else if (typeof fd.default === 'string') defaultClause = ` DEFAULT '${fd.default}'`;
    }

    if (isPk) {
      colDef = `"${col}" ${sqlType} PRIMARY KEY`;
    } else {
      colDef = `"${col}" ${sqlType}${nullable}${defaultClause}`;
    }
    cols.push(colDef);

    // The database is the enforcing layer for uniqueness (each UNIQUE constraint is backed by a
    // unique index); the pre-checks in PgTx remain only to give friendly messages.
    if (fd.unique) uniqueClauses.push(`UNIQUE ("${col}")`);

    // Emit a FOREIGN KEY constraint for reference fields.
    if (fd.ref) {
      const refDef = SCHEMA[fd.ref as TableName] as TableDef;
      const refPk = refDef.pk;
      fkClauses.push(`FOREIGN KEY ("${col}") REFERENCES "${fd.ref}" ("${refPk}")`);
    }
  }

  // Every table gets version, created_at, updated_at
  cols.push(`"version" INTEGER NOT NULL DEFAULT 1`);
  cols.push(`"created_at" TIMESTAMPTZ`);
  cols.push(`"updated_at" TIMESTAMPTZ`);

  const allClauses = [...cols, ...fkClauses, ...uniqueClauses];
  return `CREATE TABLE IF NOT EXISTS "${name}" (\n  ${allClauses.join(',\n  ')}\n);`;
}

// ---------------------------------------------------------------------------
// PgStore
// ---------------------------------------------------------------------------

export class PgStore implements Store {
  private pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new Pool({ connectionString });
  }

  /**
   * Creates all tables declared in SCHEMA (idempotent). Tables are created in the schema's
   * dependency order (tableCreationOrder) so every FOREIGN KEY target already exists —
   * declaration order alone would fail on an empty database because `users` and `sessions`
   * reference tables declared later.
   */
  async ensureTables(): Promise<void> {
    const client = await this.pool.connect();
    try {
      for (const name of tableCreationOrder()) {
        const def = SCHEMA[name] as TableDef;
        const ddl = buildDdl(name, def);
        await client.query(ddl);
      }
    } finally {
      client.release();
    }
  }

  /** Read-only snapshot of one table, in primary-key order (JsonStore's insertion order). */
  async list(name: TableName): Promise<Row[]> {
    const def = SCHEMA[name] as TableDef;
    const res = await this.pool.query(`SELECT * FROM "${name}" ORDER BY "${pkCol(def)}" ASC`);
    return res.rows.map(r => coerceRow(r, def));
  }

  async get(name: TableName, id: number | string): Promise<Row | null> {
    const def = SCHEMA[name] as TableDef;
    const pk = pkCol(def);
    const res = await this.pool.query(`SELECT * FROM "${name}" WHERE "${pk}" = $1`, [id]);
    if (res.rows.length === 0) return null;
    return coerceRow(res.rows[0], def);
  }

  /** Runs `fn` inside a Postgres transaction. Rolls back on throw. */
  async transaction<T>(fn: (tx: PgTx) => Promise<T> | T): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const tx = new PgTx(client);
      let result: T;
      try {
        result = await fn(tx);
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
      await client.query('COMMIT');
      return result;
    } finally {
      client.release();
    }
  }

  /** Gracefully close all pool connections. */
  async close(): Promise<void> {
    await this.pool.end();
  }
}

// ---------------------------------------------------------------------------
// PgTx – transactional unit of work
// ---------------------------------------------------------------------------

export class PgTx implements StoreTx {
  constructor(private client: pg.PoolClient) {}

  /** Runs a write, mapping pg constraint-violation codes to StoreError at this boundary. */
  private async write(name: TableName, sql: string, params?: unknown[]): Promise<pg.QueryResult> {
    try {
      return await this.client.query(sql, params);
    } catch (e) {
      const mapped = pgErrorToStoreError(name, e);
      if (mapped) throw mapped;
      throw e;
    }
  }

  /** Read-only snapshot of one table, in primary-key order (JsonStore's insertion order). */
  async list(name: TableName): Promise<Row[]> {
    const def = SCHEMA[name] as TableDef;
    const res = await this.client.query(`SELECT * FROM "${name}" ORDER BY "${pkCol(def)}" ASC`);
    return res.rows.map(r => coerceRow(r, def));
  }

  async get(name: TableName, id: number | string): Promise<Row | null> {
    const def = SCHEMA[name] as TableDef;
    const pk = pkCol(def);
    const res = await this.client.query(`SELECT * FROM "${name}" WHERE "${pk}" = $1`, [id]);
    if (res.rows.length === 0) return null;
    return coerceRow(res.rows[0], def);
  }

  // ---- integrity helpers ----

  private async assertReferences(name: TableName, record: Record<string, unknown>): Promise<void> {
    const def = SCHEMA[name] as TableDef;
    for (const [field, fd] of Object.entries(def.fields)) {
      const value = record[field];
      if (!fd.ref || value === null || value === undefined) continue;
      const refDef = SCHEMA[fd.ref as TableName] as TableDef;
      const refPk = pkCol(refDef);
      const res = await this.client.query(
        `SELECT 1 FROM "${fd.ref}" WHERE "${refPk}" = $1 LIMIT 1`,
        [value],
      );
      if (res.rows.length === 0) {
        throw new StoreError(
          'REFERENCE',
          `${def.label} refers to a ${fd.ref} record that does not exist (${field} = ${value})`,
          { table: name, field, value, target: fd.ref },
        );
      }
    }
  }

  private async assertUnique(name: TableName, record: Record<string, unknown>, selfPkValue?: string | number): Promise<void> {
    const def = SCHEMA[name] as TableDef;
    const pk = pkCol(def);
    for (const [field, fd] of Object.entries(def.fields)) {
      if (!fd.unique || record[field] === null || record[field] === undefined) continue;
      let query: string;
      let params: unknown[];
      if (selfPkValue !== undefined) {
        query = `SELECT "${pk}" FROM "${name}" WHERE "${field}" = $1 AND "${pk}" <> $2 LIMIT 1`;
        params = [record[field], selfPkValue];
      } else {
        query = `SELECT "${pk}" FROM "${name}" WHERE "${field}" = $1 LIMIT 1`;
        params = [record[field]];
      }
      const res = await this.client.query(query, params);
      if (res.rows.length > 0) {
        throw new StoreError(
          'UNIQUE',
          `${def.label} with ${field} "${record[field]}" already exists`,
          { table: name, field, existingId: res.rows[0][pk] },
        );
      }
    }
  }

  // ---- CRUD ----

  async insert(name: TableName, input: Record<string, unknown>): Promise<Row> {
    const def = SCHEMA[name] as TableDef;
    const pk = pkCol(def);
    const record: Record<string, unknown> = { ...input };

    // Apply defaults and nulls
    for (const [field, fd] of Object.entries(def.fields)) {
      if (record[field] === undefined && fd.default !== undefined) record[field] = fd.default;
      if (record[field] === undefined && !fd.required) record[field] = null;
    }

    if (def.idType === 'key') {
      if (typeof record[pk] !== 'string' && typeof record[pk] !== 'number') {
        throw new StoreError('VALIDATION', `${def.label} needs a ${pk}`);
      }
      // Check for duplicate pk
      const dup = await this.client.query(
        `SELECT 1 FROM "${name}" WHERE "${pk}" = $1 LIMIT 1`,
        [record[pk]],
      );
      if (dup.rows.length > 0) {
        throw new StoreError('UNIQUE', `${def.label} ${record[pk]} already exists`);
      }
    }

    const { version: _v, created_at: _c, updated_at: _u, id: _i, ...data } = record as any;
    const problems = validateRecord(def, data);
    if (problems.length) throw new StoreError('VALIDATION', problems.map(p => p.message).join('; '), { problems });
    await this.assertReferences(name, data);
    await this.assertUnique(name, data);

    const stamp = now();
    const jCols = jsonbCols(def);

    // Build columns/values for INSERT
    const fieldNames = Object.keys(def.fields);
    const colNames: string[] = [];
    const vals: unknown[] = [];

    for (const col of fieldNames) {
      colNames.push(`"${col}"`);
      vals.push(prepareValue(record[col], jCols.has(col)));
    }

    // version, created_at, updated_at
    colNames.push('"version"', '"created_at"', '"updated_at"');
    vals.push(1, stamp, stamp);

    const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
    const sql = `INSERT INTO "${name}" (${colNames.join(', ')}) VALUES (${placeholders}) RETURNING *`;

    const res = await this.write(name, sql, vals);
    return coerceRow(res.rows[0], def);
  }

  async update(name: TableName, id: number | string, patch: Record<string, unknown>, expectedVersion?: number): Promise<Row> {
    const def = SCHEMA[name] as TableDef;
    const pk = pkCol(def);

    // Lock the row
    const lockRes = await this.client.query(
      `SELECT * FROM "${name}" WHERE "${pk}" = $1 FOR UPDATE`,
      [id],
    );
    if (lockRes.rows.length === 0) {
      throw new StoreError('NOT_FOUND', `${def.label} ${id} was not found`, { table: name, id });
    }
    const current = coerceRow(lockRes.rows[0], def);

    if (expectedVersion !== undefined && expectedVersion !== current.version) {
      throw new StoreError(
        'VERSION_CONFLICT',
        `${def.label} ${id} was changed by someone else; reload and try again`,
        { table: name, id, expected: expectedVersion, actual: current.version },
      );
    }

    const forbidden = Object.keys(patch).filter(k => k === pk || k === 'id' || k === 'version' || k === 'created_at');
    if (forbidden.length) throw new StoreError('VALIDATION', `these fields cannot be changed: ${forbidden.join(', ')}`);

    const merged = { ...current, ...patch };
    const { version: _v, created_at: _c, updated_at: _u, id: _id, [pk]: _pk } = merged as any;
    // For auto tables id === pk, so we may have already removed it; ensure data doesn't have pk
    const cleanData: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(merged)) {
      if (k !== 'version' && k !== 'created_at' && k !== 'updated_at' && k !== 'id' && k !== pk) {
        cleanData[k] = v;
      }
    }

    const problems = validateRecord(def, cleanData);
    if (problems.length) throw new StoreError('VALIDATION', problems.map(p => p.message).join('; '), { problems });
    await this.assertReferences(name, cleanData);
    await this.assertUnique(name, cleanData, id);

    const stamp = now();
    const jCols = jsonbCols(def);
    const setClauses: string[] = [];
    const vals: unknown[] = [];
    let idx = 1;

    for (const col of Object.keys(def.fields)) {
      if (col === pk && def.idType === 'key') continue; // Don't update pk
      if (!(col in merged)) continue;
      setClauses.push(`"${col}" = $${idx++}`);
      vals.push(prepareValue(merged[col], jCols.has(col)));
    }
    setClauses.push(`"version" = $${idx++}`);
    vals.push((current.version as number) + 1);
    setClauses.push(`"updated_at" = $${idx++}`);
    vals.push(stamp);

    vals.push(id); // for WHERE clause
    const sql = `UPDATE "${name}" SET ${setClauses.join(', ')} WHERE "${pk}" = $${idx} RETURNING *`;
    const res = await this.write(name, sql, vals);
    return coerceRow(res.rows[0], def);
  }

  async remove(name: TableName, id: number | string): Promise<void> {
    const def = SCHEMA[name] as TableDef;
    const pk = pkCol(def);

    const exists = await this.client.query(
      `SELECT 1 FROM "${name}" WHERE "${pk}" = $1 LIMIT 1`,
      [id],
    );
    if (exists.rows.length === 0) {
      throw new StoreError('NOT_FOUND', `${def.label} ${id} was not found`, { table: name, id });
    }

    // Check all tables that reference this table
    for (const other of TABLE_NAMES) {
      const otherDef = SCHEMA[other] as TableDef;
      for (const [field, fd] of Object.entries(otherDef.fields)) {
        if (fd.ref !== name) continue;
        const res = await this.client.query(
          `SELECT COUNT(*) FROM "${other}" WHERE "${field}" = $1`,
          [id],
        );
        const count = Number(res.rows[0].count);
        if (count > 0) {
          throw new StoreError(
            'REFERENCED',
            `${def.label} ${id} is still used by ${count} ${otherDef.label.toLowerCase()} record(s); remove or change those first`,
            { table: name, id, referencedBy: other, count },
          );
        }
      }
    }

    await this.write(name, `DELETE FROM "${name}" WHERE "${pk}" = $1`, [id]);
  }
}
