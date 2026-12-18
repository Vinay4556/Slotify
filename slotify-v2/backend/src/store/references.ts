import type { Store, StoreTx } from './types.js';
import { SCHEMA, TABLE_NAMES, TableName } from './schema.js';

export async function referenceLabels(store: Store | StoreTx, tableName: TableName, id: number | string): Promise<string[]> {
  const labels: string[] = [];
  for (const otherName of TABLE_NAMES) {
    const other = SCHEMA[otherName];
    const fields = Object.entries(other.fields).filter(([, field]) => field.ref === tableName).map(([field]) => field);
    if (!fields.length) continue;
    const rows = await store.list(otherName);
    const count = rows.filter(row => fields.some(field => String(row[field]) === String(id))).length;
    if (count) labels.push(`${other.label}${count === 1 ? '' : ` (${count})`}`);
  }
  return labels;
}
