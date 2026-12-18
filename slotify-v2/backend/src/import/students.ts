import { norm } from './mapping.js';

export const STUDENT_FIELDS = ['roll_no', 'name', 'division'] as const;
export type StudentField = (typeof STUDENT_FIELDS)[number];
const SYNONYMS: Record<StudentField, string[]> = {
  roll_no: ['rollno', 'roll', 'rollnumber', 'usn', 'regno', 'registrationno', 'studentid'],
  name: ['name', 'studentname', 'fullname'],
  division: ['division', 'div', 'section', 'batch'],
};
export interface StudentMapping { columns: Record<string, string> }

export function suggestStudentMapping(headers: string[]) {
  const columns: Record<string, string> = {};
  const taken = new Set<StudentField>();
  headers.forEach((h, i) => {
    const key = norm(h);
    if (!key) return;
    for (const f of STUDENT_FIELDS) {
      if (taken.has(f)) continue;
      if (SYNONYMS[f].includes(key)) { columns[String(i)] = f; taken.add(f); return; }
    }
  });
  return {
    mapping: { columns } as StudentMapping,
    unrecognized: headers.filter((h, i) => h.trim() && !columns[String(i)]),
    missingRequired: (['roll_no', 'name'] as StudentField[]).filter(f => !taken.has(f)),
  };
}

export function validateStudentMapping(m: StudentMapping, headers: string[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [idx, f] of Object.entries(m.columns)) {
    if (Number(idx) < 0 || Number(idx) >= headers.length) problems.push(`Column ${idx} does not exist`);
    if (!(STUDENT_FIELDS as readonly string[]).includes(f)) problems.push(`Unknown field ${f}`);
    if (seen.has(f)) problems.push(`Two columns are matched to ${f}`);
    seen.add(f);
  }
  for (const f of ['roll_no', 'name']) if (!seen.has(f)) problems.push(`Required field ${f} is not matched to a column`);
  return problems;
}

export interface StudentValues { roll_no: string; name: string; section_id: number | null; division: string | null }
export interface StudentPreview {
  new: Array<{ row: number; roll_no: string; values: StudentValues }>;
  changed: Array<{ row: number; roll_no: string; values: StudentValues; existing_id: number; existing_version: number; changes: Array<{ field: string; from: unknown; to: unknown }> }>;
  same: Array<{ row: number; roll_no: string; existing_id: number }>;
  problems: Array<{ row: number; roll_no: string | null; message: string }>;
  not_in_file: Array<{ id: number; roll_no: string }>;
  counts: { new: number; changed: number; same: number; problems: number };
}

export function buildStudentPreview(dataRows: string[][], mapping: StudentMapping, ctx: {
  profiles: Array<{ id: number; version: number; roll_no: string; name: string; section_id: number | null }>;
  divisions: Map<string, number>;
}): StudentPreview {
  const colOf = (f: StudentField) => Object.entries(mapping.columns).find(([, x]) => x === f)?.[0];
  const get = (r: string[], f: StudentField) => { const c = colOf(f); return c == null ? '' : (r[Number(c)] ?? '').trim(); };
  const out: StudentPreview = { new: [], changed: [], same: [], problems: [], not_in_file: [], counts: { new: 0, changed: 0, same: 0, problems: 0 } };
  const seen = new Map<string, number>();
  const matched = new Set<number>();
  dataRows.forEach((r, i) => {
    const row = i + 2;
    const roll = get(r, 'roll_no').toUpperCase();
    const name = get(r, 'name');
    if (!roll) { out.problems.push({ row, roll_no: null, message: 'Roll number is empty' }); return; }
    if (!name) { out.problems.push({ row, roll_no: roll, message: 'Name is empty' }); return; }
    if (seen.has(roll)) { out.problems.push({ row, roll_no: roll, message: `Roll number ${roll} is listed twice (also on row ${seen.get(roll)})` }); return; }
    seen.set(roll, row);
    const divText = get(r, 'division').toUpperCase();
    let section_id: number | null = null;
    if (divText) {
      section_id = ctx.divisions.get(divText) ?? null;
      if (section_id == null) { out.problems.push({ row, roll_no: roll, message: `Division "${divText}" does not exist in this semester and term` }); return; }
    }
    const values: StudentValues = { roll_no: roll, name, section_id, division: divText || null };
    const existing = ctx.profiles.find(p => p.roll_no === roll);
    if (!existing) { out.new.push({ row, roll_no: roll, values }); return; }
    matched.add(existing.id);
    const changes: Array<{ field: string; from: unknown; to: unknown }> = [];
    if (existing.name !== name) changes.push({ field: 'name', from: existing.name, to: name });
    if ((existing.section_id ?? null) !== section_id) changes.push({ field: 'section_id', from: existing.section_id ?? null, to: section_id });
    if (changes.length === 0) out.same.push({ row, roll_no: roll, existing_id: existing.id });
    else out.changed.push({ row, roll_no: roll, values, existing_id: existing.id, existing_version: existing.version, changes });
  });
  out.not_in_file = ctx.profiles.filter(p => !matched.has(p.id)).map(p => ({ id: p.id, roll_no: p.roll_no }));
  out.counts = { new: out.new.length, changed: out.changed.length, same: out.same.length, problems: out.problems.length };
  return out;
}
