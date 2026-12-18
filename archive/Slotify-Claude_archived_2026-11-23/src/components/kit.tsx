/**
 * Shared building blocks for the setup screens, so every screen loads, shows errors, and submits forms
 * the same way. A form never sends an empty optional field: it is left out, so the server applies its rule.
 */
import { useCallback, useEffect, useState, ReactNode } from 'react';
import { api } from '../api/client';
import { messageOf } from './Session';

export interface Msg { kind: 'ok' | 'error' | 'warn'; text: string; list?: string[] }

export function Notice({ msg }: { msg: Msg | null }) {
  if (!msg) return null;
  return (
    <div className={`msg ${msg.kind}`} role="alert">
      {msg.text}
      {msg.list && <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{msg.list.map((m, i) => <li key={i}>{m}</li>)}</ul>}
    </div>
  );
}

/** Loads a list from the server; `path` null means "nothing chosen yet". */
export function useList<T>(path: string | null) {
  const [rows, setRows] = useState<T[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (path == null) { setRows([]); return; }
    setLoading(true);
    try { setRows((await api.get<T[]>(path)) ?? []); setError(''); }
    catch (e) { setRows([]); setError(messageOf(e)); }
    finally { setLoading(false); }
  }, [path]);
  useEffect(() => { void reload(); }, [reload]);
  return { rows, reload, error, loading };
}

export interface Option { value: string | number; label: string }
export interface FieldSpec {
  name: string; label: string;
  type: 'text' | 'number' | 'date' | 'time' | 'select' | 'checkbox' | 'password';
  options?: Option[]; required?: boolean; placeholder?: string; hint?: string; step?: string;
}

/** Converts form text into the values the server expects; empty optional fields are left out. */
export function toBody(fields: FieldSpec[], values: Record<string, string | boolean>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = values[f.name];
    if (f.type === 'checkbox') { out[f.name] = !!v; continue; }
    const text = typeof v === 'string' ? v.trim() : '';
    if (text === '') continue;
    if (f.type === 'number') out[f.name] = Number(text);
    else if (f.type === 'select') {
      const opt = (f.options ?? []).find(o => String(o.value) === text);
      out[f.name] = opt && typeof opt.value === 'number' ? Number(text) : text;
    } else out[f.name] = text;
  }
  return out;
}

export function QuickForm({ title, fields, submitLabel, onSubmit, intro }: {
  title?: string; fields: FieldSpec[]; submitLabel: string; intro?: ReactNode;
  onSubmit: (body: Record<string, unknown>) => Promise<string | void>;
}) {
  const empty = () => Object.fromEntries(fields.map(f => [f.name, f.type === 'checkbox' ? false : ''])) as Record<string, string | boolean>;
  const [values, setValues] = useState<Record<string, string | boolean>>(empty);
  const [msg, setMsg] = useState<Msg | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    try {
      const done = await onSubmit(toBody(fields, values));
      setMsg({ kind: 'ok', text: done || 'Saved.' });
      setValues(empty());
    } catch (err) { setMsg({ kind: 'error', text: messageOf(err) }); }
    finally { setBusy(false); }
  };
  return (
    <form className="card quick-form" onSubmit={submit} aria-label={title ?? submitLabel}>
      {title && <h2>{title}</h2>}
      {intro}
      <Notice msg={msg} />
      <div className="row quick-form-fields">
        {fields.map(f => (
          <label key={f.name} style={f.type === 'checkbox' ? { flex: '0 0 auto' } : undefined}>
            <span>{f.label}{f.required ? ' *' : ''}</span>
            {f.type === 'select' ? (
              <select value={String(values[f.name] ?? '')} required={f.required}
                onChange={e => setValues({ ...values, [f.name]: e.target.value })}>
                <option value="">{f.required ? 'Choose' : '—'}</option>
                {(f.options ?? []).map(o => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
              </select>
            ) : f.type === 'checkbox' ? (
              <input type="checkbox" checked={!!values[f.name]} style={{ width: 'auto' }}
                onChange={e => setValues({ ...values, [f.name]: e.target.checked })} />
            ) : (
              <input type={f.type} value={String(values[f.name] ?? '')} required={f.required} placeholder={f.placeholder}
                step={f.step} onChange={e => setValues({ ...values, [f.name]: e.target.value })} />
            )}
            {f.hint && <span className="note">{f.hint}</span>}
          </label>
        ))}
      </div>
      <button className="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
    </form>
  );
}

export interface Column<T> { label: string; render: (row: T) => ReactNode; width?: number }
export function Table<T>({ rows, columns, empty, keyOf }: { rows: T[]; columns: Column<T>[]; empty: string; keyOf: (r: T) => string | number }) {
  if (rows.length === 0) return <p className="note">{empty}</p>;
  return (
    <div className="scroll">
      <table>
        <thead><tr>{columns.map(c => <th key={c.label} style={c.width ? { width: c.width } : undefined}>{c.label}</th>)}</tr></thead>
        <tbody>{rows.map(r => <tr key={keyOf(r)}>{columns.map(c => <td key={c.label}>{c.render(r)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
}

export function Tabs({ tabs }: { tabs: Array<{ key: string; label: string; body: () => ReactNode }> }) {
  const [active, setActive] = useState(tabs[0]?.key ?? '');
  const current = tabs.find(t => t.key === active) ?? tabs[0];
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Page sections">
        {tabs.map(t => (
          <button key={t.key} id={`tab-${t.key}`} type="button" role="tab" aria-controls={`panel-${t.key}`} tabIndex={t.key === current?.key ? 0 : -1} aria-selected={t.key === current?.key}
            className={t.key === current?.key ? 'tab active' : 'tab'} onClick={() => setActive(t.key)}>{t.label}</button>
        ))}
      </div>
      <div id={`panel-${current?.key ?? 'empty'}`} role="tabpanel" aria-labelledby={`tab-${current?.key ?? 'empty'}`}>{current?.body()}</div>
    </>
  );
}

/** A choice from a loaded list (department, term, semester…), shown with a readable label. */
export function Picker<T>({ label, rows, value, onChange, labelOf, idOf, required }: {
  label: string; rows: T[]; value: number | null; onChange: (id: number | null) => void;
  labelOf: (r: T) => string; idOf: (r: T) => number; required?: boolean;
}) {
  return (
    <label><span>{label}</span>
      <select value={value ?? ''} onChange={e => onChange(e.target.value === '' ? null : Number(e.target.value))}>
        <option value="">{required ? 'Choose' : '—'}</option>
        {rows.map(r => <option key={idOf(r)} value={idOf(r)}>{labelOf(r)}</option>)}
      </select>
    </label>
  );
}

export const yesNo = (v: unknown) => (v ? 'Yes' : 'No');
export const optionsOf = <T,>(rows: T[], idOf: (r: T) => number, labelOf: (r: T) => string): Option[] =>
  rows.map(r => ({ value: idOf(r), label: labelOf(r) }));
