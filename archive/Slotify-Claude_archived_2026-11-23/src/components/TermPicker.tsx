import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useOptionalAcademicContext } from './AcademicContext';

export interface Term { id: number; year_id: number; parity: string; start_date: string; end_date: string }

/** Chooses a term. The last term is chosen first, because it is the one in use. */
export function useTerms() {
  const academicContext = useOptionalAcademicContext();
  const [terms, setTerms] = useState<Term[]>([]);
  const [termId, setTermId] = useState<number | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void api.get<Term[]>('/api/academic/terms').then(t => {
      setTerms(t);
    }).catch(() => setError('The list of terms could not be loaded.'));
  }, []);
  useEffect(() => {
    if (terms.length === 0) { setTermId(null); return; }
    const selected = academicContext?.value?.context.term_id;
    if (selected != null && terms.some(t => t.id === selected)) setTermId(selected);
    else setTermId(current => current != null && terms.some(t => t.id === current) ? current : terms[terms.length - 1].id);
  }, [terms, academicContext?.value?.context.term_id]);
  const selectTerm = (id: number) => {
    setTermId(id);
    const term = terms.find(t => t.id === id);
    if (term && academicContext) {
      void academicContext.update({ year_id: term.year_id, term_id: id })
        .catch(() => setTermId(academicContext.value?.context.term_id ?? null));
    }
  };
  return { terms, termId, setTermId: selectTerm, error };
}

export default function TermPicker({ terms, termId, onChange }: { terms: Term[]; termId: number | null; onChange: (id: number) => void }) {
  return (
    <label><span>Term</span>
      <select value={termId ?? ''} onChange={e => onChange(Number(e.target.value))}>
        {terms.map(t => <option key={t.id} value={t.id}>{t.parity} · {t.start_date} to {t.end_date}</option>)}
      </select>
    </label>
  );
}
