# Requirements status by role

Legend: DECIDED = answered by owner and recorded. OPEN = needs an answer. GAP = not yet asked.

## Admin
| Item | Status |
|---|---|
| Context fixed at start (year, term, department) | DECIDED |
| Import sheets (CSV/Excel), automatic loading, approval for changes | DECIDED (Amendment 01) |
| Column names per department | OPEN (Q11) |
| Shared subjects across departments | OPEN (Q7) |
| Shared rooms and faculty across departments | OPEN (Q8) |
| Lunch 12:30–13:30 (60 min) | DECIDED |
| Number of periods per day | OPEN (Q2) |
| Per-division end time per day | DECIDED |
| Duplicate course code in one department = warning | DECIDED |
| Same course code across departments allowed | DECIDED |
| Override assignment with reason | DECIDED |
| Duty hours (mini project, lab coordinator, first-year) fixed or per person | OPEN (Q9) |
| Other faculty categories besides Associate, Assistant, Guest | OPEN (Q10) |
| Tolerance above limit: always blocked? | OPEN (Q13) |
| Who may approve and publish | OPEN (Q5) |
| First real test department | OPEN (Q12) |
| Admin creates faculty logins and resets passwords | DECIDED |
| Student accounts created from uploaded list; admin can reset | DECIDED |
| Official document signatories and letterhead per department | DECIDED (Phase 13) |

## Coordinator
| Item | Status |
|---|---|
| Generates the timetable (only role) | DECIDED |
| Finalizes semester allocation | DECIDED |
| Reviews admin overrides | DECIDED |
| Limits per category: Associate 20, Assistant 18, Guest 12–14 | DECIDED |
| Tolerance ±2 for Associate and Assistant | DECIDED |
| Guest 14 hour hard maximum, morning only, 4 days | DECIDED |
| Lab time counted in full for each assigned person | DECIDED |
| Coordinator teaching in the same lab: counted in full (confirm for coordinator) | OPEN (Q14) |
| Soft-rule defaults (no same subject twice a day, max two in a row) | OPEN (Amendment 13) |
| One coordinator per department (one coordinator does not cover two) | DECIDED |

## Faculty
| Item | Status |
|---|---|
| Pick exactly three subjects | DECIDED |
| Each pick in a different semester number | DECIDED |
| First valid pick books the subject; others see "Booked" | DECIDED |
| Drop a subject releases its booking | DECIDED |
| Returned form can be corrected and resubmitted | DECIDED |
| Notification only after publication | DECIDED |
| Category, service dates (joining, leave, relieving) | DECIDED |
| Availability: faculty enter own days and time windows; admin may correct with reason | DECIDED |

| Notifications: in-app and email; SMS/WhatsApp later | DECIDED |
| Faculty see own sheet and published timetable only | DECIDED |

## Student
| Item | Status |
|---|---|
| Sees published timetable for own division only | DECIDED |
| Room numbers and faculty names shown? | OPEN (Amendment 13) |
| Admin uploads student list (roll, name, division, semester) via import; students set own password on first sign-in | DECIDED |


## Shared / system
| Item | Status |
|---|---|
| Theory and tutorial sharing: off by default, configurable | DECIDED |
| Projects can share a slot across divisions | DECIDED |
| Labs scheduled from free resources, no forced clash | DECIDED |
| Hard rules H1–H10 (no conflicts) | DECIDED (Amendment 13) |
| Soft quality rules Q1–Q7 | DECIDED (structure); defaults OPEN |
| Stack: React frontend, Node.js backend, OCR for extraction | DECIDED (Amendment 15) |
| Virtual database: JSON files during the build; final database designed after verification | DECIDED (Amendment 18) |
| OCR engine: local (Tesseract) or cloud | OPEN (confirm) |

## Count
- DECIDED: about 35 items
- OPEN: 9 items (Q2, Q5, Q7, Q8, Q9, Q10, Q11, Q12, Q13) plus Q14 and the stack confirmation
- GAP (not yet asked): 7 items
