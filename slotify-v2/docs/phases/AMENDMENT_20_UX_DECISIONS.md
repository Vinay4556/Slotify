# Amendment 20 — UX decisions

## Owner decisions (recorded)
1. The UX reference (screenshots and specification) is for visual reference only. The new
   project is built from scratch; no code from the reference repository is reused.
2. Coordinator screens use Option A: the same layout and look as the admin screens, with fewer
   menu items, because the coordinator does less.

## Effect on the plan
- One shared layout (sidebar, header, footer, page banner, tables, status labels) for Admin,
  Coordinator, Faculty and Student.
- Admin menu: full set of academic and operational pages.
- Coordinator menu: a subset for one department (for example: timetable generation, validation,
  allocation review, preferences review, timetable versions, reports). Exact list confirmed
  when the coordinator screens are designed.
- Faculty and Student menus: their own pages only (Amendment 14 and 05 rules).
- Only the look and layout are shared. Permissions and visible data are set by role on the server.

## Order
- Phase A (foundation and login) is built and then stops for owner approval, as the reference
  specification requires.
