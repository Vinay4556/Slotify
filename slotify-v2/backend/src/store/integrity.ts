import { SCHEMA, TABLE_NAMES, TableDef, TableName } from './schema.js';
import type { Row, Store } from './types.js';
import { validateRecord } from './validate.js';

export interface IntegrityProblem { table: string; id: string | number | null; message: string }

/** Full check of every table: field rules, unique keys and references. Used after restore and in tests. */
export async function checkIntegrity(store: Store): Promise<IntegrityProblem[]> {
  const problems: IntegrityProblem[] = [];
  const all = new Map<TableName, Row[]>();
  for (const name of TABLE_NAMES) all.set(name, await store.list(name));
  const idsOf = (name: TableName) => new Set(all.get(name)!.map(r => String(r.id)));

  for (const name of TABLE_NAMES) {
    const def = SCHEMA[name] as TableDef;
    const seenUnique = new Map<string, Set<string>>();
    for (const row of all.get(name)!) {
      const { version: _v, created_at: _c, updated_at: _u, id: _i, ...data } = row;
      for (const p of validateRecord(def, data)) problems.push({ table: name, id: row.id, message: p.message });
      for (const [field, fd] of Object.entries(def.fields)) {
        const value = row[field];
        if (fd.ref && value !== null && value !== undefined && !idsOf(fd.ref as TableName).has(String(value))) {
          problems.push({ table: name, id: row.id, message: `${field} = ${value} refers to a missing ${fd.ref} record` });
        }
        if (fd.unique && value !== null && value !== undefined) {
          const set = seenUnique.get(field) ?? new Set<string>();
          if (set.has(String(value))) problems.push({ table: name, id: row.id, message: `duplicate ${field} "${value}"` });
          set.add(String(value));
          seenUnique.set(field, set);
        }
      }
    }
  }
  return problems;
}
