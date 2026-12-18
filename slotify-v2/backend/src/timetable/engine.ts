/**
 * Timetable engine. Pure, deterministic.
 *
 * Input: sessions to place (one per weekly session of an audience), the department's teaching
 * slots per day, teaching days, the department's latest-end boundary (applied uniformly —
 * divisions finish early naturally when no more sessions are scheduled for them), and rooms with
 * their availability and suitability.
 *
 * Hard rules (never broken; a session that cannot be placed is reported with its reason):
 *   H1 a teacher is in one place at a time
 *   H2 a room hosts one class at a time (a lab room hosts up to its batch capacity of batches); a shared room
 *      already held by another department's committed timetable is not offered at overlapping times
 *   H3 a division and its batches have no clashes (a whole-division session excludes its batches and
 *      vice versa; batches of one division may run in parallel)
 *   H4 sessions use consecutive teaching slots that finish by the department's latest end
 *   H5 room suitability: capacity, room type, practical approval, availability (fitRoom)
 *   H6 guest lecturers: at most their maximum number of teaching days in the week
 *   H8 every session is placed, or its reason is given
 * Soft rules (tried, never break a hard rule):
 *   Q1 the same subject does not appear twice in one day for one division (unless a lab or project)
 *   Q2 no more than two sessions of the same subject in a row for one division
 *
 * Daily session distribution is NOT penalised: a division may have zero, one, or many sessions
 * on a given day depending purely on its curriculum requirements and resource availability.
 * Unused slots remain empty; the engine never imposes daily quotas.
 *
 * Search: sessions are ordered by scarcity; each is tried at its candidate placements in order of penalty,
 * with backtracking. The search has a fixed budget of steps, so the same input always gives the same result.
 */
import { fitRoom, RoomFacts, AvailabilityFact, OutageFact, Requirement } from '../rooms/fit.js';
import { toMinutes } from '../academic/timePolicy.js';

export const DAY_ORDER = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
/** Every suitable room is considered per day and start time, in best-fit order (no room is ignored). */
export const ROOMS_PER_TIME = Number.POSITIVE_INFINITY;

export interface Slot { idx: number; start: string; end: string }

export interface SessionInput {
  /** An elective session: prefer the first or last period of the day, so students who skip it do not wait. */
  elective?: boolean;
  key: string;                       // stable id, e.g. "aud12:s1"
  audience_id: number;
  section_id: number;
  batch_id: number | null;
  subject_id: number;
  subject_code: string;
  component: 'THEORY' | 'TUTORIAL' | 'LAB' | 'PROJECT' | 'OTHER';
  faculty_id: number;
  strength: number | null;
  span: number;                      // how many consecutive teaching slots the session needs
  practical: boolean;
  room_type_code: string | null;
  guest_max_days: number | null;     // H6
  guest_morning_until: string | null; // H7: guest lecturer's morning window end (per person)
}

export interface RoomInput {
  facts: RoomFacts;
  batch_capacity: number | null;
  windows: AvailabilityFact[];
  outages: OutageFact[];
}

export interface EngineInput {
  /** The classroom each division uses for its class subjects (its home room). */
  homeRoomBySection?: Record<number, number>;
  sessions: SessionInput[];
  slots: Slot[];                     // teaching slots only, in time order
  /** Optional department grid where periods/breaks differ by day; legacy terms use slots. */
  slotsByDay?: Record<string, Slot[]>;
  /** First start time that counts as afternoon for this department (its lunch start). */
  afternoonFrom?: string;
  days: string[];                    // teaching days
  dayEnd: (sectionId: number, day: string) => string;
  rooms: RoomInput[];
  date: string | null;               // date for outages
  budget: number;                    // fixed search steps
  seed?: number;                     // tie-break seed for restarts (default 0)
  /** Shared-room times already held by other departments' committed timetables (H2 across departments). */
  external?: Array<{ room_id: number; day_name: string; start: string; end: string }>;
  /**
   * Department breaks per day (morning break, lunch). Blocked for every division, teacher, room and lab: no
   * session may overlap them, even if a stale period grid offers a slot there.
   */
  blocked?: Record<string, Array<{ start: string; end: string; label: string }>>;
}

export interface Placement { key: string; day: string; start: string; end: string; room_id: number; slot_from: number; slot_to: number; penalty: number; q1: number; q2: number }
export interface Unplaced { key: string; subject_code: string; reasons: string[] }
export interface EngineResult {
  placements: Placement[];
  unplaced: Unplaced[];
  steps_used: number;
  budget_reached: boolean;
  quality: { q1_violations: number; q2_violations: number; penalty: number };
  seed: number;
}

interface Cand { day: string; from: number; to: number; room: RoomInput; penalty: number }

const WEEK = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const DAY_NAMES: Record<string, string> = { MON: 'Monday', TUE: 'Tuesday', WED: 'Wednesday', THU: 'Thursday', FRI: 'Friday', SAT: 'Saturday', SUN: 'Sunday' };
const IDLE_PERIOD_COST = 10;
const isLabLike = (s: SessionInput) => s.component === 'LAB' || s.component === 'PROJECT';

export function runEngine(input: EngineInput): EngineResult {
  const reasons = new Map<string, Set<string>>();
  const note = (k: string, r: string) => { if (!reasons.has(k)) reasons.set(k, new Set()); reasons.get(k)!.add(r); };
  const homeRoomBlocker = new Map<string, string>();
  const noteHomeRoomBlocker = (key: string, message: string) => {
    if (!homeRoomBlocker.has(key)) homeRoomBlocker.set(key, message);
  };
  const homeRoomConflict = new Map<string, string>();
  const noteHomeRoomConflict = (key: string, message: string) => {
    if (!homeRoomConflict.has(key)) homeRoomConflict.set(key, message);
  };
  const slotsFor = (day: string) => input.slotsByDay?.[day] ?? input.slots;

  // ---- candidate generation (static checks: slots, day end, teacher, room suitability) ----
  const cands = new Map<string, Cand[]>();
  const roomsBestFit = [...input.rooms].sort((a, b) => (a.facts.capacity ?? 1e9) - (b.facts.capacity ?? 1e9) || a.facts.room_code.localeCompare(b.facts.room_code));
  for (const s of input.sessions) {
    const list: Cand[] = [];
    if (s.span < 1) { note(s.key, 'SESSION_LENGTH_NOT_ON_SLOT_GRID'); cands.set(s.key, []); continue; }
    const requiresHomeRoom = input.homeRoomBySection != null && s.room_type_code === 'CLASSROOM';
    const homeRoomId = input.homeRoomBySection?.[s.section_id];
    if (requiresHomeRoom && homeRoomId == null) {
      note(s.key, 'HOME_ROOM_NOT_ASSIGNED');
      cands.set(s.key, []);
      continue;
    }
    if (requiresHomeRoom && !roomsBestFit.some(r => r.facts.id === homeRoomId)) {
      note(s.key, 'HOME_ROOM_NOT_AVAILABLE');
      cands.set(s.key, []);
      continue;
    }
    for (const day of input.days) {
      const end = input.dayEnd(s.section_id, day);
      const daySlots = slotsFor(day);
      for (let i = 0; i + s.span <= daySlots.length; i++) {
        const first = daySlots[i], last = daySlots[i + s.span - 1];
        // H4: consecutive slots, each starting where the previous ends, and before the day end.
        let consecutive = true;
        for (let k = i; k < i + s.span - 1; k++) if (daySlots[k].end !== daySlots[k + 1].start) { consecutive = false; break; }
        if (!consecutive) { note(s.key, 'NO_CONSECUTIVE_SLOTS'); continue; }
        if (last.end > end) { note(s.key, day === 'SAT' ? 'AFTER_SATURDAY_CUTOFF' : 'AFTER_DIVISION_DAY_END'); continue; }
        if (input.blocked?.[day]?.some(b => first.start < b.end && b.start < last.end)) { note(s.key, 'OVERLAPS_BREAK'); continue; }
        if (s.guest_morning_until && last.end > s.guest_morning_until) { note(s.key, 'AFTER_GUEST_MORNING_WINDOW'); continue; }
        let taken = 0;
        for (const room of roomsBestFit) {
          if (requiresHomeRoom && room.facts.id !== homeRoomId) continue;
          if (taken >= ROOMS_PER_TIME) break;
          const req: Requirement = { day, start: first.start, end: last.end, date: input.date, strength: s.strength,
            practical: s.practical, room_type_code: s.room_type_code, batches: null };
          const fit = fitRoom(room.facts, req, room.windows, room.outages);
          if (!fit.usable) {
            const blocked = fit.checks.filter(c => c.verdict !== 'OK').map(c => c.code);
            for (const b of blocked) note(s.key, `${requiresHomeRoom ? 'HOME_ROOM' : 'ROOM'}_${b}`);
            if (requiresHomeRoom) {
              noteHomeRoomBlocker(s.key, `Home room ${room.facts.room_code} is unavailable on ${DAY_NAMES[day] ?? day} ${first.start}-${last.end} (${blocked.join(', ')})`);
            }
            continue;
          }
          // H2 across departments: a shared room held by another department at an overlapping time.
          if (input.external?.some(b => b.room_id === room.facts.id && b.day_name === day && first.start < b.end && b.start < last.end)) {
            note(s.key, 'ROOM_TAKEN_BY_OTHER_DEPARTMENT');
            if (requiresHomeRoom) {
              noteHomeRoomBlocker(s.key, `Home room ${room.facts.room_code} is booked by another department on ${DAY_NAMES[day] ?? day} ${first.start}-${last.end}`);
            }
            continue;
          }
          list.push({ day, from: i, to: i + s.span - 1, room, penalty: 0 });
          taken++;
        }
      }
    }
    cands.set(s.key, list);
    if (list.length === 0 && !reasons.has(s.key)) note(s.key, 'NO_PLACEMENT_FITS');
  }

  // ---- search ----
  const seed = input.seed ?? 0;
  const sessions = [...input.sessions].sort((a, b) => (cands.get(a.key)!.length - cands.get(b.key)!.length) || (hash(a.key, seed) - hash(b.key, seed)) || a.key.localeCompare(b.key));
  const teacherBusy = new Map<string, number>();
  const roomBusy = new Map<string, number>();
  const divBusy = new Map<string, number>();   // whole-division sessions per section/day/slot
  const batchBusy = new Map<string, number>(); // batch sessions per batch/day/slot
  const secBatchBusy = new Map<string, number>(); // batch sessions per section/day/slot (batches may run in parallel)
  const teacherDayCount = new Map<string, number>(); // faculty|day -> placed sessions (H6)
  const roomSeats = new Map<string, number>(); // students seated in a room per day/slot (seat check)
  const dayLoad = new Map<string, number>(); // placed sessions per day, to spread the week
  const earlyStarts = new Map<string, number>(); // days on which a division has a first-period class, to share early starts fairly
  const earlyDayCount = new Map<string, number>(); // first-period sessions per division/day (batches share one start)
  const placedBy = new Map<string, Placement>();
  const subjectDayCount = new Map<string, number>(); // division/day/subject -> count (Q1)
  const seqSubject = new Map<string, Array<{ day: string; slot: number; subject: number }>>(); // division sequences (Q2)
  // Phase 4 Req 2: Break constraint tracking (max 2 consecutive periods, 60min break resets counter)
  const facultyDayAssignments = new Map<string, number[]>(); // `faculty|day` -> slot indices in slots array
  let steps = 0;
  let bestPlaced = -1;
  let best: Placement[] = [];
  let budgetReached = false;

  const k3 = (...p: Array<string | number>) => p.join('|');
  
  /**
   * Phase 4 Req 2: Compute consecutive period runs from a list of slot indices.
   * A run is a sequence of periods with no gap >= 60 minutes.
   * Returns array of runs, where each run is an array of slot indices.
   */
  const computeRunsFromIndices = (slotIndices: number[], slots: Slot[]): number[][] => {
    const sorted = [...slotIndices].sort((a, b) => a - b);
    
    const runs: number[][] = [];
    let currentRun: number[] = [];
    
    for (let i = 0; i < sorted.length; i++) {
      const slotIdx = sorted[i];
      
      if (currentRun.length === 0) {
        currentRun.push(slotIdx);
      } else {
        const prevIdx = currentRun[currentRun.length - 1];
        const prevSlot = slots[prevIdx];
        const currSlot = slots[slotIdx];
        
        // Check gap between slots
        const gapMinutes = toMinutes(currSlot.start) - toMinutes(prevSlot.end);
        
        if (prevSlot.end === currSlot.start) {
          // Perfectly consecutive (no gap)
          currentRun.push(slotIdx);
        } else if (gapMinutes >= 60) {
          // 60+ minute break: start new run
          runs.push([...currentRun]);
          currentRun = [slotIdx];
        } else {
          // Gap exists but < 60min: treat as continuous workday
          currentRun.push(slotIdx);
        }
      }
    }
    
    if (currentRun.length > 0) runs.push(currentRun);
    return runs;
  };
  
  const freeFor = (s: SessionInput, c: Cand): boolean => {
    for (let i = c.from; i <= c.to; i++) {
      const slot = slotsFor(c.day)[i].idx;
      if ((teacherBusy.get(k3('T', s.faculty_id, c.day, slot)) ?? 0) > 0) return false; // H1
      const cap = s.component === 'LAB' ? Math.max(1, c.room.batch_capacity ?? 1) : 1;
      if ((roomBusy.get(k3('R', c.room.facts.id, c.day, slot)) ?? 0) >= cap) return false; // H2
      if (c.room.facts.capacity != null && (roomSeats.get(k3('SEAT', c.room.facts.id, c.day, slot)) ?? 0) + (s.strength ?? 0) > c.room.facts.capacity) return false; // seats
      // H3: a whole-division session excludes every session of its division; a batch session excludes
      // a whole-division session and the same batch, but not other batches of its division.
      if ((divBusy.get(k3('D', s.section_id, c.day, slot)) ?? 0) > 0) return false;
      if (s.batch_id == null) {
        if ((secBatchBusy.get(k3('S', s.section_id, c.day, slot)) ?? 0) > 0) return false;
      } else {
        if ((batchBusy.get(k3('BB', s.batch_id, c.day, slot)) ?? 0) > 0) return false;
      }
    }
    // Phase 4 Req 2: Break constraint - max 2 consecutive teaching periods, 60min break resets counter
    // Block if this session itself spans > 2 periods
    if ((c.to - c.from + 1) > 2) return false;
    
    // Check if adding this session would create 3+ consecutive periods
    // Create temporary collection: existing assignments + candidate slots
    const slots = slotsFor(c.day);
    const key = `${s.faculty_id}|${c.day}`;
    const existingIndices = facultyDayAssignments.get(key) ?? [];
    
    // Build combined indices (existing + candidate range)
    const candidateIndices: number[] = [];
    for (let i = c.from; i <= c.to; i++) candidateIndices.push(i);
    const combinedIndices = [...existingIndices, ...candidateIndices];
    
    // Recompute runs with candidate included (without mutating state)
    const resultingRuns = computeRunsFromIndices(combinedIndices, slots);
    
    // Reject if any resulting run exceeds 2 periods
    for (const run of resultingRuns) {
      if (run.length > 2) return false;
    }
    
    if (s.guest_max_days != null) { // H6
      const used = input.days.filter(d => d === c.day || (teacherDayCount.get(k3(s.faculty_id, d)) ?? 0) > 0).length;
      if (used > s.guest_max_days) return false;
    }
    return true;
  };
  // Idle periods: empty teaching periods between a division's first and last class on a day.
  // A candidate that leaves a new hole costs one point per hole, so each division's day stays together.
  const dayOccupancy = (sectionId: number, day: string): boolean[] =>
    slotsFor(day).map(x => (divBusy.get(k3('D', sectionId, day, x.idx)) ?? 0) > 0 || (secBatchBusy.get(k3('S', sectionId, day, x.idx)) ?? 0) > 0);
  const countHoles = (occ: boolean[], slots: { start: string }[], afternoonFrom: string): number => {
    // A day with afternoon classes counts every empty period from its first period, so the morning fills first.
    const hasAfternoon = occ.some((o, i) => o && slots[i].start >= afternoonFrom);
    const first = hasAfternoon ? 0 : occ.indexOf(true);
    if (first < 0) return 0;
    const last = occ.lastIndexOf(true); let holes = 0;
    for (let p = first; p <= last; p++) if (!occ[p]) holes++;
    return holes;
  };
  const idleCost = (s: SessionInput, c: Cand): number => {
    const occ = dayOccupancy(s.section_id, c.day);
    const slots = slotsFor(c.day);
    const afternoonFrom = input.afternoonFrom ?? '12:00';
    const before = countHoles(occ, slots, afternoonFrom);
    const after = occ.slice(); for (let p = c.from; p <= c.to; p++) after[p] = true;
    // Each new idle period costs as much as a repeated subject: students should not wait between classes.
    return IDLE_PERIOD_COST * Math.max(0, countHoles(after, slots, afternoonFrom) - before);
  };
  const penaltyFor = (s: SessionInput, c: Cand): { penalty: number; q1: number; q2: number } => {
    let penalty = 0, q1 = 0, q2 = 0;
    // Fairness: a division that already has many first-period sessions is charged more for another one.
    if (c.from === 0 && (earlyDayCount.get(k3(s.section_id, c.day)) ?? 0) === 0) penalty += 2 * (earlyStarts.get(String(s.section_id)) ?? 0);
    penalty += idleCost(s, c);
    // Electives sit at the first or last period of the day (students not taking it can come late or leave early).
    if (s.elective) {
      const n = slotsFor(c.day).length;
      if (!(c.from === 0 || c.to === n - 1)) penalty += 15;
    }
    // Morning first: an afternoon start is charged while the division still has a free morning period that day.
    // Afternoon is used only when the morning has no usable slot for this session (for example no faculty free).
    const afternoonFrom = input.afternoonFrom ?? '12:00';
    const startOf = slotsFor(c.day)[c.from].start;
    // An elective in the last period of the day is allowed (students not taking it leave early).
    const lastPeriod = c.to === slotsFor(c.day).length - 1;
    if (startOf >= afternoonFrom && !(s.elective && lastPeriod)) {
      const occ = dayOccupancy(s.section_id, c.day);
      const morningFree = slotsFor(c.day).some((x, i) => x.start < afternoonFrom && !occ[i]);
      if (morningFree) penalty += 30;
    }
    if (!isLabLike(s)) {
      const dk = k3(s.section_id, c.day, s.subject_id);
      if ((subjectDayCount.get(dk) ?? 0) > 0) { penalty += 10; q1++; }
    }
    // Q2: the run of the same subject immediately before this session, for this division, same day.
    const seq = (seqSubject.get(String(s.section_id)) ?? []).filter(x => x.day === c.day && x.subject === s.subject_id);
    const first = slotsFor(c.day)[c.from].idx;
    let run = 0;
    for (let sl = first - 1; seq.some(x => x.slot === sl); sl--) run++;
    if (!isLabLike(s) && run >= 2) { penalty += 5; q2++; }
    return { penalty, q1, q2 };
  };
  const occupy = (s: SessionInput, c: Cand, sign: 1 | -1) => {
    dayLoad.set(c.day, (dayLoad.get(c.day) ?? 0) + sign);
    for (let i = c.from; i <= c.to; i++) {
      const slot = slotsFor(c.day)[i].idx;
      const bump = (m: Map<string, number>, key: string) => m.set(key, (m.get(key) ?? 0) + sign);
      { const sk = k3('SEAT', c.room.facts.id, c.day, slot); roomSeats.set(sk, (roomSeats.get(sk) ?? 0) + sign * (s.strength ?? 0)); }
      bump(teacherBusy, k3('T', s.faculty_id, c.day, slot));
      bump(roomBusy, k3('R', c.room.facts.id, c.day, slot));
      if (s.batch_id == null) bump(divBusy, k3('D', s.section_id, c.day, slot));
      else { bump(batchBusy, k3('BB', s.batch_id, c.day, slot)); bump(secBatchBusy, k3('S', s.section_id, c.day, slot)); }
    }
    // Phase 4 Req 2: Track faculty day assignments for break constraint
    const key = `${s.faculty_id}|${c.day}`;
    if (sign === 1) {
      // Add slot indices when placing
      const existing = facultyDayAssignments.get(key) ?? [];
      for (let i = c.from; i <= c.to; i++) existing.push(i);
      facultyDayAssignments.set(key, existing);
    } else {
      // Remove slot indices when unplacing (backtracking)
      const existing = facultyDayAssignments.get(key) ?? [];
      const toRemove = new Set();
      for (let i = c.from; i <= c.to; i++) toRemove.add(i);
      facultyDayAssignments.set(key, existing.filter(idx => !toRemove.has(idx)));
    }
  };

  const place = (s: SessionInput, c: Cand, pen: { penalty: number; q1: number; q2: number }, sign: 1 | -1) => {
    occupy(s, c, sign);
    if (c.from === 0) {
      const dk2 = k3(s.section_id, c.day);
      const before = earlyDayCount.get(dk2) ?? 0;
      earlyDayCount.set(dk2, before + sign);
      if (before === 0 && sign === 1) earlyStarts.set(String(s.section_id), (earlyStarts.get(String(s.section_id)) ?? 0) + 1);
      if (before === 1 && sign === -1) earlyStarts.set(String(s.section_id), (earlyStarts.get(String(s.section_id)) ?? 0) - 1);
    }
    const dk = k3(s.section_id, c.day, s.subject_id);
    subjectDayCount.set(dk, (subjectDayCount.get(dk) ?? 0) + sign);
    teacherDayCount.set(k3(s.faculty_id, c.day), (teacherDayCount.get(k3(s.faculty_id, c.day)) ?? 0) + sign);
    const seqKey = String(s.section_id);
    const daySlots = slotsFor(c.day);
    const span = daySlots.slice(c.from, c.to + 1).map(z => z.idx);
    if (sign === 1) {
      const arr = seqSubject.get(seqKey) ?? [];
      for (const sl of span) arr.push({ day: c.day, slot: sl, subject: s.subject_id });
      seqSubject.set(seqKey, arr);
      placedBy.set(s.key, { key: s.key, day: c.day, start: daySlots[c.from].start, end: daySlots[c.to].end,
        room_id: c.room.facts.id, slot_from: span[0], slot_to: span[span.length - 1], penalty: pen.penalty, q1: pen.q1, q2: pen.q2 });
    } else {
      const arr = (seqSubject.get(seqKey) ?? []).filter(x => !(x.day === c.day && x.subject === s.subject_id && span.includes(x.slot)));
      seqSubject.set(seqKey, arr);
      placedBy.delete(s.key);
    }
  };
  const snapshotBest = () => {
    if (placedBy.size > bestPlaced) { bestPlaced = placedBy.size; best = [...placedBy.values()]; }
  };

  const dfs = (i: number, placedSoFar: number): boolean => {
    steps++;
    if (steps >= input.budget) { budgetReached = true; return false; }
    // Stop only when every session is placed; a path that skipped sessions is recorded but searched on.
    if (i === sessions.length) { snapshotBest(); return placedBy.size === sessions.length; }
    const s = sessions[i];
    const list = (cands.get(s.key) ?? []).map(c => ({ c, p: penaltyFor(s, c) }))
      .sort((a, b) => a.p.penalty - b.p.penalty
        || (dayLoad.get(a.c.day) ?? 0) - (dayLoad.get(b.c.day) ?? 0)
        || WEEK.indexOf(a.c.day) - WEEK.indexOf(b.c.day)
        || a.c.from - b.c.from
        || (a.c.room.facts.capacity ?? 1e9) - (b.c.room.facts.capacity ?? 1e9)
        || a.c.room.facts.room_code.localeCompare(b.c.room.facts.room_code));
    let any = false;
    for (const { c, p } of list) {
      if (steps >= input.budget) { budgetReached = true; break; }
      if (!freeFor(s, c)) {
        const homeRoomId = input.homeRoomBySection?.[s.section_id];
        if (s.room_type_code === 'CLASSROOM' && c.room.facts.id === homeRoomId) {
          const slots = slotsFor(c.day);
          const cap = s.component === 'LAB' ? Math.max(1, c.room.batch_capacity ?? 1) : 1;
          const roomFull = slots.slice(c.from, c.to + 1).some(slot =>
            (roomBusy.get(k3('R', c.room.facts.id, c.day, slot.idx)) ?? 0) >= cap ||
            (c.room.facts.capacity != null && (roomSeats.get(k3('SEAT', c.room.facts.id, c.day, slot.idx)) ?? 0) + (s.strength ?? 0) > c.room.facts.capacity));
          if (roomFull) {
            noteHomeRoomConflict(s.key, `Home room ${c.room.facts.room_code} is full on ${DAY_NAMES[c.day] ?? c.day} ${slots[c.from].start}-${slots[c.to].end}`);
          }
        }
        continue;
      }
      steps++;
      any = true;
      place(s, c, p, 1);
      snapshotBest();
      if (dfs(i + 1, placedSoFar + 1)) return true;
      place(s, c, p, -1);
    }
    // Leave this session unplaced and continue, so one blocked session does not stop the rest.
    if (!any || budgetReached === false) {
      if (!any) note(s.key, 'NO_FREE_SLOT_IN_TIMETABLE');
      if (dfs(i + 1, placedSoFar)) return true;
    }
    return false;
  };

  dfs(0, 0);
  const final = best;
  const placedKeys = new Set(final.map(p => p.key));
  const unplaced: Unplaced[] = input.sessions.filter(s => !placedKeys.has(s.key)).map(s => {
    // A session with suitable rooms and times that are all taken: the reason is the resource that is full.
    // Room reasons from rooms that never suited the session are not reported; they would mislead.
    const suitable = (cands.get(s.key) ?? []).length > 0;
    const why = suitable
      ? [...(homeRoomConflict.has(s.key) ? [homeRoomConflict.get(s.key)!] : []),
        s.practical ? 'ALL_SUITABLE_LAB_TIMES_TAKEN' : 'TEACHER_OR_DIVISION_BUSY', 'NO_FREE_SLOT_IN_TIMETABLE']
      : [...(reasons.get(s.key) ?? new Set(['NO_FREE_SLOT_IN_TIMETABLE'])),
        ...(homeRoomBlocker.has(s.key) ? [homeRoomBlocker.get(s.key)!] : [])];
    return { key: s.key, subject_code: s.subject_code, reasons: [...new Set(why)].sort() };
  });
  return { placements: final.sort((a, b) => a.key.localeCompare(b.key)), unplaced, steps_used: steps, budget_reached: budgetReached,
    quality: { q1_violations: final.reduce((a, p) => a + p.q1, 0), q2_violations: final.reduce((a, p) => a + p.q2, 0),
      penalty: final.reduce((a, p) => a + p.penalty, 0) }, seed };
}

/** Deterministic hash of a key and a seed: the same seed always gives the same order. */
export function hash(key: string, seed: number): number {
  let h = 2166136261 ^ seed;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export interface BestResult extends EngineResult { restarts_run: number; best_restart: number }

/**
 * Runs the search several times with different (fixed) orderings and keeps the best: most sessions placed,
 * then the lowest penalty. The number of restarts is fixed, so the same input always gives the same result.
 */
export function runEngineBest(input: EngineInput, restarts: number): BestResult {
  let best: EngineResult | null = null;
  let bestRun = 0;
  for (let r = 0; r < restarts; r++) {
    const res = runEngine({ ...input, seed: r });
    const better = !best
      || res.placements.length > best.placements.length
      || (res.placements.length === best.placements.length && res.quality.penalty < best.quality.penalty);
    if (better) { best = res; bestRun = r; }
    if (best && best.unplaced.length === 0 && best.quality.penalty === 0) break; // nothing left to improve
  }
  return { ...(best as EngineResult), restarts_run: restarts, best_restart: bestRun };
}
