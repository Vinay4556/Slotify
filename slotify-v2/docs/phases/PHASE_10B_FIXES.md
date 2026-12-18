# Phase 10B — Fixes to the first generator

## 1. Quality rules: balanced week and gaps (done)
- Q3 balanced week: a division's sessions on one day should not exceed its fair share (ceiling of
  sessions divided by teaching days). Penalised in the search; counted in the quality summary.
- Q4 gaps: a single empty slot between two classes of the same division on the same day is penalised and counted.
- Note: slots are teaching slots only, so a gap across lunch is not counted as a gap.

## 2. Guest morning window (done, per person)
- The guest engagement record now holds `morning_until` (HH:MM). The generator will not place a class for that
  teacher that ends after it. Set per person, as Amendment 17 requires.

## 3. "Best timetable" (done, fixed restarts)
- The search runs 5 times with different fixed orderings and keeps the best (most sessions placed, then lowest
  penalty). The number of restarts is fixed, so results remain repeatable. The result reports which restart won.

## 4. Size (measured on generated data, not on the college's data)
- Test: 60 divisions, 300 teachers, 150 rooms, 360 weekly sessions.
- Result: all 360 placed, no clashes, about 5 to 7 seconds for one search run (five restarts in the service:
  roughly 25 to 35 seconds). The real college data may be harder (lab batches, shared teachers, tight rooms).
- Two fixes were needed to reach this result: (a) every suitable room is now considered, instead of a fixed
  few that all looked the same; (b) the search stops only when every session is placed, instead of stopping
  at the first full path that skipped sessions.

## 5. Real data
- Not done here: it needs the college's actual term data. Once supplied, the same generator runs on it.

## 6. Readiness report (done)
- A saved timetable is shown as checked (hard rules and quality rules) while it is current.
- If anything it depends on changes after it was saved, the report shows TIMETABLE-CURRENT as a blocker.
- The generator's own gate ignores these timetable rules, so an old draft never prevents a new one.

## 7. Screen (not done; belongs to the portals phase)

## Defects found while testing this round
- The search counted every rejected room as a step, so a busy time used up the budget.
- The search stopped at the first full path even if it had skipped sessions.
- Only six rooms were considered per time, so at most six classes could run at once.

## Tests: 278 passing
