# Amendment 19 — UX reference (UXPilot export 29 Oct 2026)

## What was received
1. A UI/UX redesign specification (for an existing Slotify repository: React, TypeScript, Vite,
   Tailwind, Node.js, Express, MySQL).
2. A PDF with five screens: login, admin dashboard, departments, validation and conflicts,
   timetable versions.

## How it is used
- The screens are a VISUAL reference for the new frontend (layout, colours, spacing, component
  style). The new project is built from scratch (Amendment 18), so the old repository is not reused.
- The specification's process rules are adopted: shared design tokens, one theme for all roles,
  phase-by-phase approval, no mock data presented as live, no database writes during UI work.

## Adopted from the reference
- Red and white identity (primary #C8102E, dark red #9E0B23, light tint #FDECEE, off-white #F8F8F8).
- Dark sidebar with the active item in red; top red strip; header with user name and role.
- Split-screen login: dark campus panel on the left, red panel with a white login card on the right.
- Compact, readable tables with off-white headers and red-tinted hover.
- Status labels with text, not colour alone.
- Validation page: list of issues on the left, selected issue detail on the right.
- Timetable page: versions list on the left, weekly grid on the right, with a clear lifecycle line.

## Changes required before using the reference (must NOT appear in the product)
1. "SAMPLE DATA" and "Live statistics from the database" appear together. Show real data
   only; label sample data as sample in test builds only.
2. "Automatic generator: not implemented yet", "coming soon" buttons, and "Approval and
   publishing are not implemented yet" are build-status notes, not user-facing text.
   Show disabled buttons with a reason instead, or hide them until the feature exists.
3. "STATE PREVIEWS (DEV ONLY)" must be removed from production screens.
4. "Period times ... provisional (VERIFY)" is internal wording. Use a neutral status
   (for example "Times not yet confirmed") and show it only where data is unverified.
5. Placeholder text such as "KLE TECH logo placeholder" and "Faculty 1 (Dr. Rajesh K.)" must be
   replaced by the verified logo and real data, not kept.
6. Footer copyright "© 2024 Slotify" should use the current year and the verified product name.
7. The reference shows Admin only. The project also has COORDINATOR (one per department),
   FACULTY and STUDENT. Each needs its own navigation under the same theme.
8. Login: the reference uses username or email. Our decisions: admin-created faculty logins,
   students sign in with roll number and set their own password on first sign-in (Amendment 14).
   The login screen must support both.
9. "Generate timetable" is a coordinator action (Amendment 03). It must not appear on the
   admin screen as a working action.
10. Admin dashboard quick links should match our final admin menu, not the old menu.

## Process rules from the specification (adopted)
- Phase A (shared foundation and login) first, then stop for approval before other screens.
- Check the layout at 1440, 1024, 768 and 375 px.
- Accessibility: keyboard focus, labels on all inputs, text labels with colour.
- No fake success messages; show confirmations only after the real action succeeds.

## Open questions
1. Confirm: the reference is for the new from-scratch frontend, not the old repository.
2. Should the Coordinator portal use the Admin layout (same sidebar, fewer items)?
3. Is the KLE logo file available as a verified image, or should a placeholder stay until it is?
