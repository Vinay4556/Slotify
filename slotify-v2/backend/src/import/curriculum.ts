/**
 * Curriculum sheet: column matching, and the preview (new, same, changed, problems).
 * Pure: the database is read through `lookup`. Printed L-T-P text is kept as text; it is never
 * turned into hours (Phase 05B, fix 3).
 */
import { norm } from './mapping.js';

/** Column index -> curriculum field. Its own type, so room fields and curriculum fields cannot be mixed. */
export interface CurriculumMapping { columns: Record<string, string> }

export const CURRICULUM_FIELDS = [
  'serial_no', 'course_code', 'course_name', 'category', 'printed_structure', 'credits', 'elective_group',
] as const;
export type CurriculumField = (typeof CURRICULUM_FIELDS)[number];
export const REQUIRED_CURRICULUM_FIELDS: CurriculumField[] = ['course_code', 'course_name'];

const SYNONYMS: Record<CurriculumField, string[]> = {
  serial_no: ['serial', 'sno', 'srno', 'slno', 'no', 'sl'],
  course_code: ['coursecode', 'code', 'subjectcode', 'subcode'],
  course_name: ['coursename', 'course', 'subjectname', 'subject', 'title', 'name'],
  category: ['category', 'cat', 'type', 'kind'],
  printed_structure: ['printedstructure', 'ltp', 'lpt', 'ltpstructure', 'structure'],
  credits: ['credits', 'credit', 'c'],
  elective_group: ['electivegroup', 'group', 'elective'],
};

export function suggestCurriculumMapping(headers: string[]): { mapping: CurriculumMapping; unrecognized: string[]; missingRequired: CurriculumField[] } {
  const columns: Record<string, string> = {};
  const taken = new Set<CurriculumField>();
  headers.forEach((h, i) => {
    const key = norm(h);
    if (!key) return;
    for (const field of CURRICULUM_FIELDS) {
      if (taken.has(field)) continue;
      if (SYNONYMS[field].includes(key)) { columns[String(i)] = field; taken.add(field); return; }
    }
  });
  return {
    mapping: { columns },
    unrecognized: headers.filter((h, i) => h.trim() && !columns[String(i)]),
    missingRequired: REQUIRED_CURRICULUM_FIELDS.filter(f => !taken.has(f)),
  };
}

export function validateCurriculumMapping(mapping: CurriculumMapping, headers: string[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [idx, field] of Object.entries(mapping.columns)) {
    if (Number(idx) < 0 || Number(idx) >= headers.length) problems.push(`Column ${idx} does not exist`);
    if (!(CURRICULUM_FIELDS as readonly string[]).includes(field)) problems.push(`Unknown field ${field}`);
    if (seen.has(field)) problems.push(`Two columns are matched to ${field}`);
    seen.add(field);
  }
  for (const f of REQUIRED_CURRICULUM_FIELDS) if (!seen.has(f)) problems.push(`Required field ${f} is not matched to a column`);
  return problems;
}

export interface CurriculumLineValues {
  course_code: string; course_name: string; category: string | null; credits: number | null;
  serial_no: number | null; printed_structure: string | null; elective_group: string | null;
}

export interface CurriculumLookup {
  lines: Array<{ id: number; version: number; course_code: string; course_name: string; category: string | null; credits: number | null;
    serial_no: number | null; printed_structure: string | null; elective_group: string | null }>;
  subjectCodes: Set<string>;
}

export interface CurriculumPreview {
  new: Array<{ row: number; code: string; values: CurriculumLineValues; subject_exists: boolean }>;
  changed: Array<{ row: number; code: string; values: CurriculumLineValues; existing_id: number; existing_version: number;
    changes: Array<{ field: string; from: unknown; to: unknown }> }>;
  same: Array<{ row: number; code: string; existing_id: number }>;
  problems: Array<{ row: number; code: string | null; message: string }>;
  not_in_file: Array<{ id: number; course_code: string }>;
  counts: { new: number; changed: number; same: number; problems: number };
}

const FIELDS: Array<keyof CurriculumLineValues> = ['course_name', 'category', 'credits', 'serial_no', 'printed_structure', 'elective_group'];

export function buildCurriculumPreview(headers: string[], dataRows: string[][], mapping: CurriculumMapping, lookup: CurriculumLookup): CurriculumPreview {
  const colOf = (field: CurriculumField) => Object.entries(mapping.columns).find(([, f]) => f === field)?.[0];
  const get = (r: string[], field: CurriculumField): string => {
    const c = colOf(field);
    return c == null ? '' : (r[Number(c)] ?? '').trim();
  };
  const out: CurriculumPreview = { new: [], changed: [], same: [], problems: [], not_in_file: [], counts: { new: 0, changed: 0, same: 0, problems: 0 } };
  const seen = new Map<string, number>();
  const inFile = new Set<string>();
  void headers;

  dataRows.forEach((r, i) => {
    const row = i + 2;
    const code = get(r, 'course_code').toUpperCase();
    const name = get(r, 'course_name');
    if (!code) { out.problems.push({ row, code: null, message: 'Course code is empty' }); return; }
    if (!name) { out.problems.push({ row, code, message: 'Course name is empty' }); return; }
    if (seen.has(code)) { out.problems.push({ row, code, message: `Course ${code} is listed twice (also on row ${seen.get(code)})` }); return; }
    seen.set(code, row);
    inFile.add(code);

    const creditsText = get(r, 'credits');
    const credits = creditsText === '' ? null : Number(creditsText);
    if (credits !== null && (!Number.isFinite(credits) || credits < 0 || credits > 99.9)) {
      out.problems.push({ row, code, message: `Credits "${creditsText}" is not a number between 0 and 99.9` }); return;
    }
    const serialText = get(r, 'serial_no');
    const serial = serialText === '' ? null : Number(serialText);
    if (serial !== null && !Number.isInteger(serial)) { out.problems.push({ row, code, message: `Serial "${serialText}" is not a whole number` }); return; }

    const values: CurriculumLineValues = {
      course_code: code, course_name: name,
      category: get(r, 'category') || null,
      credits, serial_no: serial,
      printed_structure: get(r, 'printed_structure') || null,
      elective_group: get(r, 'elective_group').toUpperCase() || null,
    };
    const existing = lookup.lines.find(l => l.course_code === code);
    if (!existing) {
      out.new.push({ row, code, values, subject_exists: lookup.subjectCodes.has(code) });
      return;
    }
    const changes: Array<{ field: string; from: unknown; to: unknown }> = [];
    for (const f of FIELDS) {
      const a = JSON.stringify((existing as unknown as Record<string, unknown>)[f] ?? null);
      const b = JSON.stringify(values[f] ?? null);
      if (a !== b) changes.push({ field: f, from: (existing as unknown as Record<string, unknown>)[f] ?? null, to: values[f] ?? null });
    }
    if (changes.length === 0) out.same.push({ row, code, existing_id: existing.id });
    else out.changed.push({ row, code, values, existing_id: existing.id, existing_version: existing.version, changes });
  });

  out.not_in_file = lookup.lines.filter(l => !inFile.has(l.course_code)).map(l => ({ id: l.id, course_code: l.course_code }));
  out.counts = { new: out.new.length, changed: out.changed.length, same: out.same.length, problems: out.problems.length };
  return out;
}
