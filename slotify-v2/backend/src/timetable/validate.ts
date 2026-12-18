/**
 * Timetable validation. Pure. The same hard rules the generator uses, checked on any set of
 * sessions (a saved version, or a version with a change applied). Returns violations and the quality counts.
 */
import { fitRoom, RoomFacts, AvailabilityFact, OutageFact } from '../rooms/fit.js';
import { externalRoomConflicts, ExternalBooking } from './crossDepartment.js';

export interface VSession {
  key: string; section_id: number; batch_id: number | null; subject_id: number; subject_code: string;
  component: string; faculty_id: number; room_id: number; day_name: string; start: string; end: string; strength: number | null;
  room_type_code?: string | null;
}
export interface VRoom { facts: RoomFacts; batch_capacity: number | null; windows: AvailabilityFact[]; outages: OutageFact[] }
export interface FacultySchedulingRule { faculty_id: number; guest_max_days: number | null; morning_until: string | null }
export interface VContext {
  slots: Array<{ start: string; end: string }>;
  slotsByDay?: Record<string, Array<{ start: string; end: string }>>;
  teachingDays: string[];
  dayEnd: (sectionId: number, day: string) => string;
  rooms: Map<number, VRoom>;
  facultyRules: Map<number, FacultySchedulingRule>;
  date: string | null;
  /** Dated home classrooms for divisions; classroom sessions may not use another room. */
  homeRoomBySection?: Record<number, number>;
  /** Shared-room times held by other departments' committed timetables in the same term. */
  externalRoomBookings?: ExternalBooking[];
  /** Department breaks per day; no session may overlap them. */
  blocked?: Record<string, Array<{ start: string; end: string; label: string }>>;
}
export interface Violation { rule: string; message: string; keys: string[] }
export interface VQuality { q1: number; q2: number; q3: number; q4: number }

const isLab = (c: string) => c === 'LAB' || c === 'PROJECT';

export function validate(sessions: VSession[], ctx: VContext): { violations: Violation[]; quality: VQuality } {
  const out: Violation[] = [];
  const add = (rule: string, message: string, keys: string[]) => out.push({ rule, message, keys });
  const covered = new Map<string, { from: number; to: number }>();

  for (const s of sessions) {
    const slots = ctx.slotsByDay?.[s.day_name] ?? ctx.slots;
    // H4: the session sits on the slot grid, inside the division's day end.
    const pos = new Map(slots.map((slot, index) => [slot.start, index]));
    const i = pos.get(s.start);
    let to = -1;
    if (i === undefined) add('H4', `${s.subject_code}: starts at ${s.start}, which is not a teaching slot`, [s.key]);
    else {
      let k = i;
      while (k < slots.length && slots[k].end !== s.end) { if (k + 1 < slots.length && slots[k + 1].start !== slots[k].end) break; k++; }
      if (k < slots.length && slots[k].end === s.end && k >= i) to = k;
      else add('H4', `${s.subject_code}: ${s.start}-${s.end} does not match whole teaching slots`, [s.key]);
    }
    if (s.end > ctx.dayEnd(s.section_id, s.day_name)) add('H4', s.day_name === 'SAT'
      ? `${s.subject_code}: runs past the Saturday cutoff (${ctx.dayEnd(s.section_id, s.day_name)})`
      : `${s.subject_code}: runs past the division's day end`, [s.key]);
    for (const b of ctx.blocked?.[s.day_name] ?? []) {
      if (s.start < b.end && b.start < s.end) add('H4', `${s.subject_code}: ${s.start}-${s.end} overlaps the ${b.label.toLowerCase()} (${b.start}-${b.end})`, [s.key]);
    }
    if (i !== undefined && to >= 0) covered.set(s.key, { from: i, to });

    const roomType = s.room_type_code ?? (['THEORY', 'TUTORIAL', 'PROJECT'].includes(s.component) ? 'CLASSROOM' : null);
    const homeRoomId = ctx.homeRoomBySection?.[s.section_id];
    if (roomType === 'CLASSROOM' && homeRoomId != null && s.room_id !== homeRoomId) {
      const homeRoom = ctx.rooms.get(homeRoomId);
      add('H_HOME_ROOM', `${s.subject_code}: division must use its home room ${homeRoom?.facts.room_code ?? homeRoomId}`, [s.key]);
    }

    // H5: the room is suitable for the session (capacity, type, practical approval, availability, outages).
    const room = ctx.rooms.get(s.room_id);
    if (!room) add('H5', `${s.subject_code}: room ${s.room_id} does not exist or is inactive`, [s.key]);
    else {
      const fit = fitRoom(room.facts, { day: s.day_name, start: s.start, end: s.end, date: ctx.date, strength: s.strength,
        practical: s.component === 'LAB', room_type_code: s.room_type_code ?? null, batches: null }, room.windows, room.outages);
      if (!fit.usable) add('H5', `${s.subject_code}: room ${room.facts.room_code} is not suitable (${fit.checks.filter(c => c.verdict !== 'OK').map(c => c.code).join(', ')})`, [s.key]);
    }

    const facultyRule = ctx.facultyRules.get(s.faculty_id);
    if (facultyRule?.morning_until && s.end > facultyRule.morning_until) {
      add('H7', `${s.subject_code}: runs past the guest morning window (${facultyRule.morning_until})`, [s.key]);
    }
  }

  // H1: no teacher in two places at once; H2: rooms within capacity; H3: no division or batch clashes.
  const byTeacher = new Map<string, string[]>();
  const byRoom = new Map<string, string[]>();
  const byDivision = new Map<string, Array<{ key: string; batch: number | null }>>();
  for (const s of sessions) {
    const c = covered.get(s.key);
    if (!c) continue;
    for (let k = c.from; k <= c.to; k++) {
      const slot = (ctx.slotsByDay?.[s.day_name] ?? ctx.slots)[k].start;
      const tk = `${s.faculty_id}|${s.day_name}|${slot}`;
      byTeacher.set(tk, [...(byTeacher.get(tk) ?? []), s.key]);
      const rk = `${s.room_id}|${s.day_name}|${slot}`;
      byRoom.set(rk, [...(byRoom.get(rk) ?? []), s.key]);
      const dk = `${s.section_id}|${s.day_name}|${slot}`;
      byDivision.set(dk, [...(byDivision.get(dk) ?? []), { key: s.key, batch: s.batch_id }]);
    }
  }
  for (const [k, keys] of byTeacher) {
    const uniq = [...new Set(keys)];
    if (uniq.length > 1) add('H1', `A teacher is in two places at ${k.split('|')[1]} ${k.split('|')[2]}`, uniq);
  }
  for (const [k, keys] of byRoom) {
    const uniq = [...new Set(keys)];
    const roomId = Number(k.split('|')[0]);
    const room = ctx.rooms.get(roomId);
    const first = sessions.find(s => s.key === uniq[0]);
    const cap = first && isLab(first.component) ? Math.max(1, room?.batch_capacity ?? 1) : 1;
    if (uniq.length > cap) add('H2', `Room ${room?.facts.room_code ?? roomId} is used by ${uniq.length} classes at ${k.split('|')[1]} ${k.split('|')[2]} (capacity ${cap})`, uniq);
  }
  // Seats: students in one room at the same moment may not exceed the room's capacity.
  for (const [k, keys] of byRoom) {
    const uniq = [...new Set(keys)];
    const room = ctx.rooms.get(Number(k.split('|')[0]));
    const cap = room?.facts.capacity;
    if (cap == null) continue;
    const seats = uniq.reduce((sum, key) => sum + (sessions.find(s => s.key === key)?.strength ?? 0), 0);
    if (seats > cap) add('H2', `Room ${room?.facts.room_code} seats ${seats} students at ${k.split('|')[1]} ${k.split('|')[2]} (capacity ${cap})`, uniq);
  }
  for (const [k, list] of byDivision) {
    const keys = [...new Set(list.map(x => x.key))];
    if (keys.length < 2) continue;
    const whole = list.filter(x => x.batch === null);
    const batchKeys = list.filter(x => x.batch !== null);
    const batchCount = new Map<number, number>();
    for (const b of batchKeys) batchCount.set(b.batch!, (batchCount.get(b.batch!) ?? 0) + 1);
    const sameBatchClash = [...batchCount.values()].some(n => n > 1);
    if (whole.length > 0 || sameBatchClash) add('H3', `A division or batch has two classes at ${k.split('|')[1]} ${k.split('|')[2]}`, keys);
  }

  // H2 across departments: shared rooms already held by another department's committed timetable.
  if (ctx.externalRoomBookings?.length) {
    for (const v of externalRoomConflicts(sessions.map(s => ({ key: s.key, room_id: s.room_id, day_name: s.day_name, start: s.start, end: s.end, subject_code: s.subject_code })),
      ctx.externalRoomBookings, id => ctx.rooms.get(id)?.facts.room_code ?? String(id))) out.push(v);
  }

  // H6: guest lecturers within their day limit.
  const daysByTeacher = new Map<number, Set<string>>();
  for (const s of sessions) daysByTeacher.set(s.faculty_id, new Set([...(daysByTeacher.get(s.faculty_id) ?? []), s.day_name]));
  for (const s of sessions) {
    const t = ctx.facultyRules.get(s.faculty_id);
    if (t?.guest_max_days != null && (daysByTeacher.get(s.faculty_id)?.size ?? 0) > t.guest_max_days) {
      add('H6', `${s.subject_code}: the teacher teaches on more days than their limit of ${t.guest_max_days}`, [s.key]);
    }
  }

  // Quality counts (soft rules; reported, not refused).
  const quality: VQuality = { q1: 0, q2: 0, q3: 0, q4: 0 };
  const bySecDay = new Map<string, VSession[]>();
  for (const s of sessions) bySecDay.set(`${s.section_id}|${s.day_name}`, [...(bySecDay.get(`${s.section_id}|${s.day_name}`) ?? []), s]);
  const perSection = new Map<number, number>();
  for (const s of sessions) perSection.set(s.section_id, (perSection.get(s.section_id) ?? 0) + 1);
  for (const [k, list] of bySecDay) {
    const [secText, day] = k.split('|');
    const sec = Number(secText);
    const slotPos = new Map((ctx.slotsByDay?.[day] ?? ctx.slots).map((s, i) => [s.start, i]));
    const subj = new Map<number, number>();
    for (const s of list) if (!isLab(s.component)) subj.set(s.subject_id, (subj.get(s.subject_id) ?? 0) + 1);
    for (const n of subj.values()) if (n > 1) quality.q1 += n - 1;
    // Q2: runs of more than two of the same subject, in slot order.
    const pos = list.map(s => ({ subject: s.subject_id, lab: isLab(s.component), p: slotPos.get(s.start) ?? -1 })).filter(x => x.p >= 0).sort((a, b) => a.p - b.p);
    let run = 1;
    for (let j = 1; j < pos.length; j++) {
      if (!pos[j].lab && pos[j].subject === pos[j - 1].subject && pos[j].p === pos[j - 1].p + 1) { run++; if (run === 3) quality.q2++; }
      else run = 1;
    }
    // Q3: more sessions on one day than the division's fair share.
    const fair = Math.ceil((perSection.get(sec) ?? 1) / Math.max(1, ctx.teachingDays.length));
    if (list.length > fair) quality.q3 += list.length - fair;
    // Q4: a single empty slot between two classes of the division.
    const occ = [...new Set(pos.map(x => x.p))].sort((a, b) => a - b);
    for (let j = 1; j < occ.length; j++) if (occ[j] - occ[j - 1] === 2) quality.q4++;
  }
  return { violations: out, quality };
}
