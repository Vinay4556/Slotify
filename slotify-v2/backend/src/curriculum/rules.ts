/**
 * Curriculum rules (Phase 5). Pure functions.
 *
 * Batch rule (assumed, to confirm): HOURS_SPLIT means the weekly hours are shared between batches;
 * FULL_HOURS_EACH means every batch gets the full weekly hours (batches practise in separate slots).
 * Electives: a group is "choose one" by default (assumed, to confirm).
 */

export type ComponentType = 'THEORY' | 'TUTORIAL' | 'LAB' | 'PROJECT' | 'OTHER';
export type BatchMode = 'NONE' | 'FULL_HOURS_EACH' | 'HOURS_SPLIT';

export interface ComponentInput {
  component_type: ComponentType;
  weekly_hours: number;
  session_minutes: number;
  batch_mode: BatchMode;
  batches_per_division: number;
  required_room_type_id: number | null;
}

export interface SessionPlan {
  sessions_per_week_per_batch: number;
  batches: number;
  total_sessions_per_division: number;
  messages: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; code: string; message: string }>;
}

/** How many sessions a component needs, and how many batches it splits into. */
export function planComponent(c: ComponentInput): SessionPlan {
  const messages: SessionPlan['messages'] = [];
  const batches = c.batch_mode === 'NONE' ? 1 : c.batches_per_division;
  if (!(c.weekly_hours > 0)) messages.push({ severity: 'ERROR', code: 'HOURS_MISSING', message: 'Weekly hours must be more than zero' });
  if (!(c.session_minutes >= 15 && c.session_minutes <= 240)) {
    messages.push({ severity: 'ERROR', code: 'SESSION_LENGTH', message: 'A session must be 15 to 240 minutes' });
  }
  const totalMinutes = c.weekly_hours * 60;
  const sessions = c.session_minutes > 0 ? totalMinutes / c.session_minutes : 0;
  if (!Number.isInteger(Math.round(sessions * 1000) / 1000) || Math.abs(sessions - Math.round(sessions)) > 1e-9) {
    messages.push({ severity: 'WARNING', code: 'SESSIONS_NOT_WHOLE', message: `${c.weekly_hours} h at ${c.session_minutes} minutes does not make a whole number of sessions` });
  }
  let perBatch = Math.round(sessions);
  if (c.batch_mode === 'HOURS_SPLIT' && batches > 0) {
    if (perBatch % batches !== 0) {
      messages.push({ severity: 'WARNING', code: 'SPLIT_UNEVEN', message: `${perBatch} sessions cannot be shared evenly by ${batches} batches` });
    }
    perBatch = Math.floor(perBatch / batches);
  }
  if (c.batch_mode !== 'NONE' && (!Number.isInteger(batches) || batches < 1 || batches > 10)) {
    messages.push({ severity: 'ERROR', code: 'BATCHES', message: 'Batches must be a whole number from 1 to 10' });
  }
  if (c.component_type === 'LAB' && c.required_room_type_id == null) {
    messages.push({ severity: 'WARNING', code: 'LAB_NO_ROOM_TYPE', message: 'A lab component has no room type; the timetable cannot check lab rooms' });
  }
  const total = c.batch_mode === 'FULL_HOURS_EACH' ? perBatch * batches : perBatch;
  return { sessions_per_week_per_batch: perBatch, batches: c.batch_mode === 'NONE' ? 1 : batches, total_sessions_per_division: total, messages };
}

/** A group of electives with only one option is not a choice: warn. */
export function electiveGroupWarnings(groups: Map<string, number>): Array<{ code: string; message: string }> {
  return [...groups.entries()].filter(([, n]) => n < 2).map(([g, n]) => ({
    code: 'ELECTIVE_GROUP_SINGLE_OPTION',
    message: `Elective group ${g} has ${n} subject(s); a choice needs at least two`,
  }));
}
