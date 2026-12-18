/**
 * Virtual database: one JSON file per table in a data folder.
 *
 *  - Writes are atomic: new contents go to temp files first; files are then renamed into place.
 *    If anything fails before the renames, the data is unchanged. If a rename fails midway,
 *    already-renamed files are restored from memory.
 *  - All writes run through transaction(); writes are serialised by one lock, so two requests
 *    cannot interleave on the same files.
 *  - Integrity is checked on every write: required fields, types, unique keys, references
 *    to existing records, and no deletion of a record that is still referenced.
 *  - Each record has a version number; updates may pass the version they read, and are
 *    rejected if someone else changed the record in the meantime.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { SCHEMA, STORE_FORMAT_VERSION, TABLE_NAMES, TableName, TableDef } from './schema.js';
import { validateRecord } from './validate.js';
import { StoreError } from './errors.js';
import { assertSupportedFormat } from './upgrade.js';
import type { Row, Store, StoreTx } from './types.js';

export type { Row, Store, StoreTx } from './types.js';

interface TableFile {
  format: number;
  table: string;
  seq: number;
  rows: Record<string, Row>;
}

const now = () => new Date().toISOString();

export class JsonStore implements Store {
  private writeQueue: Promise<unknown> = Promise.resolve();

  /**
   * `beforeRename` is a fault-injection point used by tests: it runs before each file is put in
   * place during a commit. Throwing from it simulates a disk failure at that moment.
   */
  constructor(
    public readonly dataDir: string,
    private readonly options: { beforeRename?: (file: string) => void | Promise<void> } = {},
  ) {}

  /** Creates any missing table file (empty). Never overwrites existing data. */
  async ensureTables(): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });
    for (const name of TABLE_NAMES) {
      const file = this.fileOf(name);
      try {
        await fs.access(file);
      } catch {
        await this.writeAtomic(file, this.emptyFile(name));
      }
    }
  }

  private fileOf(name: string): string {
    return path.join(this.dataDir, `${name}.json`);
  }

  private emptyFile(name: string): TableFile {
    return { format: STORE_FORMAT_VERSION, table: name, seq: 0, rows: {} };
  }

  private async readFile(name: TableName): Promise<TableFile> {
    const file = this.fileOf(name);
    let text: string;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (e: any) {
      if (e.code === 'ENOENT') return this.emptyFile(name);
      throw e;
    }
    let parsed: TableFile;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new StoreError('CORRUPT_FILE', `${name}.json is not valid JSON`, { file });
    }
    assertSupportedFormat(parsed.format, name);
    if (parsed.table !== name || typeof parsed.rows !== 'object') {
      throw new StoreError('CORRUPT_FILE', `${name}.json has an unexpected structure`, { file });
    }
    return parsed;
  }

  private async writeAtomic(file: string, data: unknown): Promise<void> {
    const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
    const handle = await fs.open(tmp, 'w');
    try {
      await handle.writeFile(JSON.stringify(data, null, 2) + '\n', 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await fs.rename(tmp, file);
    } catch (e) {
      await fs.rm(tmp, { force: true });
      throw e;
    }
  }

  /** Read-only snapshot of one table. */
  async list(name: TableName): Promise<Row[]> {
    return Object.values((await this.readFile(name)).rows);
  }

  async get(name: TableName, id: number | string): Promise<Row | null> {
    return (await this.readFile(name)).rows[String(id)] ?? null;
  }

  /** Runs `fn` atomically. If `fn` throws, nothing is written. */
  transaction<T>(fn: (tx: Tx) => Promise<T> | T): Promise<T> {
    const run = this.writeQueue.then(() => this.runTransaction(fn));
    this.writeQueue = run.catch(() => undefined);
    return run;
  }

  private async runTransaction<T>(fn: (tx: Tx) => Promise<T> | T): Promise<T> {
    const tx = new Tx(this);
    const result = await fn(tx);
    await tx.commit();
    return result;
  }

  /** @internal used by Tx */
  async loadForTx(name: TableName): Promise<TableFile> {
    return this.readFile(name);
  }

  /** @internal used by Tx: writes changed tables atomically, restoring on partial failure. */
  async commitFiles(changed: Map<TableName, TableFile>, originals: Map<TableName, TableFile>): Promise<void> {
    const temps: Array<{ tmp: string; file: string }> = [];
    try {
      for (const [name, data] of changed) {
        const file = this.fileOf(name);
        const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
        const h = await fs.open(tmp, 'w');
        try {
          await h.writeFile(JSON.stringify(data, null, 2) + '\n', 'utf8');
          await h.sync();
        } finally {
          await h.close();
        }
        temps.push({ tmp, file });
      }
    } catch (e) {
      await Promise.all(temps.map(t => fs.rm(t.tmp, { force: true })));
      throw new StoreError('COMMIT_FAILED', 'Could not prepare the update; no data was changed.', { cause: String(e) });
    }
    const renamed: string[] = [];
    try {
      for (const t of temps) {
        await this.options.beforeRename?.(t.file);
        await fs.rename(t.tmp, t.file);
        renamed.push(t.file);
      }
    } catch (e) {
      // Restore files already replaced in this commit.
      for (const name of changed.keys()) {
        const file = this.fileOf(name);
        if (renamed.includes(file) && originals.has(name)) {
          await this.writeAtomic(file, originals.get(name)!);
        }
      }
      await Promise.all(temps.map(t => fs.rm(t.tmp, { force: true })));
      throw new StoreError('COMMIT_FAILED', 'The update could not be completed; earlier changes were rolled back.', { cause: String(e) });
    }
  }
}

/** A unit of work. Holds working copies of the tables it touches. */
export class Tx implements StoreTx {
  private files = new Map<TableName, TableFile>();
  private originals = new Map<TableName, TableFile>();
  private touched = new Set<TableName>();
  private closed = false;

  constructor(private store: JsonStore) {}

  private async table(name: TableName): Promise<TableFile> {
    if (this.closed) throw new Error('transaction already closed');
    if (!this.files.has(name)) {
      const loaded = await this.store.loadForTx(name);
      this.files.set(name, structuredClone(loaded));
      this.originals.set(name, loaded);
    }
    return this.files.get(name)!;
  }

  async list(name: TableName): Promise<Row[]> {
    return Object.values((await this.table(name)).rows);
  }

  async get(name: TableName, id: number | string): Promise<Row | null> {
    return (await this.table(name)).rows[String(id)] ?? null;
  }

  private async assertReferences(name: TableName, record: Record<string, unknown>): Promise<void> {
    const def = SCHEMA[name] as TableDef;
    for (const [field, fd] of Object.entries(def.fields)) {
      const value = record[field];
      if (!fd.ref || value === null || value === undefined) continue;
      const target = await this.get(fd.ref as TableName, value as number);
      if (!target) {
        throw new StoreError('REFERENCE', `${def.label} refers to a ${fd.ref} record that does not exist (${field} = ${value})`,
          { table: name, field, value, target: fd.ref });
      }
    }
  }

  private async assertUnique(name: TableName, record: Record<string, unknown>, selfId?: string): Promise<void> {
    const def = SCHEMA[name] as TableDef;
    for (const [field, fd] of Object.entries(def.fields)) {
      if (!fd.unique || record[field] === null || record[field] === undefined) continue;
      const clash = (await this.list(name)).find(r => String(r.id) !== selfId && r[field] === record[field]);
      if (clash) {
        throw new StoreError('UNIQUE', `${def.label} with ${field} "${record[field]}" already exists`,
          { table: name, field, existingId: clash.id });
      }
    }
  }

  async insert(name: TableName, input: Record<string, unknown>): Promise<Row> {
    const def = SCHEMA[name] as TableDef;
    const record: Record<string, unknown> = { ...input };
    for (const [field, fd] of Object.entries(def.fields)) {
      if (record[field] === undefined && fd.default !== undefined) record[field] = fd.default;
      if (record[field] === undefined && !fd.required) record[field] = null;
    }
    const table = await this.table(name);
    if (def.idType === 'key') {
      if (typeof record[def.pk] !== 'string' && typeof record[def.pk] !== 'number') {
        throw new StoreError('VALIDATION', `${def.label} needs a ${def.pk}`);
      }
    }
    const problems = validateRecord(def, record);
    if (problems.length) throw new StoreError('VALIDATION', problems.map(p => p.message).join('; '), { problems });
    await this.assertReferences(name, record);
    await this.assertUnique(name, record);

    let id: number | string;
    if (def.idType === 'auto') {
      table.seq += 1;
      id = table.seq;
    } else {
      id = record[def.pk] as string | number;
      if (table.rows[String(id)]) throw new StoreError('UNIQUE', `${def.label} ${id} already exists`);
    }
    const stamp = now();
    const row: Row = { ...record, id, version: 1, created_at: stamp, updated_at: stamp } as Row;
    table.rows[String(id)] = row;
    this.touched.add(name);
    return row;
  }

  /**
   * Updates a record. If `expectedVersion` is given and differs from the stored version,
   * the update is refused (someone else changed the record since it was read).
   */
  async update(name: TableName, id: number | string, patch: Record<string, unknown>, expectedVersion?: number): Promise<Row> {
    const def = SCHEMA[name] as TableDef;
    const table = await this.table(name);
    const current = table.rows[String(id)];
    if (!current) throw new StoreError('NOT_FOUND', `${def.label} ${id} was not found`, { table: name, id });
    if (expectedVersion !== undefined && expectedVersion !== current.version) {
      throw new StoreError('VERSION_CONFLICT', `${def.label} ${id} was changed by someone else; reload and try again`,
        { table: name, id, expected: expectedVersion, actual: current.version });
    }
    const forbidden = Object.keys(patch).filter(k => k === def.pk || k === 'version' || k === 'created_at');
    if (forbidden.length) throw new StoreError('VALIDATION', `these fields cannot be changed: ${forbidden.join(', ')}`);
    const merged = { ...current, ...patch };
    const { version: _v, created_at: _c, updated_at: _u, id: _i, ...data } = merged;
    const problems = validateRecord(def, data);
    if (problems.length) throw new StoreError('VALIDATION', problems.map(p => p.message).join('; '), { problems });
    await this.assertReferences(name, data);
    await this.assertUnique(name, data, String(id));
    const row: Row = { ...merged, version: current.version + 1, updated_at: now() } as Row;
    table.rows[String(id)] = row;
    this.touched.add(name);
    return row;
  }

  /** Deletes a record. Refused while any other record still refers to it. */
  async remove(name: TableName, id: number | string): Promise<void> {
    const def = SCHEMA[name] as TableDef;
    const table = await this.table(name);
    if (!table.rows[String(id)]) throw new StoreError('NOT_FOUND', `${def.label} ${id} was not found`, { table: name, id });
    for (const other of TABLE_NAMES) {
      const otherDef = SCHEMA[other] as TableDef;
      for (const [field, fd] of Object.entries(otherDef.fields)) {
        if (fd.ref !== name) continue;
        const users = (await this.list(other)).filter(r => r[field] === id);
        if (users.length) {
          throw new StoreError('REFERENCED', `${def.label} ${id} is still used by ${users.length} ${otherDef.label.toLowerCase()} record(s); remove or change those first`,
            { table: name, id, referencedBy: other, count: users.length });
        }
      }
    }
    delete table.rows[String(id)];
    this.touched.add(name);
  }

  /** @internal */
  changedTables(): Map<TableName, TableFile> {
    const out = new Map<TableName, TableFile>();
    for (const name of this.touched) out.set(name, this.files.get(name)!);
    return out;
  }

  /** @internal */
  async commit(): Promise<void> {
    this.closed = true;
    if (this.touched.size === 0) return;
    await this.store['commitFiles'](this.changedTables(), this.originals);
  }
}
