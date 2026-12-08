import { db, nextEventTxSeq } from './db.js';
import { randomId } from './security.js';
import { realtime } from './realtime.js';

export type EventStatus = 'DRAFT' | 'READY' | 'RUNNING' | 'PAUSED' | 'ENDED';
export type EventDisplayStatus =
  | 'REGISTRATION OPEN'
  | 'UPCOMING'
  | 'READY TO START'
  | 'RUNNING'
  | 'PAUSED'
  | 'COMPLETED';
export type TeamState =
  | 'REGISTERED'
  | 'UNLOCK_ACTIVE'
  | 'BINGO_SEQUENTIAL'
  | 'CHECKPOINT_WAIT'
  | 'BINGO_OPEN'
  | 'CHECKPOINT_2_WAIT'
  | 'REVEAL_ACTIVE'
  | 'FINISHED'
  | 'ELIMINATED'
  | 'EXPIRED';

export interface EventRecord {
  id: string;
  slug: string;
  name: string;
  status: EventStatus;
  checkpoint_status: 'OPEN' | 'FINALIZED';
  checkpoint2_status: 'OPEN' | 'FINALIZED';
  started_at: string | null;
  paused_at: string | null;
  total_paused_ms: number;
  ended_at: string | null;
  checkpoint_deadline_at: string | null;
  winner_team_id: string | null;
  won_at: string | null;
  winner_confirmed_by_host: number;
  is_demo: number;
  common_access_code_hash: string | null;
  common_access_code_encrypted: string | null;
  common_access_code_version: number;
  common_access_code_updated_at: string | null;
  config_frozen: number;
  tx_counter: number;
}

export interface EventSettingsParsed {
  branding: {
    title: string;
    tagline: string;
    supportingTagline: string;
    subtitle: string;
    institution: string;
    department: string;
    association: string;
    eventDate: string;
    startTime: string;
    scheduleSummary: string;
    venue: string;
    workingVenueNote: string;
    coordinator: string;
    incidentBriefing: string;
    rulesSummary: string[];
    timezone: string;
    schedule: Array<{ time: string; activity: string; notes: string }>;
  };
  timers: {
    totalDurationMinutes: number;
    checkpointDeadlineMinutes: number;
    round1LabelDurationMin: number;
    round2LabelDurationMin: number;
    round3LabelDurationMin: number;
    scheduledStartAt: string | null;
  };
  gameplay: {
    eliminationCount: number;
    minTeamsForDefaultElimination: number;
    allowEliminationOverride: boolean;
    allowFragmentRotation: boolean;
    allowPuzzleHints: boolean;
    stopSubmissionsAfterWinner: boolean;
    sequentialTechnicalCount: number;
    sameFragmentMappingAllTeams: boolean;
    winnerPolicyMode: 'DIGITAL_FIRST_VALID' | 'HOST_CONFIRMED_VERBAL';
    checkpoint2: {
      enabled: boolean;
      triggerMode: 'ON_25_COMPLETE' | 'ADMIN_CUTOFF';
      rankingRule: 'ELAPSED_TIME_25' | 'TASKS_THEN_TIME' | 'POINTS';
      eliminationCount: number;
      approvedByOrganizer: boolean;
    };
    penalties: {
      tabSwitchPenaltyPoints: number;
      questionRetryPenaltyPoints: number;
      maxTabWarnings: number;
      allowNegativeScore: boolean;
      penaltiesAffectPublicPoints: boolean;
      tabMonitoringEnabled: boolean;
      applyRetryPenaltyInRound1: boolean;
      applyRetryPenaltyInRound2: boolean;
      publicShowWarningCount: boolean;
      penaltyPolicyConfirmed: boolean;
    };
  };
  feedback: {
    enabled: boolean;
    mandatory: boolean;
    title: string;
    questions: Array<{ id: string; label: string; type: 'rating' | 'text'; required: boolean }>;
  };
  scoringMode: 'OFFICIAL_SRS' | 'POINTS_BASED';
  scoringRules: {
    unlockQuestionPoints: number;
    unlockCompleteBonus: number;
    technicalTaskPoints: number;
    funTaskPoints: number;
    checkpointFinishBonus: number;
    round2CompleteBonus: number;
    winnerBonus: number;
    timeBonusEnabled: boolean;
    timeBonusMaxPoints: number;
  };
  techWarzEnabled: boolean;
  techWarzConfig: {
    topQualifiersCount: number;
    stages: Array<{ key: string; name: string; durationMin: number; maxScore: number; description: string }>;
  };
  leaderboardVisible: boolean;
  posterPath: string | null;
}

export function getPrimaryEvent(): EventRecord {
  const row = db.prepare('SELECT * FROM events WHERE is_demo = 0 ORDER BY created_at ASC LIMIT 1').get() as EventRecord | undefined;
  if (!row) throw new Error('Event not initialized');
  return row;
}

export function getDemoEvent(): EventRecord {
  const row = db.prepare('SELECT * FROM events WHERE is_demo = 1 ORDER BY created_at ASC LIMIT 1').get() as EventRecord | undefined;
  if (!row) throw new Error('Demo environment not initialized');
  return row;
}

export function getEventById(eventId: string): EventRecord {
  const row = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId) as EventRecord | undefined;
  if (!row) throw new Error(`Event not found: ${eventId}`);
  return row;
}

export function getEventSettings(eventId: string): EventSettingsParsed {
  const row = db.prepare('SELECT * FROM event_settings WHERE event_id = ?').get(eventId) as {
    branding_json: string;
    timers_json: string;
    gameplay_json: string;
    feedback_json: string;
    scoring_mode: 'OFFICIAL_SRS' | 'POINTS_BASED';
    scoring_rules_json: string;
    tech_warz_enabled: number;
    tech_warz_config_json: string;
    leaderboard_visible: number;
    poster_path: string | null;
  };

  const gameplayParsed = JSON.parse(row.gameplay_json);
  if (!gameplayParsed.checkpoint2) {
    gameplayParsed.checkpoint2 = {
      enabled: false,
      triggerMode: 'ON_25_COMPLETE',
      rankingRule: 'ELAPSED_TIME_25',
      eliminationCount: 5,
      approvedByOrganizer: false,
    };
  }
  if (!gameplayParsed.winnerPolicyMode) {
    gameplayParsed.winnerPolicyMode = 'DIGITAL_FIRST_VALID';
  }
  gameplayParsed.penalties = {
    tabSwitchPenaltyPoints: 2,
    questionRetryPenaltyPoints: 1,
    allowNegativeScore: false,
    penaltiesAffectPublicPoints: true,
    tabMonitoringEnabled: true,
    applyRetryPenaltyInRound1: true,
    applyRetryPenaltyInRound2: true,
    publicShowWarningCount: true,
    penaltyPolicyConfirmed: true,
    ...(gameplayParsed.penalties || {}),
    maxTabWarnings: 3,
  };

  return {
    branding: JSON.parse(row.branding_json),
    timers: JSON.parse(row.timers_json),
    gameplay: gameplayParsed,
    feedback: JSON.parse(row.feedback_json),
    scoringMode: row.scoring_mode,
    scoringRules: JSON.parse(row.scoring_rules_json),
    techWarzEnabled: row.tech_warz_enabled === 1,
    techWarzConfig: JSON.parse(row.tech_warz_config_json),
    leaderboardVisible: row.leaderboard_visible === 1,
    posterPath: row.poster_path,
  };
}

export function computeEffectiveElapsedMs(
  event: EventRecord,
  teamTimeExtensionMs = 0,
  referenceIso?: string | null
): number {
  if (!event.started_at) return 0;
  const startMs = new Date(event.started_at).getTime();
  let endMs = referenceIso ? new Date(referenceIso).getTime() : Date.now();
  if (!referenceIso && event.status === 'PAUSED' && event.paused_at) {
    endMs = new Date(event.paused_at).getTime();
  }
  if (!referenceIso && event.status === 'ENDED' && event.ended_at) {
    endMs = new Date(event.ended_at).getTime();
  }
  const activePausedMs =
    !referenceIso && event.status === 'PAUSED' && event.paused_at
      ? 0
      : event.total_paused_ms;
  const rawElapsed = endMs - startMs - (event.status === 'PAUSED' ? event.total_paused_ms : activePausedMs);
  return Math.max(0, rawElapsed - teamTimeExtensionMs);
}

export function computeRemainingMs(event: EventRecord, settings: EventSettingsParsed, teamTimeExtensionMs = 0): number {
  const totalMs = settings.timers.totalDurationMinutes * 60 * 1000;
  if (!event.started_at) return totalMs;
  if (event.status === 'ENDED') return 0;
  const elapsed = computeEffectiveElapsedMs(event, teamTimeExtensionMs);
  return Math.max(0, totalMs - elapsed);
}

export function computeEventDisplayMeta(event: EventRecord, settings: EventSettingsParsed): {
  displayStatus: EventDisplayStatus;
  countdownToStartMs: number;
} {
  const schedIso = settings.timers.scheduledStartAt;
  const schedMs = schedIso ? new Date(schedIso).getTime() : 0;
  const nowMs = Date.now();
  const countdownToStartMs = !event.started_at && schedMs > nowMs ? schedMs - nowMs : 0;

  let displayStatus: EventDisplayStatus = 'READY TO START';
  if (event.status === 'ENDED') {
    displayStatus = 'COMPLETED';
  } else if (event.status === 'PAUSED') {
    displayStatus = 'PAUSED';
  } else if (event.status === 'RUNNING') {
    displayStatus = 'RUNNING';
  } else if (event.status === 'DRAFT') {
    displayStatus = 'REGISTRATION OPEN';
  } else if (countdownToStartMs > 15 * 60 * 1000) {
    displayStatus = 'UPCOMING';
  } else {
    displayStatus = 'READY TO START';
  }

  return { displayStatus, countdownToStartMs };
}

export function allocateBalancedUnlockSet(eventId: string): 1 | 2 | 3 {
  const counts = db
    .prepare('SELECT unlock_set_number as s, COUNT(*) as c FROM teams WHERE event_id = ? GROUP BY unlock_set_number')
    .all(eventId) as Array<{ s: number; c: number }>;
  const map = new Map<number, number>([
    [1, 0],
    [2, 0],
    [3, 0],
  ]);
  for (const r of counts) {
    if (r.s === 1 || r.s === 2 || r.s === 3) map.set(r.s, r.c);
  }
  const minCount = Math.min(map.get(1)!, map.get(2)!, map.get(3)!);
  const candidates = ([1, 2, 3] as const).filter((s) => map.get(s) === minCount);
  const pickIdx = Math.floor(Math.random() * candidates.length);
  return candidates[pickIdx];
}

export function touchTeamActivity(teamId: string): void {
  const now = new Date().toISOString();
  db.prepare('UPDATE teams SET last_activity_at = ?, last_heartbeat_at = ?, updated_at = ? WHERE id = ?').run(
    now,
    now,
    now,
    teamId
  );
}

export function normalizeText(value: string, rules: { trim?: boolean; caseInsensitive?: boolean }): string {
  let out = String(value ?? '');
  if (rules.trim !== false) {
    out = out.trim().replace(/\s+/g, ' ');
  }
  if (rules.caseInsensitive !== false) {
    out = out.toUpperCase();
  }
  return out;
}

export function validateSubmittedAnswer(
  submitted: string,
  acceptedAnswers: string[],
  validationType: 'TEXT' | 'NUMERIC' | 'MCQ' | 'PHYSICAL',
  rules: { trim?: boolean; caseInsensitive?: boolean; numericTolerance?: number }
): boolean {
  if (validationType === 'PHYSICAL') return false;
  if (validationType === 'NUMERIC') {
    const subNum = Number(String(submitted).trim());
    if (Number.isNaN(subNum)) return false;
    const tol = typeof rules.numericTolerance === 'number' ? rules.numericTolerance : 0;
    return acceptedAnswers.some((acc) => {
      const accNum = Number(String(acc).trim());
      return !Number.isNaN(accNum) && Math.abs(subNum - accNum) <= tol;
    });
  }
  const normSubmitted = normalizeText(submitted, rules);
  if (!normSubmitted) return false;
  return acceptedAnswers.some((acc) => normalizeText(acc, rules) === normSubmitted);
}

export function recordActivity(
  eventId: string,
  teamId: string | null,
  eventType: string,
  summary: string,
  metadata: Record<string, unknown> = {}
): void {
  db.prepare(`
    INSERT INTO team_activity (id, event_id, team_id, event_type, summary, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(randomId('act_'), eventId, teamId, eventType, summary, JSON.stringify(metadata), new Date().toISOString());
}

export function recordAudit(params: {
  eventId: string;
  actorId: string | null;
  actorRole: string;
  actorName: string;
  action: string;
  targetTeamId?: string | null;
  reason?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  rollbackData?: unknown;
}): string {
  const id = randomId('aud_');
  db.prepare(`
    INSERT INTO audit_logs (
      id, event_id, actor_id, actor_role, actor_name, action,
      target_team_id, reason, before_state, after_state, rollback_data, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    params.eventId,
    params.actorId,
    params.actorRole,
    params.actorName,
    params.action,
    params.targetTeamId ?? null,
    params.reason ?? null,
    params.beforeState !== undefined ? JSON.stringify(params.beforeState) : null,
    params.afterState !== undefined ? JSON.stringify(params.afterState) : null,
    params.rollbackData !== undefined ? JSON.stringify(params.rollbackData) : null,
    new Date().toISOString()
  );
  return id;
}

export function addLedgerEntry(params: {
  eventId: string;
  teamId: string;
  delta: number;
  reasonType: string;
  referenceId?: string | null;
  notes?: string | null;
  actorId?: string | null;
}): void {
  if (params.delta === 0) return;
  db.prepare(`
    INSERT INTO point_ledger (id, event_id, team_id, delta, reason_type, reference_id, notes, actor_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomId('pts_'),
    params.eventId,
    params.teamId,
    params.delta,
    params.reasonType,
    params.referenceId ?? null,
    params.notes ?? null,
    params.actorId ?? null,
    new Date().toISOString()
  );
}

export function syncRulePointsForTeam(eventId: string, teamId: string, actorId: string | null = null): void {
  const settings = getEventSettings(eventId);
  const rules = settings.scoringRules;
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as {
    id: string;
    unlock_completed_at: string | null;
    checkpoint_reached_at: string | null;
    state: TeamState;
  };
  const event = getEventById(eventId);

  const solvedUnlockCount = (
    db.prepare('SELECT COUNT(*) as c FROM unlock_attempts WHERE team_id = ? AND is_correct = 1').get(teamId) as { c: number }
  ).c;

  const completions = db
    .prepare(`
      SELECT t.category, t.points_override
      FROM task_completions tc
      JOIN tasks t ON t.id = tc.task_id
      WHERE tc.team_id = ? AND tc.revoked = 0
    `)
    .all(teamId) as Array<{ category: 'TECHNICAL' | 'FUN'; points_override: number | null }>;

  let expectedAutoPoints = solvedUnlockCount * rules.unlockQuestionPoints;
  if (team.unlock_completed_at) expectedAutoPoints += rules.unlockCompleteBonus;
  for (const c of completions) {
    if (c.points_override !== null && c.points_override !== undefined) {
      expectedAutoPoints += c.points_override;
    } else {
      expectedAutoPoints += c.category === 'TECHNICAL' ? rules.technicalTaskPoints : rules.funTaskPoints;
    }
  }
  if (team.checkpoint_reached_at) expectedAutoPoints += rules.checkpointFinishBonus;
  if (completions.length >= 25) expectedAutoPoints += rules.round2CompleteBonus;
  if (event.winner_team_id === teamId) expectedAutoPoints += rules.winnerBonus;

  const currentAutoSum = (
    db
      .prepare(`SELECT COALESCE(SUM(delta), 0) as s FROM point_ledger WHERE team_id = ? AND reason_type IN ('AUTO_RULE', 'AUTO_RECALC')`)
      .get(teamId) as { s: number }
  ).s;

  const diff = expectedAutoPoints - currentAutoSum;
  if (diff !== 0) {
    addLedgerEntry({
      eventId,
      teamId,
      delta: diff,
      reasonType: 'AUTO_RECALC',
      notes: 'Automatic scoring rule synchronization',
      actorId,
    });
  }
}

export function recalculateAllTeamScores(eventId: string, actorId: string | null = null): void {
  const teams = db.prepare('SELECT id FROM teams WHERE event_id = ?').all(eventId) as Array<{ id: string }>;
  for (const t of teams) {
    syncRulePointsForTeam(eventId, t.id, actorId);
  }
}

export function getTeamPoints(teamId: string): number {
  const row = db
    .prepare('SELECT COALESCE(SUM(delta), 0) as total FROM point_ledger WHERE team_id = ?')
    .get(teamId) as { total: number };
  return row.total;
}

export function getTeamPointsExcludingPenalties(teamId: string): number {
  const row = db
    .prepare("SELECT COALESCE(SUM(delta), 0) as total FROM point_ledger WHERE team_id = ? AND reason_type NOT IN ('PENALTY_TAB_SWITCH', 'PENALTY_QUESTION_RETRY')")
    .get(teamId) as { total: number };
  return row.total;
}

export function getTeamCumulativePenaltyTotal(teamId: string): number {
  const row = db
    .prepare("SELECT COALESCE(SUM(delta), 0) as total FROM point_ledger WHERE team_id = ? AND reason_type IN ('PENALTY_TAB_SWITCH', 'PENALTY_QUESTION_RETRY')")
    .get(teamId) as { total: number };
  return Math.max(0, -row.total);
}

export function applyPenaltyLedgerEntry(params: {
  eventId: string;
  teamId: string;
  penaltyType: 'TAB_SWITCH' | 'QUESTION_RETRY';
  configuredPenalty: number;
  allowNegativeScore: boolean;
  activityRef: string;
  referenceId?: string | null;
  notes?: string | null;
}): { previousScore: number; newScore: number; penaltyApplied: number } {
  const previousScore = getTeamPoints(params.teamId);
  const safePenalty = Math.max(0, Math.round(params.configuredPenalty));
  const rawNew = previousScore - safePenalty;
  const newScore = params.allowNegativeScore ? rawNew : Math.max(0, rawNew);
  const delta = newScore - previousScore;
  const penaltyApplied = Math.max(0, -delta);
  const reasonType = params.penaltyType === 'TAB_SWITCH' ? 'PENALTY_TAB_SWITCH' : 'PENALTY_QUESTION_RETRY';

  db.prepare(`
    INSERT INTO point_ledger (
      id, event_id, team_id, delta, reason_type, penalty_type, activity_ref,
      previous_score, new_score, reference_id, notes, actor_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
  `).run(
    randomId('pts_'),
    params.eventId,
    params.teamId,
    delta,
    reasonType,
    params.penaltyType,
    params.activityRef,
    previousScore,
    newScore,
    params.referenceId ?? null,
    params.notes ?? null,
    new Date().toISOString()
  );

  return { previousScore, newScore, penaltyApplied };
}

export interface ViolationFeedItem {
  id: string;
  kind: 'TAB_SWITCH' | 'QUESTION_RETRY';
  teamId: string;
  teamName: string;
  teamCode: string;
  incident: string;
  warningLabel: string;
  warningNumber: number | null;
  pointsDelta: number;
  previousScore: number;
  newScore: number;
  teamState: string;
  eliminatedByWarning: boolean;
  createdAt: string;
}

export function getEventViolationsSnapshot(eventId: string) {
  const warnings = db
    .prepare(`
      SELECT w.id, w.team_id as teamId, t.name as teamName, t.team_code as teamCode, t.state as teamState,
             t.elimination_reason as eliminationReason, w.warning_number as warningNumber,
             w.resulting_warning_count as resultingCount, w.relevant_round as relevantRound,
             w.penalty_applied as penaltyApplied, w.previous_score as previousScore, w.new_score as newScore,
             w.created_at as createdAt
      FROM team_tab_warnings w
      JOIN teams t ON t.id = w.team_id
      WHERE w.event_id = ?
      ORDER BY w.created_at DESC
      LIMIT 200
    `)
    .all(eventId) as Array<{
    id: string;
    teamId: string;
    teamName: string;
    teamCode: string;
    teamState: string;
    eliminationReason: string | null;
    warningNumber: number;
    resultingCount: number;
    relevantRound: string;
    penaltyApplied: number;
    previousScore: number;
    newScore: number;
    createdAt: string;
  }>;

  const retries = db
    .prepare(`
      SELECT q.id, q.team_id as teamId, t.name as teamName, t.team_code as teamCode, t.state as teamState,
             t.elimination_reason as eliminationReason, q.source_type as sourceType,
             q.question_label as questionLabel, q.retry_number as retryNumber,
             q.penalty_applied as penaltyApplied, q.previous_score as previousScore, q.new_score as newScore,
             q.created_at as createdAt
      FROM question_retry_events q
      JOIN teams t ON t.id = q.team_id
      WHERE q.event_id = ?
      ORDER BY q.created_at DESC
      LIMIT 300
    `)
    .all(eventId) as Array<{
    id: string;
    teamId: string;
    teamName: string;
    teamCode: string;
    teamState: string;
    eliminationReason: string | null;
    sourceType: string;
    questionLabel: string;
    retryNumber: number;
    penaltyApplied: number;
    previousScore: number;
    newScore: number;
    createdAt: string;
  }>;

  const teamWarnRows = db
    .prepare('SELECT id, tab_warning_count as cnt, state, elimination_reason as reason FROM teams WHERE event_id = ?')
    .all(eventId) as Array<{ id: string; cnt: number; state: string; reason: string | null }>;

  const totalTabWarnings = (
    db.prepare('SELECT COUNT(*) as c FROM team_tab_warnings WHERE event_id = ?').get(eventId) as { c: number }
  ).c;
  const totalQuestionRetries = (
    db.prepare('SELECT COUNT(*) as c FROM question_retry_events WHERE event_id = ?').get(eventId) as { c: number }
  ).c;
  const totalPointsDeductedRow = db
    .prepare("SELECT COALESCE(SUM(delta), 0) as s FROM point_ledger WHERE event_id = ? AND reason_type IN ('PENALTY_TAB_SWITCH', 'PENALTY_QUESTION_RETRY')")
    .get(eventId) as { s: number };

  const feed: ViolationFeedItem[] = [
    ...warnings.map((w) => ({
      id: w.id,
      kind: 'TAB_SWITCH' as const,
      teamId: w.teamId,
      teamName: w.teamName,
      teamCode: w.teamCode,
      incident: `Tab switch (${w.relevantRound})`,
      warningLabel: `${w.warningNumber}/3`,
      warningNumber: w.warningNumber,
      pointsDelta: -w.penaltyApplied,
      previousScore: w.previousScore,
      newScore: w.newScore,
      teamState: w.teamState,
      eliminatedByWarning: w.warningNumber >= 3 || w.eliminationReason === 'TAB_SWITCH_LIMIT_REACHED',
      createdAt: w.createdAt,
    })),
    ...retries.map((r) => ({
      id: r.id,
      kind: 'QUESTION_RETRY' as const,
      teamId: r.teamId,
      teamName: r.teamName,
      teamCode: r.teamCode,
      incident: `Question retry (${r.questionLabel} #${r.retryNumber})`,
      warningLabel: '—',
      warningNumber: null,
      pointsDelta: -r.penaltyApplied,
      previousScore: r.previousScore,
      newScore: r.newScore,
      teamState: r.teamState,
      eliminatedByWarning: r.eliminationReason === 'TAB_SWITCH_LIMIT_REACHED',
      createdAt: r.createdAt,
    })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    kpis: {
      totalTabWarnings,
      teamsWith1Warning: teamWarnRows.filter((t) => t.cnt === 1 && t.state !== 'ELIMINATED').length,
      teamsWith2Warnings: teamWarnRows.filter((t) => t.cnt === 2 && t.state !== 'ELIMINATED').length,
      teamsEliminatedByWarnings: teamWarnRows.filter((t) => t.state === 'ELIMINATED' && t.reason === 'TAB_SWITCH_LIMIT_REACHED').length,
      totalQuestionRetries,
      totalPointsDeducted: Math.max(0, -totalPointsDeductedRow.s),
    },
    feed: feed.slice(0, 250),
  };
}

export function getTeamDisciplinaryHistory(teamId: string) {
  const team = db
    .prepare('SELECT id, event_id, state, tab_warning_count, elimination_reason, eliminated_at FROM teams WHERE id = ?')
    .get(teamId) as
    | { id: string; event_id: string; state: string; tab_warning_count: number; elimination_reason: string | null; eliminated_at: string | null }
    | undefined;
  if (!team) return null;

  const fullViolations = getEventViolationsSnapshot(team.event_id);
  const teamFeed = fullViolations.feed.filter((item) => item.teamId === teamId);
  const retryCount = teamFeed.filter((i) => i.kind === 'QUESTION_RETRY').length;

  return {
    tabWarningCount: team.tab_warning_count || 0,
    maxTabWarnings: 3,
    retryCount,
    pointsDeducted: getTeamCumulativePenaltyTotal(teamId),
    currentPoints: getTeamPoints(teamId),
    state: team.state,
    eliminationReason: team.elimination_reason,
    eliminatedAt: team.eliminated_at,
    incidents: teamFeed,
  };
}

export interface CheckpointRankEntry {
  rank: number;
  teamId: string;
  teamCode: string;
  name: string;
  state: TeamState;
  qualificationStatus: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
  reachedCheckpoint: boolean;
  techCompletedCount: number;
  tabWarningCount: number;
  penaltiesDeducted: number;
  eliminationReason: string | null;
  checkpointReachedAt: string | null;
  elapsedMs: number | null;
  lastTechCompletedAt: string | null;
  checkpointTxSeq: number | null;
  willEliminate: boolean;
}

export function computeCheckpointRankings(eventId: string): CheckpointRankEntry[] {
  const event = getEventById(eventId);
  const settings = getEventSettings(eventId);
  const seqTarget = settings.gameplay.sequentialTechnicalCount || 10;
  const elimCount = settings.gameplay.eliminationCount;

  const teams = db.prepare('SELECT * FROM teams WHERE event_id = ?').all(eventId) as Array<{
    id: string;
    team_code: string;
    name: string;
    state: TeamState;
    qualification_status: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    checkpoint_reached_at: string | null;
    checkpoint_tx_seq: number | null;
    time_extension_ms: number;
    tab_warning_count: number;
    elimination_reason: string | null;
  }>;

  const enriched = teams.map((t) => {
    const techRows = db
      .prepare(`
        SELECT tc.completed_at
        FROM task_completions tc
        JOIN tasks tsk ON tsk.id = tc.task_id
        WHERE tc.team_id = ? AND tc.revoked = 0 AND tsk.category = 'TECHNICAL'
        ORDER BY tc.completed_at DESC
      `)
      .all(t.id) as Array<{ completed_at: string }>;

    const techCount = techRows.length;
    const lastTechAt = techRows[0]?.completed_at || null;
    const reached = Boolean(t.checkpoint_reached_at) || techCount >= seqTarget;
    const elapsedMs =
      t.checkpoint_reached_at && event.started_at
        ? computeEffectiveElapsedMs(event, t.time_extension_ms, t.checkpoint_reached_at)
        : null;

    return {
      teamId: t.id,
      teamCode: t.team_code,
      name: t.name,
      state: t.state,
      qualificationStatus: t.qualification_status,
      reachedCheckpoint: reached,
      techCompletedCount: techCount,
      tabWarningCount: t.tab_warning_count || 0,
      penaltiesDeducted: getTeamCumulativePenaltyTotal(t.id),
      eliminationReason: t.elimination_reason || null,
      checkpointReachedAt: t.checkpoint_reached_at,
      elapsedMs,
      lastTechCompletedAt: lastTechAt,
      checkpointTxSeq: t.checkpoint_tx_seq,
    };
  });

  enriched.sort((a, b) => {
    if (a.reachedCheckpoint !== b.reachedCheckpoint) {
      return a.reachedCheckpoint ? -1 : 1;
    }
    if (a.reachedCheckpoint && b.reachedCheckpoint) {
      const ea = a.elapsedMs ?? Number.MAX_SAFE_INTEGER;
      const eb = b.elapsedMs ?? Number.MAX_SAFE_INTEGER;
      if (ea !== eb) return ea - eb;
      const sa = a.checkpointTxSeq ?? Number.MAX_SAFE_INTEGER;
      const sb = b.checkpointTxSeq ?? Number.MAX_SAFE_INTEGER;
      if (sa !== sb) return sa - sb;
      return a.teamId.localeCompare(b.teamId);
    }
    if (a.techCompletedCount !== b.techCompletedCount) {
      return b.techCompletedCount - a.techCompletedCount;
    }
    const la = a.lastTechCompletedAt ? new Date(a.lastTechCompletedAt).getTime() : Number.MAX_SAFE_INTEGER;
    const lb = b.lastTechCompletedAt ? new Date(b.lastTechCompletedAt).getTime() : Number.MAX_SAFE_INTEGER;
    if (la !== lb) return la - lb;
    return a.teamId.localeCompare(b.teamId);
  });

  const totalTeams = enriched.length;
  const eliminateStartIdx = Math.max(0, totalTeams - elimCount);

  return enriched.map((item, idx) => ({
    rank: idx + 1,
    ...item,
    willEliminate: totalTeams > elimCount ? idx >= eliminateStartIdx : false,
  }));
}

export interface Checkpoint2RankEntry {
  rank: number;
  teamId: string;
  teamCode: string;
  name: string;
  state: TeamState;
  checkpoint2Status: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
  tasksCompletedCount: number;
  reached25: boolean;
  checkpoint2ReachedAt: string | null;
  elapsedMs: number | null;
  points: number;
  willEliminate: boolean;
}

/**
 * Checkpoint 2 ranking strictly follows the organizer-approved policy configured in event settings.
 */
export function computeCheckpoint2Rankings(eventId: string): Checkpoint2RankEntry[] {
  const event = getEventById(eventId);
  const settings = getEventSettings(eventId);
  const cp2Policy = settings.gameplay.checkpoint2;
  const elimCount = cp2Policy.eliminationCount;

  // Only surviving teams (not eliminated at Checkpoint 1) participate in Checkpoint 2
  const teams = db
    .prepare("SELECT * FROM teams WHERE event_id = ? AND qualification_status != 'ELIMINATED'")
    .all(eventId) as Array<{
    id: string;
    team_code: string;
    name: string;
    state: TeamState;
    checkpoint2_reached_at: string | null;
    checkpoint2_status: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    time_extension_ms: number;
  }>;

  const enriched = teams.map((t) => {
    const compRows = db
      .prepare('SELECT completed_at FROM task_completions WHERE team_id = ? AND revoked = 0 ORDER BY completed_at DESC')
      .all(t.id) as Array<{ completed_at: string }>;
    const tasksCount = compRows.length;
    const reached25 = tasksCount >= 25 || Boolean(t.checkpoint2_reached_at);
    const refTime = t.checkpoint2_reached_at || (tasksCount >= 25 ? compRows[0]?.completed_at : null);
    const elapsedMs =
      refTime && event.started_at
        ? computeEffectiveElapsedMs(event, t.time_extension_ms, refTime)
        : null;

    return {
      teamId: t.id,
      teamCode: t.team_code,
      name: t.name,
      state: t.state,
      checkpoint2Status: t.checkpoint2_status,
      tasksCompletedCount: tasksCount,
      reached25,
      checkpoint2ReachedAt: refTime,
      elapsedMs,
      lastCompletedAt: compRows[0]?.completed_at || null,
      points: getTeamPoints(t.id),
    };
  });

  enriched.sort((a, b) => {
    if (cp2Policy.rankingRule === 'POINTS') {
      if (a.points !== b.points) return b.points - a.points;
    }
    if (cp2Policy.rankingRule === 'ELAPSED_TIME_25') {
      if (a.reached25 !== b.reached25) return a.reached25 ? -1 : 1;
      if (a.reached25 && b.reached25) {
        const ea = a.elapsedMs ?? Number.MAX_SAFE_INTEGER;
        const eb = b.elapsedMs ?? Number.MAX_SAFE_INTEGER;
        if (ea !== eb) return ea - eb;
      }
    }
    if (a.tasksCompletedCount !== b.tasksCompletedCount) {
      return b.tasksCompletedCount - a.tasksCompletedCount;
    }
    const la = a.lastCompletedAt ? new Date(a.lastCompletedAt).getTime() : Number.MAX_SAFE_INTEGER;
    const lb = b.lastCompletedAt ? new Date(b.lastCompletedAt).getTime() : Number.MAX_SAFE_INTEGER;
    if (la !== lb) return la - lb;
    return a.teamId.localeCompare(b.teamId);
  });

  const totalSurvivors = enriched.length;
  const eliminateStartIdx = Math.max(0, totalSurvivors - elimCount);

  return enriched.map((item, idx) => ({
    rank: idx + 1,
    teamId: item.teamId,
    teamCode: item.teamCode,
    name: item.name,
    state: item.state,
    checkpoint2Status: item.checkpoint2Status,
    tasksCompletedCount: item.tasksCompletedCount,
    reached25: item.reached25,
    checkpoint2ReachedAt: item.checkpoint2ReachedAt,
    elapsedMs: item.elapsedMs,
    points: item.points,
    willEliminate: totalSurvivors > elimCount ? idx >= eliminateStartIdx : false,
  }));
}

export function checkSetupReadiness(eventId: string): {
  ready: boolean;
  checks: Array<{ id: string; label: string; ok: boolean; detail: string }>;
} {
  const settings = getEventSettings(eventId);
  const unlockPerSet = db
    .prepare('SELECT set_number as s, COUNT(*) as c FROM unlock_questions WHERE event_id = ? GROUP BY set_number')
    .all(eventId) as Array<{ s: number; c: number }>;
  const setMap = new Map(unlockPerSet.map((r) => [r.s, r.c]));
  const unlockSetsOk = setMap.get(1) === 5 && setMap.get(2) === 5 && setMap.get(3) === 5;
  const totalUnlockQ = (setMap.get(1) || 0) + (setMap.get(2) || 0) + (setMap.get(3) || 0);

  const tasks = db.prepare('SELECT id, category, sequential_order, cell_index, station_id FROM tasks WHERE event_id = ?').all(eventId) as Array<{
    id: string;
    category: string;
    sequential_order: number | null;
    cell_index: number;
    station_id: string | null;
  }>;
  const techCount = tasks.filter((t) => t.category === 'TECHNICAL').length;
  const funCount = tasks.filter((t) => t.category === 'FUN').length;
  const seqOrders = new Set(tasks.filter((t) => t.sequential_order !== null).map((t) => t.sequential_order));
  const cells = new Set(tasks.map((t) => t.cell_index));
  const fragments = db.prepare('SELECT id, correct_slot, assigned_task_id, is_final_sealed FROM fragments WHERE event_id = ?').all(eventId) as Array<{
    id: string;
    correct_slot: number;
    assigned_task_id: string | null;
    is_final_sealed: number;
  }>;
  const assignedTasks = new Set(fragments.filter((f) => f.assigned_task_id).map((f) => f.assigned_task_id));
  const finalSealedCount = fragments.filter((f) => f.is_final_sealed === 1).length;
  const teamCount = (db.prepare('SELECT COUNT(*) as c FROM teams WHERE event_id = ?').get(eventId) as { c: number }).c;
  const funMissingStation = tasks.filter((t) => t.category === 'FUN' && !t.station_id).length;

  const teamCheckOk =
    teamCount > settings.gameplay.eliminationCount ||
    (teamCount >= 1 && settings.gameplay.allowEliminationOverride);

  const cp2PolicyOk = !settings.gameplay.checkpoint2.enabled || settings.gameplay.checkpoint2.approvedByOrganizer;

  const checks = [
    { id: 'unlock', label: 'Round 1 Riddle Sets (3 sets × 5 questions)', ok: unlockSetsOk, detail: `${totalUnlockQ}/15 configured (S1:${setMap.get(1) || 0}, S2:${setMap.get(2) || 0}, S3:${setMap.get(3) || 0})` },
    { id: 'tasks_total', label: '25 distinct tasks in 5×5 grid', ok: tasks.length === 25 && cells.size === 25, detail: `${tasks.length}/25 tasks, ${cells.size}/25 unique cells` },
    { id: 'tasks_split', label: '13 Technical + 12 Fun tasks', ok: techCount === 13 && funCount === 12, detail: `${techCount} technical, ${funCount} fun` },
    { id: 'seq_ten', label: 'Sequential tasks 1..10 defined', ok: seqOrders.size === 10, detail: `${seqOrders.size}/10 sequential steps` },
    { id: 'stations', label: 'All 12 Fun tasks assigned to physical stations', ok: funMissingStation === 0, detail: `${12 - funMissingStation}/12 assigned` },
    { id: 'fragments', label: '16 poster fragments mapped to 16 distinct tasks + 1 sealed final', ok: fragments.length === 16 && assignedTasks.size === 16 && finalSealedCount === 1, detail: `${fragments.length}/16 fragments, ${assignedTasks.size}/16 mapped, ${finalSealedCount} final sealed` },
    { id: 'teams', label: `Sufficient teams (> ${settings.gameplay.eliminationCount} or override approved)`, ok: teamCheckOk, detail: `${teamCount} teams registered` },
    { id: 'cp2', label: 'Checkpoint 2 policy approved (if enabled)', ok: cp2PolicyOk, detail: settings.gameplay.checkpoint2.enabled ? (cp2PolicyOk ? 'Approved' : 'Needs organizer approval') : 'Disabled (single checkpoint)' },
  ];

  return {
    ready: checks.every((c) => c.ok),
    checks,
  };
}

export function evaluateTeamTaskStates(eventId: string, teamId: string) {
  const event = getEventById(eventId);
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as {
    id: string;
    state: TeamState;
    qualification_status: string;
  };
  const tasks = db
    .prepare(`
      SELECT t.*, s.code as station_code, s.name as station_name, s.location_label as station_location
      FROM tasks t
      LEFT JOIN stations s ON s.id = t.station_id
      WHERE t.event_id = ?
      ORDER BY t.cell_index ASC
    `)
    .all(eventId) as Array<{
    id: string;
    code: string;
    category: 'TECHNICAL' | 'FUN';
    title: string;
    prompt: string;
    code_snippet: string | null;
    image_url: string | null;
    validation_type: 'TEXT' | 'NUMERIC' | 'MCQ' | 'PHYSICAL';
    options_json: string;
    sequential_order: number | null;
    cell_index: number;
    station_id: string | null;
    station_code: string | null;
    station_name: string | null;
    station_location: string | null;
    max_retries: number;
  }>;

  const completions = db
    .prepare('SELECT task_id, completed_at, completed_by_type FROM task_completions WHERE team_id = ? AND revoked = 0')
    .all(teamId) as Array<{ task_id: string; completed_at: string; completed_by_type: string }>;
  const completedMap = new Map(completions.map((c) => [c.task_id, c]));

  const overrides = db
    .prepare('SELECT task_id, force_unlocked, force_locked FROM team_task_overrides WHERE team_id = ?')
    .all(teamId) as Array<{ task_id: string; force_unlocked: number; force_locked: number }>;
  const overrideMap = new Map(overrides.map((o) => [o.task_id, o]));

  const fragments = db
    .prepare('SELECT id, opaque_id, assigned_task_id, is_final_sealed FROM fragments WHERE event_id = ?')
    .all(eventId) as Array<{ id: string; opaque_id: string; assigned_task_id: string | null; is_final_sealed: number }>;
  const fragByTask = new Map(fragments.filter((f) => f.assigned_task_id).map((f) => [f.assigned_task_id!, f]));

  const unlockedFrags = new Set(
    (db.prepare('SELECT fragment_id FROM fragment_unlocks WHERE team_id = ?').all(teamId) as Array<{ fragment_id: string }>).map(
      (u) => u.fragment_id
    )
  );

  const attemptCounts = new Map<string, number>();
  const attRows = db
    .prepare('SELECT task_id, COUNT(*) as c FROM task_attempts WHERE team_id = ? GROUP BY task_id')
    .all(teamId) as Array<{ task_id: string; c: number }>;
  for (const r of attRows) attemptCounts.set(r.task_id, r.c);

  const seqTasks = tasks
    .filter((t) => t.sequential_order !== null)
    .sort((a, b) => (a.sequential_order ?? 99) - (b.sequential_order ?? 99));
  let nextSeqOrder: number | null = null;
  for (const st of seqTasks) {
    if (!completedMap.has(st.id)) {
      nextSeqOrder = st.sequential_order;
      break;
    }
  }

  const allSeqDone = nextSeqOrder === null;
  const checkpointFinalized = event.checkpoint_status === 'FINALIZED';
  const canSubmit = event.status === 'RUNNING' && !['ELIMINATED', 'EXPIRED', 'FINISHED', 'REGISTERED', 'UNLOCK_ACTIVE'].includes(team.state);

  return tasks.map((t) => {
    const completion = completedMap.get(t.id);
    const override = overrideMap.get(t.id);
    const frag = fragByTask.get(t.id);

    let status: 'LOCKED' | 'AVAILABLE' | 'PENDING_VERIFICATION' | 'COMPLETED' = 'LOCKED';

    if (completion) {
      status = 'COMPLETED';
    } else if (override?.force_locked) {
      status = 'LOCKED';
    } else if (override?.force_unlocked) {
      status = t.validation_type === 'PHYSICAL' ? 'PENDING_VERIFICATION' : 'AVAILABLE';
    } else if (team.state === 'BINGO_SEQUENTIAL') {
      if (t.sequential_order !== null && t.sequential_order === nextSeqOrder) {
        status = 'AVAILABLE';
      }
    } else if (team.state === 'BINGO_OPEN' || team.state === 'REVEAL_ACTIVE' || team.state === 'CHECKPOINT_2_WAIT') {
      if (t.sequential_order !== null && !allSeqDone) {
        if (t.sequential_order === nextSeqOrder) status = 'AVAILABLE';
      } else if (checkpointFinalized && allSeqDone) {
        status = t.validation_type === 'PHYSICAL' ? 'PENDING_VERIFICATION' : 'AVAILABLE';
      }
    }

    if (!canSubmit && status !== 'COMPLETED' && (team.state === 'CHECKPOINT_WAIT' || team.state === 'CHECKPOINT_2_WAIT')) {
      status = 'LOCKED';
    }

    const fragmentUnlocked = frag ? unlockedFrags.has(frag.id) : false;
    const fragmentSealed = Boolean(frag && completion && frag.is_final_sealed === 1 && !fragmentUnlocked);
    const attemptsUsed = attemptCounts.get(t.id) || 0;

    return {
      id: t.id,
      code: t.code,
      category: t.category,
      cellIndex: t.cell_index,
      sequentialOrder: t.sequential_order,
      validationType: t.validation_type,
      status,
      inProgress: status === 'AVAILABLE' && attemptsUsed > 0,
      qrEligible: t.validation_type === 'PHYSICAL' && (status === 'PENDING_VERIFICATION' || status === 'AVAILABLE') && canSubmit,
      title: status === 'LOCKED' ? 'Locked Task' : t.title,
      prompt: status === 'LOCKED' ? null : t.prompt,
      codeSnippet: status === 'LOCKED' ? null : t.code_snippet,
      imageUrl: status === 'LOCKED' ? null : t.image_url,
      options: status === 'LOCKED' ? [] : JSON.parse(t.options_json),
      station: status === 'LOCKED' ? null : t.station_id ? { id: t.station_id, code: t.station_code, name: t.station_name, location: t.station_location } : null,
      attemptsUsed,
      maxRetries: t.max_retries,
      completedAt: completion?.completed_at || null,
      completedByType: completion?.completed_by_type || null,
      hasFragment: Boolean(frag),
      fragmentState: !frag
        ? 'NONE'
        : fragmentUnlocked
          ? 'UNLOCKED'
          : fragmentSealed
            ? 'SEALED'
            : 'HIDDEN',
      fragmentOpaqueId: fragmentUnlocked && frag ? frag.opaque_id : null,
    };
  });
}

export function processTaskCompletionSideEffects(eventId: string, teamId: string, taskId: string, actorId: string | null = null): {
  completedCount: number;
  techCompletedCount: number;
  enteredCheckpoint: boolean;
  enteredCheckpoint2: boolean;
  unlockedReveal: boolean;
  releasedFragmentOpaqueId: string | null;
} {
  const event = getEventById(eventId);
  const settings = getEventSettings(eventId);
  const now = new Date().toISOString();

  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as {
    id: string;
    name: string;
    state: TeamState;
    checkpoint_reached_at: string | null;
    checkpoint2_reached_at: string | null;
    qualification_status: string;
    checkpoint2_status: string;
  };

  let releasedFragmentOpaqueId: string | null = null;
  const frag = db
    .prepare('SELECT id, opaque_id, is_final_sealed FROM fragments WHERE event_id = ? AND assigned_task_id = ?')
    .get(eventId, taskId) as { id: string; opaque_id: string; is_final_sealed: number } | undefined;

  if (frag && frag.is_final_sealed === 0) {
    db.prepare(`
      INSERT OR IGNORE INTO fragment_unlocks (id, team_id, fragment_id, unlocked_at)
      VALUES (?, ?, ?, ?)
    `).run(randomId('ful_'), teamId, frag.id, now);
    releasedFragmentOpaqueId = frag.opaque_id;
  }

  const counts = db
    .prepare(`
      SELECT
        COUNT(*) as totalCount,
        SUM(CASE WHEN t.category = 'TECHNICAL' THEN 1 ELSE 0 END) as techCount
      FROM task_completions tc
      JOIN tasks t ON t.id = tc.task_id
      WHERE tc.team_id = ? AND tc.revoked = 0
    `)
    .get(teamId) as { totalCount: number; techCount: number };

  const totalCount = counts.totalCount || 0;
  const techCount = counts.techCount || 0;
  const seqTarget = settings.gameplay.sequentialTechnicalCount || 10;

  let enteredCheckpoint = false;
  let enteredCheckpoint2 = false;
  let unlockedReveal = false;

  // Checkpoint 1 after 10 sequential technical completions
  if (techCount >= seqTarget && !team.checkpoint_reached_at) {
    const seq = nextEventTxSeq(eventId);
    const nextState: TeamState =
      event.checkpoint_status === 'FINALIZED' && team.qualification_status === 'QUALIFIED'
        ? 'BINGO_OPEN'
        : 'CHECKPOINT_WAIT';

    db.prepare(`
      UPDATE teams
      SET checkpoint_reached_at = ?, checkpoint_tx_seq = ?, state = ?, updated_at = ?
      WHERE id = ?
    `).run(now, seq, nextState, now, teamId);

    enteredCheckpoint = nextState === 'CHECKPOINT_WAIT';
    recordActivity(
      eventId,
      teamId,
      'CHECKPOINT_REACHED',
      `${team.name} completed ${seqTarget} technical tasks and reached Checkpoint 1`,
      { seq, nextState }
    );
  }

  // 25/25 completion -> unseal 16th fragment and check Checkpoint 2 policy
  if (totalCount >= 25) {
    const allFrags = db.prepare('SELECT id, opaque_id, is_final_sealed FROM fragments WHERE event_id = ?').all(eventId) as Array<{
      id: string;
      opaque_id: string;
      is_final_sealed: number;
    }>;
    for (const f of allFrags) {
      const inserted = db
        .prepare('INSERT OR IGNORE INTO fragment_unlocks (id, team_id, fragment_id, unlocked_at) VALUES (?, ?, ?, ?)')
        .run(randomId('ful_'), teamId, f.id, now);
      if (f.is_final_sealed === 1 && inserted.changes > 0) {
        releasedFragmentOpaqueId = f.opaque_id;
      }
    }

    if (!team.checkpoint2_reached_at) {
      db.prepare('UPDATE teams SET checkpoint2_reached_at = ?, updated_at = ? WHERE id = ?').run(now, now, teamId);
    }

    if (team.state !== 'FINISHED' && team.state !== 'ELIMINATED' && team.state !== 'EXPIRED') {
      const cp2 = settings.gameplay.checkpoint2;
      if (cp2.enabled && event.checkpoint2_status === 'OPEN') {
        db.prepare(`UPDATE teams SET state = 'CHECKPOINT_2_WAIT', updated_at = ? WHERE id = ?`).run(now, teamId);
        enteredCheckpoint2 = true;
        recordActivity(
          eventId,
          teamId,
          'CHECKPOINT2_REACHED',
          `${team.name} completed all 25 tasks and entered Checkpoint 2 waiting room`
        );
      } else if (!cp2.enabled || team.checkpoint2_status === 'QUALIFIED') {
        db.prepare(`UPDATE teams SET state = 'REVEAL_ACTIVE', updated_at = ? WHERE id = ?`).run(now, teamId);
        unlockedReveal = true;
        recordActivity(eventId, teamId, 'REVEAL_UNLOCKED', `${team.name} completed all 25 boxes and unlocked Round 3 (Reveal)`);
      }
    }
  }

  syncRulePointsForTeam(eventId, teamId, actorId);

  return {
    completedCount: totalCount,
    techCompletedCount: techCount,
    enteredCheckpoint,
    enteredCheckpoint2,
    unlockedReveal,
    releasedFragmentOpaqueId,
  };
}

export function getTeamSanitizedState(teamId: string) {
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as {
    id: string;
    event_id: string;
    team_code: string;
    name: string;
    leader_email: string | null;
    state: TeamState;
    members_json: string;
    unlock_set_number: number;
    round1_ready: number;
    round1_ready_at: string | null;
    logged_in_at: string | null;
    last_activity_at: string | null;
    unlock_started_at: string | null;
    unlock_completed_at: string | null;
    checkpoint_reached_at: string | null;
    checkpoint_rank: number | null;
    qualification_status: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    checkpoint2_reached_at: string | null;
    checkpoint2_rank: number | null;
    checkpoint2_status: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    tab_warning_count: number;
    elimination_reason: string | null;
    eliminated_at: string | null;
    finished_at: string | null;
    time_extension_ms: number;
    last_heartbeat_at: string | null;
  };
  const event = getEventById(team.event_id);
  const settings = getEventSettings(event.id);

  const assignedSet = team.unlock_set_number === 2 || team.unlock_set_number === 3 ? team.unlock_set_number : 1;
  const unlockQuestions = db
    .prepare(
      'SELECT id, set_number, question_order, title, dossier_tag, prompt, hint, code_character, max_retries FROM unlock_questions WHERE event_id = ? AND set_number = ? ORDER BY question_order ASC'
    )
    .all(event.id, assignedSet) as Array<{
    id: string;
    set_number: number;
    question_order: number;
    title: string;
    dossier_tag: string;
    prompt: string;
    hint: string | null;
    code_character: string;
    max_retries: number;
  }>;

  const attemptRows = db
    .prepare('SELECT id, question_id, submitted_answer, is_correct, created_at FROM unlock_attempts WHERE team_id = ? ORDER BY created_at ASC')
    .all(teamId) as Array<{
    id: string;
    question_id: string;
    submitted_answer: string;
    is_correct: number;
    created_at: string;
  }>;

  const attemptsByQ = new Map<string, typeof attemptRows>();
  const solvedMap = new Map<string, string>();
  for (const a of attemptRows) {
    const arr = attemptsByQ.get(a.question_id) || [];
    arr.push(a);
    attemptsByQ.set(a.question_id, arr);
    if (a.is_correct === 1) solvedMap.set(a.question_id, a.created_at);
  }

  // Sequential one-question-at-a-time visibility
  let currentQuestionOrder = unlockQuestions.length + 1;
  for (const q of unlockQuestions) {
    if (!solvedMap.has(q.id)) {
      currentQuestionOrder = q.question_order;
      break;
    }
  }

  const dossiers = unlockQuestions.map((q) => {
    const solvedAt = solvedMap.get(q.id) || null;
    const isVisible = q.question_order <= currentQuestionOrder;
    const qAttempts = attemptsByQ.get(q.id) || [];
    return {
      id: q.id,
      order: q.question_order,
      unlocked: isVisible,
      isCurrent: q.question_order === currentQuestionOrder,
      title: isVisible ? q.title : `Question ${q.question_order} (Locked)`,
      dossierTag: q.dossier_tag,
      prompt: isVisible ? q.prompt : 'Solve the previous question to unlock this prompt.',
      hint: isVisible ? q.hint : null,
      solved: Boolean(solvedAt),
      solvedAt,
      revealedChar: solvedAt ? q.code_character : null,
      attemptsUsed: qAttempts.length,
      maxRetries: q.max_retries,
      attempts: isVisible
        ? qAttempts.map((a) => ({
            id: a.id,
            submittedAnswer: a.submitted_answer,
            isCorrect: a.is_correct === 1,
            createdAt: a.created_at,
          }))
        : [],
    };
  });

  const inRound2OrLater = !['REGISTERED', 'UNLOCK_ACTIVE'].includes(team.state);
  const gridTasks = inRound2OrLater ? evaluateTeamTaskStates(event.id, teamId) : [];

  const unlockedFragments = db
    .prepare(`
      SELECT f.opaque_id as opaqueId, f.is_final_sealed as isFinalSealed, fu.unlocked_at as unlockedAt, t.code as taskCode
      FROM fragment_unlocks fu
      JOIN fragments f ON f.id = fu.fragment_id
      LEFT JOIN tasks t ON t.id = f.assigned_task_id
      WHERE fu.team_id = ?
      ORDER BY fu.unlocked_at ASC
    `)
    .all(teamId) as Array<{ opaqueId: string; isFinalSealed: number; unlockedAt: string; taskCode: string | null }>;

  const placements = db
    .prepare(`
      SELECT pp.slot_index as slotIndex, f.opaque_id as opaqueId, pp.rotation_deg as rotationDeg,
             pp.mirror_h as mirrorH, pp.mirror_v as mirrorV
      FROM puzzle_placements pp
      JOIN fragments f ON f.id = pp.fragment_id
      WHERE pp.team_id = ?
      ORDER BY pp.slot_index ASC
    `)
    .all(teamId) as Array<{ slotIndex: number; opaqueId: string; rotationDeg: number; mirrorH: number; mirrorV: number }>;

  const feedbackSubmitted = Boolean(db.prepare('SELECT id FROM feedback_responses WHERE team_id = ?').get(teamId));

  let provisionalRank: number | null = team.checkpoint_rank;
  if (team.state === 'CHECKPOINT_WAIT' || event.checkpoint_status === 'OPEN') {
    const ranks = computeCheckpointRankings(event.id);
    const mine = ranks.find((r) => r.teamId === teamId);
    if (mine) provisionalRank = mine.rank;
  }

  let provisionalCp2Rank: number | null = team.checkpoint2_rank;
  if (settings.gameplay.checkpoint2.enabled && team.qualification_status !== 'ELIMINATED') {
    const cp2Ranks = computeCheckpoint2Rankings(event.id);
    const mine2 = cp2Ranks.find((r) => r.teamId === teamId);
    if (mine2) provisionalCp2Rank = mine2.rank;
  }

  let winnerInfo: { teamId: string; teamName: string; wonAt: string; confirmedByHost: boolean } | null = null;
  if (event.winner_team_id) {
    const wt = db.prepare('SELECT id, name FROM teams WHERE id = ?').get(event.winner_team_id) as { id: string; name: string } | undefined;
    if (wt && event.won_at) {
      winnerInfo = {
        teamId: wt.id,
        teamName: wt.name,
        wonAt: event.won_at,
        confirmedByHost: event.winner_confirmed_by_host === 1,
      };
    }
  }

  const completedTasksCount = gridTasks.filter((t) => t.status === 'COMPLETED').length;
  const completedTechCount = gridTasks.filter((t) => t.status === 'COMPLETED' && t.category === 'TECHNICAL').length;
  const completedFunCount = gridTasks.filter((t) => t.status === 'COMPLETED' && t.category === 'FUN').length;
  const displayMeta = computeEventDisplayMeta(event, settings);
  const wsConnected = realtime.isTeamWsConnected(team.id);
  const lastHbMs = team.last_heartbeat_at ? new Date(team.last_heartbeat_at).getTime() : 0;
  const presence = wsConnected
    ? 'ONLINE'
    : lastHbMs > 0 && Date.now() - lastHbMs <= 60_000
      ? 'RECONNECTING'
      : 'OFFLINE';

  return {
    serverTime: new Date().toISOString(),
    event: {
      id: event.id,
      name: event.name,
      isDemo: event.is_demo === 1,
      status: event.status,
      displayStatus: displayMeta.displayStatus,
      countdownToStartMs: displayMeta.countdownToStartMs,
      checkpointStatus: event.checkpoint_status,
      checkpoint2Status: event.checkpoint2_status,
      startedAt: event.started_at,
      pausedAt: event.paused_at,
      remainingMs: computeRemainingMs(event, settings, team.time_extension_ms),
      elapsedMs: computeEffectiveElapsedMs(event, team.time_extension_ms),
      checkpointDeadlineAt: event.checkpoint_deadline_at,
      winner: winnerInfo,
      branding: settings.branding,
      timers: settings.timers,
      gameplay: {
        allowFragmentRotation: settings.gameplay.allowFragmentRotation,
        stopSubmissionsAfterWinner: settings.gameplay.stopSubmissionsAfterWinner,
        eliminationCount: settings.gameplay.eliminationCount,
        winnerPolicyMode: settings.gameplay.winnerPolicyMode,
        checkpoint2: settings.gameplay.checkpoint2,
        penalties: settings.gameplay.penalties,
      },
      feedbackConfig: settings.feedback,
      scoringMode: settings.scoringMode,
      techWarzEnabled: settings.techWarzEnabled,
    },
    team: {
      id: team.id,
      teamCode: team.team_code,
      name: team.name,
      state: team.state,
      members: JSON.parse(team.members_json),
      unlockSetNumber: assignedSet,
      round1Ready: team.round1_ready === 1,
      round1ReadyAt: team.round1_ready_at,
      loggedInAt: team.logged_in_at,
      lastActivityAt: team.last_activity_at,
      presence,
      unlockCompletedAt: team.unlock_completed_at,
      checkpointReachedAt: team.checkpoint_reached_at,
      checkpointRank: team.checkpoint_rank,
      provisionalRank,
      qualificationStatus: team.qualification_status,
      checkpoint2ReachedAt: team.checkpoint2_reached_at,
      checkpoint2Rank: team.checkpoint2_rank,
      provisionalCp2Rank,
      checkpoint2Status: team.checkpoint2_status,
      tabWarningCount: team.tab_warning_count || 0,
      maxTabWarnings: settings.gameplay.penalties.maxTabWarnings || 3,
      penaltiesDeducted: getTeamCumulativePenaltyTotal(team.id),
      eliminationReason: team.elimination_reason || null,
      eliminatedAt: team.eliminated_at || null,
      finishedAt: team.finished_at,
      points: getTeamPoints(team.id),
      feedbackSubmitted,
      completedTasksCount,
      completedTechCount,
      completedFunCount,
      fragmentsCount: unlockedFragments.length,
    },
    round1: {
      dossiers,
      currentQuestionOrder,
      allSolved: dossiers.every((d) => d.solved),
    },
    round2: {
      unlocked: inRound2OrLater,
      tasks: gridTasks,
    },
    round3: {
      unlocked: team.state === 'REVEAL_ACTIVE' || team.state === 'FINISHED',
      fragments: unlockedFragments.map((f) => ({
        opaqueId: f.opaqueId,
        isFinalSealed: f.isFinalSealed === 1,
        unlockedAt: f.unlockedAt,
        taskCode: f.taskCode,
      })),
      placements: placements.map((p) => ({
        slotIndex: p.slotIndex,
        opaqueId: p.opaqueId,
        rotationDeg: p.rotationDeg,
        mirrorH: p.mirrorH === 1,
        mirrorV: p.mirrorV === 1,
      })),
    },
  };
}

export function getPublicLeaderboard(eventId: string) {
  const event = getEventById(eventId);
  const settings = getEventSettings(eventId);
  const teams = db.prepare('SELECT * FROM teams WHERE event_id = ?').all(eventId) as Array<{
    id: string;
    team_code: string;
    name: string;
    state: TeamState;
    unlock_completed_at: string | null;
    checkpoint_reached_at: string | null;
    checkpoint_rank: number | null;
    qualification_status: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    checkpoint2_reached_at: string | null;
    checkpoint2_rank: number | null;
    checkpoint2_status: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    tab_warning_count: number;
    elimination_reason: string | null;
    eliminated_at: string | null;
    finished_at: string | null;
    time_extension_ms: number;
  }>;

  const checkpointRanks = computeCheckpointRankings(eventId);
  const cpMap = new Map(checkpointRanks.map((r) => [r.teamId, r]));

  const rows = teams.map((t) => {
    const counts = db
      .prepare(`
        SELECT
          COUNT(*) as totalDone,
          SUM(CASE WHEN tsk.category = 'TECHNICAL' THEN 1 ELSE 0 END) as techDone,
          SUM(CASE WHEN tsk.category = 'FUN' THEN 1 ELSE 0 END) as funDone
        FROM task_completions tc
        JOIN tasks tsk ON tsk.id = tc.task_id
        WHERE tc.team_id = ? AND tc.revoked = 0
      `)
      .get(t.id) as { totalDone: number; techDone: number; funDone: number };

    const unlockDone = (
      db.prepare('SELECT COUNT(*) as c FROM unlock_attempts WHERE team_id = ? AND is_correct = 1').get(t.id) as { c: number }
    ).c;
    const fragCount = (
      db.prepare('SELECT COUNT(*) as c FROM fragment_unlocks WHERE team_id = ?').get(t.id) as { c: number }
    ).c;
    const placementCount = (
      db.prepare('SELECT COUNT(*) as c FROM puzzle_placements WHERE team_id = ?').get(t.id) as { c: number }
    ).c;

    const approvalHistory = db
      .prepare(`
        SELECT tsk.code as taskCode, tsk.title as taskTitle, va.created_at as approvedAt, st.name as stationName
        FROM volunteer_approvals va
        JOIN tasks tsk ON tsk.id = va.task_id
        LEFT JOIN stations st ON st.id = va.station_id
        WHERE va.team_id = ? AND va.decision = 'APPROVED'
        ORDER BY va.created_at DESC
        LIMIT 15
      `)
      .all(t.id) as Array<{ taskCode: string; taskTitle: string; approvedAt: string; stationName: string | null }>;

    const totalDone = counts.totalDone || 0;
    const techDone = counts.techDone || 0;
    const funDone = counts.funDone || 0;
    const points = settings.gameplay.penalties.penaltiesAffectPublicPoints
      ? getTeamPoints(t.id)
      : getTeamPointsExcludingPenalties(t.id);
    const cp = cpMap.get(t.id);

    let currentRound = 'Registered';
    if (t.state === 'UNLOCK_ACTIVE') currentRound = 'Round 1: Unlock';
    else if (t.state === 'BINGO_SEQUENTIAL') currentRound = 'Round 2: Sequential';
    else if (t.state === 'CHECKPOINT_WAIT') currentRound = 'Checkpoint 1 Wait';
    else if (t.state === 'BINGO_OPEN') currentRound = 'Round 2: Bingo Open';
    else if (t.state === 'CHECKPOINT_2_WAIT') currentRound = 'Checkpoint 2 Wait';
    else if (t.state === 'REVEAL_ACTIVE') currentRound = 'Round 3: Reveal';
    else if (t.state === 'FINISHED') currentRound = 'Finished';
    else if (t.state === 'ELIMINATED') currentRound = 'Eliminated';
    else if (t.state === 'EXPIRED') currentRound = 'Expired';

    const puzzleStatus =
      t.state === 'FINISHED'
        ? 'COMPLETED'
        : t.state === 'REVEAL_ACTIVE'
          ? placementCount > 0
            ? 'IN_PROGRESS'
            : 'UNLOCKED'
          : 'LOCKED';

    const totalUnits = 5 + 25 + 1;
    const doneUnits = unlockDone + totalDone + (t.state === 'FINISHED' ? 1 : 0);
    const progressPct = Math.round((doneUnits / totalUnits) * 100);

    return {
      teamId: t.id,
      teamName: t.name,
      state: t.state,
      currentRound,
      unlockCompleted: unlockDone,
      tasksCompleted: totalDone,
      techCompleted: techDone,
      funCompleted: funDone,
      fragmentsCount: fragCount,
      puzzleStatus,
      progressPct,
      points,
      qualificationStatus: t.qualification_status,
      checkpoint2Status: t.checkpoint2_status,
      checkpointElapsedMs: cp?.elapsedMs ?? null,
      checkpointRank: cp?.rank ?? null,
      checkpoint2Rank: t.checkpoint2_rank,
      tabWarningCount: settings.gameplay.penalties.publicShowWarningCount ? t.tab_warning_count || 0 : undefined,
      eliminationReason: t.elimination_reason || null,
      finishedAt: t.finished_at,
      isWinner: event.winner_team_id === t.id,
      approvalHistory,
    };
  });

  rows.sort((a, b) => {
    if (a.isWinner !== b.isWinner) return a.isWinner ? -1 : 1;

    if (settings.scoringMode === 'POINTS_BASED') {
      if (a.state === 'ELIMINATED' && b.state !== 'ELIMINATED') return 1;
      if (b.state === 'ELIMINATED' && a.state !== 'ELIMINATED') return -1;
      if (a.points !== b.points) return b.points - a.points;
      if (a.tasksCompleted !== b.tasksCompleted) return b.tasksCompleted - a.tasksCompleted;
      return a.teamName.localeCompare(b.teamName);
    }

    const stageOrder: Record<TeamState, number> = {
      FINISHED: 1,
      REVEAL_ACTIVE: 2,
      CHECKPOINT_2_WAIT: 3,
      BINGO_OPEN: 4,
      CHECKPOINT_WAIT: 5,
      BINGO_SEQUENTIAL: 6,
      UNLOCK_ACTIVE: 7,
      REGISTERED: 8,
      EXPIRED: 9,
      ELIMINATED: 10,
    };
    const sa = stageOrder[a.state] ?? 99;
    const sb = stageOrder[b.state] ?? 99;
    if (sa !== sb) return sa - sb;

    if (a.state === 'FINISHED' && b.state === 'FINISHED') {
      return (a.finishedAt || '').localeCompare(b.finishedAt || '');
    }
    if (a.tasksCompleted !== b.tasksCompleted) return b.tasksCompleted - a.tasksCompleted;
    if ((a.checkpointRank ?? 9999) !== (b.checkpointRank ?? 9999)) {
      return (a.checkpointRank ?? 9999) - (b.checkpointRank ?? 9999);
    }
    return a.teamName.localeCompare(b.teamName);
  });

  const ranked = rows.map((r, idx) => ({ rank: idx + 1, ...r }));

  let winner: { teamId: string; teamName: string; wonAt: string; elapsedMs: number; confirmedByHost: boolean } | null = null;
  if (event.winner_team_id && event.won_at) {
    const wt = rows.find((r) => r.teamId === event.winner_team_id);
    if (wt) {
      winner = {
        teamId: wt.teamId,
        teamName: wt.teamName,
        wonAt: event.won_at,
        elapsedMs: computeEffectiveElapsedMs(event, 0, event.won_at),
        confirmedByHost: event.winner_confirmed_by_host === 1,
      };
    }
  }

  const recentQrScans = db
    .prepare(`
      SELECT va.id, t.name as teamName, tsk.code as taskCode, tsk.title as taskTitle,
             st.name as stationName, va.created_at as scannedAt
      FROM volunteer_approvals va
      JOIN teams t ON t.id = va.team_id
      JOIN tasks tsk ON tsk.id = va.task_id
      LEFT JOIN stations st ON st.id = va.station_id
      WHERE va.event_id = ? AND va.decision = 'APPROVED'
      ORDER BY va.created_at DESC
      LIMIT 25
    `)
    .all(eventId) as Array<{
    id: string;
    teamName: string;
    taskCode: string;
    taskTitle: string;
    stationName: string | null;
    scannedAt: string;
  }>;

  const recentActivity = db
    .prepare(`
      SELECT ta.id, ta.event_type as eventType, ta.summary, ta.created_at as createdAt, t.name as teamName
      FROM team_activity ta
      LEFT JOIN teams t ON t.id = ta.team_id
      WHERE ta.event_id = ?
        AND ta.event_type IN ('ROUND_UNLOCKED', 'CHECKPOINT_REACHED', 'CHECKPOINT_FINALIZED', 'CHECKPOINT2_REACHED', 'CHECKPOINT2_FINALIZED', 'REVEAL_UNLOCKED', 'WINNER_DECLARED', 'VOLUNTEER_APPROVED', 'EVENT_STARTED', 'EVENT_PAUSED', 'EVENT_RESUMED', 'EVENT_ENDED')
      ORDER BY ta.created_at DESC
      LIMIT 20
    `)
    .all(eventId);

  const displayMeta = computeEventDisplayMeta(event, settings);

  return {
    serverTime: new Date().toISOString(),
    visible: settings.leaderboardVisible,
    event: {
      id: event.id,
      name: event.name,
      isDemo: event.is_demo === 1,
      status: event.status,
      displayStatus: displayMeta.displayStatus,
      countdownToStartMs: displayMeta.countdownToStartMs,
      checkpointStatus: event.checkpoint_status,
      checkpoint2Status: event.checkpoint2_status,
      checkpoint2Enabled: settings.gameplay.checkpoint2.enabled,
      startedAt: event.started_at,
      pausedAt: event.paused_at,
      totalPausedMs: event.total_paused_ms || 0,
      totalDurationMinutes: settings.timers.totalDurationMinutes,
      elapsedMs: computeEffectiveElapsedMs(event),
      remainingMs: computeRemainingMs(event, settings),
      scheduledStartAt: settings.timers.scheduledStartAt,
      publicShowWarningCount: settings.gameplay.penalties.publicShowWarningCount,
      scoringMode: settings.scoringMode,
      branding: {
        title: settings.branding.title,
        tagline: settings.branding.tagline,
        supportingTagline: settings.branding.supportingTagline,
        subtitle: settings.branding.subtitle,
        department: settings.branding.department,
        association: settings.branding.association,
        venue: settings.branding.venue,
      },
    },
    winner,
    teams: settings.leaderboardVisible ? ranked : [],
    recentQrScans,
    recentActivity,
  };
}

export interface LiveTeamMonitorEntry {
  teamId: string;
  teamCode: string;
  name: string;
  leaderEmail: string | null;
  members: string[];
  state: TeamState;
  currentRound: string;
  unlockSetNumber: number;
  hasLoggedIn: boolean;
  loggedInAt: string | null;
  presence: 'ONLINE' | 'RECONNECTING' | 'OFFLINE';
  online: boolean;
  activeSessionCount: number;
  liveWsCount: number;
  round1Ready: boolean;
  round1ReadyAt: string | null;
  readinessStatus: string;
  unlockCompletedCount: number;
  tasksCompletedCount: number;
  techCompletedCount: number;
  funCompletedCount: number;
  fragmentsCount: number;
  totalProgressPct: number;
  points: number;
  tabWarningCount: number;
  penaltiesDeducted: number;
  eliminationReason: string | null;
  checkpointReachedAt: string | null;
  checkpointElapsedMs: number | null;
  checkpointRank: number | null;
  qualificationStatus: string;
  checkpoint2ReachedAt: string | null;
  checkpoint2ElapsedMs: number | null;
  checkpoint2Rank: number | null;
  checkpoint2Status: string;
  finishedAt: string | null;
  lastHeartbeatAt: string | null;
  lastActivityAt: string | null;
}

export function broadcastEventStateUpdate(eventId: string, opts?: { includeAllTeams?: boolean }): void {
  const lb = getPublicLeaderboard(eventId);
  const monitor = getTeamMonitorSnapshot(eventId);

  realtime.broadcastAll('leaderboard:update', lb);
  realtime.broadcastAll('event:status', lb.event);
  realtime.broadcastAdmin('admin:monitor', monitor);
  realtime.broadcastAdmin('admin:activity', { eventId });

  if (opts?.includeAllTeams) {
    const teamRows = db.prepare('SELECT id FROM teams WHERE event_id = ?').all(eventId) as Array<{ id: string }>;
    for (const t of teamRows) {
      realtime.sendToTeam(t.id, 'team:state', getTeamSanitizedState(t.id));
    }
  }
}

export function getTeamMonitorSnapshot(eventId: string) {
  const event = getEventById(eventId);
  const settings = getEventSettings(eventId);
  const displayMeta = computeEventDisplayMeta(event, settings);
  const nowMs = Date.now();

  const teams = db
    .prepare('SELECT * FROM teams WHERE event_id = ? ORDER BY created_at ASC')
    .all(eventId) as Array<{
    id: string;
    team_code: string;
    name: string;
    leader_email: string | null;
    members_json: string;
    state: TeamState;
    unlock_set_number: number;
    round1_ready: number;
    round1_ready_at: string | null;
    logged_in_at: string | null;
    last_activity_at: string | null;
    last_heartbeat_at: string | null;
    checkpoint_reached_at: string | null;
    checkpoint_rank: number | null;
    qualification_status: string;
    checkpoint2_reached_at: string | null;
    checkpoint2_rank: number | null;
    checkpoint2_status: string;
    tab_warning_count: number;
    elimination_reason: string | null;
    finished_at: string | null;
    time_extension_ms: number;
  }>;

  const cp1Ranks = computeCheckpointRankings(eventId);
  const cp1Map = new Map(cp1Ranks.map((r) => [r.teamId, r]));
  const cp2Ranks = computeCheckpoint2Rankings(eventId);
  const cp2Map = new Map(cp2Ranks.map((r) => [r.teamId, r]));

  const rows: LiveTeamMonitorEntry[] = teams.map((t) => {
    const counts = db
      .prepare(`
        SELECT
          COUNT(*) as totalDone,
          SUM(CASE WHEN tsk.category = 'TECHNICAL' THEN 1 ELSE 0 END) as techDone,
          SUM(CASE WHEN tsk.category = 'FUN' THEN 1 ELSE 0 END) as funDone
        FROM task_completions tc
        JOIN tasks tsk ON tsk.id = tc.task_id
        WHERE tc.team_id = ? AND tc.revoked = 0
      `)
      .get(t.id) as { totalDone: number; techDone: number; funDone: number };

    const unlockDone = (
      db.prepare('SELECT COUNT(*) as c FROM unlock_attempts WHERE team_id = ? AND is_correct = 1').get(t.id) as { c: number }
    ).c;
    const fragCount = (
      db.prepare('SELECT COUNT(*) as c FROM fragment_unlocks WHERE team_id = ?').get(t.id) as { c: number }
    ).c;

    const activeSessionCount = (
      db.prepare('SELECT COUNT(*) as c FROM team_sessions WHERE team_id = ? AND revoked = 0').get(t.id) as { c: number }
    ).c;
    const hasLoggedIn = Boolean(t.logged_in_at) || activeSessionCount > 0;

    const liveWsCount = realtime.getTeamLiveConnectionCount(t.id);
    const lastHbMs = t.last_heartbeat_at ? new Date(t.last_heartbeat_at).getTime() : 0;
    const recentFallbackHb = liveWsCount === 0 && hasLoggedIn && lastHbMs > 0 && nowMs - lastHbMs <= 12_000;

    // Presence tracks live WebSocket connections separately from JWT/session login state.
    let presence: 'ONLINE' | 'RECONNECTING' | 'OFFLINE' = 'OFFLINE';
    if (liveWsCount > 0) {
      presence = 'ONLINE';
    } else if (recentFallbackHb) {
      presence = 'RECONNECTING';
    }

    const round1Ready = t.round1_ready === 1;

    let currentRound = 'Lobby (Pre-Start)';
    if (t.state === 'UNLOCK_ACTIVE') currentRound = 'Round 1: Unlock';
    else if (t.state === 'BINGO_SEQUENTIAL') currentRound = 'Round 2: Sequential (T01–T10)';
    else if (t.state === 'CHECKPOINT_WAIT') currentRound = 'Checkpoint 1 Wait';
    else if (t.state === 'BINGO_OPEN') currentRound = 'Round 2: Open Grid (15)';
    else if (t.state === 'CHECKPOINT_2_WAIT') currentRound = 'Checkpoint 2 Wait';
    else if (t.state === 'REVEAL_ACTIVE') currentRound = 'Round 3: Reveal';
    else if (t.state === 'FINISHED') currentRound = 'Finished';
    else if (t.state === 'ELIMINATED') currentRound = 'Eliminated';
    else if (t.state === 'EXPIRED') currentRound = 'Expired';

    let readinessStatus = 'NOT LOGGED IN';
    if (t.state === 'ELIMINATED') readinessStatus = 'ELIMINATED';
    else if (t.state === 'FINISHED') readinessStatus = 'FINISHED';
    else if (t.state === 'CHECKPOINT_WAIT') readinessStatus = 'WAITING AT CHECKPOINT';
    else if (t.state === 'CHECKPOINT_2_WAIT') readinessStatus = 'WAITING AT CHECKPOINT';
    else if (t.state === 'REGISTERED') {
      if (!hasLoggedIn) readinessStatus = 'NOT LOGGED IN';
      else readinessStatus = round1Ready ? 'READY' : 'NOT READY';
    } else {
      readinessStatus = 'ACTIVE';
    }

    const totalDone = counts.totalDone || 0;
    const totalProgressPct = Math.round(((unlockDone + totalDone + (t.state === 'FINISHED' ? 1 : 0)) / 31) * 100);
    const cp1 = cp1Map.get(t.id);
    const cp2 = cp2Map.get(t.id);

    return {
      teamId: t.id,
      teamCode: t.team_code,
      name: t.name,
      leaderEmail: t.leader_email,
      members: JSON.parse(t.members_json),
      state: t.state,
      currentRound,
      unlockSetNumber: t.unlock_set_number || 1,
      hasLoggedIn,
      loggedInAt: t.logged_in_at,
      presence,
      online: presence === 'ONLINE',
      activeSessionCount,
      liveWsCount,
      round1Ready,
      round1ReadyAt: t.round1_ready_at,
      readinessStatus,
      unlockCompletedCount: unlockDone,
      tasksCompletedCount: totalDone,
      techCompletedCount: counts.techDone || 0,
      funCompletedCount: counts.funDone || 0,
      fragmentsCount: fragCount,
      totalProgressPct,
      points: getTeamPoints(t.id),
      tabWarningCount: t.tab_warning_count || 0,
      penaltiesDeducted: getTeamCumulativePenaltyTotal(t.id),
      eliminationReason: t.elimination_reason || null,
      checkpointReachedAt: t.checkpoint_reached_at,
      checkpointElapsedMs: cp1?.elapsedMs ?? null,
      checkpointRank: cp1?.rank ?? t.checkpoint_rank,
      qualificationStatus: t.qualification_status,
      checkpoint2ReachedAt: t.checkpoint2_reached_at,
      checkpoint2ElapsedMs: cp2?.elapsedMs ?? null,
      checkpoint2Rank: cp2?.rank ?? t.checkpoint2_rank,
      checkpoint2Status: t.checkpoint2_status,
      finishedAt: t.finished_at,
      lastHeartbeatAt: t.last_heartbeat_at,
      lastActivityAt: t.last_activity_at || t.logged_in_at,
    };
  });

  const summary = {
    totalRegistered: rows.length,
    loggedIn: rows.filter((r) => r.hasLoggedIn).length,
    online: rows.filter((r) => r.presence === 'ONLINE').length,
    reconnecting: rows.filter((r) => r.presence === 'RECONNECTING').length,
    ready: rows.filter((r) => r.round1Ready).length,
    offline: rows.filter((r) => r.hasLoggedIn && r.presence === 'OFFLINE').length,
    notLoggedIn: rows.filter((r) => !r.hasLoggedIn).length,
  };

  return {
    serverTime: new Date().toISOString(),
    event: {
      id: event.id,
      isDemo: event.is_demo === 1,
      status: event.status,
      displayStatus: displayMeta.displayStatus,
      countdownToStartMs: displayMeta.countdownToStartMs,
      checkpointStatus: event.checkpoint_status,
      checkpoint2Status: event.checkpoint2_status,
    },
    summary,
    teams: rows,
  };
}
