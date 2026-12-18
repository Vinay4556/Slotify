import type { NextFunction, Request, Response } from 'express';
import { Store } from '../index.js';
import { resolveSession, PublicUser, hasPermission } from '../identity/service.js';
import { unauthorized, forbidden, HttpError } from './errors.js';
import type { Permission } from '../security/permissions.js';
import type { Row } from '../index.js';

export const COOKIE = 'slotify_session';

export interface Auth { user: PublicUser; session: Row; token: string }
export type AuthedRequest = Request & { auth?: Auth };

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie ?? '';
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return decodeURIComponent(rest.join('='));
  }
  return null;
}

/** Attaches the signed-in user, or fails with 401. */
export function authenticate(store: Store) {
  return async (req: AuthedRequest, _res: Response, next: NextFunction) => {
    try {
      const token = readCookie(req, COOKIE);
      if (!token) throw unauthorized();
      const found = await resolveSession(store, token);
      if (!found) throw unauthorized('Your session has ended. Please sign in again.');
      req.auth = { user: found.user, session: found.session, token };
      next();
    } catch (e) { next(e); }
  };
}

/** Until a new password is set, only the password, sign-out and identity routes are reachable. */
export function passwordChangeGate(allowed: string[]) {
  return (req: AuthedRequest, _res: Response, next: NextFunction) => {
    if (req.auth?.user.must_change_password && !allowed.includes(req.path)) {
      return next(new HttpError(403, 'PASSWORD_CHANGE_REQUIRED', 'Please set a new password before continuing'));
    }
    next();
  };
}

export function requirePermission(store: Store, permission: Permission) {
  return async (req: AuthedRequest, _res: Response, next: NextFunction) => {
    try {
      if (!req.auth) throw unauthorized();
      if (!(await hasPermission(store, req.auth.user.role, permission))) throw forbidden();
      next();
    } catch (e) { next(e); }
  };
}

/** Passes when the role holds any one of the permissions (for actions two roles reach by different grants). */
export function requireAnyPermission(store: Store, permissions: Permission[]) {
  return async (req: AuthedRequest, _res: Response, next: NextFunction) => {
    try {
      if (!req.auth) throw unauthorized();
      for (const permission of permissions) {
        if (await hasPermission(store, req.auth.user.role, permission)) return next();
      }
      throw forbidden();
    } catch (e) { next(e); }
  };
}
