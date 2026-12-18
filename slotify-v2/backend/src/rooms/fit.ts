/**
 * Room suitability (Phase 3). Pure functions, no database access.
 *
 * A room fits a requirement when every check passes. Each check returns one of:
 *   OK        the check passes on the facts recorded
 *   BLOCKED   the facts show the room cannot be used (a hard reason)
 *   UNKNOWN   the facts needed to decide are not recorded yet (never assumed to pass)
 * A room is usable only when no check is BLOCKED and none is UNKNOWN. The caller shows both lists.
 */
import { toMinutes } from '../academic/timePolicy.js';

export type Verdict = 'OK' | 'BLOCKED' | 'UNKNOWN';
export interface Check { code: string; verdict: Verdict; message: string }

export interface RoomFacts {
  id: number;
  room_code: string;
  capacity: number | null;
  batch_capacity: number | null;
  type_code: string;
  supports_practical: boolean;
  practical_approved: boolean;
  is_active: boolean;
  owner_dept_id: number | null;
}

export interface AvailabilityFact { day_name: string; start_time: string; end_time: string; status: 'AVAILABLE' | 'UNAVAILABLE' }
export interface OutageFact { status: string; effective_from: string; effective_to: string | null; reason: string }

export interface Requirement {
  day: string;               // MON..SUN
  start: string;             // HH:MM
  end: string;               // HH:MM
  date: string | null;       // YYYY-MM-DD, for outages; null = no date check
  strength: number | null;   // students (or batch size)
  practical: boolean;        // the session needs a practical-capable room
  batches?: number | null;   // batches that practise at the same time (labs); null/undefined = not checked
  room_type_code?: string | null; // a specific type required by the component (Phase 5)
}

export interface FitResult {
  room_id: number;
  room_code: string;
  usable: boolean;
  checks: Check[];
}

const overlaps = (aS: string, aE: string, bS: string, bE: string) =>
  toMinutes(aS) < toMinutes(bE) && toMinutes(bS) < toMinutes(aE);

/** Availability for one slot: explicit UNAVAILABLE blocks; full AVAILABLE cover passes; otherwise unknown. */
export function availabilityCheck(windows: AvailabilityFact[], day: string, start: string, end: string): Check {
  const today = windows.filter(w => w.day_name === day);
  if (today.some(w => w.status === 'UNAVAILABLE' && overlaps(w.start_time, w.end_time, start, end))) {
    return { code: 'UNAVAILABLE_SLOT', verdict: 'BLOCKED', message: `Room is marked unavailable on ${day} ${start}-${end}` };
  }
  // The slot must be covered by AVAILABLE windows, end to end, with no gap.
  const avail = today.filter(w => w.status === 'AVAILABLE').map(w => [toMinutes(w.start_time), toMinutes(w.end_time)] as const)
    .sort((a, b) => a[0] - b[0]);
  let cursor = toMinutes(start);
  const stop = toMinutes(end);
  for (const [s, e] of avail) {
    if (s > cursor) break;
    if (e > cursor) cursor = e;
    if (cursor >= stop) break;
  }
  if (avail.length && cursor >= stop) return { code: 'AVAILABILITY', verdict: 'OK', message: 'Available for the slot' };
  return { code: 'AVAILABILITY_UNKNOWN', verdict: 'UNKNOWN', message: `No recorded availability covers ${day} ${start}-${end}` };
}

/** Outages cover a date when the date falls inside the period (open-ended if no end date). */
export function outageCheck(outages: OutageFact[], date: string | null): Check {
  if (date == null) return { code: 'OUTAGE_NOT_CHECKED', verdict: 'UNKNOWN', message: 'No date given, so outages were not checked' };
  const hit = outages.find(o => o.effective_from <= date && (!o.effective_to || o.effective_to >= date));
  if (hit) return { code: 'OUT_OF_SERVICE', verdict: 'BLOCKED', message: `${hit.status.replace(/_/g, ' ').toLowerCase()} on ${date} (${hit.reason})` };
  return { code: 'OUTAGE', verdict: 'OK', message: 'No outage on that date' };
}

export function fitRoom(room: RoomFacts, req: Requirement, windows: AvailabilityFact[], outages: OutageFact[], deptOwnerOk = true): FitResult {
  const checks: Check[] = [];
  checks.push(room.is_active
    ? { code: 'ACTIVE', verdict: 'OK', message: 'Room is active' }
    : { code: 'INACTIVE', verdict: 'BLOCKED', message: 'Room is inactive' });
  if (req.strength == null) {
    checks.push({ code: 'CAPACITY_UNKNOWN', verdict: 'UNKNOWN', message: 'Strength is not recorded' });
  } else if (room.capacity == null) {
    checks.push({ code: 'CAPACITY_UNKNOWN', verdict: 'UNKNOWN', message: 'Room capacity is not recorded' });
  } else {
    checks.push(room.capacity >= req.strength
      ? { code: 'CAPACITY', verdict: 'OK', message: `Capacity ${room.capacity} fits ${req.strength}` }
      : { code: 'CAPACITY', verdict: 'BLOCKED', message: `Capacity ${room.capacity} is below ${req.strength}` });
  }
  if (req.room_type_code) {
    checks.push(room.type_code === req.room_type_code
      ? { code: 'ROOM_TYPE', verdict: 'OK', message: 'Room type matches' }
      : { code: 'ROOM_TYPE', verdict: 'BLOCKED', message: `Needs a ${req.room_type_code} room; this is ${room.type_code}` });
  }
  if (req.practical) {
    if (!room.supports_practical) checks.push({ code: 'PRACTICAL_TYPE', verdict: 'BLOCKED', message: 'This room type does not host practicals' });
    checks.push(room.practical_approved
      ? { code: 'PRACTICAL_APPROVED', verdict: 'OK', message: 'Approved for practicals' }
      : { code: 'PRACTICAL_APPROVED', verdict: 'BLOCKED', message: 'Not approved for practicals' });
  }
  if (req.batches && req.batches > 1) {
    if (room.batch_capacity == null) {
      checks.push({ code: 'BATCH_CAPACITY_UNKNOWN', verdict: 'UNKNOWN', message: 'Batch capacity of the room is not recorded' });
    } else {
      checks.push(room.batch_capacity >= req.batches
        ? { code: 'BATCH_CAPACITY', verdict: 'OK', message: `Takes ${room.batch_capacity} batches at once` }
        : { code: 'BATCH_CAPACITY', verdict: 'BLOCKED', message: `Takes ${room.batch_capacity} batch(es) at once; ${req.batches} needed` });
    }
  }
  checks.push(availabilityCheck(windows, req.day, req.start, req.end));
  checks.push(outageCheck(outages, req.date));
  if (!deptOwnerOk) checks.push({ code: 'OWNED_BY_OTHER_DEPARTMENT', verdict: 'BLOCKED', message: 'Room belongs to another department' });

  const usable = checks.every(c => c.verdict === 'OK');
  return { room_id: room.id, room_code: room.room_code, usable, checks };
}

/** Ranks rooms: usable first, then fewest unknowns, then the smallest room that still fits. */
export function rankRooms(results: Array<FitResult & { capacity: number | null }>): Array<FitResult & { capacity: number | null }> {
  const score = (r: FitResult & { capacity: number | null }) => {
    const blocked = r.checks.filter(c => c.verdict === 'BLOCKED').length;
    const unknown = r.checks.filter(c => c.verdict === 'UNKNOWN').length;
    return [blocked === 0 ? 0 : 1, unknown, r.capacity ?? Number.MAX_SAFE_INTEGER];
  };
  return [...results].sort((a, b) => {
    const sa = score(a), sb = score(b);
    return sa[0] - sb[0] || sa[1] - sb[1] || sa[2] - sb[2] || a.room_code.localeCompare(b.room_code);
  });
}
