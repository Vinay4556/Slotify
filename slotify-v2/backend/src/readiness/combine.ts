/**
 * Readiness combination (Phase 9). Pure.
 *  - ERROR from any check is a BLOCKER (must be fixed).
 *  - WARNING is shown for review; it does not block.
 *  - A rule whose check is not built yet is NOT_CHECKED, and it blocks readiness: a timetable may not be
 *    reported as ready while a required check is unsupported.
 *  - PASSED is only reported for a rule that ran and found nothing.
 */
export type RuleStatus = 'PASSED' | 'WARNING' | 'BLOCKER' | 'NOT_CHECKED';

export interface RuleResult {
  rule_id: string;
  title: string;
  status: RuleStatus;
  messages: string[];
  records?: string[];
}

export interface ReadinessSummary {
  ready: boolean;
  counts: { passed: number; warnings: number; blockers: number; not_checked: number };
  blockers: RuleResult[];
  warnings: RuleResult[];
  not_checked: RuleResult[];
  passed: RuleResult[];
}

export function combine(results: RuleResult[]): ReadinessSummary {
  const blockers = results.filter(r => r.status === 'BLOCKER');
  const warnings = results.filter(r => r.status === 'WARNING');
  const notChecked = results.filter(r => r.status === 'NOT_CHECKED');
  const passed = results.filter(r => r.status === 'PASSED');
  return {
    ready: blockers.length === 0 && notChecked.length === 0,
    counts: { passed: passed.length, warnings: warnings.length, blockers: blockers.length, not_checked: notChecked.length },
    blockers, warnings, not_checked: notChecked, passed,
  };
}

/** Turns a list of check messages into one rule result. */
export function fromMessages(rule_id: string, title: string, messages: Array<{ severity: 'ERROR' | 'WARNING' | 'INFO'; message: string }>): RuleResult {
  const errors = messages.filter(m => m.severity === 'ERROR').map(m => m.message);
  const warns = messages.filter(m => m.severity === 'WARNING').map(m => m.message);
  if (errors.length) return { rule_id, title, status: 'BLOCKER', messages: [...errors, ...warns] };
  if (warns.length) return { rule_id, title, status: 'WARNING', messages: warns };
  return { rule_id, title, status: 'PASSED', messages: [] };
}
