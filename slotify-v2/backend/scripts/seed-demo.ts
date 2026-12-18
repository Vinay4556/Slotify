/**
 * DEMO ONLY. Creates one account for each role, with known passwords, so the screens can be tried.
 * Refuses to run if any account already exists, so it can never touch a real installation.
 * Never use these accounts or passwords on a real server.
 *
 *   npm run seed-demo            (uses ./data, or SLOTIFY_DATA)
 */
import path from 'node:path';
import { JsonStore } from '../src/index.js';
import { ensureDefaultGrants } from '../src/identity/service.js';
import { ROLE_LABELS } from '../src/security/permissions.js';
import { hashPassword } from '../src/security/password.js';
import { audit } from '../src/audit/audit.js';

export const DEMO_ACCOUNTS = [
  { username: 'demo.admin', password: 'DemoAdmin2026', display_name: 'Demo Coordinator', role: 'ADMIN' },
  { username: 'demo.coordinator', password: 'DemoCoord2026', display_name: 'Demo Administrator', role: 'COORDINATOR' },
  { username: 'demo.faculty', password: 'DemoFaculty2026', display_name: 'Demo Faculty', role: 'FACULTY' },
  { username: 'demo001', password: 'DemoStudent2026', display_name: 'Demo Student', role: 'STUDENT' },
] as const;

export async function seedDemo(dataDir: string): Promise<void> {
  const store = new JsonStore(dataDir);
  await store.ensureTables();
  await ensureDefaultGrants(store);
  if ((await store.list('users')).length > 0) {
    throw new Error('Accounts already exist here. The demo accounts are only for an empty, test installation.');
  }
  const hashes = new Map<string, string>();
  for (const a of DEMO_ACCOUNTS) hashes.set(a.username, await hashPassword(a.password));
  await store.transaction(async tx => {
    const dept = await tx.insert('departments', { code: 'CS', name: 'Computer Science and Engineering (demo)', is_active: true });
    const ids = new Map<string, number>();
    for (const a of DEMO_ACCOUNTS) {
      const u = await tx.insert('users', { username: a.username, display_name: a.display_name, role: a.role,
        password_hash: hashes.get(a.username), must_change_password: false, is_active: true,
        department_id: a.role === 'ADMIN' ? null : Number(dept.id) });
      ids.set(a.username, Number(u.id));
    }
    await tx.insert('faculty_profiles', { dept_id: Number(dept.id), name: 'Demo Faculty', short_name: 'Demo F', staff_code: 'DEMO-F1',
      designation_id: null, user_id: ids.get('demo.faculty'), is_active: true });
    await tx.insert('student_profiles', { dept_id: Number(dept.id), roll_no: 'DEMO001', name: 'Demo Student', semester_id: null,
      section_id: null, user_id: ids.get('demo001'), is_active: true });
    await audit(tx, null, 'DEMO_ACCOUNTS_CREATED', 'users', 'demo', { usernames: DEMO_ACCOUNTS.map(a => a.username) });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dataDir = path.resolve(process.env.SLOTIFY_DATA ?? path.join(process.cwd(), 'data'));
  try {
    await seedDemo(dataDir);
    console.log('Demo accounts created (DEMO ONLY, never on a real server):');
    for (const a of DEMO_ACCOUNTS) console.log(`  ${ROLE_LABELS[a.role].padEnd(12)} ${a.username.padEnd(18)} ${a.password}`);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
