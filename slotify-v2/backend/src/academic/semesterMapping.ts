export const TERM_SEMESTER_MAPPING = {
  ODD: [3, 5, 7],
  EVEN: [4, 6, 8],
} as const;

export type TermParity = keyof typeof TERM_SEMESTER_MAPPING;

export function semestersForParity(parity: TermParity): readonly number[] {
  return TERM_SEMESTER_MAPPING[parity];
}

export function semesterMatchesParity(semesterNo: number, parity: TermParity): boolean {
  return semestersForParity(parity).includes(semesterNo);
}

export function parityForSemester(semesterNo: number): TermParity | null {
  if (TERM_SEMESTER_MAPPING.ODD.includes(semesterNo as 3 | 5 | 7)) return 'ODD';
  if (TERM_SEMESTER_MAPPING.EVEN.includes(semesterNo as 4 | 6 | 8)) return 'EVEN';
  return null;
}
