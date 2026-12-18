/**
 * CS department seed for an existing installation that already has an admin user.
 *
 * Seeds, in dependency order:
 *   - CS department
 *   - Designations (Professor, Associate Professor, Assistant Professor)
 *   - Duty types (Teaching, Research, Admin)
 *   - Room types (Classroom, Lab)
 *   - Rooms (two classrooms, one lab) owned by CS
 *   - Academic year 2026-27
 *   - ODD term (Jul-Dec 2026) and EVEN term (Jan-Jun 2027)
 *   - Department scheduling policy for CS
 *   - CS programme (B.Tech CSE) + 2026 curriculum scheme
 *   - Semesters 3-8 for the scheme (ODD: 3,5,7 | EVEN: 4,6,8)
 *   - Administrator user + profile for CS
 *   - Three faculty users + profiles (with designations)
 *
 * Safe to run on a live database: each step checks for an existing record
 * before inserting (by code/username/etc.) and skips it silently.
 *
 * Usage:
 *   npx tsx scripts/seed-cs.ts           (uses ./data, or SLOTIFY_DATA env var)
 */

import path from 'node:path';
import { JsonStore, Tx } from '../src/index.js';
import { ensureDefaultGrants, temporaryPassword } from '../src/identity/service.js';
import { hashPassword } from '../src/security/password.js';
import { audit } from '../src/audit/audit.js';

// ── helpers ────────────────────────────────────────────────────────────────

type Rows = Awaited<ReturnType<Tx['list']>>;

async function upsertByField<K extends string>(
  tx: Tx,
  table: string,
  field: K,
  value: string,
  data: Record<string, unknown>,
): Promise<{ row: Awaited<ReturnType<Tx['get']>> & Record<string, unknown>; created: boolean }> {
  const existing = (await tx.list(table)).find(
    r => String(r[field]).toUpperCase() === value.toUpperCase(),
  );
  if (existing) return { row: existing as never, created: false };
  const row = await tx.insert(table, data);
  return { row: row as never, created: true };
}

// ── main ───────────────────────────────────────────────────────────────────

const dataDir = path.resolve(
  process.env['SLOTIFY_DATA'] ?? path.join(process.cwd(), 'data'),
);

const store = new JsonStore(dataDir);
await store.ensureTables();
await ensureDefaultGrants(store);

// Confirm the admin exists
const adminRow = (await store.list('users')).find(u => u.role === 'ADMIN' && u.is_active);
if (!adminRow) {
  console.error('No active admin user found. Run "npm run create-admin -- ./data" first.');
  process.exit(1);
}
const actorId = Number(adminRow.id);
console.log(`Seeding as admin: "${adminRow.username}"`);

// ── Track created credentials ──────────────────────────────────────────────
const createdUsers: Array<{ role: string; username: string; password: string; note: string }> = [];

await store.transaction(async tx => {

  // ── 1. Department ──────────────────────────────────────────────────────
  const { row: cs, created: csDeptCreated } = await upsertByField(
    tx, 'departments', 'code', 'CS',
    { code: 'CS', name: 'Computer Science and Engineering', is_active: true },
  );
  if (csDeptCreated) await audit(tx, actorId, 'DEPARTMENT_CREATED', 'departments', cs.id, { code: 'CS' });
  console.log(`${csDeptCreated ? '✓' : '·'} Department CS (id=${cs.id})`);
  const deptId = Number(cs.id);

  // ── 2. Designations ───────────────────────────────────────────────────
  const designations: Record<string, number> = {};
  for (const { code, name } of [
    { code: 'PROF', name: 'Professor' },
    { code: 'ASSOC_PROF', name: 'Associate Professor' },
    { code: 'ASST_PROF', name: 'Assistant Professor' },
  ]) {
    const { row, created } = await upsertByField(
      tx, 'designations', 'code', code,
      { code, name, is_active: true },
    );
    if (created) await audit(tx, actorId, 'DESIGNATION_CREATED', 'designations', row.id, { code });
    console.log(`${created ? '✓' : '·'} Designation ${code}`);
    designations[code] = Number(row.id);
  }

  // ── 3. Duty types ─────────────────────────────────────────────────────
  for (const { code, name } of [
    { code: 'TEACHING', name: 'Teaching' },
    { code: 'RESEARCH', name: 'Research' },
    { code: 'ADMIN_DUTY', name: 'Administrative Duty' },
  ]) {
    const { created } = await upsertByField(
      tx, 'duty_types', 'code', code,
      { code, name, is_active: true },
    );
    console.log(`${created ? '✓' : '·'} Duty type ${code}`);
  }

  // ── 4. Room types ─────────────────────────────────────────────────────
  const roomTypes: Record<string, number> = {};
  for (const { code, name, supports_practical } of [
    { code: 'CLASSROOM', name: 'Classroom', supports_practical: false },
    { code: 'LAB', name: 'Computer Lab', supports_practical: true },
  ]) {
    const { row, created } = await upsertByField(
      tx, 'room_types', 'code', code,
      { type_code: code, type_name: name, supports_practical, is_active: true },
    );
    if (created) await audit(tx, actorId, 'ROOM_TYPE_CREATED', 'room_types', row.id, { type_code: code });
    console.log(`${created ? '✓' : '·'} Room type ${code}`);
    roomTypes[code] = Number(row.id);
  }

  // ── 5. Rooms ──────────────────────────────────────────────────────────
  for (const { code, name, type, capacity } of [
    { code: 'CS-101', name: 'CS Classroom 101', type: 'CLASSROOM', capacity: 60 },
    { code: 'CS-102', name: 'CS Classroom 102', type: 'CLASSROOM', capacity: 60 },
    { code: 'CS-LAB1', name: 'CS Computer Lab 1', type: 'LAB', capacity: 30 },
  ]) {
    const { row, created } = await upsertByField(
      tx, 'rooms', 'room_code', code,
      {
        room_code: code, room_name: name,
        room_type_id: roomTypes[type],
        capacity, batch_capacity: type === 'LAB' ? 1 : null,
        equipment: null, location: 'CS Block',
        owner_dept_id: deptId,
        practical_approved: type === 'LAB',
        is_active: true,
      },
    );
    if (created) await audit(tx, actorId, 'ROOM_CREATED', 'rooms', row.id, { room_code: code });
    console.log(`${created ? '✓' : '·'} Room ${code}`);
  }

  // ── 6. Academic year ──────────────────────────────────────────────────
  const { row: year, created: yearCreated } = await upsertByField(
    tx, 'academic_years', 'label', '2026-27',
    { label: '2026-27', start_date: '2026-07-01', end_date: '2027-06-30' },
  );
  if (yearCreated) await audit(tx, actorId, 'YEAR_CREATED', 'academic_years', year.id, { label: '2026-27' });
  console.log(`${yearCreated ? '✓' : '·'} Academic year 2026-27 (id=${year.id})`);
  const yearId = Number(year.id);

  // ── 7. Terms ──────────────────────────────────────────────────────────
  const termDefs = [
    { parity: 'ODD',  start_date: '2026-07-01', end_date: '2026-12-31' },
    { parity: 'EVEN', start_date: '2027-01-01', end_date: '2027-06-30' },
  ] as const;
  const terms: Record<string, number> = {};
  for (const def of termDefs) {
    const existing = (await tx.list('terms')).find(
      t => Number(t.year_id) === yearId && t.parity === def.parity,
    );
    if (existing) {
      console.log(`· Term ${def.parity} 2026-27 (id=${existing.id})`);
      terms[def.parity] = Number(existing.id);
    } else {
      const row = await tx.insert('terms', { year_id: yearId, ...def });
      await audit(tx, actorId, 'TERM_CREATED', 'terms', row.id, { parity: def.parity });
      console.log(`✓ Term ${def.parity} 2026-27 (id=${row.id})`);
      terms[def.parity] = Number(row.id);
    }
  }

  // ── 8. Department scheduling policy ──────────────────────────────────
  const policyExists = await tx.get('department_term_scheduling_policies', deptId);
  if (!policyExists) {
    await tx.insert('department_term_scheduling_policies', {
      dept_id: deptId,
      day_start: '09:00',
      latest_end: '17:00',
      period_minutes: 60,
      working_days: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
      unavailable_windows: [],
      morning_break_start: '11:00',
      lunch_start: '13:00',
    });
    await audit(tx, actorId, 'DEPT_POLICY_CREATED', 'department_term_scheduling_policies', deptId, { dept_id: deptId });
    console.log('✓ Department scheduling policy (09:00-17:00, 1h periods, Mon-Sat)');
  } else {
    console.log('· Department scheduling policy (already exists)');
  }

  // ── 9. Programme ──────────────────────────────────────────────────────
  const { row: prog, created: progCreated } = await upsertByField(
    tx, 'programs', 'program_code', 'BTECH-CSE',
    {
      dept_id: deptId, program_code: 'BTECH-CSE',
      program_name: 'Bachelor of Technology in Computer Science and Engineering',
      degree_label: 'B.Tech', course_level: 'UG',
      max_semesters: 8, is_active: true,
    },
  );
  if (progCreated) await audit(tx, actorId, 'PROGRAM_CREATED', 'programs', prog.id, { program_code: 'BTECH-CSE' });
  console.log(`${progCreated ? '✓' : '·'} Programme BTECH-CSE (id=${prog.id})`);
  const progId = Number(prog.id);

  // ── 10. Curriculum scheme ─────────────────────────────────────────────
  const existingScheme = (await tx.list('curriculum_schemes')).find(
    s => Number(s.program_id) === progId && s.scheme_code === '2021',
  );
  let schemeId: number;
  if (existingScheme) {
    console.log(`· Curriculum scheme 2021 (id=${existingScheme.id})`);
    schemeId = Number(existingScheme.id);
  } else {
    const row = await tx.insert('curriculum_schemes', {
      program_id: progId, scheme_code: '2021',
      effective_from: '2021-07-01', effective_to: null,
      notation: 'HOURS', is_active: true,
    });
    await audit(tx, actorId, 'SCHEME_CREATED', 'curriculum_schemes', row.id, { scheme_code: '2021' });
    console.log(`✓ Curriculum scheme 2021 (id=${row.id})`);
    schemeId = Number(row.id);
  }

  // ── 11. Semesters 3-8 ─────────────────────────────────────────────────
  const parityMap: Record<number, 'ODD' | 'EVEN'> = { 3: 'ODD', 4: 'EVEN', 5: 'ODD', 6: 'EVEN', 7: 'ODD', 8: 'EVEN' };
  const semesterIds: Record<number, number> = {};
  for (const semNo of [3, 4, 5, 6, 7, 8]) {
    const existing = (await tx.list('semesters')).find(
      s => Number(s.scheme_id) === schemeId && Number(s.semester_no) === semNo,
    );
    if (existing) {
      console.log(`· Semester ${semNo} (id=${existing.id})`);
      semesterIds[semNo] = Number(existing.id);
    } else {
      const row = await tx.insert('semesters', {
        scheme_id: schemeId, semester_no: semNo,
        parity: parityMap[semNo], is_active: true,
      });
      await audit(tx, actorId, 'SEMESTER_CREATED', 'semesters', row.id, { semester_no: semNo });
      console.log(`✓ Semester ${semNo} (id=${row.id})`);
      semesterIds[semNo] = Number(row.id);
    }
  }

  // ── 12. Link semesters to terms ───────────────────────────────────────
  const semByParity: Record<string, number[]> = { ODD: [3, 5, 7], EVEN: [4, 6, 8] };
  for (const [parity, semNos] of Object.entries(semByParity)) {
    const termId = terms[parity];
    for (const semNo of semNos) {
      const semId = semesterIds[semNo];
      const existing = (await tx.list('term_program_semesters')).find(
        l => Number(l.term_id) === termId && Number(l.semester_id) === semId,
      );
      if (existing) {
        console.log(`· Term-semester link: ${parity} term ↔ Sem ${semNo}`);
      } else {
        const row = await tx.insert('term_program_semesters', {
          term_id: termId, semester_id: semId,
          planned_division_count: 2, is_active: true,
        });
        await audit(tx, actorId, 'TERM_SEMESTER_LINKED', 'term_program_semesters', row.id,
          { term_id: termId, semester_id: semId });
        console.log(`✓ Term-semester link: ${parity} term ↔ Sem ${semNo}`);
      }
    }
  }

  // ── 13. Administrator user ────────────────────────────────────────────
  const coordUsername = 'cs.coordinator';
  let coordUserId: number;
  const existingCoord = (await tx.list('users')).find(u => u.username === coordUsername);
  if (existingCoord) {
    console.log(`· Administrator user "${coordUsername}" (already exists)`);
    coordUserId = Number(existingCoord.id);
  } else {
    const pw = temporaryPassword();
    const hash = await hashPassword(pw);
    const row = await tx.insert('users', {
      username: coordUsername, display_name: 'CS Administrator',
      role: 'COORDINATOR', password_hash: hash, must_change_password: true,
      is_active: true, department_id: deptId,
    });
    await audit(tx, actorId, 'USER_CREATED', 'users', row.id, { username: coordUsername, role: 'COORDINATOR' });
    console.log(`✓ Administrator user "${coordUsername}"`);
    coordUserId = Number(row.id);
    createdUsers.push({ role: 'COORDINATOR', username: coordUsername, password: pw, note: 'Must change password on first login' });
  }

  // ── 14. Faculty users + profiles ─────────────────────────────────────
  const facultyData = [
    { username: 'cs.faculty1', display_name: 'Dr. Rajesh Kumar',    short_name: 'R. Kumar',  staff_code: 'CS-F01', designation: 'PROF' },
    { username: 'cs.faculty2', display_name: 'Dr. Priya Sharma',    short_name: 'P. Sharma', staff_code: 'CS-F02', designation: 'ASSOC_PROF' },
    { username: 'cs.faculty3', display_name: 'Prof. Arjun Mehta',   short_name: 'A. Mehta',  staff_code: 'CS-F03', designation: 'ASST_PROF' },
  ];
  for (const f of facultyData) {
    let facUserId: number;
    const existingUser = (await tx.list('users')).find(u => u.username === f.username);
    if (existingUser) {
      console.log(`· Faculty user "${f.username}" (already exists)`);
      facUserId = Number(existingUser.id);
    } else {
      const pw = temporaryPassword();
      const hash = await hashPassword(pw);
      const row = await tx.insert('users', {
        username: f.username, display_name: f.display_name,
        role: 'FACULTY', password_hash: hash, must_change_password: true,
        is_active: true, department_id: deptId,
      });
      await audit(tx, actorId, 'USER_CREATED', 'users', row.id, { username: f.username, role: 'FACULTY' });
      console.log(`✓ Faculty user "${f.username}"`);
      facUserId = Number(row.id);
      createdUsers.push({ role: 'FACULTY', username: f.username, password: pw, note: 'Must change password on first login' });
    }

    // Faculty profile (linked to user)
    const existingProfile = (await tx.list('faculty_profiles')).find(
      p => p.staff_code === f.staff_code,
    );
    if (existingProfile) {
      console.log(`· Faculty profile "${f.staff_code}" (already exists)`);
    } else {
      const row = await tx.insert('faculty_profiles', {
        dept_id: deptId, name: f.display_name, short_name: f.short_name,
        staff_code: f.staff_code, email: null,
        designation_id: designations[f.designation],
        teaching_role: 'PRIMARY',
        user_id: facUserId, is_active: true,
      });
      await audit(tx, actorId, 'FACULTY_PROFILE_CREATED', 'faculty_profiles', row.id, { staff_code: f.staff_code });
      console.log(`✓ Faculty profile "${f.staff_code}" → "${f.display_name}"`);
    }
  }

  // ── Done ────────────────────────────────────────────────────────────
  await audit(tx, actorId, 'CS_SEED_COMPLETED', 'departments', cs.id, { dept: 'CS' });
});

console.log('\n── Seed complete ──────────────────────────────────────────');
if (createdUsers.length === 0) {
  console.log('No new users were created (all already existed).');
} else {
  console.log('New accounts created (share passwords securely — they expire on first login):\n');
  console.log(
    `  ${'Role'.padEnd(14)} ${'Username'.padEnd(20)} ${'Temporary password'.padEnd(20)} Note`,
  );
  console.log('  ' + '─'.repeat(80));
  for (const u of createdUsers) {
    console.log(
      `  ${u.role.padEnd(14)} ${u.username.padEnd(20)} ${u.password.padEnd(20)} ${u.note}`,
    );
  }
  console.log('\n  Users must change their password on first login.');
}
