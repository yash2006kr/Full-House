export function formatDurationMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || ms < 0) return '--:--';
  const totalSec = Math.floor(ms / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hrs > 0) return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

export function formatCountdownBreakdown(ms: number | null | undefined): {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  padDays: string;
  padHours: string;
  padMinutes: string;
  padSeconds: string;
} {
  const safe = ms && ms > 0 ? Math.floor(ms / 1000) : 0;
  const days = Math.floor(safe / 86_400);
  const hours = Math.floor((safe % 86_400) / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return {
    days,
    hours,
    minutes,
    seconds,
    padDays: pad(days),
    padHours: pad(hours),
    padMinutes: pad(minutes),
    padSeconds: pad(seconds),
  };
}

export function formatIstTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return `${new Intl.DateTimeFormat('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    }).format(new Date(iso))} IST`;
  } catch {
    return new Date(iso).toLocaleTimeString();
  }
}

export function formatIstDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    return `${new Intl.DateTimeFormat('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    }).format(new Date(iso))} IST`;
  } catch {
    return new Date(iso).toLocaleString();
  }
}

export function computeAuthoritativeClock(params: {
  status?: string | null;
  startedAt?: string | null;
  pausedAt?: string | null;
  totalPausedMs?: number | null;
  totalDurationMinutes?: number | null;
  elapsedMsFallback?: number | null;
  remainingMsFallback?: number | null;
  serverOffsetMs?: number;
}): {
  hasStarted: boolean;
  elapsedMs: number;
  remainingMs: number;
} {
  const durationMs = Math.max(1, params.totalDurationMinutes ?? 120) * 60_000;
  if (!params.startedAt || params.status === 'DRAFT' || params.status === 'READY') {
    return { hasStarted: false, elapsedMs: 0, remainingMs: durationMs };
  }
  if (params.status === 'ENDED') {
    const elapsed = Math.max(0, params.elapsedMsFallback ?? 0);
    const remaining = Math.max(0, params.remainingMsFallback ?? Math.max(0, durationMs - elapsed));
    return { hasStarted: true, elapsedMs: elapsed, remainingMs: remaining };
  }
  const startMs = new Date(params.startedAt).getTime();
  const pausedTotal = Math.max(0, params.totalPausedMs || 0);
  if (params.status === 'PAUSED' && params.pausedAt) {
    const elapsed = Math.max(0, new Date(params.pausedAt).getTime() - startMs - pausedTotal);
    return { hasStarted: true, elapsedMs: elapsed, remainingMs: Math.max(0, durationMs - elapsed) };
  }
  const nowAdjusted = Date.now() - (params.serverOffsetMs || 0);
  const elapsed = Math.max(0, nowAdjusted - startMs - pausedTotal);
  return { hasStarted: true, elapsedMs: elapsed, remainingMs: Math.max(0, durationMs - elapsed) };
}

export function formatLocalTime(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: timeZone || 'Asia/Kolkata',
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleTimeString();
  }
}

export function formatLocalDateTime(iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
      timeZone: timeZone || 'Asia/Kolkata',
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString();
  }
}
