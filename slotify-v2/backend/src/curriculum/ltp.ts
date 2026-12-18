/**
 * Reads a printed L-T-P figure and suggests the parts (components) of a subject.
 *
 * Confirmed from the college's Semester V curriculum and the B-division timetable:
 *   L: each lecture credit is one 60-minute theory session a week (L=3 -> 3 sessions; L=4 -> 4 sessions).
 *   T: each tutorial credit is one 60-minute tutorial session a week.
 *   P: each practical credit is 2 contact hours a week, taken as ONE block, not split across days
 *      (P=1 -> one 2-hour lab; P=1.5 -> one 3-hour lab, as Deep Learning Lab runs on Tuesday).
 *
 * The factor and the session length are inputs, so a department whose sheets differ can change them.
 * Nothing here is saved: these are suggestions for the coordinator to check, because the printed figure
 * does not always tell the whole story (for example a subject printed 0-0-0 that still has one class a week).
 */
export interface LtpRule {
  /** Contact hours per practical credit. Confirmed as 2 for this college. */
  practical_hours_per_credit: number;
  /** Minutes in one theory or tutorial session. */
  class_minutes: number;
  /** A practical is one block a week; false would split it into class_minutes sessions. */
  practical_as_one_block: boolean;
}
export const DEFAULT_LTP_RULE: LtpRule = { practical_hours_per_credit: 2, class_minutes: 60, practical_as_one_block: true };

export interface SuggestedComponent {
  component_type: 'THEORY' | 'TUTORIAL' | 'LAB';
  weekly_hours: number;
  session_minutes: number;
  sessions_per_week: number;
  from: string;          // which part of the figure it came from, e.g. "L=3"
}
export interface LtpReading {
  parsed: { L: number; T: number; P: number } | null;
  components: SuggestedComponent[];
  notes: string[];       // things the coordinator must decide; never applied automatically
}

/** Accepts "3-0-1", "3 - 0 - 1", "0-0-1.5". Anything else is not understood. */
export function parseLtp(text: string | null | undefined): { L: number; T: number; P: number } | null {
  if (!text) return null;
  const m = /^\s*(\d+(?:\.\d+)?)\s*[-–/]\s*(\d+(?:\.\d+)?)\s*[-–/]\s*(\d+(?:\.\d+)?)\s*$/.exec(String(text));
  if (!m) return null;
  const [L, T, P] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (![L, T, P].every(n => Number.isFinite(n) && n >= 0 && n <= 20)) return null;
  return { L, T, P };
}

export function suggestComponents(printed: string | null | undefined, rule: LtpRule = DEFAULT_LTP_RULE): LtpReading {
  const parsed = parseLtp(printed);
  if (!parsed) {
    return { parsed: null, components: [], notes: printed
      ? [`The L-T-P figure "${printed}" could not be read. Enter the hours by hand.`]
      : ['No L-T-P figure is printed for this subject. Enter the hours by hand.'] };
  }
  const notes: string[] = [];
  const components: SuggestedComponent[] = [];
  const whole = (n: number) => Math.abs(n - Math.round(n)) < 1e-9;

  for (const [key, type] of [['L', 'THEORY'], ['T', 'TUTORIAL']] as Array<['L' | 'T', 'THEORY' | 'TUTORIAL']>) {
    const credits = parsed[key];
    if (credits <= 0) continue;
    if (!whole(credits)) notes.push(`${key}=${credits} is not a whole number of classes a week; check the hours.`);
    components.push({ component_type: type, weekly_hours: credits, session_minutes: rule.class_minutes,
      sessions_per_week: Math.round(credits), from: `${key}=${credits}` });
  }
  if (parsed.P > 0) {
    const hours = Math.round(parsed.P * rule.practical_hours_per_credit * 100) / 100;
    const minutes = rule.practical_as_one_block ? Math.round(hours * 60) : rule.class_minutes;
    components.push({ component_type: 'LAB', weekly_hours: hours, session_minutes: minutes,
      sessions_per_week: rule.practical_as_one_block ? 1 : Math.round((hours * 60) / rule.class_minutes), from: `P=${parsed.P}` });
    if (rule.practical_as_one_block && minutes > 240) {
      notes.push(`P=${parsed.P} suggests a ${hours}-hour block, which is longer than one session can be. Split it by hand.`);
    }
  }
  if (components.length === 0) {
    notes.push('The printed figure is 0-0-0, yet the subject may still have a class (for example one contact hour). Enter the hours by hand.');
  }
  return { parsed, components, notes };
}
