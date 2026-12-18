/**
 * Faculty rules (Phase 4). Pure functions. Every limit is an input taken from a record the
 * admin entered; nothing here assumes a number. A missing limit is NO_LIMIT, never zero.
 */

export type ServiceStatus = 'IN_SERVICE' | 'ON_LEAVE' | 'RELIEVED';
export interface ServicePeriod { status: ServiceStatus; effective_from: string; effective_to: string | null }
export type ServiceState = ServiceStatus | 'NOT_IN_SERVICE' | 'UNRECORDED';

const inPeriod = (p: { effective_from: string | null; effective_to: string | null }, date: string) =>
  (!p.effective_from || p.effective_from <= date) && (!p.effective_to || p.effective_to >= date);

/**
 * Service state on a date. No periods recorded = UNRECORDED (no restriction).
 * ON_LEAVE and RELIEVED take precedence over IN_SERVICE. Periods exist but none covers the date
 * = NOT_IN_SERVICE (for example, before the joining date).
 */
export function serviceStateOn(periods: ServicePeriod[], date: string): ServiceState {
  if (periods.length === 0) return 'UNRECORDED';
  const covering = periods.filter(p => inPeriod(p, date));
  if (covering.some(p => p.status === 'RELIEVED')) return 'RELIEVED';
  if (covering.some(p => p.status === 'ON_LEAVE')) return 'ON_LEAVE';
  if (covering.some(p => p.status === 'IN_SERVICE')) return 'IN_SERVICE';
  return 'NOT_IN_SERVICE';
}

export interface LimitRule { max_weekly_hours: number | null; tolerance_hours: number | null }
export interface EngagementRule { min_weekly_hours: number | null; max_weekly_hours: number | null; max_teaching_days: number | null }

export type LoadVerdict = 'NO_LIMIT' | 'WITHIN' | 'WARNING' | 'BLOCKED';
export interface LoadResult {
  load: number;
  limit: number | null;
  tolerance: number;
  verdict: LoadVerdict;
  remaining: number | null;
  messages: string[];
}

/**
 * Weekly load against the limit.
 *  - An engagement maximum (guest lecturer terms) is a hard maximum: no tolerance applies to it.
 *  - Otherwise the designation limit applies, with its tolerance (tolerance is entered; missing = 0).
 *  - Within limit: WITHIN. Over the limit but within tolerance: WARNING. Beyond tolerance: BLOCKED.
 *  - No limit recorded anywhere: NO_LIMIT (shown to the coordinator, never assumed).
 */
export function classifyWeeklyLoad(load: number, designation: LimitRule | null, engagement: EngagementRule | null): LoadResult {
  const messages: string[] = [];
  if (engagement?.max_weekly_hours != null) {
    const max = engagement.max_weekly_hours;
    const within = load <= max;
    if (!within) messages.push(`Load ${load} is above the engagement maximum ${max}; no tolerance applies`);
    if (engagement.min_weekly_hours != null && load < engagement.min_weekly_hours) messages.push(`Load ${load} is below the engagement minimum ${engagement.min_weekly_hours}`);
    return { load, limit: max, tolerance: 0, verdict: within ? 'WITHIN' : 'BLOCKED', remaining: within ? max - load : load - max, messages };
  }
  const limit = designation?.max_weekly_hours ?? null;
  if (limit == null) {
    return { load, limit: null, tolerance: 0, verdict: 'NO_LIMIT', remaining: null,
      messages: ['No weekly limit is recorded for this designation'] };
  }
  const tolerance = designation?.tolerance_hours ?? 0;
  if (load <= limit) return { load, limit, tolerance, verdict: 'WITHIN', remaining: limit - load, messages };
  if (load <= limit + tolerance) {
    return { load, limit, tolerance, verdict: 'WARNING', remaining: 0,
      messages: [`${load - limit} hour(s) over the limit, within the tolerance of ${tolerance}`] };
  }
  return { load, limit, tolerance, verdict: 'BLOCKED', remaining: 0,
    messages: [`${load - limit} hour(s) over the limit, beyond the tolerance of ${tolerance}`] };
}

/** Teaching days used per week against a maximum. A null maximum is no limit. */
export function checkTeachingDays(days: string[], maxDays: number | null): { verdict: 'NO_LIMIT' | 'WITHIN' | 'BLOCKED'; used: number; message: string | null } {
  const used = new Set(days).size;
  if (maxDays == null) return { verdict: 'NO_LIMIT', used, message: null };
  if (used <= maxDays) return { verdict: 'WITHIN', used, message: null };
  return { verdict: 'BLOCKED', used, message: `Teaches on ${used} days; the maximum is ${maxDays}` };
}

/** Weekly hours of duties and of teaching together. Every item counts (Amendment 05). */
export function sumWeeklyHours(items: Array<{ weekly_hours: number }>): number {
  return Math.round(items.reduce((a, i) => a + Number(i.weekly_hours), 0) * 100) / 100;
}

// ---------- Availability ----------
export interface Window { day_name: string; start_time: string; end_time: string; status: 'AVAILABLE' | 'UNAVAILABLE'; source: 'SUBMITTED' | 'ADMIN_CORRECTED' }

const mins = (t: string) => { const [h, m] = t.slice(0, 5).split(':').map(Number); return h * 60 + m; };

/**
 * Effective availability: a coordinator's correction takes precedence over the submitted entry
 * for the time it covers. The submitted window is cut around the correction; the rest stays in force.
 */
export function effectiveWindows(windows: Window[]): Window[] {
  const corrections = windows.filter(w => w.source === 'ADMIN_CORRECTED');
  const out: Window[] = [...corrections];
  for (const s of windows.filter(w => w.source === 'SUBMITTED')) {
    let pieces: Array<[number, number]> = [[mins(s.start_time), mins(s.end_time)]];
    for (const c of corrections.filter(c => c.day_name === s.day_name)) {
      const cs = mins(c.start_time), ce = mins(c.end_time);
      pieces = pieces.flatMap(([ps, pe]): Array<[number, number]> => {
        if (ce <= ps || cs >= pe) return [[ps, pe]];
        const left: Array<[number, number]> = cs > ps ? [[ps, cs]] : [];
        const right: Array<[number, number]> = ce < pe ? [[ce, pe]] : [];
        return [...left, ...right];
      });
    }
    for (const [ps, pe] of pieces) {
      if (pe > ps) out.push({ ...s, start_time: toHM(ps), end_time: toHM(pe) });
    }
  }
  return out;
}

const toHM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Two submitted windows of different statuses may not partly overlap; one may sit inside the other. */
export function windowsConflict(a: { day_name: string; start_time: string; end_time: string; status: string }, b: { day_name: string; start_time: string; end_time: string; status: string }): boolean {
  if (a.day_name !== b.day_name || a.status === b.status) return false;
  const as = mins(a.start_time), ae = mins(a.end_time), bs = mins(b.start_time), be = mins(b.end_time);
  const overlap = as < be && bs < ae;
  const contains = (as <= bs && be <= ae) || (bs <= as && ae <= be);
  return overlap && !contains;
}
