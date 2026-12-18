/**
 * Rooms shared between departments (rooms with no owning department) are scheduled by each department
 * separately. This module tells one department which shared-room times other departments have already
 * committed, so the generator, the validator, submission, approval and publication can all refuse a
 * double booking.
 *
 * A booking counts as committed when its version is SUBMITTED, APPROVED or PUBLISHED. Drafts are not
 * reservations: two departments may draft into the same room, and whichever submits first keeps it.
 * For each other department the latest PUBLISHED version counts (it is what is in force), together with any
 * newer SUBMITTED or APPROVED version that will replace it, so a room stays reserved until the replacement
 * is published. Historical term-wide versions (dept_id null) are read session by session; sessions of the
 * department being checked are ignored, because a department never conflicts with itself here.
 *
 * Only the room and time are exposed. Messages built from these bookings must not name the other
 * department, its teachers or its subjects (department isolation).
 */
import type { Store, Row, StoreTx } from '../index.js';
import { deptOfSemester } from '../academic/structure.js';

export interface ExternalBooking { room_id: number; day_name: string; start: string; end: string }

const COMMITTED = new Set(['SUBMITTED', 'APPROVED', 'PUBLISHED']);
const hm = (v: unknown) => String(v).slice(0, 5);

/** Times overlap when one starts before the other ends (HH:MM strings compare correctly). */
export const timesOverlap = (aStart: string, aEnd: string, bStart: string, bEnd: string) => aStart < bEnd && bStart < aEnd;

/** The versions of other departments whose sessions currently hold rooms in this term. */
function committedVersionIds(versions: Row[], termId: number, departmentId: number): Set<number> {
  const byOwner = new Map<string, Row[]>();
  for (const v of versions) {
    if (Number(v.term_id) !== termId || !COMMITTED.has(String(v.status))) continue;
    if (v.dept_id != null && Number(v.dept_id) === departmentId) continue;
    const owner = v.dept_id == null ? 'legacy' : String(v.dept_id);
    byOwner.set(owner, [...(byOwner.get(owner) ?? []), v]);
  }
  const ids = new Set<number>();
  for (const list of byOwner.values()) {
    const published = list.filter(v => v.status === 'PUBLISHED').sort((a, b) => Number(b.version_no) - Number(a.version_no))[0];
    if (published) ids.add(Number(published.id));
    const floor = published ? Number(published.version_no) : -1;
    for (const v of list) if (v.status !== 'PUBLISHED' && Number(v.version_no) > floor) ids.add(Number(v.id));
  }
  return ids;
}

/** Room times held by other departments' committed timetables in a term. */
export async function otherDepartmentRoomBookings(store: Store | StoreTx, termId: number, departmentId: number): Promise<ExternalBooking[]> {
  const ids = committedVersionIds(await store.list('timetable_versions'), termId, departmentId);
  if (ids.size === 0) return [];
  const legacyIds = new Set((await store.list('timetable_versions')).filter(v => ids.has(Number(v.id)) && v.dept_id == null).map(v => Number(v.id)));
  let deptOfSection: Map<number, number | null> | null = null;
  if (legacyIds.size) {
    const schemes = await store.list('curriculum_schemes');
    const programs = await store.list('programs');
    const semesters = new Map((await store.list('semesters')).map(s => [Number(s.id), s]));
    deptOfSection = new Map((await store.list('sections')).map(s => {
      const sem = semesters.get(Number(s.semester_id));
      return [Number(s.id), sem ? deptOfSemester({ schemes, programs }, Number(sem.scheme_id)) : null];
    }));
  }
  return (await store.list('timetable_sessions'))
    .filter(s => ids.has(Number(s.version_id)))
    .filter(s => !legacyIds.has(Number(s.version_id)) || deptOfSection!.get(Number(s.section_id)) !== departmentId)
    .map(s => ({ room_id: Number(s.room_id), day_name: String(s.day_name), start: hm(s.start_time), end: hm(s.end_time) }));
}

/** Sessions of a version that sit in a room another department holds at an overlapping time. */
export function externalRoomConflicts(
  sessions: Array<{ key: string; room_id: number; day_name: string; start: string; end: string; subject_code?: string }>,
  bookings: ExternalBooking[],
  roomCode: (roomId: number) => string,
): Array<{ rule: string; message: string; keys: string[] }> {
  const out: Array<{ rule: string; message: string; keys: string[] }> = [];
  for (const s of sessions) {
    const clash = bookings.find(b => b.room_id === s.room_id && b.day_name === s.day_name && timesOverlap(s.start, s.end, b.start, b.end));
    if (clash) {
      out.push({ rule: 'H2', keys: [s.key],
        message: `${s.subject_code ? `${s.subject_code}: ` : ''}room ${roomCode(s.room_id)} is already used by another department's timetable on ${s.day_name} ${clash.start}-${clash.end}` });
    }
  }
  return out;
}
