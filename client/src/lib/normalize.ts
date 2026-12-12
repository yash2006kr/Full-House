import type { BrandConfig, PublicEventCurrent, StandingEntry, TeamWorkspace } from '../types';

export const DEFAULT_BRAND: BrandConfig = {
  name: 'FULL HOUSE',
  tagline: 'FILL EVERY BOX TO CLAIM THE HOUSE!',
  supportingTagline: 'THREE ROUNDS. ONE MYSTERY POSTER.',
  subtitle: 'Carnival 2026',
  venue: 'Seminar Hall A-001',
  schedule: '10 December 2026 | 10:00 AM – 01:00 PM IST',
  institution: 'DON BOSCO INSTITUTE OF TECHNOLOGY',
  department: 'DEPARTMENT OF COMPUTER SCIENCE & ENGINEERING',
  host: 'AWS STUDENT BUILDERS GROUP',
};

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function strOr(v: unknown, fallback: string): string {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : fallback;
}

export function toMillis(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (v && typeof v === 'object') {
    const rec = v as { toMillis?: () => number; seconds?: number; nanoseconds?: number };
    if (typeof rec.toMillis === 'function') {
      const n = rec.toMillis();
      return Number.isFinite(n) ? n : null;
    }
    if (typeof rec.seconds === 'number') {
      return rec.seconds * 1000 + Math.floor((rec.nanoseconds || 0) / 1e6);
    }
  }
  return null;
}

export function normalizeBrand(raw: unknown): BrandConfig {
  const r = asObj(raw) || {};
  return {
    name: strOr(r.name, DEFAULT_BRAND.name),
    tagline: strOr(r.tagline, DEFAULT_BRAND.tagline),
    supportingTagline: strOr(r.supportingTagline, DEFAULT_BRAND.supportingTagline),
    subtitle: strOr(r.subtitle, DEFAULT_BRAND.subtitle),
    venue: strOr(r.venue, DEFAULT_BRAND.venue),
    schedule: strOr(r.schedule, DEFAULT_BRAND.schedule),
    institution: strOr(r.institution, DEFAULT_BRAND.institution),
    department: strOr(r.department, DEFAULT_BRAND.department),
    host: strOr(r.host, DEFAULT_BRAND.host),
  };
}

export function normalizePublicEvent(raw: unknown): PublicEventCurrent | null {
  const r = asObj(raw);
  if (!r || typeof r.runId !== 'string' || !r.runId) return null;
  const pol = asObj(r.policySummary) || {};
  return {
    runId: r.runId,
    shortCode: typeof r.shortCode === 'string' ? r.shortCode : r.runId.slice(0, 8).toUpperCase(),
    status: (typeof r.status === 'string' ? r.status : 'PREPARED') as PublicEventCurrent['status'],
    event: normalizeBrand(r.event),
    startedAt: typeof r.startedAt === 'number' ? r.startedAt : null,
    pausedAt: typeof r.pausedAt === 'number' ? r.pausedAt : null,
    pausedMs: typeof r.pausedMs === 'number' ? r.pausedMs : 0,
    cp1: Boolean(r.cp1),
    cp2: Boolean(r.cp2),
    cp2Started: typeof r.cp2Started === 'number' ? r.cp2Started : null,
    cp2StartedAt: typeof r.cp2StartedAt === 'number' ? r.cp2StartedAt : null,
    posterVersion: typeof r.posterVersion === 'string' ? r.posterVersion : null,
    awards: Array.isArray(r.awards) ? (r.awards as PublicEventCurrent['awards']) : [],
    policySummary: {
      cp1ElimCount: Number(pol.cp1ElimCount ?? 5),
      cp2ElimCount: Number(pol.cp2ElimCount ?? 5),
      tabSwitchPenaltyPoints: Number(pol.tabSwitchPenaltyPoints ?? 2),
      maxTabWarnings: Number(pol.maxTabWarnings ?? 3),
      qrMs: Number(pol.qrMs ?? 180000),
      showPublicLeaderboard: pol.showPublicLeaderboard !== false,
    },
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : undefined,
  };
}

export function validateTeamWorkspace(raw: unknown, expectedRunId?: string | null): TeamWorkspace | null {
  const r = asObj(raw);
  if (
    !r ||
    typeof r.id !== 'string' ||
    typeof r.runId !== 'string' ||
    typeof r.stage !== 'string' ||
    !Array.isArray(r.round1Dossiers) ||
    !Array.isArray(r.grid)
  ) {
    return null;
  }
  if (expectedRunId && r.runId !== expectedRunId) {
    return null;
  }
  return {
    ...(r as unknown as TeamWorkspace),
    solved: Array.isArray(r.solved) ? (r.solved as string[]) : [],
    completed: Array.isArray(r.completed) ? (r.completed as string[]) : [],
    fragments: Array.isArray(r.fragments) ? (r.fragments as string[]) : [],
    board: Array.isArray(r.board) ? (r.board as string[]) : [],
    score: typeof r.score === 'number' ? r.score : 0,
    warnings: typeof r.warnings === 'number' ? r.warnings : 0,
    retries: typeof r.retries === 'number' ? r.retries : 0,
    boardRevision: typeof r.boardRevision === 'number' ? r.boardRevision : 0,
  };
}

export function normalizeStanding(raw: unknown): StandingEntry | null {
  const r = asObj(raw);
  if (!r || typeof r.id !== 'string' || typeof r.name !== 'string') return null;
  return {
    id: r.id,
    name: r.name,
    set: typeof r.set === 'string' ? r.set : undefined,
    stage: (typeof r.stage === 'string' ? r.stage : 'UNLOCK') as StandingEntry['stage'],
    ready: Boolean(r.ready),
    score: typeof r.score === 'number' ? r.score : 0,
    warnings: typeof r.warnings === 'number' ? r.warnings : 0,
    retries: typeof r.retries === 'number' ? r.retries : 0,
    place: typeof r.place === 'number' ? r.place : null,
    cp1At: typeof r.cp1At === 'number' ? r.cp1At : null,
    cp1Elapsed: typeof r.cp1Elapsed === 'number' ? r.cp1Elapsed : null,
    cp2At: typeof r.cp2At === 'number' ? r.cp2At : null,
    cp2Elapsed: typeof r.cp2Elapsed === 'number' ? r.cp2Elapsed : null,
    finishedAt: typeof r.finishedAt === 'number' ? r.finishedAt : null,
    lastActivity: typeof r.lastActivity === 'number' ? r.lastActivity : null,
    count: typeof r.count === 'number' ? r.count : 0,
    fragmentsCount: typeof r.fragmentsCount === 'number' ? r.fragmentsCount : 0,
    solvedCount: typeof r.solvedCount === 'number' ? r.solvedCount : 0,
  };
}

export function computeRunElapsedMs(ev: Pick<PublicEventCurrent, 'status' | 'startedAt' | 'pausedAt' | 'pausedMs'> | null, nowMs: number): number {
  if (!ev || !ev.startedAt) return 0;
  if (ev.status === 'PAUSED' && ev.pausedAt !== null) {
    return Math.max(0, ev.pausedAt - ev.startedAt - (ev.pausedMs || 0));
  }
  return Math.max(0, nowMs - ev.startedAt - (ev.pausedMs || 0));
}
