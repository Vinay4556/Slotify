/**
 * First-coordinator setup. Works only when no coordinator exists yet.
 * The password is typed twice in the terminal (hidden), checked against the policy,
 * and stored only as a salted hash. The coordinator must change it at first sign-in.
 *
 * Usage: npx tsx scripts/create-admin.ts [dataFolder]
 */
import path from 'node:path';
import { JsonStore } from '../src/index.js';
import { bootstrapAdmin } from '../src/identity/bootstrap.js';
import { ask } from '../src/cli/prompt.js';

const dataDir = path.resolve(process.argv[2] ?? path.join(process.cwd(), 'data'));
const store = new JsonStore(dataDir);
await store.ensureTables();

const username = await ask('Coordinator username: ');
const displayName = await ask('Full name: ');
const first = await ask('Password (typing is hidden): ', true);
const second = await ask('Type the password again: ', true);
if (first !== second) {
  console.error('The two passwords do not match.');
  process.exit(1);
}
try {
  const created = await bootstrapAdmin(store, { username, displayName, password: first });
  console.log(`Coordinator "${created.username}" created. The password must be changed at first sign-in.`);
} catch (e: any) {
  console.error(e.message ?? e);
  process.exit(1);
}
