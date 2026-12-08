export type DiagnosticCategory =
  | 'ROUTE_NAV'
  | 'ROUND1_QUESTION'
  | 'ROUND2_TASK'
  | 'ROUND3_REVEAL'
  | 'SUPABASE_API'
  | 'REALTIME'
  | 'ADMIN_ACTION'
  | 'VOLUNTEER_ACTION'
  | 'RENDER_ERROR'
  | 'UNHANDLED_REJECTION';

export interface DiagnosticEvent {
  timestamp: string;
  category: DiagnosticCategory;
  route: string;
  action: string;
  message: string;
  entityId?: string;
  componentStack?: string;
  stack?: string;
}

const MAX_BUFFER = 60;
const diagnosticBuffer: DiagnosticEvent[] = [];

function sanitizeText(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/(accessCode|password|secret|token|answer|pin)["']?\s*[:=]\s*["']?[^"',}\s]+/gi, '$1=[REDACTED]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[EMAIL_REDACTED]');
}

export function recordDiagnostic(params: {
  category: DiagnosticCategory;
  action: string;
  message: string;
  entityId?: string;
  error?: unknown;
  componentStack?: string;
}): void {
  const errObj = params.error instanceof Error ? params.error : null;
  const entry: DiagnosticEvent = {
    timestamp: new Date().toISOString(),
    category: params.category,
    route: typeof window !== 'undefined' ? window.location.pathname : 'unknown',
    action: params.action,
    message: sanitizeText(params.message || errObj?.message || 'Unknown error'),
    entityId: params.entityId,
    componentStack: params.componentStack ? sanitizeText(params.componentStack.slice(0, 800)) : undefined,
    stack: errObj?.stack ? sanitizeText(errObj.stack.slice(0, 1200)) : undefined,
  };

  diagnosticBuffer.push(entry);
  if (diagnosticBuffer.length > MAX_BUFFER) {
    diagnosticBuffer.shift();
  }

  if (typeof console !== 'undefined' && typeof console.warn === 'function') {
    console.warn(`[FULL_HOUSE][${entry.category}] ${entry.action} (${entry.route}): ${entry.message}`);
  }
}

export function getRecentDiagnostics(): DiagnosticEvent[] {
  return [...diagnosticBuffer];
}

let globalHandlersInstalled = false;
export function installGlobalErrorDiagnostics(): void {
  if (globalHandlersInstalled || typeof window === 'undefined') return;
  globalHandlersInstalled = true;

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : 'Unhandled Promise rejection';
    recordDiagnostic({
      category: 'UNHANDLED_REJECTION',
      action: 'window.unhandledrejection',
      message: msg,
      error: reason,
    });
  });

  window.addEventListener('error', (event) => {
    recordDiagnostic({
      category: 'RENDER_ERROR',
      action: 'window.error',
      message: event.message || 'Uncaught window error',
      error: event.error,
    });
  });
}
