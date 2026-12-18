/**
 * Subject catalogue sheet: column matching and preview. The catalogue holds the default values of a subject.
 * Changing a catalogue entry never changes any year's curriculum line (each line keeps its own copy).
 */
import { norm } from './mapping.js';

export const SUBJECT_FIELDS = ['course_code', 'course_name', 'short_name', 'category', 'credits'] as const;
export type SubjectField = (typeof SUBJECT_FIELDS)[number];
const SYNONYMS: Record<SubjectField, string[]> = {
  course_code: ['coursecode', 'code', 'subjectcode'],
  course_name: ['coursename', 'name', 'subjectname', 'course', 'title'],
  short_name: ['shortname', 'short', 'abbreviation', 'abbr'],
  category: ['category', 'cat', 'type'],
  credits: ['credits', 'credit', 'c'],
};

export function suggestSubjectMapping(headers: string[]) {
  const columns: Record<string, string> = {};
  const taken = new Set<SubjectField>();
  headers.forEach((h, i) => {
    const key = norm(h);
    if (!key) return;
    for (const f of SUBJECT_FIELDS) {
      if (taken.has(f)) continue;
      if (SYNONYMS[f].includes(key)) { columns[String(i)] = f; taken.add(f); return; }
    }
  });
  return {
    mapping: { columns },
    unrecognized: headers.filter((h, i) => h.trim() && !columns[String(i)]),
    missingRequired: (['course_code', 'course_name'] as SubjectField[]).filter(f => !taken.has(f)),
  };
}

export function validateSubjectMapping(m: { columns: Record<string, string> }, headers: string[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [idx, f] of Object.entries(m.columns)) {
    if (Number(idx) < 0 || Number(idx) >= headers.length) problems.push(`Column ${idx} does not exist`);
    if (!(SUBJECT_FIELDS as readonly string[]).includes(f)) problems.push(`Unknown field ${f}`);
    if (seen.has(f)) problems.push(`Two columns are matched to ${f}`);
    seen.add(f);
  }
  for (const f of ['course_code', 'course_name']) if (!seen.has(f)) problems.push(`Required field ${f} is not matched to a column`);
  return problems;
}

export interface SubjectValues { course_code: string; course_name: string; short_name: string | null; category: string | null; credits: number | null }
export interface SubjectPreview {
  new: Array<{ row: number; code: string; values: SubjectValues }>;
  changed: Array<{ row: number; code: string; values: SubjectValues; existing_id: number; existing_version: number; changes: Array<{ field: string; from: unknown; to: unknown }> }>;
  same: Array<{ row: number; code: string; existing_id: number }>;
  problems: Array<{ row: number; code: string | null; message: string }>;
  not_in_file: Array<{ id: number; code: string }>;
  counts: { new: number; changed: number; same: number; problems: number };
}

export function buildSubjectPreview(dataRows: string[][], mapping: { columns: Record<string, string> },
  lookup: Array<{ id: number; version: number; course_code: string; course_name: string; short_name: string | null; category: string | null; credits: number | null }>): SubjectPreview {
  const colOf = (f: SubjectField) => Object.entries(mapping.columns).find(([, x]) => x === f)?.[0];
  const get = (r: string[], f: SubjectField) => { const c = colOf(f); return c == null ? '' : (r[Number(c)] ?? '').trim(); };
  const out: SubjectPreview = { new: [], changed: [], same: [], problems: [], not_in_file: [], counts: { new: 0, changed: 0, same: 0, problems: 0 } };
  const seen = new Map<string, number>();
  const matched = new Set<number>();
  dataRows.forEach((r, i) => {
    const row = i + 2;
    const code = get(r, 'course_code').toUpperCase();
    const name = get(r, 'course_name');
    if (!code) { out.problems.push({ row, code: null, message: 'Course code is empty' }); return; }
    if (!name) { out.problems.push({ row, code, message: 'Course name is empty' }); return; }
    if (seen.has(code)) { out.problems.push({ row, code, message: `Course ${code} is listed twice (also on row ${seen.get(code)})` }); return; }
    seen.set(code, row);
    const creditsText = get(r, 'credits');
    const credits = creditsText === '' ? null : Number(creditsText);
    if (credits !== null && (!Number.isFinite(credits) || credits < 0 || credits > 99.9)) {
      out.problems.push({ row, code, message: `Credits "${creditsText}" is not a number between 0 and 99.9` }); return;
    }
    const values: SubjectValues = { course_code: code, course_name: name, short_name: get(r, 'short_name') || null,
      category: get(r, 'category') || null, credits };
    const existing = lookup.find(x => x.course_code === code);
    if (!existing) { out.new.push({ row, code, values }); return; }
    matched.add(existing.id);
    const changes: Array<{ field: string; from: unknown; to: unknown }> = [];
    for (const f of ['course_name', 'short_name', 'category', 'credits'] as const) {
      const a = JSON.stringify((existing as unknown as Record<string, unknown>)[f] ?? null);
      const b = JSON.stringify(values[f] ?? null);
      if (a !== b) changes.push({ field: f, from: (existing as unknown as Record<string, unknown>)[f] ?? null, to: values[f] ?? null });
    }
    if (changes.length === 0) out.same.push({ row, code, existing_id: existing.id });
    else out.changed.push({ row, code, values, existing_id: existing.id, existing_version: existing.version, changes });
  });
  out.not_in_file = lookup.filter(x => !matched.has(x.id)).map(x => ({ id: x.id, code: x.course_code }));
  out.counts = { new: out.new.length, changed: out.changed.length, same: out.same.length, problems: out.problems.length };
  return out;
}
