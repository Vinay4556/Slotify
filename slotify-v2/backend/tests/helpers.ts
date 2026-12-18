import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach } from 'node:test';

export async function tempDir(label: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), `slotify-${label}-`));
}

import { JsonStore } from '../src/index.js';
import { createApp } from '../src/http/app.js';
import { ensureDefaultGrants } from '../src/identity/service.js';
import { bootstrapAdmin } from '../src/identity/bootstrap.js';
import type { Server } from 'node:http';

export const ADMIN_PASSWORD = 'Admin2026pass';

const activeServers = new Set<() => Promise<void>>();

afterEach(async () => {
  const close = [...activeServers];
  await Promise.all(close.map(stop => stop()));
});

export async function freshApp(label = 'api') {
  const dir = await tempDir(label);
  const store = new JsonStore(path.join(dir, 'data'));
  await store.ensureTables();
  await ensureDefaultGrants(store);
  await bootstrapAdmin(store, { username: 'admin', displayName: 'Admin User', password: ADMIN_PASSWORD });
  const app = createApp(store, { secureCookies: false });
  const server: Server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  const base = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  let closing: Promise<void> | null = null;
  const close = () => {
    if (!closing) {
      closing = new Promise<void>((resolve, reject) => {
        server.close(error => {
          activeServers.delete(close);
          error ? reject(error) : resolve();
        });
        server.closeAllConnections();
      });
    }
    return closing;
  };
  activeServers.add(close);
  return { store, base, close };
}

/** A tiny client that keeps the session cookie between calls. */
export class Client {
  cookie: string | null = null;
  constructor(private base: string) {}
  async call(method: string, url: string, body?: unknown): Promise<{ status: number; body: any; setCookie: string | null }> {
    const res = await fetch(this.base + url, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(this.cookie ? { cookie: this.cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? parseBody(text) : null, setCookie };
  }
  get(url: string) { return this.call('GET', url); }
  post(url: string, body?: unknown) { return this.call('POST', url, body ?? {}); }
  put(url: string, body?: unknown) { return this.call('PUT', url, body ?? {}); }
  patch(url: string, body?: unknown) { return this.call('PATCH', url, body ?? {}); }
  delete(url: string) { return this.call('DELETE', url); }
}

/** Signs in and, if required, sets a new password so the account is fully usable. */
export async function signIn(base: string, username: string, password: string, newPassword = 'Changed2026pw'): Promise<Client> {
  const c = new Client(base);
  const r = await c.post('/api/auth/login', { username, password });
  if (r.status !== 200) throw new Error(`login failed: ${r.status} ${JSON.stringify(r.body)}`);
  if (r.body.data.user.must_change_password) {
    const cp = await c.post('/api/auth/change-password', { current_password: password, new_password: newPassword });
    if (cp.status !== 200) throw new Error(`change password failed: ${JSON.stringify(cp.body)}`);
  }
  return c;
}

/** Responses are JSON, except printed reports (HTML), which are returned as text. */
function parseBody(raw: string): any {
  try { return JSON.parse(raw); } catch { return raw; }
}
