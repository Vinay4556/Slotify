import { Store } from '../index.js';
import { audit } from '../audit/audit.js';
import { hashPassword, passwordProblem } from '../security/password.js';
import { ensureDefaultGrants } from './service.js';
import { HttpError } from '../http/errors.js';

/**
 * Creates the first coordinator. Refused once any coordinator exists, so it cannot be used
 * to add a second one behind the application's back. The password is stored only as a hash and
 * must be changed at first sign-in.
 */
export async function bootstrapAdmin(store: Store, input: { username: string; displayName: string; password: string }): Promise<{ username: string }> {
  await store.ensureTables();
  const username = input.username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,60}$/.test(username)) throw new HttpError(422, 'VALIDATION', 'Username must be 3 to 60 letters, digits, dot, dash or underscore');
  if (input.displayName.trim().length < 2) throw new HttpError(422, 'VALIDATION', 'Please enter a name');
  const problem = passwordProblem(input.password);
  if (problem) throw new HttpError(422, 'WEAK_PASSWORD', problem);
  const hash = await hashPassword(input.password);
  await ensureDefaultGrants(store);
  await store.transaction(async StoreTx => {
    if ((await StoreTx.list('users')).some(u => u.role === 'ADMIN')) {
      throw new HttpError(409, 'ADMIN_EXISTS', 'A coordinator already exists. Create further users from inside Slotify.');
    }
    const user = await StoreTx.insert('users', {
      username, display_name: input.displayName.trim(), role: 'ADMIN', password_hash: hash,
      must_change_password: true, is_active: true, department_id: null,
    });
    await audit(StoreTx, null, 'ADMIN_CREATED', 'users', user.id, { username });
  });
  return { username };
}
