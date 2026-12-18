export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const unauthorized = (msg = 'Please sign in') => new HttpError(401, 'UNAUTHENTICATED', msg);
export const forbidden = (msg = 'You do not have permission for this action') => new HttpError(403, 'FORBIDDEN', msg);
/** Used when a record exists but belongs to another department, so its existence is not revealed. */
export const notFound = (msg = 'Not found') => new HttpError(404, 'NOT_FOUND', msg);
