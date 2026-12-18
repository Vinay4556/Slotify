/**
 * The store contract. Both backends — the JSON-file store and the PostgreSQL store — implement
 * these interfaces, and every service and route is typed against them, so drift between the
 * two implementations fails compilation instead of surfacing at runtime in one deployment only.
 */
import type { TableName } from './schema.js';

export type Row = Record<string, any> & { id: number | string; version: number };

export interface Store {
  ensureTables(): Promise<void>;
  list(name: TableName): Promise<Row[]>;
  get(name: TableName, id: number | string): Promise<Row | null>;
  transaction<T>(fn: (tx: StoreTx) => Promise<T> | T): Promise<T>;
  /** Ends held resources (database pools). File-backed stores have nothing to close. */
  close?(): Promise<void>;
}

export interface StoreTx {
  list(name: TableName): Promise<Row[]>;
  get(name: TableName, id: number | string): Promise<Row | null>;
  insert(name: TableName, input: Record<string, unknown>): Promise<Row>;
  update(name: TableName, id: number | string, patch: Record<string, unknown>, expectedVersion?: number): Promise<Row>;
  remove(name: TableName, id: number | string): Promise<void>;
}
