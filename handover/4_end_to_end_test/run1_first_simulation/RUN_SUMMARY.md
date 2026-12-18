# TEST / SIMULATED END-TO-END RUN - Computer Science (CS101), Sem 3, 5, 7, ODD term 2026-27

**NOT AN OFFICIAL TIMETABLE. NOT PUBLISHED. NOT FOR STUDENTS OR FACULTY.**

## What was run
Isolated JSON databases only. The real project data (50 files) was checksum-verified unchanged after the run.
* **Copy A** (port 4200): reference setup, imports, 25 faculty accounts, simulated preferences, coordinator review, FAFA run under documented limits (infeasible).
* **Copy B** (port 4201): sensitivity run with a TEST-ONLY workload ceiling of 24 h. Allocation completed through the coordinator assignment route, timetable generated, approved in the test copy. Not published.

## Results
| Stage | Result |
|---|---|
| Academic structure | Existing CS101 records used (programme, scheme, ODD term, Sem 3/5/7, divisions A-D) |
| Import Centre (rooms, subjects, curriculum, students) | 11 rooms, 24 subjects, 16 lines, 48 students: zero problems |
| Import Centre (faculty, reserved emails) | 25 rows rejected by rule (only @kletech.ac.in accepted) |
| Faculty accounts | 25 profiles and 25 linked logins (simulated emails written to isolated DB only) |
| Faculty sign-in and self-only access | Confirmed |
| Simulated preferences | 16 submitted (48 picks); 9 blocked by the 3-faculty-per-subject cap |
| Booking cap | Confirmed: refused with 409 BOOKED |
| Coordinator review | 1 return and resubmit; 16 accepted |
| FAFA, documented limits (18+2 h) | INFEASIBLE, 0 of 92 audiences covered; infeasibility proven at 22 h |
| FAFA, test ceiling 24 h | Complete allocation found (search budget reached, not proven optimal); product refuses to apply it |
| Allocation entered via assign route | 92 of 92 accepted; finalized |
| Timetable (draft) | 192 of 216 sessions placed; 24 lab sessions missing |
| Independent checks | 0 faculty clashes, 0 room clashes, 0 division clashes, 0 lunch conflicts, 0 unsuitable rooms; theory and tutorial hours complete; every session uses its assigned teacher |
| System validation | 0 violations |
| Missing hours | 48 division-hours of lab: SDP 20ECSW401 26, mini project 25ECSW301 10, OSPP lab 25ECSC209 4, CNS lab 25ECSC304 4, WMN lab 25ECSC312 2, MCES lab 26ECSC313 2 |
| Reports | 12 class timetables, 3 allotments, faculty workload, curriculum: generated (labelled copies provided) |
| Approval (test copy only) | Submitted and approved in the test copy. Not published. |
| Faculty access to draft | 403 FORBIDDEN |

## Findings for the product (for the owner to decide)
1. Workload limit: the documented 18 +/- 2 cannot cover 304 weekly hours with 16 eligible faculty.
2. The 3-faculty-per-subject cap (Amendment 24) limits the pool to 16 teachers in total.
3. Amendment 24's "different semester" rule is not enforced: 7 submissions had two picks in one semester and were accepted.
4. FAFA cannot finish within the API's budget for this size (92 audiences). A budget-exhausted preview is always refused, so the "accept sub-optimal" option is unreachable.
5. A division with no recorded strength blocks all placement (ROOM_CAPACITY_UNKNOWN) with no clear message.
6. Elective PE1 cannot be entered without a curriculum slot line, and the system cannot place two elective options in one slot.
7. The options list shows a faculty member's own unsubmitted draft as "MINE".
8. Division home rooms are not set; they are warnings only.

## Provisional or assumed (test only)
Simulated emails, designations, workload limits (test ceiling 24 h), staff codes, teaching roles, room capacities and availability, time grid (08:00-17:30, lunch 12:30-13:30, Mon-Fri), lab hours (printed L-T-P rule), division strength (student list count: 4), CS to CS101 mapping.

## Not done
Publication, faculty views of a published timetable, and tests against real data. None were run, deliberately.
