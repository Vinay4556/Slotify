/**
 * Home-room suggestions from a timetable sheet. The sheet is a GUIDE only: it suggests, the coordinator
 * confirms. Nothing here writes a rule or a record.
 *
 * What is read:
 *  - the division: "Class: III Semester, B.E. - A DIV." -> semester number and division letter
 *  - the lecture hall: "Lecture Hall No. MB107" -> room code
 *  - room names inside the grid, such as "Lab 1" or "LAB 3", when a whole cell line equals a room name
 * Anything not matched is listed as unmatched, never guessed.
 */
import { norm } from './mapping.js';

export interface TimetableRoomLookup { rooms: Array<{ id: number; room_code: string; room_name: string | null }> }

export interface TimetableReading {
  semester_no: number | null;
  division: string | null;
  lecture_hall: string | null;
  room_mentions: string[];
}

const ROMAN: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 };

export function readTimetable(rows: string[][]): TimetableReading {
  const text = rows.map(r => r.join(' ')).join('\n');
  const cls = /Class:\s*([IVX]+)\s+Semester[^\n]*?-\s*([A-Z])\s+DIV/i.exec(text);
  const hall = /Lecture\s+Hall\s+No\.?\s*:?\s*([A-Za-z0-9][A-Za-z0-9 .-]*)/i.exec(text);
  const mentions = new Set<string>();
  for (const r of rows) for (const cell of r) {
    for (const line of cell.split(/\r?\n/)) {
      const t = line.trim();
      // Headings are not room names: the class line and the "Lecture Hall No." line are read separately.
      if (/^Class:/i.test(t) || /Lecture\s+Hall/i.test(t)) continue;
      if (/\b(lab|hall|room|project|studio|seminar)\b/i.test(t) && t.length <= 30) mentions.add(t);
    }
  }
  return {
    semester_no: cls ? (ROMAN[cls[1].toUpperCase()] ?? null) : null,
    division: cls ? cls[2].toUpperCase() : null,
    lecture_hall: hall ? hall[1].trim() : null,
    room_mentions: [...mentions],
  };
}

export interface Suggestion { division: string | null; room_id: number | null; room_code: string | null; from: string; confidence: 'MATCHED' | 'UNMATCHED' }

/** Matches a text to a room by its code or name, ignoring case, spaces and punctuation. */
export function matchRoom(text: string, lookup: TimetableRoomLookup): { id: number; room_code: string } | null {
  const key = norm(text);
  if (!key) return null;
  const hit = lookup.rooms.find(r => norm(r.room_code) === key || (r.room_name != null && norm(r.room_name) === key));
  return hit ? { id: hit.id, room_code: hit.room_code } : null;
}

export function suggestHomeRoom(reading: TimetableReading, lookup: TimetableRoomLookup): { suggestion: Suggestion; unmatched_mentions: string[] } {
  const matched = reading.lecture_hall ? matchRoom(reading.lecture_hall, lookup) : null;
  const unmatched = reading.room_mentions.filter(m => !matchRoom(m, lookup));
  return {
    suggestion: {
      division: reading.division,
      room_id: matched?.id ?? null,
      room_code: matched?.room_code ?? null,
      from: reading.lecture_hall ?? '',
      confidence: matched ? 'MATCHED' : 'UNMATCHED',
    },
    unmatched_mentions: unmatched,
  };
}
