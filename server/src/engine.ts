import { db, nextEventTxSeq } from './db.js';
import { randomId } from './security.js';

export type EventStatus = 'DRAFT' | 'READY' | 'RUNNING' | 'PAUSED' | 'ENDED';
export type TeamState =
  | 'REGISTERED'
  | 'UNLOCK_ACTIVE'
  | 'BINGO_SEQUENTIAL'
  | 'CHECKPOINT_WAIT'
  | 'BINGO_OPEN'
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
  started_at: string | null;
  paused_at: string | null;
  total_paused_ms: number;
  ended_at: string | null;
  checkpoint_deadline_at: string | null;
  winner_team_id: string | null;
  won_at: string | null;
  config_frozen: number;
  tx_counter: number;
}

export interface EventSettingsParsed {
  branding: {
    title: string;
    subtitle: string;
    department: string;
    association: string;
    eventDate: string;
    coordinator: string;
    incidentBriefing: string;
    rulesSummary: string[];
    timezone: string;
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
  const row = db.prepare('SELECT * FROM events LIMIT 1').get() as EventRecord | undefined;
  if (!row) throw new Error('Event not initialized');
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

  return {
    branding: JSON.parse(row.branding_json),
    timers: JSON.parse(row.timers_json),
    gameplay: JSON.parse(row.gameplay_json),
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
  // When paused, endMs is paused_at so subtract total_paused_ms accumulated prior to this pause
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

/**
 * Reconciles automatic rule-based points for a team via immutable ledger delta
 * whenever scoring rules are edited by the admin, preserving all manual adjustments.
 */
export function syncRulePointsForTeam(eventId: string, teamId: string, actorId: string | null = null): void {
  const settings = getEventSettings(eventId);
  const rules = settings.scoringRules;
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as {
    id: string;
    unlock_completed_at: string | null;
    checkpoint_reached_at: string | null;
    state: TeamState;
  };
  const event = getPrimaryEvent();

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

export interface CheckpointRankEntry {
  rank: number;
  teamId: string;
  teamCode: string;
  name: string;
  state: TeamState;
  qualificationStatus: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
  reachedCheckpoint: boolean;
  techCompletedCount: number;
  checkpointReachedAt: string | null;
  elapsedMs: number | null;
  lastTechCompletedAt: string | null;
  checkpointTxSeq: number | null;
  willEliminate: boolean;
}

export function computeCheckpointRankings(eventId: string): CheckpointRankEntry[] {
  const event = getPrimaryEvent();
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
      checkpointReachedAt: t.checkpoint_reached_at,
      elapsedMs,
      lastTechCompletedAt: lastTechAt,
      checkpointTxSeq: t.checkpoint_tx_seq,
    };
  });

  enriched.sort((a, b) => {
    // 1. Finishers rank above non-finishers
    if (a.reachedCheckpoint !== b.reachedCheckpoint) {
      return a.reachedCheckpoint ? -1 : 1;
    }
    // 2. Among finishers, rank by elapsed time ASC, then tx seq ASC, then teamId ASC
    if (a.reachedCheckpoint && b.reachedCheckpoint) {
      const ea = a.elapsedMs ?? Number.MAX_SAFE_INTEGER;
      const eb = b.elapsedMs ?? Number.MAX_SAFE_INTEGER;
      if (ea !== eb) return ea - eb;
      const sa = a.checkpointTxSeq ?? Number.MAX_SAFE_INTEGER;
      const sb = b.checkpointTxSeq ?? Number.MAX_SAFE_INTEGER;
      if (sa !== sb) return sa - sb;
      return a.teamId.localeCompare(b.teamId);
    }
    // 3. Among non-finishers: technical tasks completed DESC, earliest last completion ASC, teamId ASC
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

export function checkSetupReadiness(eventId: string): {
  ready: boolean;
  checks: Array<{ id: string; label: string; ok: boolean; detail: string }>;
} {
  const settings = getEventSettings(eventId);
  const unlockCount = (db.prepare('SELECT COUNT(*) as c FROM unlock_questions WHERE event_id = ?').get(eventId) as { c: number }).c;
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

  const checks = [
    { id: 'unlock', label: '5 Round 1 Unlock Questions configured', ok: unlockCount === 5, detail: `${unlockCount}/5 configured` },
    { id: 'tasks_total', label: '25 distinct tasks in 5×5 grid', ok: tasks.length === 25 && cells.size === 25, detail: `${tasks.length}/25 tasks, ${cells.size}/25 unique cells` },
    { id: 'tasks_split', label: '13 Technical + 12 Fun tasks', ok: techCount === 13 && funCount === 12, detail: `${techCount} technical, ${funCount} fun` },
    { id: 'seq_ten', label: 'Sequential tasks 1..10 defined', ok: seqOrders.size === 10, detail: `${seqOrders.size}/10 sequential steps` },
    { id: 'stations', label: 'All 12 Fun tasks assigned to physical stations', ok: funMissingStation === 0, detail: `${12 - funMissingStation}/12 assigned` },
    { id: 'fragments', label: '16 poster fragments mapped to 16 distinct tasks + 1 sealed final', ok: fragments.length === 16 && assignedTasks.size === 16 && finalSealedCount === 1, detail: `${fragments.length}/16 fragments, ${assignedTasks.size}/16 mapped, ${finalSealedCount} final sealed` },
    { id: 'teams', label: `Sufficient teams (> ${settings.gameplay.eliminationCount} or override approved)`, ok: teamCheckOk, detail: `${teamCount} teams registered` },
  ];

  return {
    ready: checks.every((c) => c.ok),
    checks,
  };
}

/**
 * Computes which tasks are currently actionable/unlocked/completed/sealed for a given team.
 */
export function evaluateTeamTaskStates(eventId: string, teamId: string) {
  const event = getPrimaryEvent();
  const settings = getEventSettings(eventId);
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

  // Determine highest sequential order completed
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
    } else if (team.state === 'BINGO_OPEN' || team.state === 'REVEAL_ACTIVE') {
      if (t.sequential_order !== null && !allSeqDone) {
        // Survivor still finishing sequential 10
        if (t.sequential_order === nextSeqOrder) status = 'AVAILABLE';
      } else if (checkpointFinalized && allSeqDone) {
        status = t.validation_type === 'PHYSICAL' ? 'PENDING_VERIFICATION' : 'AVAILABLE';
      }
    }

    if (!canSubmit && status !== 'COMPLETED' && team.state === 'CHECKPOINT_WAIT') {
      status = 'LOCKED';
    }

    const fragmentUnlocked = frag ? unlockedFrags.has(frag.id) : false;
    const fragmentSealed = Boolean(frag && completion && frag.is_final_sealed === 1 && !fragmentUnlocked);

    return {
      id: t.id,
      code: t.code,
      category: t.category,
      cellIndex: t.cell_index,
      sequentialOrder: t.sequential_order,
      validationType: t.validation_type,
      status,
      // Only expose title/prompt/options when NOT locked (prevents leaking future locked tasks!)
      title: status === 'LOCKED' ? 'LOCKED SECTOR' : t.title,
      prompt: status === 'LOCKED' ? null : t.prompt,
      codeSnippet: status === 'LOCKED' ? null : t.code_snippet,
      imageUrl: status === 'LOCKED' ? null : t.image_url,
      options: status === 'LOCKED' ? [] : JSON.parse(t.options_json),
      station: status === 'LOCKED' ? null : t.station_id ? { id: t.station_id, code: t.station_code, name: t.station_name, location: t.station_location } : null,
      attemptsUsed: attemptCounts.get(t.id) || 0,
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

/**
 * Atomic helper called whenever a task is marked complete (either by answer, volunteer, or admin).
 * Releases eligible fragment (except sealed final until 25/25), checks T10 checkpoint, checks 25/25 Reveal transition.
 */
export function processTaskCompletionSideEffects(eventId: string, teamId: string, taskId: string, actorId: string | null = null): {
  completedCount: number;
  techCompletedCount: number;
  enteredCheckpoint: boolean;
  unlockedReveal: boolean;
  releasedFragmentOpaqueId: string | null;
} {
  const event = getPrimaryEvent();
  const settings = getEventSettings(eventId);
  const now = new Date().toISOString();

  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as {
    id: string;
    name: string;
    state: TeamState;
    checkpoint_reached_at: string | null;
    qualification_status: string;
  };

  // 1. Release fragment associated with this task unless it is final-sealed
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

  // 2. Count total & technical completions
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
  let unlockedReveal = false;

  // 3. Check T10 checkpoint transition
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
      `${team.name} completed ${seqTarget} sequential technical tasks and reached Checkpoint 1`,
      { seq, nextState }
    );
  }

  // 4. Check 25/25 completion -> release final sealed fragment & enter REVEAL_ACTIVE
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

    if (team.state !== 'FINISHED' && team.state !== 'ELIMINATED' && team.state !== 'EXPIRED') {
      db.prepare(`UPDATE teams SET state = 'REVEAL_ACTIVE', updated_at = ? WHERE id = ?`).run(now, teamId);
      unlockedReveal = true;
      recordActivity(eventId, teamId, 'REVEAL_UNLOCKED', `${team.name} completed all 25 tasks and entered Round 3 (Reveal)`);
    }
  }

  // 5. Sync scoring ledger
  syncRulePointsForTeam(eventId, teamId, actorId);

  return {
    completedCount: totalCount,
    techCompletedCount: techCount,
    enteredCheckpoint,
    unlockedReveal,
    releasedFragmentOpaqueId,
  };
}

export function getTeamSanitizedState(teamId: string) {
  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as {
    id: string;
    event_id: string;
    team_code: string;
    name: string;
    state: TeamState;
    members_json: string;
    unlock_started_at: string | null;
    unlock_completed_at: string | null;
    checkpoint_reached_at: string | null;
    checkpoint_rank: number | null;
    qualification_status: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    finished_at: string | null;
    time_extension_ms: number;
    last_heartbeat_at: string | null;
  };

  // Unlock questions (never expose accepted_answers_json or code_character unless solved)
  const unlockQuestions = db
    .prepare('SELECT id, question_order, title, dossier_tag, prompt, code_character, max_retries FROM unlock_questions WHERE event_id = ? ORDER BY question_order ASC')
    .all(event.id) as Array<{
    id: string;
    question_order: number;
    title: string;
    dossier_tag: string;
    prompt: string;
    code_character: string;
    max_retries: number;
  }>;

  const solvedUnlockRows = db
    .prepare('SELECT question_id, created_at FROM unlock_attempts WHERE team_id = ? AND is_correct = 1')
    .all(teamId) as Array<{ question_id: string; created_at: string }>;
  const solvedMap = new Map(solvedUnlockRows.map((r) => [r.question_id, r.created_at]));

  const unlockAttemptsCount = db
    .prepare('SELECT question_id, COUNT(*) as c FROM unlock_attempts WHERE team_id = ? GROUP BY question_id')
    .all(teamId) as Array<{ question_id: string; c: number }>;
  const attemptCountMap = new Map(unlockAttemptsCount.map((r) => [r.question_id, r.c]));

  const dossiers = unlockQuestions.map((q) => {
    const solvedAt = solvedMap.get(q.id) || null;
    return {
      id: q.id,
      order: q.question_order,
      title: q.title,
      dossierTag: q.dossier_tag,
      prompt: q.prompt,
      solved: Boolean(solvedAt),
      solvedAt,
      revealedChar: solvedAt ? q.code_character : null,
      attemptsUsed: attemptCountMap.get(q.id) || 0,
      maxRetries: q.max_retries,
    };
  });

  // Bingo grid (only populated when Round 1 unlocked)
  const inRound2OrLater = !['REGISTERED', 'UNLOCK_ACTIVE'].includes(team.state);
  const gridTasks = inRound2OrLater ? evaluateTeamTaskStates(event.id, teamId) : [];

  // Earned fragments tray (never expose correct_slot!)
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

  // Puzzle placements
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

  const feedbackSubmitted = Boolean(
    db.prepare('SELECT id FROM feedback_responses WHERE team_id = ?').get(teamId)
  );

  // Compute provisional rank if waiting at checkpoint
  let provisionalRank: number | null = team.checkpoint_rank;
  if (team.state === 'CHECKPOINT_WAIT' || event.checkpoint_status === 'OPEN') {
    const ranks = computeCheckpointRankings(event.id);
    const mine = ranks.find((r) => r.teamId === teamId);
    if (mine) provisionalRank = mine.rank;
  }

  let winnerInfo: { teamId: string; teamName: string; wonAt: string } | null = null;
  if (event.winner_team_id) {
    const wt = db.prepare('SELECT id, name FROM teams WHERE id = ?').get(event.winner_team_id) as { id: string; name: string } | undefined;
    if (wt && event.won_at) {
      winnerInfo = { teamId: wt.id, teamName: wt.name, wonAt: event.won_at };
    }
  }

  const completedTasksCount = gridTasks.filter((t) => t.status === 'COMPLETED').length;
  const completedTechCount = gridTasks.filter((t) => t.status === 'COMPLETED' && t.category === 'TECHNICAL').length;
  const completedFunCount = gridTasks.filter((t) => t.status === 'COMPLETED' && t.category === 'FUN').length;

  return {
    serverTime: new Date().toISOString(),
    event: {
      id: event.id,
      name: event.name,
      status: event.status,
      checkpointStatus: event.checkpoint_status,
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
      unlockCompletedAt: team.unlock_completed_at,
      checkpointReachedAt: team.checkpoint_reached_at,
      checkpointRank: team.checkpoint_rank,
      provisionalRank,
      qualificationStatus: team.qualification_status,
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
  const event = getPrimaryEvent();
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

    const totalDone = counts.totalDone || 0;
    const techDone = counts.techDone || 0;
    const funDone = counts.funDone || 0;
    const points = getTeamPoints(t.id);
    const cp = cpMap.get(t.id);

    let currentRound = 'Lobby';
    if (t.state === 'UNLOCK_ACTIVE') currentRound = 'Round 1: Unlock';
    else if (t.state === 'BINGO_SEQUENTIAL') currentRound = 'Round 2: Sequential';
    else if (t.state === 'CHECKPOINT_WAIT') currentRound = 'Checkpoint Wait';
    else if (t.state === 'BINGO_OPEN') currentRound = 'Round 2: Bingo Open';
    else if (t.state === 'REVEAL_ACTIVE') currentRound = 'Round 3: Reveal';
    else if (t.state === 'FINISHED') currentRound = 'Finished';
    else if (t.state === 'ELIMINATED') currentRound = 'Eliminated';
    else if (t.state === 'EXPIRED') currentRound = 'Expired';

    const totalUnits = 5 + 25 + 1; // 5 unlock + 25 bingo + 1 reveal
    const doneUnits = unlockDone + totalDone + (t.state === 'FINISHED' ? 1 : 0);
    const progressPct = Math.round((doneUnits / totalUnits) * 100);

    return {
      teamId: t.id,
      teamName: t.name,
      teamCode: t.team_code,
      state: t.state,
      currentRound,
      unlockCompleted: unlockDone,
      tasksCompleted: totalDone,
      techCompleted: techDone,
      funCompleted: funDone,
      progressPct,
      points,
      qualificationStatus: t.qualification_status,
      checkpointElapsedMs: cp?.elapsedMs ?? null,
      checkpointRank: cp?.rank ?? null,
      finishedAt: t.finished_at,
      isWinner: event.winner_team_id === t.id,
    };
  });

  // Sort according to active scoring mode
  rows.sort((a, b) => {
    if (a.isWinner !== b.isWinner) return a.isWinner ? -1 : 1;

    if (settings.scoringMode === 'POINTS_BASED') {
      if (a.state === 'ELIMINATED' && b.state !== 'ELIMINATED') return 1;
      if (b.state === 'ELIMINATED' && a.state !== 'ELIMINATED') return -1;
      if (a.points !== b.points) return b.points - a.points;
      if (a.tasksCompleted !== b.tasksCompleted) return b.tasksCompleted - a.tasksCompleted;
      return a.teamName.localeCompare(b.teamName);
    }

    // OFFICIAL_SRS mode: Winner -> Finished -> Reveal Active -> Bingo Open -> Checkpoint Wait -> Bingo Sequential -> Unlock -> Registered -> Eliminated
    const stageOrder: Record<TeamState, number> = {
      FINISHED: 1,
      REVEAL_ACTIVE: 2,
      BINGO_OPEN: 3,
      CHECKPOINT_WAIT: 4,
      BINGO_SEQUENTIAL: 5,
      UNLOCK_ACTIVE: 6,
      REGISTERED: 7,
      EXPIRED: 8,
      ELIMINATED: 9,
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

  let winner: { teamId: string; teamName: string; wonAt: string; elapsedMs: number } | null = null;
  if (event.winner_team_id && event.won_at) {
    const wt = rows.find((r) => r.teamId === event.winner_team_id);
    if (wt) {
      winner = {
        teamId: wt.teamId,
        teamName: wt.teamName,
        wonAt: event.won_at,
        elapsedMs: computeEffectiveElapsedMs(event, 0, event.won_at),
      };
    }
  }

  const recentActivity = db
    .prepare(`
      SELECT ta.id, ta.event_type as eventType, ta.summary, ta.created_at as createdAt, t.name as teamName
      FROM team_activity ta
      LEFT JOIN teams t ON t.id = ta.team_id
      WHERE ta.event_id = ?
        AND ta.event_type IN ('ROUND_UNLOCKED', 'CHECKPOINT_REACHED', 'CHECKPOINT_FINALIZED', 'REVEAL_UNLOCKED', 'WINNER_DECLARED', 'VOLUNTEER_APPROVED', 'EVENT_STARTED', 'EVENT_PAUSED', 'EVENT_RESUMED', 'EVENT_ENDED')
      ORDER BY ta.created_at DESC
      LIMIT 15
    `)
    .all(eventId);

  return {
    serverTime: new Date().toISOString(),
    visible: settings.leaderboardVisible,
    event: {
      id: event.id,
      name: event.name,
      status: event.status,
      checkpointStatus: event.checkpoint_status,
      startedAt: event.started_at,
      remainingMs: computeRemainingMs(event, settings),
      scoringMode: settings.scoringMode,
      branding: {
        title: settings.branding.title,
        subtitle: settings.branding.subtitle,
        department: settings.branding.department,
        association: settings.branding.association,
      },
    },
    winner,
    teams: settings.leaderboardVisible ? ranked : [],
    recentActivity,
  };
}
