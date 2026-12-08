import type { BrandingConfig, Checkpoint2Policy, LeaderboardPayload, PenaltyPolicyConfig, TeamFullState } from '../types';

export const DEFAULT_BRANDING: BrandingConfig = {
  title: 'FULL HOUSE',
  tagline: 'FILL EVERY BOX TO CLAIM THE HOUSE!',
  supportingTagline: 'Three rounds. One mystery poster.',
  subtitle: 'Christmas Fest 2026',
  institution: 'Don Bosco Institute of Technology',
  department: 'Department of Computer Science and Engineering',
  association: 'AWS Student Builder Group',
  eventDate: 'Thursday, 10 December 2026',
  startTime: '10:00 AM IST',
  scheduleSummary: '9:30 AM – 2:00 PM',
  venue: 'Seminar Hall A-001',
  workingVenueNote: 'Keep this portal open on your primary device. Do not switch tabs during active rounds.',
  coordinator: 'Department Event Committee',
  incidentBriefing:
    'Solve Round 1 riddles to unlock the 5×5 Bingo board, complete technical & station tasks, and reassemble the 16-fragment poster!',
  rulesSummary: [],
  timezone: 'Asia/Kolkata',
  schedule: [],
};

export interface PublicInfo {
  serverTime: string;
  event: {
    id: string;
    name: string;
    status: string;
    displayStatus?: string;
    countdownToStartMs?: number;
    checkpointStatus: string;
    checkpoint2Status: string;
    startedAt: string | null;
    pausedAt?: string | null;
    totalPausedMs?: number;
    elapsedMs?: number;
    remainingMs: number;
    winnerTeamId: string | null;
    teamCount: number;
    penalties?: PenaltyPolicyConfig;
    branding: BrandingConfig;
    timers: {
      totalDurationMinutes: number;
      checkpointDeadlineMinutes: number;
      round1LabelDurationMin: number;
      round2LabelDurationMin: number;
      round3LabelDurationMin: number;
      scheduledStartAt: string | null;
    };
  };
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val) ? (val as Record<string, unknown>) : null;
}

function pickStr(val: unknown, fallback: string): string {
  return typeof val === 'string' && val.trim().length > 0 ? val : fallback;
}

export function normalizeBranding(raw: unknown): BrandingConfig {
  const rec = asRecord(raw) || {};
  return {
    title: pickStr(rec.title, DEFAULT_BRANDING.title),
    tagline: pickStr(rec.tagline, DEFAULT_BRANDING.tagline),
    supportingTagline: pickStr(rec.supportingTagline, DEFAULT_BRANDING.supportingTagline),
    subtitle: pickStr(rec.subtitle, DEFAULT_BRANDING.subtitle),
    institution: pickStr(rec.institution, DEFAULT_BRANDING.institution),
    department: pickStr(rec.department, DEFAULT_BRANDING.department),
    association: pickStr(rec.association, DEFAULT_BRANDING.association),
    eventDate: pickStr(rec.eventDate, DEFAULT_BRANDING.eventDate),
    startTime: pickStr(rec.startTime, DEFAULT_BRANDING.startTime),
    scheduleSummary: pickStr(rec.scheduleSummary, DEFAULT_BRANDING.scheduleSummary),
    venue: pickStr(rec.venue, DEFAULT_BRANDING.venue),
    workingVenueNote: pickStr(rec.workingVenueNote, DEFAULT_BRANDING.workingVenueNote),
    coordinator: pickStr(rec.coordinator, DEFAULT_BRANDING.coordinator),
    incidentBriefing: pickStr(rec.incidentBriefing, DEFAULT_BRANDING.incidentBriefing),
    rulesSummary: Array.isArray(rec.rulesSummary)
      ? rec.rulesSummary.filter((r): r is string => typeof r === 'string')
      : DEFAULT_BRANDING.rulesSummary,
    timezone: pickStr(rec.timezone, DEFAULT_BRANDING.timezone),
    schedule: Array.isArray(rec.schedule)
      ? rec.schedule
          .map((s) => asRecord(s))
          .filter((s): s is Record<string, unknown> => Boolean(s))
          .map((s) => ({
            time: typeof s.time === 'string' ? s.time : '',
            activity: typeof s.activity === 'string' ? s.activity : '',
            notes: typeof s.notes === 'string' ? s.notes : '',
          }))
      : DEFAULT_BRANDING.schedule,
  };
}

export function resolveEventBranding(
  primary?: { event?: { branding?: unknown } | null } | null,
  secondary?: { event?: { branding?: unknown } | null } | null
): BrandingConfig {
  const rawPrimary = primary?.event ? primary.event.branding : undefined;
  const rawSecondary = secondary?.event ? secondary.event.branding : undefined;
  return normalizeBranding(rawPrimary ?? rawSecondary);
}

export function validatePublicInfo(raw: unknown): PublicInfo | null {
  const root = asRecord(raw);
  if (!root) return null;
  const evRaw = root.event;
  const ev = Array.isArray(evRaw) ? asRecord(evRaw[0]) : asRecord(evRaw);
  if (!ev || typeof ev.id !== 'string' || typeof ev.status !== 'string') {
    return null;
  }

  const timersRaw = asRecord(ev.timers) || {};
  return {
    serverTime: typeof root.serverTime === 'string' ? root.serverTime : new Date().toISOString(),
    event: {
      id: ev.id,
      name: pickStr(ev.name, 'FULL HOUSE'),
      status: ev.status,
      displayStatus: typeof ev.displayStatus === 'string' ? ev.displayStatus : undefined,
      countdownToStartMs: typeof ev.countdownToStartMs === 'number' ? ev.countdownToStartMs : undefined,
      checkpointStatus: typeof ev.checkpointStatus === 'string' ? ev.checkpointStatus : 'OPEN',
      checkpoint2Status: typeof ev.checkpoint2Status === 'string' ? ev.checkpoint2Status : 'OPEN',
      startedAt: typeof ev.startedAt === 'string' ? ev.startedAt : null,
      pausedAt: typeof ev.pausedAt === 'string' ? ev.pausedAt : null,
      totalPausedMs: typeof ev.totalPausedMs === 'number' ? ev.totalPausedMs : 0,
      elapsedMs: typeof ev.elapsedMs === 'number' ? ev.elapsedMs : 0,
      remainingMs: typeof ev.remainingMs === 'number' ? ev.remainingMs : 0,
      winnerTeamId: typeof ev.winnerTeamId === 'string' ? ev.winnerTeamId : null,
      teamCount: typeof ev.teamCount === 'number' ? ev.teamCount : 0,
      penalties: (asRecord(ev.penalties) as unknown as PenaltyPolicyConfig) || undefined,
      branding: normalizeBranding(ev.branding),
      timers: {
        totalDurationMinutes: Number(timersRaw.totalDurationMinutes || 180),
        checkpointDeadlineMinutes: Number(timersRaw.checkpointDeadlineMinutes || 90),
        round1LabelDurationMin: Number(timersRaw.round1LabelDurationMin || 30),
        round2LabelDurationMin: Number(timersRaw.round2LabelDurationMin || 120),
        round3LabelDurationMin: Number(timersRaw.round3LabelDurationMin || 30),
        scheduledStartAt: typeof timersRaw.scheduledStartAt === 'string' ? timersRaw.scheduledStartAt : null,
      },
    },
  };
}

export function validateTeamFullState(raw: unknown): TeamFullState | null {
  const root = asRecord(raw);
  if (!root) return null;
  const evRaw = root.event;
  const ev = Array.isArray(evRaw) ? asRecord(evRaw[0]) : asRecord(evRaw);
  const team = asRecord(root.team);
  const round1 = asRecord(root.round1);
  const round2 = asRecord(root.round2);
  const round3 = asRecord(root.round3);

  if (
    !ev ||
    typeof ev.id !== 'string' ||
    typeof ev.status !== 'string' ||
    !team ||
    typeof team.id !== 'string' ||
    typeof team.state !== 'string' ||
    !round1 ||
    !Array.isArray(round1.dossiers) ||
    !round2 ||
    !Array.isArray(round2.tasks) ||
    !round3 ||
    !Array.isArray(round3.fragments) ||
    !Array.isArray(round3.placements)
  ) {
    return null;
  }

  const base = root as unknown as TeamFullState;
  const timersRaw = asRecord(ev.timers) || {};
  const gameplayRaw = asRecord(ev.gameplay) || {};
  const feedbackRaw = asRecord(ev.feedbackConfig) || {};

  return {
    ...base,
    serverTime: typeof root.serverTime === 'string' ? root.serverTime : new Date().toISOString(),
    event: {
      ...base.event,
      branding: normalizeBranding(ev.branding),
      timers: {
        totalDurationMinutes: Number(timersRaw.totalDurationMinutes || 180),
        checkpointDeadlineMinutes: Number(timersRaw.checkpointDeadlineMinutes || 90),
        round1LabelDurationMin: Number(timersRaw.round1LabelDurationMin || 30),
        round2LabelDurationMin: Number(timersRaw.round2LabelDurationMin || 120),
        round3LabelDurationMin: Number(timersRaw.round3LabelDurationMin || 30),
        scheduledStartAt: typeof timersRaw.scheduledStartAt === 'string' ? timersRaw.scheduledStartAt : null,
      },
      gameplay: {
        allowFragmentRotation: Boolean(gameplayRaw.allowFragmentRotation),
        stopSubmissionsAfterWinner: gameplayRaw.stopSubmissionsAfterWinner !== false,
        eliminationCount: Number(gameplayRaw.eliminationCount ?? 5),
        winnerPolicyMode:
          gameplayRaw.winnerPolicyMode === 'HOST_CONFIRMED_VERBAL'
            ? 'HOST_CONFIRMED_VERBAL'
            : 'DIGITAL_FIRST_VALID',
        checkpoint2: (asRecord(gameplayRaw.checkpoint2) as unknown as Checkpoint2Policy) || {
          enabled: false,
          triggerMode: 'ON_25_COMPLETE',
          rankingRule: 'ELAPSED_TIME_25',
          eliminationCount: 5,
          approvedByOrganizer: false,
        },
        penalties: (asRecord(gameplayRaw.penalties) as unknown as PenaltyPolicyConfig) || undefined,
      },
      feedbackConfig: {
        enabled: Boolean(feedbackRaw.enabled),
        mandatory: Boolean(feedbackRaw.mandatory),
        title: typeof feedbackRaw.title === 'string' ? feedbackRaw.title : 'Event Feedback',
        questions: Array.isArray(feedbackRaw.questions)
          ? (feedbackRaw.questions as TeamFullState['event']['feedbackConfig']['questions'])
          : [],
      },
    },
  };
}

export function validateLeaderboardPayload(raw: unknown): LeaderboardPayload | null {
  const root = asRecord(raw);
  if (!root || !Array.isArray(root.teams)) return null;
  const evRaw = root.event;
  const ev = Array.isArray(evRaw) ? asRecord(evRaw[0]) : asRecord(evRaw);
  if (!ev || typeof ev.id !== 'string' || typeof ev.status !== 'string') {
    return null;
  }

  const base = root as unknown as LeaderboardPayload;
  const b = normalizeBranding(ev.branding);
  return {
    ...base,
    serverTime: typeof root.serverTime === 'string' ? root.serverTime : new Date().toISOString(),
    event: {
      ...base.event,
      branding: {
        title: b.title,
        tagline: b.tagline,
        supportingTagline: b.supportingTagline,
        subtitle: b.subtitle,
        department: b.department,
        association: b.association,
        venue: b.venue,
      },
    },
    recentQrScans: Array.isArray(root.recentQrScans) ? (root.recentQrScans as LeaderboardPayload['recentQrScans']) : [],
    recentActivity: Array.isArray(root.recentActivity) ? (root.recentActivity as LeaderboardPayload['recentActivity']) : [],
  };
}
