import type { VSession } from './validate.js';

/**
 * Tidy-up pass: closes idle periods inside a division's day by moving a class into a hole.
 *
 * A move is kept only if (a) the division's idle periods go down and (b) it adds no hard-rule violation.
 * Moves stay on the same day and in the same room, and a multi-period class stays in one unbroken block.
 * The pass is deterministic: divisions and classes are visited in a fixed order.
 */
export type TidySlot = { start: string; end: string };
export interface TidyOptions {
  slotsFor: (day: string) => TidySlot[];
  /** Hard-rule violations of a whole timetable, as "rule:message" strings. */
  violations: (sessions: VSession[]) => string[];
  /** Other rooms a class may move to (same type). The validator checks each one is free and suitable. */
  altRoomsFor?: (s: VSession) => number[];
  /** Start time of the afternoon for this department (its lunch start). */
  afternoonFrom?: string;
  maxPasses?: number;
}
export interface TidyMove { key: string; day: string; from_start: string; to_start: string; room_id: number }
export interface TidyResult { sessions: VSession[]; moves: TidyMove[]; idleBefore: number; idleAfter: number }

type Pos = { from: number; to: number };

function positionOf(s: VSession, slots: TidySlot[]): Pos | null {
  const from = slots.findIndex(x => x.start === s.start);
  const to = slots.findIndex(x => x.end === s.end);
  if (from < 0 || to < 0 || to < from) return null;
  return { from, to };
}

/** Idle periods: free teaching periods between a division's first and last class on each day. */
/**
 * Idle periods: empty teaching periods a division leaves in its day. A day that has classes after lunch counts
 * every empty period from the first period of the day, so the morning must be filled before the afternoon.
 */
export function idlePeriods(sessions: VSession[], slotsFor: (day: string) => TidySlot[], afternoonFrom = '12:30'): number {
  let total = 0;
  for (const { day, occupied } of groupDays(sessions, slotsFor)) {
    const slots = slotsFor(day);
    const hasAfternoon = occupied.some((o, i) => o && slots[i].start >= afternoonFrom);
    const first = hasAfternoon ? 0 : occupied.indexOf(true);
    if (first < 0) continue;
    const last = occupied.lastIndexOf(true);
    for (let p = first; p <= last; p++) if (!occupied[p]) total++;
  }
  return total;
}

function groupDays(sessions: VSession[], slotsFor: (day: string) => TidySlot[]) {
  const map = new Map<string, { section: number; day: string; occupied: boolean[] }>();
  for (const s of sessions) {
    const slots = slotsFor(s.day_name);
    const pos = positionOf(s, slots);
    if (!pos) continue;
    const k = `${s.section_id}|${s.day_name}`;
    if (!map.has(k)) map.set(k, { section: s.section_id, day: s.day_name, occupied: slots.map(() => false) });
    const g = map.get(k)!;
    for (let p = pos.from; p <= pos.to; p++) g.occupied[p] = true;
  }
  return [...map.values()].sort((a, b) => a.section - b.section || a.day.localeCompare(b.day));
}

export function tidyUp(input: VSession[], opts: TidyOptions): TidyResult {
  const maxPasses = opts.maxPasses ?? 6;
  let sessions = input.map(s => ({ ...s }));
  const moves: TidyMove[] = [];
  const idleBefore = idlePeriods(sessions, opts.slotsFor, opts.afternoonFrom);
  let baseline = new Set(opts.violations(sessions));
  let idle = idleBefore;

  for (let pass = 0; pass < maxPasses && idle > 0; pass++) {
    let improved = false;
    for (const g of groupDays(sessions, opts.slotsFor)) {
      if (improved) break;
      const slots = opts.slotsFor(g.day);
      const holes: number[] = [];
      const first = g.occupied.indexOf(true), last = g.occupied.lastIndexOf(true);
      for (let p = first; p >= 0 && p <= last; p++) if (!g.occupied[p]) holes.push(p);
      if (holes.length === 0) continue;
      const mine = sessions
        .filter(s => s.section_id === g.section && s.day_name === g.day)
        .map(s => ({ s, pos: positionOf(s, slots) }))
        .filter((x): x is { s: VSession; pos: Pos } => x.pos !== null)
        .sort((a, b) => b.pos.from - a.pos.from || a.s.key.localeCompare(b.s.key));

      for (const { s, pos } of mine) {
        const len = pos.to - pos.from + 1;
        // Periods held by the other classes of this division on this day.
        const taken = new Array(slots.length).fill(false);
        for (const o of mine) if (o.s.key !== s.key) for (let p = o.pos.from; p <= o.pos.to; p++) taken[p] = true;
        const rooms = [s.room_id, ...(opts.altRoomsFor?.(s) ?? []).filter(r => r !== s.room_id)];
        for (const h of holes) for (const roomId of rooms) {
          const end = h + len - 1;
          if (end >= slots.length) continue;
          let ok = true;
          for (let p = h; p <= end; p++) if (taken[p]) { ok = false; break; }
          for (let p = h; p < end && ok; p++) if (slots[p].end !== slots[p + 1].start) ok = false;
          if (!ok) continue;
          const moved: VSession = { ...s, start: slots[h].start, end: slots[end].end, room_id: roomId };
          const candidate = sessions.map(x => (x.key === s.key ? moved : x));
          const idleAfter = idlePeriods(candidate, opts.slotsFor, opts.afternoonFrom);
          if (idleAfter >= idle) continue;
          const after = opts.violations(candidate);
          if (after.some(v => !baseline.has(v))) continue;
          sessions = candidate;
          baseline = new Set(after);
          moves.push({ key: s.key, day: g.day, from_start: s.start, to_start: moved.start, room_id: roomId });
          idle = idleAfter;
          improved = true;
          break;
        }
        if (improved) break;
      }
    }
    // Relocation: when no move on the same day helps, move one class of a division to a free period on another day.
    // This can remove a hole that a same-day move cannot. It is kept only if idle periods fall and no new violation appears.
    if (!improved && idle > 0) {
      const rel = tryRelocatePass(sessions, opts, baseline, idle);
      if (rel) {
        sessions = rel.sessions; baseline = rel.baseline; idle = rel.idle;
        moves.push(rel.move);
        improved = true;
      }
    }
    if (!improved) break;
  }
  return { sessions, moves, idleBefore, idleAfter: idle };
}

/** Try one relocation of a single class of a division to a free block on another day. Returns the first improving one. */
function tryRelocatePass(
  sessions: VSession[], opts: TidyOptions, baseline: Set<string>, idle: number,
): { sessions: VSession[]; baseline: Set<string>; idle: number; move: TidyMove } | null {
  const days = [...new Set(sessions.map(s => s.day_name))].sort();
  const bySection = new Map<number, VSession[]>();
  for (const s of sessions) {
    if (!positionOf(s, opts.slotsFor(s.day_name))) continue;
    if (!bySection.has(s.section_id)) bySection.set(s.section_id, []);
    bySection.get(s.section_id)!.push(s);
  }
  for (const section of [...bySection.keys()].sort((a, b) => a - b)) {
    const mine = bySection.get(section)!.sort((a, b) => a.day_name.localeCompare(b.day_name) || a.start.localeCompare(b.start) || a.key.localeCompare(b.key));
    for (const s of mine) {
      const pos = positionOf(s, opts.slotsFor(s.day_name))!;
      const len = pos.to - pos.from + 1;
      for (const day of days) {
        if (day === s.day_name) continue;
        const slots = opts.slotsFor(day);
        const busy = new Array(slots.length).fill(false);
        for (const o of mine) if (o.day_name === day) { const q = positionOf(o, slots); if (q) for (let p = q.from; p <= q.to; p++) busy[p] = true; }
        const rooms = [s.room_id, ...(opts.altRoomsFor?.(s) ?? []).filter(r => r !== s.room_id)];
        for (let h = 0; h + len <= slots.length; h++) {
          let ok = true;
          for (let p = h; p < h + len; p++) if (busy[p]) { ok = false; break; }
          for (let p = h; p < h + len - 1 && ok; p++) if (slots[p].end !== slots[p + 1].start) ok = false;
          if (!ok) continue;
          for (const roomId of rooms) {
            const moved: VSession = { ...s, day_name: day, start: slots[h].start, end: slots[h + len - 1].end, room_id: roomId };
            const candidate = sessions.map(x => (x.key === s.key ? moved : x));
            const idleAfter = idlePeriods(candidate, opts.slotsFor, opts.afternoonFrom);
            if (idleAfter >= idle) continue;
            const after = opts.violations(candidate);
            if (after.some(v => !baseline.has(v))) continue;
            return {
              sessions: candidate, baseline: new Set(after), idle: idleAfter,
              move: { key: s.key, day, from_start: s.start, to_start: moved.start, room_id: roomId },
            };
          }
        }
      }
    }
  }
  return null;
}
