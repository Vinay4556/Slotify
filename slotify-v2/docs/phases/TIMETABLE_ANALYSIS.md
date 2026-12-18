# Timetable generation: analysis on generated terms

Each case was generated with five restarts and every result was checked with the independent validator
(the same hard rules, applied to the output alone). Times are on this machine, for one run.

| Case | Requested | Placed | Unplaced | Validator violations | Notes |
|---|---|---|---|---|---|
| A. College-sized: 40 divisions, 200 teachers, 120 rooms, 12 lab rooms | 280 | 280 | 0 | 0 | 4 s |
| B. Tight rooms: 40 divisions, 12 rooms, 2 lab rooms | 280 | 280 | 0 | 0 | 3 s |
| C. Guest lecturers limited to two days | 210 | 210 | 0 | 0 | 4 s |
| D. Heavy: 12 teachers for 40 divisions, 5 rooms, 1 lab room | 280 | 200 | 80 | 0 | budget reached |
| E. Theory only, same load as D | 120 | 120 | 0 | 0 | |

## What the analysis shows
- No case produced a clash: no teacher, room, division or batch double-booked, and no guest over their day limit.
- In D, the 80 unplaced sessions are lab sessions. One lab room taking two batches gives 80 lab times in a week,
  and 160 are needed. Those sessions cannot be placed; the generator is right to leave them out.
- Theory classes under the same load all place (E), so the search is not the limit there.

## Defect found and fixed
- The explanation for an unplaced class listed room reasons from rooms that could never suit it. In D it
  reported "lab not approved" for a lab that was approved. Now a class whose suitable rooms exist but are all
  taken is explained as "all suitable lab times taken" or "teacher or division busy". Covered by a permanent test.

## Not shown by these runs
- Real college data (not available).
- Soft quality under heavy load: quality counts are reported, but not optimised beyond the penalties.
- Whether five restarts are the best trade-off: a larger search may place more sessions in the heavy case;
  it was not tried.
- Guest morning windows and per-person limits under load: only the day limit was exercised here.
