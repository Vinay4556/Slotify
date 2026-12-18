import { randomBytes, createHash } from 'node:crypto';
import type { Row, StoreTx } from '../store/types.js';

/** Idle timeout and absolute lifetime for a login session. */
export const IDLE_MINUTES = 120;
export const ABSOLUTE_HOURS = 12;
const SESSION_REFRESH_INTERVAL_MS = 60_000;

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface NewSession { token: string; row: Row }

/** Creates a session. The raw token is returned once; only its hash is stored. */
export async function createSession(tx: StoreTx, userId: number, nowMs: number): Promise<NewSession> {
  const token = randomBytes(32).toString('base64url');
  const row = await tx.insert('sessions', {
    token_hash: sha256(token),
    user_id: userId,
    expires_at: new Date(nowMs + IDLE_MINUTES * 60_000).toISOString(),
    absolute_until: new Date(nowMs + ABSOLUTE_HOURS * 3_600_000).toISOString(),
    year_id: null, term_id: null, department_id: null, semester_id: null, section_id: null,
  });
  return { token, row };
}

/** True when the session is still usable at `nowMs`. */
export function isSessionLive(row: Row, nowMs: number): boolean {
  return Date.parse(row.expires_at) > nowMs && Date.parse(row.absolute_until) > nowMs;
}

/** Idle timeout is refreshed on each request, never past the absolute lifetime. */
export function refreshedExpiry(row: Row, nowMs: number): string {
  const idle = nowMs + IDLE_MINUTES * 60_000;
  return new Date(Math.min(idle, Date.parse(row.absolute_until))).toISOString();
}

export function shouldRefreshSession(row: Row, nowMs: number): boolean {
  const nextExpiry = refreshedExpiry(row, nowMs);
  return nextExpiry !== row.expires_at &&
    Date.parse(row.expires_at) - nowMs <= IDLE_MINUTES * 60_000 - SESSION_REFRESH_INTERVAL_MS;
}
