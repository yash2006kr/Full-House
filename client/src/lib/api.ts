export class ApiError extends Error {
  status: number;
  code: string;
  data?: unknown;

  constructor(message: string, status: number, code = 'API_ERROR', data?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export function getStoredToken(kind: 'team' | 'staff'): string | null {
  try {
    return localStorage.getItem(kind === 'team' ? 'fh_team_token' : 'fh_staff_token');
  } catch {
    return null;
  }
}

export function setStoredToken(kind: 'team' | 'staff', token: string | null): void {
  try {
    const key = kind === 'team' ? 'fh_team_token' : 'fh_staff_token';
    if (token) localStorage.setItem(key, token);
    else localStorage.removeItem(key);
  } catch {
    // ignore storage failures
  }
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    authKind?: 'team' | 'staff' | 'none';
  } = {}
): Promise<T> {
  const { method = 'GET', body, authKind = 'none' } = options;
  const headers: Record<string, string> = {};

  if (body !== undefined && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  if (authKind !== 'none') {
    const tok = getStoredToken(authKind);
    if (tok) headers['Authorization'] = `Bearer ${tok}`;
  }

  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { error: text || 'Invalid server response' };
  }

  if (!res.ok) {
    throw new ApiError(
      (parsed.error as string) || `Request failed (${res.status})`,
      res.status,
      (parsed.code as string) || 'API_ERROR',
      parsed
    );
  }

  return parsed as T;
}
