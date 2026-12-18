import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { api } from '../api/client';
import { Notice } from './kit';

export interface AcademicSelection {
  year_id: number | null;
  term_id: number | null;
  department_id: number | null;
  semester_id: number | null;
  section_id: number | null;
}

export interface ContextOption<T extends number = number> {
  id: T;
  [key: string]: unknown;
}

interface ContextReply {
  context: AcademicSelection;
  department_locked: boolean;
  options: {
    years: Array<ContextOption & { label: string }>;
    terms: Array<ContextOption & { year_id: number; parity: string }>;
    departments: Array<ContextOption & { code: string; name: string }>;
    semesters: Array<ContextOption & { semester_no: number }>;
    sections: Array<ContextOption & { semester_id: number; section_name: string }>;
  };
}

interface ContextValue {
  value: ContextReply | null;
  error: string;
  loading: boolean;
  saving: boolean;
  update: (patch: Partial<AcademicSelection>) => Promise<void>;
  /** True when the working-context strip is on screen, so pages need not repeat a term picker. */
  showBar: boolean;
}

const Context = createContext<ContextValue | null>(null);

export function AcademicContextProvider({ children, showBar = false }: { children: ReactNode; showBar?: boolean }) {
  const [value, setValue] = useState<ContextReply | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void api.get<ContextReply>('/api/context')
      .then(reply => { setValue(reply); setError(''); })
      .catch(() => setError('The academic context could not be loaded. Refresh the page and try again.'))
      .finally(() => setLoading(false));
  }, []);

  const update = async (patch: Partial<AcademicSelection>) => {
    setSaving(true);
    try {
      const reply = await api.put<ContextReply>('/api/context', patch);
      setValue(reply);
      setError('');
    } catch (e) {
      const message = e instanceof Error ? e.message : 'The academic context could not be saved.';
      setError(message);
      throw e;
    } finally { setSaving(false); }
  };

  return <Context.Provider value={{ value, error, loading, saving, update, showBar }}>{children}</Context.Provider>;
}

export function useAcademicContext() {
  const value = useContext(Context);
  if (!value) throw new Error('useAcademicContext must be used inside AcademicContextProvider');
  return value;
}

export function useOptionalAcademicContext() {
  return useContext(Context);
}

const numberOrNull = (value: string) => value === '' ? null : Number(value);

const parityWord = (parity: string) => parity === 'ODD' ? 'Odd term' : parity === 'EVEN' ? 'Even term' : parity;

/**
 * The working context: academic year, term and department. Every planning page reads the term from
 * here, so it is chosen once. Changing it never modifies academic records.
 */
export function AcademicContextBar({ departmentOnly = false }: { departmentOnly?: boolean }) {
  const { value, error, loading, saving, update } = useAcademicContext();

  const change = (patch: Partial<AcademicSelection>) => {
    void update(patch).catch(() => undefined);
  };

  if (!value && loading) return <div className="context-loading" aria-live="polite">Loading your working context…</div>;
  if (!value) return <section className="context-card" aria-label="Academic context"><Notice msg={{ kind: 'error', text: error }} /></section>;

  const { context, options } = value;
  const yearLabel = (id: number) => options.years.find(y => y.id === id)?.label ?? '';
  return (
    <section className="context-card" aria-label="Academic context">
      <h2>Working in</h2>
      <div className="row context-row">
        {!departmentOnly && <>
          <label><span>Academic year</span>
            <select aria-label="Working academic year" disabled={saving} value={context.year_id ?? ''} onChange={e => {
              const year_id = numberOrNull(e.target.value);
              change({ year_id, ...(year_id == null ? { term_id: null } : {}) });
            }}>
              <option value="">Choose…</option>
              {options.years.map(y => <option key={y.id} value={y.id}>{y.label}</option>)}
            </select>
          </label>
          <label><span>Term</span>
            <select aria-label="Working term" disabled={saving} value={context.term_id ?? ''} onChange={e => {
              const term_id = numberOrNull(e.target.value);
              const term = options.terms.find(t => t.id === term_id);
              change({ term_id, ...(term ? { year_id: term.year_id } : {}) });
            }}>
              <option value="">Choose…</option>
              {options.terms.map(t => <option key={t.id} value={t.id}>{parityWord(t.parity)}{yearLabel(t.year_id) ? ` ${yearLabel(t.year_id)}` : ''}</option>)}
            </select>
          </label>
        </>}
        <label><span>Department</span>
          <select aria-label="Working department" className="context-department" disabled={saving || value.department_locked} value={context.department_id ?? ''} onChange={e => change({ department_id: numberOrNull(e.target.value) })}>
            <option value="">Choose…</option>
            {options.departments.map(d => <option key={d.id} value={d.id}>{d.code} · {d.name}</option>)}
          </select>
        </label>
      </div>
      {error && <Notice msg={{ kind: 'error', text: error }} />}
      {departmentOnly && <p className="note">Academic setup applies to the department you choose here.</p>}
    </section>
  );
}
