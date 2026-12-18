/**
 * Column matching. Headings are compared after removing case, spaces and punctuation, so
 * "Room No.", "room_no" and "ROOM NO" are the same. Suggestions only: the coordinator confirms them.
 */
export const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export const ROOM_FIELDS = [
  'room_code', 'room_name', 'room_type', 'capacity', 'batch_capacity', 'location', 'owner_dept', 'equipment', 'practical_approved',
] as const;
export type RoomField = (typeof ROOM_FIELDS)[number];
export const REQUIRED_ROOM_FIELDS: RoomField[] = ['room_code', 'room_type'];

const SYNONYMS: Record<RoomField, string[]> = {
  room_code: ['roomcode', 'roomno', 'roomnumber', 'room', 'code', 'venue', 'hall', 'lecturehall', 'lecturehallno'],
  room_name: ['roomname', 'name', 'title', 'label'],
  room_type: ['roomtype', 'type', 'category', 'kind'],
  capacity: ['capacity', 'seats', 'seating', 'students', 'strength', 'size'],
  batch_capacity: ['batchcapacity', 'batchesatonce', 'batches', 'labbatches'],
  location: ['location', 'building', 'block', 'floor'],
  owner_dept: ['owner', 'ownerdept', 'ownerdepartment', 'department', 'dept'],
  equipment: ['equipment', 'facilities', 'features'],
  practical_approved: ['practicalapproved', 'practical', 'approvedforpractical', 'labapproved'],
};

export interface Mapping {
  /** column index -> field, for the chosen sheet */
  columns: Record<string, RoomField>;
}

export function suggestRoomMapping(headers: string[]): { mapping: Mapping; unrecognized: string[]; missingRequired: RoomField[] } {
  const columns: Record<string, RoomField> = {};
  const taken = new Set<RoomField>();
  headers.forEach((h, i) => {
    const key = norm(h);
    if (!key) return;
    for (const field of ROOM_FIELDS) {
      if (taken.has(field)) continue;
      if (SYNONYMS[field].includes(key)) { columns[String(i)] = field; taken.add(field); return; }
    }
  });
  const unrecognized = headers.filter((h, i) => h.trim() && !columns[String(i)]);
  const missingRequired = REQUIRED_ROOM_FIELDS.filter(f => !taken.has(f));
  return { mapping: { columns }, unrecognized, missingRequired };
}

/** A saved mapping is reused when the same headings appear again (the signature of the headings). */
export const headerSignature = (headers: string[]) => headers.map(norm).filter(Boolean).join('|');

export function validateMapping(mapping: Mapping, headers: string[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [idx, field] of Object.entries(mapping.columns)) {
    if (Number(idx) < 0 || Number(idx) >= headers.length) problems.push(`Column ${idx} does not exist`);
    if (!(ROOM_FIELDS as readonly string[]).includes(field)) problems.push(`Unknown field ${field}`);
    if (seen.has(field)) problems.push(`Two columns are matched to ${field}`);
    seen.add(field);
  }
  for (const f of REQUIRED_ROOM_FIELDS) if (!seen.has(f)) problems.push(`Required field ${f} is not matched to a column`);
  return problems;
}
