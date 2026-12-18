/**
 * Pure time rules for a department: the daily policy and generated slots.
 * Divisions finish early naturally when no more sessions are scheduled — no manual
 * per-division day-end override is applied during generation.
 * Times are 'HH:MM' or 'HH:MM:SS'. Internally compared as minutes after midnight.
 */

export const DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
export type Day = (typeof DAYS)[number];

export interface GeneratedSlot { start: string; end: string; slot_type: 'TEACHING' | 'LUNCH' | 'BREAK' }
export interface UnavailableWindow { day_name: Day; start: string; end: string; label: string; kind: 'BREAK' | 'LUNCH' }
export interface DepartmentTimePolicy {
  day_start: string; latest_end: string; period_minutes: number; working_days: Day[]; unavailable_windows: UnavailableWindow[];
  /**
   * Structured department breaks. When either is set, the break windows are derived from them for every working
   * day (morning break 30 minutes, lunch 60 minutes) and any hand-entered windows are replaced. Null on policies
   * saved before structured breaks existed; those keep their hand-entered windows unchanged.
   */
  morning_break_start?: string | null;
  lunch_start?: string | null;
}

/** Fixed break durations (owner's rule): the coordinator enters only the start times. */
export const MORNING_BREAK_MINUTES = 30;
export const LUNCH_MINUTES = 60;
/** Saturday cutoff = department start + 4 h 30 min (08:00 -> 12:30, 09:00 -> 13:30). */
export const SATURDAY_SPAN_MINUTES = 270;

const isStructured = (p: Pick<DepartmentTimePolicy, 'morning_break_start' | 'lunch_start'>) =>
  (p.morning_break_start != null && p.morning_break_start !== '') || (p.lunch_start != null && p.lunch_start !== '');

/** The latest time Saturday classes may run to, derived from the department start. Never hardcoded. */
export function saturdayCutoff(dayStart: string): string {
  return hhmm(Math.min(toMinutes(dayStart) + SATURDAY_SPAN_MINUTES, 23 * 60 + 59));
}

/** Teaching boundary for one day: the regular end, or the Saturday cutoff when that is earlier. */
export function dayEndFor(p: Pick<DepartmentTimePolicy, 'day_start' | 'latest_end'>, day: string): string {
  const regular = String(p.latest_end).slice(0, 5);
  if (day !== 'SAT') return regular;
  const cutoff = saturdayCutoff(String(p.day_start).slice(0, 5));
  return toMinutes(cutoff) < toMinutes(regular) ? cutoff : regular;
}

/** Break windows derived from the structured start times, for every working day. */
/**
 * Where the afternoon starts for this department: its lunch start. Departments without a lunch break use noon.
 * The generator uses this to keep each division's morning full before any afternoon class.
 */
export function afternoonStartFor(p: Pick<DepartmentTimePolicy, 'lunch_start'>): string {
  return p.lunch_start ? hhmm(toMinutes(p.lunch_start)) : '12:00';
}

export function structuredWindows(p: DepartmentTimePolicy): UnavailableWindow[] {
  const out: UnavailableWindow[] = [];
  for (const day of DAYS.filter(d => p.working_days.includes(d))) {
    if (p.morning_break_start) {
      const a = toMinutes(p.morning_break_start);
      out.push({ day_name: day, start: hhmm(a), end: hhmm(a + MORNING_BREAK_MINUTES), label: 'Morning break', kind: 'BREAK' });
    }
    if (p.lunch_start) {
      const a = toMinutes(p.lunch_start);
      out.push({ day_name: day, start: hhmm(a), end: hhmm(a + LUNCH_MINUTES), label: 'Lunch', kind: 'LUNCH' });
    }
  }
  return out;
}

/**
 * The policy as it is stored and used: structured breaks are expanded into per-day windows (the client cannot
 * supply different end times), and times are written as HH:MM.
 */
export function normalizePolicy(input: DepartmentTimePolicy): DepartmentTimePolicy {
  const base: DepartmentTimePolicy = {
    ...input,
    day_start: String(input.day_start).slice(0, 5), latest_end: String(input.latest_end).slice(0, 5),
    morning_break_start: input.morning_break_start ? String(input.morning_break_start).slice(0, 5) : null,
    lunch_start: input.lunch_start ? String(input.lunch_start).slice(0, 5) : null,
  };
  if (!isStructured(base)) return { ...base, unavailable_windows: input.unavailable_windows ?? [] };
  return { ...base, unavailable_windows: structuredWindows(base) };
}

/**
 * The blocked intervals that apply on one day: breaks clipped to that day's teaching boundary. A break that starts
 * at or after the Saturday cutoff does not exist on Saturday; one that crosses it is blocked up to the cutoff.
 */
export function blockedWindowsFor(p: DepartmentTimePolicy, day: string): UnavailableWindow[] {
  const end = toMinutes(dayEndFor(p, day));
  return (p.unavailable_windows ?? []).filter(w => w.day_name === day && toMinutes(w.start) < end)
    .map(w => toMinutes(w.end) > end ? { ...w, end: hhmm(end) } : w)
    .sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
}
export interface DepartmentSlot extends GeneratedSlot { day_name: Day; label?: string }

/** Validate department-specific timing. */
export function departmentPolicyProblems(p: DepartmentTimePolicy): string[] {
  const out: string[] = [];
  try {
    const start = toMinutes(p.day_start), end = toMinutes(p.latest_end);
    if (end <= start) out.push('Latest finish must be after the college start time');
    if (!Number.isInteger(p.period_minutes) || p.period_minutes < 15 || p.period_minutes > 120 || p.period_minutes % 15 !== 0) {
      out.push('Teaching periods must be between 15 and 120 minutes in 15-minute increments');
    }
    if (!Array.isArray(p.working_days) || !p.working_days.length) out.push('Select at least one working day');
    if (isStructured(p)) {
      // Structured breaks: start times only; the fixed durations give the end times.
      const intervals: Array<{ label: string; a: number; b: number }> = [];
      if (p.morning_break_start) {
        const a = toMinutes(p.morning_break_start);
        intervals.push({ label: 'Morning break', a, b: a + MORNING_BREAK_MINUTES });
      }
      if (p.lunch_start) {
        const a = toMinutes(p.lunch_start);
        intervals.push({ label: 'Lunch', a, b: a + LUNCH_MINUTES });
      }
      for (const iv of intervals) {
        if (iv.a < start || iv.b > end) out.push(`${iv.label} (${hhmm(iv.a)}-${hhmm(iv.b)}) must be inside working hours (${hhmm(start)}-${hhmm(end)})`);
        else if (iv.a === start) out.push(`${iv.label} cannot start at the college start time`);
      }
      if (intervals.length === 2) {
        const [x, y] = intervals[0].a <= intervals[1].a ? intervals : [intervals[1], intervals[0]];
        if (y.a < x.b) out.push(`The morning break and lunch overlap (${hhmm(x.a)}-${hhmm(x.b)} and ${hhmm(y.a)}-${hhmm(y.b)})`);
      }
    }
    if (p.working_days.some(d => !DAYS.includes(d)) || new Set(p.working_days).size !== p.working_days.length) out.push('Working days contain an invalid or duplicate day');
    const grouped = new Map<Day, Array<{ start: number; end: number; label: string }>>();
    for (const w of p.unavailable_windows ?? []) {
      if (!DAYS.includes(w.day_name)) { out.push(`Unavailable window has invalid day ${w.day_name}`); continue; }
      if (!p.working_days.includes(w.day_name)) out.push(`${w.label || 'Break'} is configured on ${w.day_name}, which is not a working day`);
      const a = toMinutes(w.start), b = toMinutes(w.end);
      if (b <= a) { out.push(`${w.label || 'Break'} on ${w.day_name} must end after it starts`); continue; }
      if (a < start || b > end) out.push(`${w.label || 'Break'} on ${w.day_name} must be inside working hours`);
      const list = grouped.get(w.day_name) ?? [];
      list.push({ start: a, end: b, label: w.label || 'Unavailable time' }); grouped.set(w.day_name, list);
    }
    for (const [day, windows] of grouped) {
      windows.sort((a, b) => a.start - b.start);
      for (let i = 1; i < windows.length; i++) if (windows[i].start < windows[i - 1].end) {
        out.push(`Unavailable windows overlap on ${day}: ${windows[i - 1].label} and ${windows[i].label}`);
      }
    }
  } catch (e) { out.push((e as Error).message); }
  return [...new Set(out)];
}

/** Produce configured-length periods per working day. Any unusable remainder is disclosed. */
export function generateDepartmentSlots(p: DepartmentTimePolicy): { slots: DepartmentSlot[]; warnings: string[] } {
  const problems = departmentPolicyProblems(p);
  if (problems.length) throw new Error(problems.join('; '));
  const start = toMinutes(p.day_start);
  const period = p.period_minutes;
  const slots: DepartmentSlot[] = [], warnings: string[] = [];
  for (const day of DAYS.filter(d => p.working_days.includes(d))) {
    // Saturday ends at its cutoff; weekday ends are unchanged by it.
    const end = toMinutes(dayEndFor(p, day));
    const breaks = blockedWindowsFor(p, day).map(w => ({ ...w, a: toMinutes(w.start), b: toMinutes(w.end) }));
    let cursor = start;
    const teach = (until: number) => {
      while (cursor + period <= until) {
        slots.push({ day_name: day, start: hhmm(cursor), end: hhmm(cursor + period), slot_type: 'TEACHING' });
        cursor += period;
      }
      if (cursor < until) warnings.push(`${day}: ${hhmm(cursor)}-${hhmm(until)} is an unusable ${until - cursor}-minute gap; no partial period was created`);
    };
    for (const w of breaks) {
      teach(w.a);
      slots.push({ day_name: day, start: hhmm(w.a), end: hhmm(w.b), slot_type: w.kind, label: w.label });
      cursor = w.b;
    }
    teach(end);
  }
  return { slots, warnings };
}

export function toMinutes(t: string): number {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (!m) throw new Error(`invalid time "${t}"`);
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) throw new Error(`invalid time "${t}"`);
  return h * 60 + min;
}

export function hhmm(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
