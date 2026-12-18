/**
 * Shared building blocks for the setup screens, so every screen loads, shows errors, and submits forms
 * the same way. A form never sends an empty optional field: it is left out, so the server applies its rule.
 */
import { useCallback, useEffect, useRef, useState, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { messageOf } from './Session';

export interface Msg { kind: 'ok' | 'error' | 'warn' | 'info'; text: string; list?: string[] }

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
  options?: Option[]; required?: boolean; nullable?: boolean; placeholder?: string; hint?: string; step?: string;
}

/** Converts form text into the values the server expects; empty optional fields are left out. */
export function toBody(fields: FieldSpec[], values: Record<string, string | boolean>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = values[f.name];
    if (f.type === 'checkbox') { out[f.name] = !!v; continue; }
    const text = typeof v === 'string' ? v.trim() : '';
    if (text === '') {
      if (f.nullable) out[f.name] = null;
      continue;
    }
    if (f.type === 'number') out[f.name] = Number(text);
    else if (f.type === 'select') {
      const opt = (f.options ?? []).find(o => String(o.value) === text);
      out[f.name] = opt && typeof opt.value === 'number' ? Number(text) : text;
    } else out[f.name] = text;
  }
  return out;
}

export function QuickForm({ title, fields, submitLabel, onSubmit, intro, initialValues, onCancel, cancelLabel = 'Cancel' }: {
  title?: string; fields: FieldSpec[]; submitLabel: string; intro?: ReactNode;
  initialValues?: Record<string, unknown>; onCancel?: () => void; cancelLabel?: string;
  onSubmit: (body: Record<string, unknown>) => Promise<string | void>;
}) {
  const empty = () => Object.fromEntries(fields.map(f => [f.name, f.type === 'checkbox' ? false : ''])) as Record<string, string | boolean>;
  const initial = () => Object.fromEntries(fields.map(f => {
    const value = initialValues?.[f.name];
    return [f.name, f.type === 'checkbox' ? Boolean(value) : value == null ? '' : String(value)];
  })) as Record<string, string | boolean>;
  const [values, setValues] = useState<Record<string, string | boolean>>(initial);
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
            <span>{f.label}{f.required ? <span className="required" aria-hidden="true"> *</span> : null}</span>
            {f.type === 'select' ? (
              <select value={String(values[f.name] ?? '')} required={f.required}
                onChange={e => setValues({ ...values, [f.name]: e.target.value })}>
                <option value="">{f.required ? 'Choose…' : 'Not set'}</option>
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
      {onCancel && <button className="btn secondary" type="button" disabled={busy} onClick={onCancel}>{cancelLabel}</button>}
    </form>
  );
}

export interface Column<T> { label: string; render: (row: T) => ReactNode; width?: number }
export function Table<T>({ rows, columns, empty, keyOf }: { rows: T[]; columns: Column<T>[]; empty: string; keyOf: (r: T) => string | number }) {
  if (rows.length === 0) return <div className="empty-state">{empty}</div>;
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
        <option value="">{required ? 'Choose…' : 'Not set'}</option>
        {rows.map(r => <option key={idOf(r)} value={idOf(r)}>{labelOf(r)}</option>)}
      </select>
    </label>
  );
}

export const yesNo = (v: unknown) => (v ? 'Yes' : 'No');
export const optionsOf = <T,>(rows: T[], idOf: (r: T) => number, labelOf: (r: T) => string): Option[] =>
  rows.map(r => ({ value: idOf(r), label: labelOf(r) }));


/* ---------- Layout and status building blocks ---------- */

export type Tone = 'ok' | 'warn' | 'bad' | 'neutral' | 'info' | 'brand';

/** A small status label. The colour supports the words; it never replaces them. */
export function Badge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function ActiveLabel({ isActive }: { isActive: boolean }) {
  return <Badge tone={isActive ? 'ok' : 'neutral'}>{isActive ? 'Active' : 'Inactive'}</Badge>;
}

export function useInactiveFilter<T extends { is_active?: boolean }>(rows: T[]) {
  const [showInactive, setShowInactive] = useState(false);
  const visibleRows = rows.filter(row => showInactive || row.is_active !== false);
  const control = (
    <label className="show-inactive">
      <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} />
      Show inactive
    </label>
  );
  return { visibleRows, control };
}

/** A card with a heading row: title, optional description, and actions on the right. */
export function Section({ title, description, actions, children, id, label, className }: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; children?: ReactNode; id?: string; label?: string; className?: string;
}) {
  const headingId = id ? `${id}-heading` : undefined;
  return (
    <section className={`card${className ? ` ${className}` : ''}`} id={id} aria-labelledby={label ? undefined : headingId} aria-label={label}>
      {(title || actions) && <div className="section-head">
        <div>{title && <h2 id={headingId}>{title}</h2>}{description && <p className="note">{description}</p>}</div>
        {actions && <div className="section-actions">{actions}</div>}
      </div>}
      {children}
    </section>
  );
}

/** A guiding message for an empty list: what is missing, and what to do next. */
export function EmptyState({ title, children, action }: { title?: ReactNode; children?: ReactNode; action?: { label: string; to: string } }) {
  return (
    <div className="empty-state">
      {title && <strong>{title}</strong>}
      {children}
      {action && <div><Link className="btn secondary small" to={action.to}>{action.label}</Link></div>}
    </div>
  );
}

export interface FigureItem { label: string; value: ReactNode; hint?: ReactNode; to?: string; attention?: boolean }
/** A row of key numbers in one surface. Only real values from the server are shown. */
export function Figures({ items, label }: { items: FigureItem[]; label?: string }) {
  return (
    <div className="figures" role="group" aria-label={label}>
      {items.map(item => {
        const body = <><span className="figure-label">{item.label}</span><span className="figure-value">{item.value}</span>{item.hint && <span className="figure-hint">{item.hint}</span>}</>;
        const cls = `figure${item.attention ? ' attention' : ''}`;
        return item.to ? <Link key={item.label} className={cls} to={item.to}>{body}</Link> : <div key={item.label} className={cls}>{body}</div>;
      })}
    </div>
  );
}

export interface ConfirmOptions { title: string; body: ReactNode; confirmLabel: string; danger?: boolean }
/**
 * Asks before an important or hard-to-undo action. Returns a promise that resolves true when the
 * person confirms. Uses the native dialog element, so focus and the Escape key behave as expected.
 */
export function useConfirm(): [(options: ConfirmOptions) => Promise<boolean>, ReactNode] {
  const [options, setOptions] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((value: boolean) => void) | null>(null);
  const ref = useRef<HTMLDialogElement | null>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (options && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', '');
    }
  }, [options]);
  const close = (value: boolean) => {
    const dialog = ref.current;
    if (dialog?.open) { if (typeof dialog.close === 'function') dialog.close(); else dialog.removeAttribute('open'); }
    resolver.current?.(value);
    resolver.current = null;
    setOptions(null);
  };
  const ask = (next: ConfirmOptions) => new Promise<boolean>(resolve => { resolver.current = resolve; setOptions(next); });
  const element = options ? (
    <dialog ref={ref} className="confirm" aria-labelledby="confirm-title" onCancel={e => { e.preventDefault(); close(false); }}>
      <div className="confirm-body"><h2 id="confirm-title">{options.title}</h2><div>{options.body}</div></div>
      <div className="confirm-actions">
        <button type="button" className="btn secondary" onClick={() => close(false)}>Cancel</button>
        <button type="button" className={options.danger ? 'btn danger' : 'btn'} onClick={() => close(true)}>{options.confirmLabel}</button>
      </div>
    </dialog>
  ) : null;
  return [ask, element];
}

/** Hours as people say them: "1 hr", "2.5 hrs". */
export const hoursLabel = (hours: number) => `${Math.round(hours * 100) / 100} ${Math.abs(hours) === 1 ? 'hr' : 'hrs'}`;

/** Session component codes in words people use. */
export const COMPONENT_WORDS: Record<string, string> = {
  THEORY: 'Lecture', LECTURE: 'Lecture', TUTORIAL: 'Tutorial', LAB: 'Lab', PRACTICAL: 'Lab', PROJECT: 'Project', OTHER: 'Other',
};
export const componentWord = (code: string | null | undefined) => (code ? COMPONENT_WORDS[code.toUpperCase()] ?? code.charAt(0) + code.slice(1).toLowerCase() : '');
export const componentClass = (code: string | null | undefined) => {
  const c = (code ?? '').toUpperCase();
  return c === 'LAB' || c === 'PRACTICAL' || c === 'PROJECT' ? 'lab' : c === 'TUTORIAL' ? 'tutorial' : 'lecture';
};

/** Timetable version status in words, with a matching tone. */
export const VERSION_WORDS: Record<string, { text: string; tone: Tone }> = {
  DRAFT: { text: 'Draft', tone: 'neutral' }, SUBMITTED: { text: 'Waiting for approval', tone: 'warn' },
  APPROVED: { text: 'Approved, not published', tone: 'info' }, PUBLISHED: { text: 'Published', tone: 'ok' },
};

/** Dates as people read them in India: 3 Aug 2026. */
export const dateLabel = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
export const dateTimeLabel = (iso: string | null | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};
/** 24-hour "13:30" as "1:30 pm". */
export const clockLabel = (hhmm: string) => {
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number);
  if (Number.isNaN(h)) return hhmm;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
};
