# Phase 01 — Identity, roles and academic context

## Goal
Who can sign in, what each role may do, and the academic context (year, term, department) that every
later screen works within.

## Built
- First administrator: `npm run create-admin` (terminal, hidden password, works only when no admin exists).
  Also available as `bootstrapAdmin()` (tested).
- Passwords: salted scrypt hashes; policy is at least 10 characters with letters and digits.
- Sign-in: generic error for wrong password and unknown user; 5 failed attempts lock the account
  for 15 minutes; failed and successful sign-ins are audited.
- Sessions: random token (only its hash is stored); cookie is HttpOnly and SameSite=Strict
  (Secure when NODE_ENV=production); idle timeout 120 minutes; absolute limit 12 hours.
- Forced password change: a new user or a reset user can use only sign-out, `/auth/me` and
  `/auth/change-password` until the password is changed. Changing it ends the user's other sessions.
- Users (admin only): create (generated temporary password shown once), change name, role,
  department, active state; reset password (ends the user's sessions). Cannot deactivate or demote
  yourself; at least one active administrator always remains.
- Roles and permissions: 4 roles and 15 permissions. Default grants are stored as data and can be
  changed by an admin. Administrators must keep `users.manage` and `roles.manage`.
- Department scope: coordinator, faculty and student see only their own department. The check is
  on the server. A request for another department's data gets the same answer as a missing record.
- Academic context per session: year, then term (term must belong to the year; changing the year
  clears a term that no longer fits), then department (scoped roles are pinned to their own; inactive
  departments are refused).
- Academic structure (create and update): departments (deactivate, never delete), academic years,
  terms (inside the year's dates, one ODD and one EVEN per year).
- Every write is audited in the same transaction as the change.

## Endpoints
| Method | Path | Permission |
|---|---|---|
| POST | /api/auth/login | public |
| POST | /api/auth/logout | signed in |
| GET | /api/auth/me | signed in |
| POST | /api/auth/change-password | signed in |
| GET / PUT | /api/context | signed in |
| GET / POST / PATCH | /api/academic/departments | academic.read / academic.write |
| GET / POST | /api/academic/years | academic.read / academic.write |
| GET / POST | /api/academic/terms | academic.read / academic.write |
| GET / POST / PATCH | /api/admin/users | users.manage |
| POST | /api/admin/users/:id/reset-password | users.manage |
| GET / PUT | /api/admin/roles, /api/admin/roles/:role | roles.manage |

## Tests (run: `npm test` in backend): 53 passing
- Store (18, from Phase 0).
- Identity (16): password hashing and policy; default grants (coordinator generates, admin does not);
  first admin only once; generic errors; lockout; session idle and absolute expiry; temporary password;
  reset ends sessions; last-admin protection; grant safety; department rule for roles.
- HTTP (19): cookie flags; generic error; no session means refusal; forced password change;
  password change ends other sessions; logout; coordinator sees only own department; context
  cross-department refusal; context validation; inactive department; term rules; faculty limits;
  role grants; reset flow; self-protection; validation messages; malformed JSON; no caching; no hash leak.

## Verification
- Typecheck: pass. Tests: 53/53 pass.
- Real server started: health, login and forced-password-change gate behave as designed.
- Admin setup command tested with piped input: creates the admin; refuses a second one.

## Known limits (honest)
- Timetable approve and publish permissions are granted to admin by default. This is open question Q5.
- Context does not yet include semester, division or batch. Those arrive in Phase 2.
- No password reset by email yet (Amendment 14 says it comes later, once email is set up).
- No per-address rate limit on sign-in; only the per-account lockout.
- Every request refreshes the session's idle timeout, which is one write per request. Fine for a campus
  now; revisit in Phase 15.
- HTTP only. HTTPS is expected to be terminated in front of the server in production.

## Next
Phase 2 — academic structure: semesters, divisions, batches, term time policy, time slots, planned
division counts (Amendments 05, 10, 11).
