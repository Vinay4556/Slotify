/**
 * The rules the readiness report knows about. A rule marked NOT_BUILT is reported as NOT_CHECKED
 * until its phase exists, so the report never claims a check that did not run.
 */
export const NOT_BUILT: Array<{ rule_id: string; title: string; phase: string }> = [
  { rule_id: 'H1', title: 'No faculty teaches two sessions at the same time', phase: 'Phase 10 (timetable generation)' },
  { rule_id: 'H2', title: 'No room hosts two sessions at the same time', phase: 'Phase 10 (timetable generation)' },
  { rule_id: 'H3', title: 'No division or batch has two sessions at the same time', phase: 'Phase 10 (timetable generation)' },
  { rule_id: 'H4', title: 'Sessions fall in teaching slots and inside each division\'s end time', phase: 'Phase 10 (timetable generation)' },
  { rule_id: 'H6', title: 'Guest lecturer day limit and morning-only window', phase: 'Phase 10 (needs sessions)' },
  { rule_id: 'H8', title: 'Every required session is placed or its blocker is explained', phase: 'Phase 10 (timetable generation)' },
  { rule_id: 'Q1', title: 'Quality: spread subjects across the day', phase: 'Phase 10 (soft rule)' },
  { rule_id: 'Q2', title: 'Quality: no long single-subject blocks', phase: 'Phase 10 (soft rule)' },
  { rule_id: 'Q3', title: 'Quality: balanced load across the week', phase: 'Phase 10 (soft rule)' },
];
