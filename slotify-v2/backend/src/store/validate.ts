import type { FieldDef, TableDef } from './schema.js';

export interface FieldProblem { field: string; message: string }

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}(:\d{2})?$/;

function checkValue(name: string, def: FieldDef, value: unknown): string | null {
  if (value === null || value === undefined) {
    return def.nullable || !def.required ? null : `${name} is required`;
  }
  switch (def.type) {
    case 'string':
      if (typeof value !== 'string') return `${name} must be text`;
      if (def.required && value.trim() === '') return `${name} cannot be blank`;
      if (def.max && value.length > def.max) return `${name} is longer than ${def.max} characters`;
      return null;
    case 'int':
      return Number.isInteger(value) && (value as number) >= 0 ? null : `${name} must be a whole number`;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? null : `${name} must be a number`;
    case 'bool':
      return typeof value === 'boolean' ? null : `${name} must be true or false`;
    case 'date':
      if (typeof value !== 'string' || !DATE.test(value) || Number.isNaN(Date.parse(value))) {
        return `${name} must be a date in YYYY-MM-DD form`;
      }
      return null;
    case 'time':
      return typeof value === 'string' && TIME.test(value) ? null : `${name} must be a time in HH:MM form`;
    case 'enum':
      return def.values?.includes(value as string) ? null : `${name} must be one of: ${def.values?.join(', ')}`;
    case 'json':
      return null;
  }
}

/** Checks one record against its table declaration. Returns every problem, not just the first. */
export function validateRecord(table: TableDef, record: Record<string, unknown>, opts: { partial?: boolean } = {}): FieldProblem[] {
  const problems: FieldProblem[] = [];
  for (const key of Object.keys(record)) {
    if (!(key in table.fields) && key !== table.pk) {
      problems.push({ field: key, message: `${key} is not a field of ${table.label}` });
    }
  }
  for (const [name, def] of Object.entries(table.fields)) {
    if (opts.partial && !(name in record)) continue;
    const msg = checkValue(name, def, record[name]);
    if (msg) problems.push({ field: name, message: msg });
  }
  if (table.dated && !opts.partial) {
    const from = record.effective_from as string | null | undefined;
    const to = record.effective_to as string | null | undefined;
    if (from && to && to < from) problems.push({ field: 'effective_to', message: 'end date cannot be before start date' });
  }
  return problems;
}
