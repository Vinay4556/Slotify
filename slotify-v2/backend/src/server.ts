import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { JsonStore } from './index.js';
import { PgStore } from './store/pgStore.js';
import type { Store } from './store/types.js';
import { createApp } from './http/app.js';
import { ensureDefaultGrants } from './identity/service.js';

export async function startServer(opts: { dataDir: string; port: number; secureCookies?: boolean; webDir?: string }) {
  const store: Store = process.env.DATABASE_URL
    ? new PgStore(process.env.DATABASE_URL)
    : new JsonStore(opts.dataDir);
  await store.ensureTables();
  await ensureDefaultGrants(store);
  const app = createApp(store, { secureCookies: opts.secureCookies, webDir: opts.webDir });
  return new Promise<{ close: () => Promise<void>; port: number }>(resolve => {
    const server = app.listen(opts.port, () => {
      const addr = server.address();
      resolve({
        // Under Postgres the pool's open sockets hold the process open, so closing the HTTP
        // server also ends the store (file-backed stores have nothing to close).
        close: async () => {
          await new Promise<void>((res, rej) => server.close(e => (e ? rej(e) : res())));
          await store.close?.();
        },
        port: typeof addr === 'object' && addr ? addr.port : opts.port,
      });
    });
  });
}

const invokedFile = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (import.meta.url === invokedFile) {
  const port = Number(process.env.PORT ?? 4000);
  const dataDir = path.resolve(process.env.SLOTIFY_DATA ?? path.join(process.cwd(), 'data'));
  const webDir = path.resolve(process.env.SLOTIFY_WEB ?? path.join(process.cwd(), '..', 'frontend', 'dist'));
  const s = await startServer({ dataDir, port, webDir });
  console.log(`Slotify listening on port ${s.port}`);
}
