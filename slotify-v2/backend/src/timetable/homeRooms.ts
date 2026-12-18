import type { Row } from '../index.js';

const dateOnly = (value: unknown) => value == null ? null : String(value).slice(0, 10);

export function homeRoomAssignmentOnDate(assignments: Row[], sectionId: number, date: string): Row | null {
  return assignments.find(a => Number(a.section_id) === sectionId && a.purpose === 'HOME_ROOM' &&
    (!a.effective_from || dateOnly(a.effective_from)! <= date) &&
    (!a.effective_to || dateOnly(a.effective_to)! >= date)) ?? null;
}

export function homeRoomsForSections(assignments: Row[], sectionIds: number[], date: string, eligibleRoomIds: Set<number>): Record<number, number> {
  const homeRoomBySection: Record<number, number> = {};
  for (const sectionId of sectionIds) {
    const assignment = homeRoomAssignmentOnDate(assignments, sectionId, date);
    if (assignment && eligibleRoomIds.has(Number(assignment.room_id))) {
      homeRoomBySection[sectionId] = Number(assignment.room_id);
    }
  }
  return homeRoomBySection;
}
