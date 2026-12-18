# Phase 06A — Faculty list through the import centre

## Current behavior
- Upload a CSV or Excel faculty list for one department, admin only.
- Required columns: Staff Code, Faculty Name, Designation, and College Email ID. Email must be valid and
  end in `@kletech.ac.in`; the designation must already exist.
- Preview: NEW, SAME, CHANGED (old and new side by side), PROBLEMS (row-numbered), and profiles missing
  from the list (kept, never deleted).
- Re-import matches by staff code or email, updates eligible existing profiles and linked Faculty accounts,
  and prevents duplicate staff codes, email addresses, and login links.
- Each valid row saves independently. A row-wise report identifies apply-time failures without rolling back
  unrelated successful rows.
- New profiles receive linked Faculty accounts that use institutional email as the login ID. Passwords are
  securely hashed and are not revealed by import. An administrator must issue a one-time password through
  Users; the faculty member must change it at first sign-in.
- No email verification, invitations, activation links, or automated password-reset emails are sent.
- Department-scoped mapping templates remain supported.

## Data
- `backend/tests/fixtures/faculty_sem5B_UNVERIFIED.csv` exercises the required columns and account creation.
  The import requires staff codes, designations, and institutional emails; it does not infer missing values.
