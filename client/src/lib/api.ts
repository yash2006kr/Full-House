import { getEdgeFunctionsBaseUrl, isSupabaseConfigured, SUPABASE_PUBLISHABLE_KEY } from './supabase';
import { recordDiagnostic } from './diagnostics';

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

export type AuthKind = 'team' | 'staff' | 'volunteer';

const TAB_NS_POINTER: Record<AuthKind, string> = {
  team: 'full-house-tab-team-ns',
  staff: 'full-house-tab-staff-ns',
  volunteer: 'full-house-tab-volunteer-ns',
};

// Purge legacy cross-tab localStorage keys once so old shared sessions can never leak across tabs.
try {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.removeItem('fh_team_token');
    window.localStorage.removeItem('fh_staff_token');
    window.localStorage.removeItem('fh_volunteer_token');
  }
} catch {
  // ignore storage errors
}

function defaultNamespaceForKind(kind: AuthKind, id = 'active'): string {
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '') || 'active';
  if (kind === 'team') return `full-house-team-${safeId}`;
  if (kind === 'volunteer') return `full-house-volunteer-${safeId}`;
  return `full-house-admin-${safeId}`;
}

export function getActiveStorageNamespace(kind: AuthKind): string | null {
  try {
    return sessionStorage.getItem(TAB_NS_POINTER[kind]);
  } catch {
    return null;
  }
}

/**
 * Tab-scoped, entity-namespaced token storage.
 * Uses sessionStorage (isolated per browser tab by browser architecture) keyed by
 * `full-house-team-[team-uuid]`, `full-house-admin-[admin-id]`, or `full-house-volunteer-[volunteer-id]`.
 */
export function setEntitySessionToken(kind: AuthKind, entityId: string, token: string): void {
  try {
    const prevNs = sessionStorage.getItem(TAB_NS_POINTER[kind]);
    const nextNs = defaultNamespaceForKind(kind, entityId);
    if (prevNs && prevNs !== nextNs) {
      sessionStorage.removeItem(prevNs);
    }
    sessionStorage.setItem(nextNs, token);
    sessionStorage.setItem(TAB_NS_POINTER[kind], nextNs);
  } catch {
    // ignore storage failures
  }
}

export function clearEntitySessionToken(kind: AuthKind): void {
  try {
    const ns = sessionStorage.getItem(TAB_NS_POINTER[kind]);
    if (ns) {
      sessionStorage.removeItem(ns);
    }
    sessionStorage.removeItem(TAB_NS_POINTER[kind]);
  } catch {
    // ignore storage failures
  }
}

export function getStoredToken(kind: AuthKind): string | null {
  try {
    const ns = sessionStorage.getItem(TAB_NS_POINTER[kind]);
    if (!ns) return null;
    return sessionStorage.getItem(ns);
  } catch {
    return null;
  }
}

export function setStoredToken(kind: AuthKind, token: string | null, entityId = 'active'): void {
  if (token) {
    setEntitySessionToken(kind, entityId, token);
  } else {
    clearEntitySessionToken(kind);
  }
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function resolveApiTarget(path: string): { url: string; edgeRoute: string | null } {
  if (!isSupabaseConfigured() || !path.startsWith('/api')) {
    return { url: path, edgeRoute: null };
  }
  const base = getEdgeFunctionsBaseUrl();
  const rel = path.slice(4) || '/'; // strip '/api'
  if (rel.startsWith('/auth')) {
    return { url: `${base}/auth`, edgeRoute: rel.slice('/auth'.length) || '/' };
  }
  if (rel.startsWith('/leaderboard')) {
    return { url: `${base}/leaderboard`, edgeRoute: rel.slice('/leaderboard'.length) || '/' };
  }
  if (rel.startsWith('/volunteer')) {
    return { url: `${base}/volunteer`, edgeRoute: rel.slice('/volunteer'.length) || '/' };
  }
  if (rel.startsWith('/admin')) {
    return { url: `${base}/admin`, edgeRoute: rel.slice('/admin'.length) || '/' };
  }
  return { url: `${base}/participant`, edgeRoute: rel };
}

export function prepareApiFetch(
  path: string,
  options: { authKind?: AuthKind | 'none'; tokenOverride?: string | null; headers?: Record<string, string> } = {}
): { url: string; headers: Record<string, string> } {
  const { authKind = 'none', tokenOverride, headers: extraHeaders = {} } = options;
  const target = resolveApiTarget(path);
  const headers: Record<string, string> = { ...extraHeaders };
  const tok = authKind !== 'none' ? (tokenOverride ?? getStoredToken(authKind)) : null;

  if (target.edgeRoute !== null) {
    headers['apikey'] = SUPABASE_PUBLISHABLE_KEY;
    headers['Authorization'] = `Bearer ${SUPABASE_PUBLISHABLE_KEY}`;
    headers['x-fh-route'] = target.edgeRoute;
    if (tok) headers['x-fh-token'] = tok;
  } else if (tok) {
    headers['Authorization'] = `Bearer ${tok}`;
  }

  return { url: target.url, headers };
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    authKind?: AuthKind | 'none';
    tokenOverride?: string | null;
  } = {}
): Promise<T> {
  const { method = 'GET', body, authKind = 'none', tokenOverride } = options;
  const extraHeaders: Record<string, string> = {};

  if (body !== undefined && !(body instanceof FormData)) {
    extraHeaders['Content-Type'] = 'application/json';
  }
  const { url, headers } = prepareApiFetch(path, { authKind, tokenOverride, headers: extraHeaders });

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
  } catch (networkErr) {
    recordDiagnostic({
      category: 'SUPABASE_API',
      action: `${method} ${path}`,
      message: networkErr instanceof Error ? networkErr.message : 'Network request failed',
      error: networkErr,
    });
    throw new ApiError('Network connection issue. Please check your connection and try again.', 0, 'NETWORK_ERROR');
  }

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = { error: text || 'Invalid server response' };
  }

  if (!res.ok) {
    if (res.status >= 500 || (res.status !== 401 && path !== '/api/auth/me')) {
      recordDiagnostic({
        category: 'SUPABASE_API',
        action: `${method} ${path} -> ${res.status}`,
        message: (parsed.error as string) || `HTTP ${res.status}`,
      });
    }
    if (
      authKind !== 'none' &&
      (res.status === 401 ||
        (res.status === 403 && (parsed.code === 'FORBIDDEN' || parsed.code === 'STAFF_SESSION_INVALID'))) &&
      typeof window !== 'undefined'
    ) {
      window.dispatchEvent(new CustomEvent('fh-auth-invalid', { detail: { kind: authKind, status: res.status } }));
    }
    throw new ApiError(
      (parsed.error as string) || `Request failed (${res.status})`,
      res.status,
      (parsed.code as string) || 'API_ERROR',
      parsed
    );
  }

  return parsed as T;
}
