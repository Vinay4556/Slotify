export type StoreErrorCode =
  | 'VALIDATION'
  | 'NOT_FOUND'
  | 'UNIQUE'
  | 'REFERENCE'
  | 'REFERENCED'
  | 'VERSION_CONFLICT'
  | 'CORRUPT_FILE'
  | 'COMMIT_FAILED';

export class StoreError extends Error {
  constructor(
    public readonly code: StoreErrorCode,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'StoreError';
  }
}
