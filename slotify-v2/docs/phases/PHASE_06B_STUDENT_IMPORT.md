# Phase 06B — Student list through the import centre

## Built
- Upload a student list for one term and semester (CSV or Excel), admin only.
- Columns: roll number, name, division (optional). Division is matched to the division of that semester
  and term; an unknown division is a problem row.
- Preview: NEW, SAME, CHANGED, PROBLEMS (row-numbered), students missing from the list (kept).
- Approval: creates a student profile and a student account per new student. The account has NO password.
  Changed students are updated only if still at the previewed version. Nobody is deleted.
- Activation (Amendment 14): a student signs in for the first time by activating with the roll number and
  choosing a password (POST /api/auth/activate). Works only for an account with no password yet.
  Sign-in before activation is refused with ACTIVATION_REQUIRED.

## Decisions to confirm with the owner
1. Activation by roll number alone means that anyone who knows a roll number can activate that account
   before the student does. A safer option: a one-time code sent to the student's phone or email, or
   activation only from the college office. Until decided, the risk is accepted in the design.
2. Students' names and roll numbers are not in the scans. Test data is invented and labelled TEST_ONLY.

## Tests: 217 passing (6 new)

## Phase 6 status
- Done: rooms, curriculum, faculty list, student list.
- Still to build: subjects list (the shared catalogue is currently entered by hand), and the elective choices
  from the Google Form.
