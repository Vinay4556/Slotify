/**
 * Calls to the backend. Every call sends the session cookie. A failure returns a plain message that
 * can be shown to the person; the screens never show raw error codes.
 */
export interface ApiError { code: string; message: string; details?: unknown }
export class RequestFailed extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  if (!res.ok) {
    const err = (parsed as { error?: ApiError } | null)?.error;
    throw new RequestFailed(res.status, err?.code ?? 'ERROR', err?.message ?? 'Something went wrong. Please try again.', err?.details);
  }
  return ((parsed as { data?: T } | null)?.data ?? null) as T;
}

export const api = {
  get: <T>(path: string) => call<T>('GET', path),
  post: <T>(path: string, body?: unknown) => call<T>('POST', path, body ?? {}),
  put: <T>(path: string, body?: unknown) => call<T>('PUT', path, body ?? {}),
  patch: <T>(path: string, body?: unknown) => call<T>('PATCH', path, body ?? {}),
  del: <T>(path: string) => call<T>('DELETE', path),
};

export type Role = 'ADMIN' | 'COORDINATOR' | 'FACULTY' | 'STUDENT';
// Keep API role IDs stable while swapping the two staff-facing role names.
const ROLE_LABELS: Record<Role, string> = {
  ADMIN: 'Coordinator',
  COORDINATOR: 'Administrator',
  FACULTY: 'Faculty',
  STUDENT: 'Student',
};
export const roleLabel = (role: Role) => ROLE_LABELS[role];
export interface Me {
  user: { id: number; username: string; display_name: string; role: Role; department_id: number | null; must_change_password: boolean };
  permissions: string[];
}
export const auth = {
  me: () => api.get<Me>('/api/auth/me'),
  login: (username: string, password: string) => api.post<{ user: Me['user'] }>('/api/auth/login', { username, password }),
  activate: (username: string, password: string) => api.post<{ user: Me['user'] }>('/api/auth/activate', { username, password }),
  logout: () => api.post<null>('/api/auth/logout'),
  changePassword: (current_password: string, new_password: string) =>
    api.post<null>('/api/auth/change-password', { current_password, new_password }),
};
