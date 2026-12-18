import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client';
import { useOptionalAcademicContext } from './AcademicContext';
import { dateLabel } from './kit';

export interface Term { id: number; year_id: number; parity: string; start_date: string; end_date: string; is_active?: boolean }

/**
 * Chooses a term. The working context decides it when one is set; otherwise the latest term is used,
 * because it is the one in use. When the working-context strip is on screen and has no term yet, the
 * latest term is saved there, so the strip and the page always agree.
 */
export function useTerms() {
  const academicContext = useOptionalAcademicContext();
  const [terms, setTerms] = useState<Term[]>([]);
  const [termId, setTermId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const defaulted = useRef(false);
  useEffect(() => {
    void api.get<Term[]>('/api/academic/terms').then(t => {
      setTerms(t.filter(term => term.is_active !== false));
    }).catch(() => setError('The list of terms could not be loaded. Refresh the page to try again.'));
  }, []);
  const selected = academicContext?.value?.context.term_id;
  useEffect(() => {
    if (terms.length === 0) { setTermId(null); return; }
    if (selected != null && terms.some(t => t.id === selected)) { setTermId(selected); return; }
    const latest = terms[terms.length - 1];
    setTermId(current => current != null && terms.some(t => t.id === current) ? current : latest.id);
    if (academicContext?.showBar && academicContext.value && selected == null && !defaulted.current) {
      defaulted.current = true;
      void academicContext.update({ year_id: latest.year_id, term_id: latest.id }).catch(() => undefined);
    }
  }, [terms, selected]); // eslint-disable-line react-hooks/exhaustive-deps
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

export const termWords = (t: Pick<Term, 'parity' | 'start_date' | 'end_date'>) =>
  `${t.parity === 'ODD' ? 'Odd term' : t.parity === 'EVEN' ? 'Even term' : t.parity} · ${dateLabel(t.start_date)} to ${dateLabel(t.end_date)}`;

/** A term picker for the page. Hidden when the working-context strip already shows the term. */
export default function TermPicker({ terms, termId, onChange, always }: { terms: Term[]; termId: number | null; onChange: (id: number) => void; always?: boolean }) {
  const academicContext = useOptionalAcademicContext();
  if (academicContext?.showBar && !always) return null;
  return (
    <label className="term-picker"><span>Term</span>
      <select value={termId ?? ''} onChange={e => onChange(Number(e.target.value))}>
        {terms.length === 0 && <option value="">No terms yet</option>}
        {terms.map(t => <option key={t.id} value={t.id}>{termWords(t)}</option>)}
      </select>
    </label>
  );
}
