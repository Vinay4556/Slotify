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
}

const Context = createContext<ContextValue | null>(null);

export function AcademicContextProvider({ children }: { children: ReactNode }) {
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

  return <Context.Provider value={{ value, error, loading, saving, update }}>{children}</Context.Provider>;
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

export function AcademicContextBar() {
  const { value, error, loading, saving, update } = useAcademicContext();

  const change = (patch: Partial<AcademicSelection>) => {
    void update(patch).catch(() => undefined);
  };

  if (!value && loading) return <div className="card note" aria-live="polite">Loading academic context…</div>;
  if (!value) return <div className="card"><Notice msg={{ kind: 'error', text: error }} /></div>;

  const { context, options } = value;
  const sections = options.sections.filter(s => context.semester_id == null || s.semester_id === context.semester_id);
  const semesters = options.semesters;
  return (
    <section className="card context-card" aria-label="Academic context">
      <h2>Working context</h2>
      {error && <Notice msg={{ kind: 'error', text: error }} />}
      <div className="row context-row">
        <label><span>Academic year</span>
          <select aria-label="Working academic year" disabled={saving} value={context.year_id ?? ''} onChange={e => {
            const year_id = numberOrNull(e.target.value);
            change({ year_id, ...(year_id == null ? { term_id: null } : {}) });
          }}>
            <option value="">Choose</option>
            {options.years.map(y => <option key={y.id} value={y.id}>{y.label}</option>)}
          </select>
        </label>
        <label><span>Term</span>
          <select aria-label="Working term" disabled={saving} value={context.term_id ?? ''} onChange={e => {
            const term_id = numberOrNull(e.target.value);
            const term = options.terms.find(t => t.id === term_id);
            change({ term_id, ...(term ? { year_id: term.year_id } : {}) });
          }}>
            <option value="">Choose</option>
            {options.terms.map(t => <option key={t.id} value={t.id}>{t.parity}</option>)}
          </select>
        </label>
        <label><span>Department</span>
          <select aria-label="Working department" disabled={saving || value.department_locked} value={context.department_id ?? ''} onChange={e => change({ department_id: numberOrNull(e.target.value) })}>
            <option value="">Choose</option>
            {options.departments.map(d => <option key={d.id} value={d.id}>{d.code} — {d.name}</option>)}
          </select>
        </label>
        <label><span>Semester</span>
          <select aria-label="Working semester" disabled={saving} value={context.semester_id ?? ''} onChange={e => change({ semester_id: numberOrNull(e.target.value) })}>
            <option value="">Choose</option>
            {semesters.map(s => <option key={s.id} value={s.id}>Semester {s.semester_no}</option>)}
          </select>
        </label>
        <label><span>Division</span>
          <select aria-label="Working division" disabled={saving} value={context.section_id ?? ''} onChange={e => change({ section_id: numberOrNull(e.target.value) })}>
            <option value="">Choose</option>
            {sections.map(s => <option key={s.id} value={s.id}>{s.section_name}</option>)}
          </select>
        </label>
      </div>
      <p className="note">Changing this context does not modify existing academic records.</p>
    </section>
  );
}
