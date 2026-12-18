/**
 * Elective choices from a Google Form response sheet. Pure allocation rules (Amendment 23 and 23c):
 *  - responses are taken in time order (timestamp, then row); the first valid response takes a seat;
 *  - an option with no seats left is not assigned; the student is told to choose an open option (no waiting list);
 *  - a second response from the same student for the same slot is a duplicate and is not used;
 *  - only students of this semester and only options of this slot count.
 */
export interface ChoiceResponse { row: number; submitted_at: string; roll_no: string; option_code: string; elective_group: string | null }
export interface OptionFact { id: number; code: string; group: string; seats: number | null; subject_code: string }
export interface StudentFact { id: number; roll_no: string }
export interface Existing { student_id: number; elective_group: string; option_id: number }

export interface ChoicePreview {
  assigned: Array<{ row: number; roll_no: string; option_code: string; group: string; student_id: number; option_id: number; submitted_at: string }>;
  full: Array<{ row: number; roll_no: string; option_code: string; message: string }>;
  duplicate: Array<{ row: number; roll_no: string; message: string }>;
  problems: Array<{ row: number; roll_no: string | null; message: string }>;
  seats_left: Array<{ option_code: string; group: string; seats: number | null; taken: number; left: number | null }>;
  counts: { assigned: number; full: number; duplicate: number; problems: number };
}

export function allocateChoices(responses: ChoiceResponse[], options: OptionFact[], students: StudentFact[], existing: Existing[]): ChoicePreview {
  const out: ChoicePreview = { assigned: [], full: [], duplicate: [], problems: [], seats_left: [], counts: { assigned: 0, full: 0, duplicate: 0, problems: 0 } };
  const ordered = [...responses].sort((a, b) => (a.submitted_at < b.submitted_at ? -1 : a.submitted_at > b.submitted_at ? 1 : a.row - b.row));
  const taken = new Map<number, number>();
  for (const e of existing) taken.set(e.option_id, (taken.get(e.option_id) ?? 0) + 1);
  const chosenSlot = new Set(existing.map(e => `${e.student_id}:${e.elective_group}`));
  const byRoll = new Map(students.map(s => [s.roll_no.toUpperCase(), s]));

  for (const r of ordered) {
    const roll = r.roll_no.trim().toUpperCase();
    const student = byRoll.get(roll);
    if (!student) { out.problems.push({ row: r.row, roll_no: roll || null, message: `Roll number ${roll || '(blank)'} is not in this semester's student list` }); continue; }
    const code = r.option_code.trim().toUpperCase();
    const matches = options.filter(o => o.code.toUpperCase() === code && (!r.elective_group || o.group.toUpperCase() === r.elective_group.trim().toUpperCase()));
    if (matches.length === 0) { out.problems.push({ row: r.row, roll_no: roll, message: `Option ${code} is not offered in this semester's elective slots` }); continue; }
    if (matches.length > 1) { out.problems.push({ row: r.row, roll_no: roll, message: `Option ${code} is in more than one slot; the sheet must name the slot` }); continue; }
    const opt = matches[0];
    if (chosenSlot.has(`${student.id}:${opt.group}`)) { out.duplicate.push({ row: r.row, roll_no: roll, message: `${roll} already has a choice for slot ${opt.group}; this later response is not used` }); continue; }
    const used = taken.get(opt.id) ?? 0;
    if (opt.seats != null && used >= opt.seats) {
      out.full.push({ row: r.row, roll_no: roll, option_code: code, message: `${code} is full; ${roll} must choose an option that still has seats` });
      continue;
    }
    taken.set(opt.id, used + 1);
    chosenSlot.add(`${student.id}:${opt.group}`);
    out.assigned.push({ row: r.row, roll_no: roll, option_code: code, group: opt.group, student_id: student.id, option_id: opt.id, submitted_at: r.submitted_at });
  }
  out.seats_left = options.map(o => ({ option_code: o.code, group: o.group, seats: o.seats, taken: taken.get(o.id) ?? 0,
    left: o.seats == null ? null : o.seats - (taken.get(o.id) ?? 0) }));
  out.counts = { assigned: out.assigned.length, full: out.full.length, duplicate: out.duplicate.length, problems: out.problems.length };
  return out;
}
