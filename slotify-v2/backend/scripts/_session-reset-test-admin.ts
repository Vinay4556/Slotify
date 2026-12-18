import { JsonStore } from '../src/index.js';
import { hashPassword } from '../src/security/password.js';

const dataDir = process.env.SLOTIFY_DATA;
if (!dataDir) throw new Error('SLOTIFY_DATA must point to the isolated test copy.');
const store = new JsonStore(dataDir);
const admin = (await store.list('users')).find(user => user.role === 'ADMIN' && user.is_active);
if (!admin) throw new Error('No active admin in copied test data.');
const password_hash = await hashPassword('TestOnlyPass2026!');
await store.transaction(tx => tx.update('users', admin.id, {
  username: 'slotify.test.admin',
  password_hash,
  must_change_password: false,
}));
console.log('Test-only admin access enabled in isolated copy.');
