import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { Notice, Table, dateTimeLabel } from '../components/kit';
import { messageOf } from '../components/Session';

interface Entry {
  id: number;
  created_at: string;
  actor: { username: string; display_name: string } | null;
  action: string;
  table_name: string;
  record_id: string;
  summary: Record<string, unknown> | null;
}

interface Page { entries: Entry[]; next_before_id: number | null }

export default function AuditLog() {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = async (term: string, beforeId?: number, append = false) => {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (term) params.set('q', term);
      if (beforeId != null) params.set('before_id', String(beforeId));
      const page = await api.get<Page>(`/api/admin/audit?${params.toString()}`);
      setEntries(current => append ? [...current, ...page.entries] : page.entries);
      setCursor(page.next_before_id);
      setHasMore(page.next_before_id != null);
    } catch (e) {
      setError(messageOf(e));
    } finally { setLoading(false); }
  };

  useEffect(() => { void load(search); }, [search]);

  const columns = [
    { label: 'When', render: (entry: Entry) => dateTimeLabel(entry.created_at) },
    { label: 'Who', render: (entry: Entry) => entry.actor ? `${entry.actor.display_name} (${entry.actor.username})` : 'System' },
    { label: 'Action', render: (entry: Entry) => <><strong>{entry.action.charAt(0) + entry.action.slice(1).toLowerCase().replaceAll('_', ' ')}</strong><div className="note">{entry.action}</div></> },
    { label: 'Record', render: (entry: Entry) => `${entry.table_name} · ${entry.record_id}` },
    { label: 'Details', render: (entry: Entry) => entry.summary ? <code>{JSON.stringify(entry.summary)}</code> : '—' },
  ];

  return (
    <>
      <div className="card">
        <h2>Search the log</h2>
        <p className="note">Every change and sign-in is recorded here. Newest entries appear first.</p>
        <form className="row" onSubmit={e => { e.preventDefault(); setSearch(query.trim()); }}>
          <label><span>Search actor, action, or record</span>
            <input value={query} onChange={e => setQuery(e.target.value)} maxLength={120} /></label>
          <button className="btn" type="submit" disabled={loading}>Search</button>
        </form>
      </div>
      {error && <Notice msg={{ kind: 'error', text: error }} />}
      <div className="card">
        {loading && entries.length === 0 ? <p className="note" role="status">Loading audit entries…</p> : (
          <Table rows={entries} keyOf={entry => entry.id} empty="No audit entries match this search." columns={columns} />
        )}
        {hasMore && <button className="btn secondary" type="button" disabled={loading}
          onClick={() => cursor != null && void load(search, cursor, true)}>
          {loading ? 'Loading…' : 'Load more'}
        </button>}
      </div>
    </>
  );
}
