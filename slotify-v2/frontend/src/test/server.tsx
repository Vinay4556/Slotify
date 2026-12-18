/** A small stand-in for the backend, so screens can be tested without a running server. */
export interface Route { method: string; path: RegExp | string; reply: (body: unknown, url: string) => { status?: number; data?: unknown; error?: { code: string; message: string; details?: unknown } } }

export function installFetch(routes: Route[]) {
  const calls: Array<{ method: string; url: string; body: unknown }> = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    const route = routes.find(r => r.method === method && (typeof r.path === 'string' ? r.path === url : r.path.test(url)));
    if (!route) return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'No such route in the test server' } }), { status: 404 });
    const out = route.reply(body, url);
    if (out.error) return new Response(JSON.stringify({ error: out.error }), { status: out.status ?? 400 });
    return new Response(JSON.stringify({ data: out.data ?? null }), { status: out.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = original; } };
}

export const meReply = (over: Partial<{ role: string; display_name: string; must_change_password: boolean; permissions: string[] }> = {}) => ({
  user: { id: 1, username: 'person', display_name: over.display_name ?? 'Test Person', role: over.role ?? 'COORDINATOR',
    department_id: 1, is_active: true, must_change_password: over.must_change_password ?? false },
  permissions: over.permissions ?? ['academic.read'],
});
