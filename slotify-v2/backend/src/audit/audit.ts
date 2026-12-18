import type { Row, Store, StoreTx } from '../store/types.js';

/**
 * Records one audit entry inside the given transaction. Because it is written in the same
 * commit as the change, a change can never be saved without its audit entry, or the reverse.
 */
export async function audit(
  tx: StoreTx,
  actorId: number | null,
  action: string,
  table: string,
  recordId: string | number,
  summary: Record<string, unknown> | null = null,
): Promise<Row> {
  return tx.insert('audit_log', {
    actor_id: actorId,
    action,
    table_name: table,
    record_id: String(recordId),
    summary,
  });
}

export async function listAuditEntries(store: Store, options: { beforeId?: number; limit: number; query?: string }) {
  const [entries, users] = await Promise.all([store.list('audit_log'), store.list('users')]);
  const usersById = new Map(users.map(user => [Number(user.id), user]));
  const query = options.query?.trim().toLocaleLowerCase() ?? '';
  const filtered = entries
    .filter(entry => options.beforeId == null || Number(entry.id) < options.beforeId)
    .map(entry => {
      const actor = entry.actor_id == null ? null : usersById.get(Number(entry.actor_id));
      return {
        id: Number(entry.id),
        created_at: String(entry.created_at),
        actor_id: entry.actor_id == null ? null : Number(entry.actor_id),
        actor: actor ? { username: String(actor.username), display_name: String(actor.display_name) } : null,
        action: String(entry.action),
        table_name: String(entry.table_name),
        record_id: String(entry.record_id),
        summary: entry.summary ?? null,
      };
    })
    .filter(entry => !query || [
      entry.action, entry.table_name, entry.record_id,
      entry.actor?.username ?? '', entry.actor?.display_name ?? '',
    ].some(value => value.toLocaleLowerCase().includes(query)))
    .sort((a, b) => b.id - a.id);
  const page = filtered.slice(0, options.limit);
  return {
    entries: page,
    next_before_id: filtered.length > page.length ? page[page.length - 1]?.id ?? null : null,
  };
}
