import path from 'node:path';
import fs from 'node:fs';
import { Router } from 'express';
import { db, withTransaction } from '../db.js';
import { config } from '../config.js';
import {
  extractBearerToken,
  randomId,
  randomOpaqueToken,
  rateLimitMiddleware,
  requireTeamAuth,
  signToken,
  verifyToken,
} from '../security.js';
import {
  addLedgerEntry,
  applyPenaltyLedgerEntry,
  broadcastEventStateUpdate,
  computeEffectiveElapsedMs,
  computeEventDisplayMeta,
  computeRemainingMs,
  evaluateTeamTaskStates,
  getEventById,
  getEventSettings,
  getPrimaryEvent,
  getPublicLeaderboard,
  getTeamMonitorSnapshot,
  getTeamSanitizedState,
  processTaskCompletionSideEffects,
  recordActivity,
  syncRulePointsForTeam,
  touchTeamActivity,
  validateSubmittedAnswer,
} from '../engine.js';
import { realtime } from '../realtime.js';

export const participantRouter = Router();

participantRouter.get('/event/public-info', (_req, res) => {
  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);
  const teamCount = (db.prepare('SELECT COUNT(*) as c FROM teams WHERE event_id = ?').get(event.id) as { c: number }).c;
  const displayMeta = computeEventDisplayMeta(event, settings);

  res.json({
    serverTime: new Date().toISOString(),
    event: {
      id: event.id,
      name: event.name,
      status: event.status,
      displayStatus: displayMeta.displayStatus,
      countdownToStartMs: displayMeta.countdownToStartMs,
      checkpointStatus: event.checkpoint_status,
      checkpoint2Status: event.checkpoint2_status,
      startedAt: event.started_at,
      pausedAt: event.paused_at,
      totalPausedMs: event.total_paused_ms || 0,
      elapsedMs: computeEffectiveElapsedMs(event),
      remainingMs: computeRemainingMs(event, settings),
      winnerTeamId: event.winner_team_id,
      teamCount,
      branding: settings.branding,
      timers: settings.timers,
      penalties: settings.gameplay.penalties,
      techWarzEnabled: settings.techWarzEnabled,
      leaderboardVisible: settings.leaderboardVisible,
    },
  });
});

participantRouter.get('/team/state', requireTeamAuth, (req, res) => {
  const state = getTeamSanitizedState(req.teamAuth!.teamId);
  res.json(state);
});

// Anti-Cheating: Record Page Visibility tab-switch warning & apply penalty / 3-strike elimination
participantRouter.post('/team/tab-warning', requireTeamAuth, rateLimitMiddleware(40, 60_000, 'tab-warn'), (req, res) => {
  const { idempotencyKey, relevantRound, detectionType } = req.body as {
    idempotencyKey?: string;
    relevantRound?: string;
    detectionType?: string;
  };
  const teamId = req.teamAuth!.teamId;
  const sessionId = req.teamAuth!.sessionId;

  if (idempotencyKey) {
    const cached = db
      .prepare('SELECT response_json FROM idempotency_keys WHERE key = ?')
      .get(`tabwarn:${teamId}:${idempotencyKey}`) as { response_json: string } | undefined;
    if (cached) {
      res.json(JSON.parse(cached.response_json));
      return;
    }
  }

  const team = db
    .prepare('SELECT id, event_id, name, state, tab_warning_count, elimination_reason FROM teams WHERE id = ?')
    .get(teamId) as
    | { id: string; event_id: string; name: string; state: string; tab_warning_count: number; elimination_reason: string | null }
    | undefined;
  if (!team) {
    res.status(404).json({ error: 'Team not found', code: 'NOT_FOUND' });
    return;
  }

  const event = getEventById(team.event_id);
  const settings = getEventSettings(event.id);
  const penalties = settings.gameplay.penalties;

  if (!penalties.tabMonitoringEnabled || event.status !== 'RUNNING') {
    res.json({ ignored: true, reason: event.status !== 'RUNNING' ? 'EVENT_NOT_RUNNING' : 'MONITORING_DISABLED', warningCount: team.tab_warning_count || 0 });
    return;
  }

  const activeGameplayStates = new Set(['UNLOCK_ACTIVE', 'BINGO_SEQUENTIAL', 'BINGO_OPEN', 'REVEAL_ACTIVE']);
  if (!activeGameplayStates.has(team.state)) {
    res.json({ ignored: true, reason: 'NON_COMPETITIVE_STATE', warningCount: team.tab_warning_count || 0, state: getTeamSanitizedState(teamId) });
    return;
  }

  const result = withTransaction(() => {
    const freshTeam = db
      .prepare('SELECT id, name, state, tab_warning_count FROM teams WHERE id = ?')
      .get(teamId) as { id: string; name: string; state: string; tab_warning_count: number };

    if (!activeGameplayStates.has(freshTeam.state) || freshTeam.tab_warning_count >= 3) {
      return {
        recorded: false,
        warningNumber: freshTeam.tab_warning_count,
        eliminated: freshTeam.state === 'ELIMINATED',
        penaltyApplied: 0,
        state: getTeamSanitizedState(teamId),
      };
    }

    // Deduplicate concurrent multi-device/multi-tab rapid hidden events within 1500ms for the same team
    const lastWarn = db
      .prepare('SELECT created_at FROM team_tab_warnings WHERE team_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(teamId) as { created_at: string } | undefined;
    if (lastWarn && Date.now() - new Date(lastWarn.created_at).getTime() < 1500) {
      return {
        recorded: false,
        deduplicated: true,
        warningNumber: freshTeam.tab_warning_count,
        eliminated: false,
        penaltyApplied: 0,
        state: getTeamSanitizedState(teamId),
      };
    }

    const nextWarning = freshTeam.tab_warning_count + 1;
    const nowIso = new Date().toISOString();
    const warnId = randomId('warn_');
    const roundLabel =
      relevantRound ||
      (freshTeam.state === 'UNLOCK_ACTIVE'
        ? 'Round 1: Unlock'
        : freshTeam.state === 'REVEAL_ACTIVE'
          ? 'Round 3: Reveal'
          : 'Round 2: Bingo');

    const ledgerRes = applyPenaltyLedgerEntry({
      eventId: event.id,
      teamId,
      penaltyType: 'TAB_SWITCH',
      configuredPenalty: penalties.tabSwitchPenaltyPoints,
      allowNegativeScore: penalties.allowNegativeScore,
      activityRef: `Tab switch (${roundLabel})`,
      referenceId: warnId,
      notes: `Warning ${nextWarning} of ${penalties.maxTabWarnings} — document became hidden`,
    });

    db.prepare(`
      INSERT INTO team_tab_warnings (
        id, event_id, team_id, session_id, warning_number, detection_type,
        relevant_round, penalty_applied, resulting_warning_count,
        previous_score, new_score, idempotency_key, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      warnId,
      event.id,
      teamId,
      sessionId,
      nextWarning,
      detectionType || 'VISIBILITY_HIDDEN',
      roundLabel,
      ledgerRes.penaltyApplied,
      nextWarning,
      ledgerRes.previousScore,
      ledgerRes.newScore,
      idempotencyKey || null,
      nowIso
    );

    const eliminated = nextWarning >= (penalties.maxTabWarnings || 3);
    if (eliminated) {
      db.prepare(`
        UPDATE teams
        SET tab_warning_count = ?, state = 'ELIMINATED', qualification_status = 'ELIMINATED',
            elimination_reason = 'TAB_SWITCH_LIMIT_REACHED', eliminated_at = ?, updated_at = ?
        WHERE id = ?
      `).run(nextWarning, nowIso, nowIso, teamId);

      recordActivity(
        event.id,
        teamId,
        'TEAM_ELIMINATED_TAB_SWITCH',
        `${freshTeam.name} reached Warning 3/3 (Tab Switch) and was automatically eliminated (-${ledgerRes.penaltyApplied} pts)`,
        { warningNumber: nextWarning, penaltyApplied: ledgerRes.penaltyApplied, reason: 'TAB_SWITCH_LIMIT_REACHED' }
      );
    } else {
      db.prepare('UPDATE teams SET tab_warning_count = ?, updated_at = ? WHERE id = ?').run(nextWarning, nowIso, teamId);
      recordActivity(
        event.id,
        teamId,
        'TAB_SWITCH_WARNING',
        `${freshTeam.name} received Tab Warning ${nextWarning}/3 (-${ledgerRes.penaltyApplied} pts)`,
        { warningNumber: nextWarning, penaltyApplied: ledgerRes.penaltyApplied }
      );
    }

    const updatedState = getTeamSanitizedState(teamId);
    const body = {
      recorded: true,
      warningNumber: nextWarning,
      maxWarnings: penalties.maxTabWarnings || 3,
      eliminated,
      eliminationReason: eliminated ? 'TAB_SWITCH_LIMIT_REACHED' : null,
      penaltyApplied: ledgerRes.penaltyApplied,
      previousScore: ledgerRes.previousScore,
      newScore: ledgerRes.newScore,
      state: updatedState,
    };

    if (idempotencyKey) {
      db.prepare('INSERT OR IGNORE INTO idempotency_keys (key, scope, response_json, created_at) VALUES (?, ?, ?, ?)').run(
        `tabwarn:${teamId}:${idempotencyKey}`,
        'tab_warning',
        JSON.stringify(body),
        nowIso
      );
    }

    return body;
  });

  if (result.recorded) {
    realtime.sendToTeam(teamId, 'team:state', result.state);
    broadcastEventStateUpdate(event.id);
    realtime.broadcastAdmin('admin:violation', {
      eventId: event.id,
      isDemo: event.is_demo === 1,
      kind: 'TAB_SWITCH',
      teamId,
      teamName: team.name,
      warningNumber: result.warningNumber,
      eliminated: result.eliminated,
      penaltyApplied: result.penaltyApplied,
    });
  }

  res.json(result);
});

// Round 1 Waiting Room Readiness Toggle (before competition starts)
participantRouter.post('/team/readiness', requireTeamAuth, (req, res) => {
  const { ready } = req.body as { ready?: boolean };
  if (typeof ready !== 'boolean') {
    res.status(400).json({ error: 'ready boolean is required.', code: 'INVALID_INPUT' });
    return;
  }

  const teamId = req.teamAuth!.teamId;
  const event = getEventById(req.teamAuth!.eventId);
  if (event.status === 'RUNNING' || event.status === 'ENDED') {
    res.status(409).json({
      error: 'Round 1 readiness is frozen because the event has already started.',
      code: 'READINESS_FROZEN',
    });
    return;
  }

  const team = db.prepare('SELECT id, name, state FROM teams WHERE id = ?').get(teamId) as
    | { id: string; name: string; state: string }
    | undefined;
  if (!team || team.state !== 'REGISTERED') {
    res.status(409).json({
      error: 'Team readiness can only be toggled in the pre-start waiting lobby.',
      code: 'READINESS_FROZEN',
    });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(`
    UPDATE teams
    SET round1_ready = ?, round1_ready_at = ?, last_activity_at = ?, updated_at = ?
    WHERE id = ?
  `).run(ready ? 1 : 0, ready ? now : null, now, now, teamId);

  recordActivity(
    event.id,
    teamId,
    'TEAM_READINESS',
    ready ? `${team.name} marked READY FOR ROUND 1` : `${team.name} reverted readiness to NOT READY`
  );

  const state = getTeamSanitizedState(teamId);
  realtime.sendToTeam(teamId, 'team:state', state);
  realtime.broadcastAdmin('admin:monitor', getTeamMonitorSnapshot(event.id));
  realtime.broadcastAdmin('admin:readiness', { eventId: event.id, teamId, ready });
  res.json({ ok: true, ready, state });
});

function ensureEventAcceptingPlay(teamId: string):
  | {
      ok: true;
      event: ReturnType<typeof getPrimaryEvent>;
      settings: ReturnType<typeof getEventSettings>;
      team: { id: string; name: string; state: string; time_extension_ms: number; unlock_set_number: number };
    }
  | { ok: false; status: number; code: string; error: string } {
  const team = db
    .prepare('SELECT id, event_id, name, state, time_extension_ms, unlock_set_number FROM teams WHERE id = ?')
    .get(teamId) as { id: string; event_id: string; name: string; state: string; time_extension_ms: number; unlock_set_number: number };
  const event = getEventById(team.event_id);
  const settings = getEventSettings(event.id);

  if (event.status === 'PAUSED') {
    return { ok: false, status: 409, code: 'EVENT_PAUSED', error: 'Event is currently paused by the administrator.' };
  }
  if (event.status === 'ENDED') {
    return { ok: false, status: 409, code: 'EVENT_ENDED', error: 'Competition has ended.' };
  }
  if (event.status !== 'RUNNING') {
    return { ok: false, status: 409, code: 'EVENT_NOT_STARTED', error: 'Event has not started yet.' };
  }
  if (team.state === 'ELIMINATED') {
    return { ok: false, status: 403, code: 'TEAM_ELIMINATED', error: 'Your team has been eliminated.' };
  }
  if (team.state === 'EXPIRED') {
    return { ok: false, status: 403, code: 'TEAM_EXPIRED', error: 'Your team time has expired.' };
  }
  if (computeRemainingMs(event, settings, team.time_extension_ms) <= 0) {
    db.prepare(`UPDATE teams SET state = 'EXPIRED', updated_at = ? WHERE id = ? AND state NOT IN ('FINISHED', 'ELIMINATED')`).run(
      new Date().toISOString(),
      team.id
    );
    return { ok: false, status: 409, code: 'TEAM_EXPIRED', error: 'Event time limit reached.' };
  }
  if (event.winner_team_id && settings.gameplay.stopSubmissionsAfterWinner) {
    return { ok: false, status: 409, code: 'WINNER_ALREADY_DECLARED', error: 'A winner has already been declared for this event.' };
  }
  return { ok: true, event, settings, team };
}

// Round 1: Sequential one-question-at-a-time answer validation
participantRouter.post('/unlock/answer', requireTeamAuth, rateLimitMiddleware(30, 60_000, 'unlock-ans'), (req, res) => {
  const { questionId, answer, idempotencyKey } = req.body as {
    questionId?: string;
    answer?: string;
    idempotencyKey?: string;
  };
  if (!questionId || answer === undefined) {
    res.status(400).json({ error: 'questionId and answer are required', code: 'INVALID_INPUT' });
    return;
  }

  const teamId = req.teamAuth!.teamId;
  const gate = ensureEventAcceptingPlay(teamId);
  if (!gate.ok) {
    res.status(gate.status).json({ error: gate.error, code: gate.code });
    return;
  }
  if (gate.team.state !== 'UNLOCK_ACTIVE' && gate.team.state !== 'REGISTERED') {
    res.status(409).json({ error: 'Round 1 is already completed for your team.', code: 'ROUND_ALREADY_COMPLETED' });
    return;
  }

  if (idempotencyKey) {
    const cached = db
      .prepare('SELECT response_json FROM idempotency_keys WHERE key = ?')
      .get(`unlock:${teamId}:${idempotencyKey}`) as { response_json: string } | undefined;
    if (cached) {
      res.json(JSON.parse(cached.response_json));
      return;
    }
  }

  const assignedSet = gate.team.unlock_set_number === 2 || gate.team.unlock_set_number === 3 ? gate.team.unlock_set_number : 1;
  const allQuestions = db
    .prepare('SELECT * FROM unlock_questions WHERE event_id = ? AND set_number = ? ORDER BY question_order ASC')
    .all(gate.event.id, assignedSet) as Array<{
    id: string;
    question_order: number;
    title: string;
    accepted_answers_json: string;
    normalization_json: string;
    code_character: string;
    max_retries: number;
  }>;

  const q = allQuestions.find((item) => item.id === questionId);
  if (!q) {
    res.status(404).json({ error: 'Unlock question not found', code: 'NOT_FOUND' });
    return;
  }

  const result = withTransaction(() => {
    const solvedIds = new Set(
      (db.prepare('SELECT question_id FROM unlock_attempts WHERE team_id = ? AND is_correct = 1').all(teamId) as Array<{ question_id: string }>).map(
        (r) => r.question_id
      )
    );

    if (solvedIds.has(q.id)) {
      const state = getTeamSanitizedState(teamId);
      return { status: 200, body: { correct: true, alreadySolved: true, revealedChar: q.code_character, state } };
    }

    // Enforce one-question-at-a-time: all prior questions must be solved
    const priorUnsolved = allQuestions.find((item) => item.question_order < q.question_order && !solvedIds.has(item.id));
    if (priorUnsolved) {
      return {
        status: 409,
        body: {
          error: `Question ${q.question_order} is locked. Solve Question ${priorUnsolved.question_order} first.`,
          code: 'QUESTION_LOCKED',
        },
      };
    }

    const attemptsUsed = (
      db.prepare('SELECT COUNT(*) as c FROM unlock_attempts WHERE team_id = ? AND question_id = ?').get(teamId, q.id) as { c: number }
    ).c;

    if (attemptsUsed >= q.max_retries) {
      return {
        status: 429,
        body: { error: 'Retry limit reached for this question. Contact an administrator.', code: 'RETRY_LIMIT_EXCEEDED' },
      };
    }

    const accepted = JSON.parse(q.accepted_answers_json) as string[];
    const rules = JSON.parse(q.normalization_json) as { trim?: boolean; caseInsensitive?: boolean };
    const isCorrect = validateSubmittedAnswer(answer, accepted, 'TEXT', rules);
    const attemptId = randomId('uatt_');
    const nowIso = new Date().toISOString();

    const priorWrongCount = (
      db.prepare('SELECT COUNT(*) as c FROM unlock_attempts WHERE team_id = ? AND question_id = ? AND is_correct = 0').get(teamId, q.id) as { c: number }
    ).c;

    // Always insert a new attempt row (never overwrite previous attempts)
    db.prepare(`
      INSERT INTO unlock_attempts (id, team_id, question_id, submitted_answer, is_correct, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(attemptId, teamId, q.id, String(answer).slice(0, 200), isCorrect ? 1 : 0, idempotencyKey || null, nowIso);

    let retryPenaltyApplied = 0;
    let isRetryPenalty = false;
    if (isCorrect) {
      recordActivity(gate.event.id, teamId, 'UNLOCK_QUESTION_SOLVED', `${gate.team.name} solved Question ${q.question_order}`);
      syncRulePointsForTeam(gate.event.id, teamId);
    } else {
      const penalties = gate.settings.gameplay.penalties;
      if (priorWrongCount >= 1 && penalties.applyRetryPenaltyInRound1 && penalties.questionRetryPenaltyPoints > 0) {
        isRetryPenalty = true;
        const retryNumber = priorWrongCount;
        const ledgerRes = applyPenaltyLedgerEntry({
          eventId: gate.event.id,
          teamId,
          penaltyType: 'QUESTION_RETRY',
          configuredPenalty: penalties.questionRetryPenaltyPoints,
          allowNegativeScore: penalties.allowNegativeScore,
          activityRef: `Round 1 Q${q.question_order}`,
          referenceId: attemptId,
          notes: `Question retry #${retryNumber} on Round 1 Q${q.question_order}`,
        });
        retryPenaltyApplied = ledgerRes.penaltyApplied;
        db.prepare(`
          INSERT INTO question_retry_events (
            id, event_id, team_id, attempt_id, source_type, question_id, question_label,
            retry_number, penalty_applied, previous_score, new_score, idempotency_key, created_at
          ) VALUES (?, ?, ?, ?, 'ROUND1_UNLOCK', ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          randomId('qret_'),
          gate.event.id,
          teamId,
          attemptId,
          q.id,
          `R1 Q${q.question_order}`,
          retryNumber,
          retryPenaltyApplied,
          ledgerRes.previousScore,
          ledgerRes.newScore,
          idempotencyKey || null,
          nowIso
        );
        recordActivity(
          gate.event.id,
          teamId,
          'QUESTION_RETRY_PENALTY',
          `${gate.team.name} incurred -${retryPenaltyApplied} pt penalty on Round 1 Q${q.question_order} retry #${retryNumber}`,
          { retryNumber, penaltyApplied: retryPenaltyApplied }
        );
      } else {
        recordActivity(gate.event.id, teamId, 'UNLOCK_QUESTION_WRONG', `${gate.team.name} submitted an incorrect answer on Question ${q.question_order}`);
      }
    }

    touchTeamActivity(teamId);
    const state = getTeamSanitizedState(teamId);
    const body = {
      correct: isCorrect,
      revealedChar: isCorrect ? q.code_character : null,
      attemptsUsed: attemptsUsed + 1,
      maxRetries: q.max_retries,
      retryPenaltyApplied,
      penaltyApplied: retryPenaltyApplied,
      newScore: state.team.points,
      isRetryPenalty,
      state,
    };

    if (idempotencyKey) {
      db.prepare('INSERT OR IGNORE INTO idempotency_keys (key, scope, response_json, created_at) VALUES (?, ?, ?, ?)').run(
        `unlock:${teamId}:${idempotencyKey}`,
        'unlock_answer',
        JSON.stringify(body),
        nowIso
      );
    }
    return { status: 200, body, notifyViolation: isRetryPenalty };
  });

  if (result.status === 200) {
    if ((result.body as { correct?: boolean; isRetryPenalty?: boolean }).correct || (result.body as { isRetryPenalty?: boolean }).isRetryPenalty) {
      broadcastEventStateUpdate(gate.event.id);
    } else {
      realtime.broadcastAdmin('admin:monitor', getTeamMonitorSnapshot(gate.event.id));
    }
    if ('notifyViolation' in result && result.notifyViolation) {
      realtime.broadcastAdmin('admin:violation', {
        eventId: gate.event.id,
        isDemo: false,
        kind: 'QUESTION_RETRY',
        teamId,
        teamName: gate.team.name,
        penaltyApplied: (result.body as { retryPenaltyApplied?: number }).retryPenaltyApplied || 0,
      });
    }
  }
  res.status(result.status).json(result.body);
});

// Round 1: Final 5-character unlock code -> Transition to BINGO_SEQUENTIAL
participantRouter.post('/unlock/code', requireTeamAuth, rateLimitMiddleware(20, 60_000, 'unlock-code'), (req, res) => {
  const { code } = req.body as { code?: string };
  if (!code) {
    res.status(400).json({ error: '5-character unlock code is required', code: 'INVALID_INPUT' });
    return;
  }

  const teamId = req.teamAuth!.teamId;
  const gate = ensureEventAcceptingPlay(teamId);
  if (!gate.ok) {
    res.status(gate.status).json({ error: gate.error, code: gate.code });
    return;
  }

  if (gate.team.state !== 'UNLOCK_ACTIVE' && gate.team.state !== 'REGISTERED') {
    res.status(200).json({ unlocked: true, alreadyUnlocked: true, state: getTeamSanitizedState(teamId) });
    return;
  }

  const assignedSet = gate.team.unlock_set_number === 2 || gate.team.unlock_set_number === 3 ? gate.team.unlock_set_number : 1;
  const questions = db
    .prepare('SELECT id, code_character FROM unlock_questions WHERE event_id = ? AND set_number = ? ORDER BY question_order ASC')
    .all(gate.event.id, assignedSet) as Array<{ id: string; code_character: string }>;

  const solvedIds = new Set(
    (db.prepare('SELECT question_id FROM unlock_attempts WHERE team_id = ? AND is_correct = 1').all(teamId) as Array<{ question_id: string }>).map(
      (r) => r.question_id
    )
  );

  if (solvedIds.size < questions.length) {
    res.status(409).json({
      error: `Solve all ${questions.length} questions before entering the 5-character unlock code (${solvedIds.size}/${questions.length} solved).`,
      code: 'QUESTIONS_INCOMPLETE',
    });
    return;
  }

  const expectedCode = questions.map((q) => q.code_character).join('').toUpperCase();
  const submittedCode = code.trim().toUpperCase();

  if (submittedCode !== expectedCode) {
    recordActivity(gate.event.id, teamId, 'UNLOCK_CODE_WRONG', `${gate.team.name} entered an incorrect Round 1 unlock code`);
    res.status(400).json({ error: 'Invalid unlock code. Combine the 5 characters in question order.', code: 'INVALID_UNLOCK_CODE' });
    return;
  }

  const now = new Date().toISOString();
  withTransaction(() => {
    db.prepare(`
      UPDATE teams
      SET state = 'BINGO_SEQUENTIAL', unlock_completed_at = COALESCE(unlock_completed_at, ?), updated_at = ?
      WHERE id = ?
    `).run(now, now, teamId);

    syncRulePointsForTeam(gate.event.id, teamId);
    recordActivity(gate.event.id, teamId, 'ROUND_UNLOCKED', `${gate.team.name} unlocked Round 2 (Bingo Mayhem)`);
  });

  touchTeamActivity(teamId);
  const state = getTeamSanitizedState(teamId);
  broadcastEventStateUpdate(gate.event.id);
  res.json({ unlocked: true, state });
});

participantRouter.get('/tasks/:id', requireTeamAuth, (req, res) => {
  const teamId = req.teamAuth!.teamId;
  const tasks = evaluateTeamTaskStates(req.teamAuth!.eventId, teamId);
  const task = tasks.find((t) => t.id === req.params.id);
  if (!task) {
    res.status(404).json({ error: 'Task not found', code: 'NOT_FOUND' });
    return;
  }
  if (task.status === 'LOCKED') {
    res.status(409).json({ error: 'Task is locked. Complete prerequisite steps first.', code: 'TASK_LOCKED' });
    return;
  }
  res.json({ task });
});

// Generate a short-lived, single-use, team+task-bound QR verification token for a physical task
participantRouter.post('/tasks/:id/qr-token', requireTeamAuth, rateLimitMiddleware(30, 60_000, 'qr-gen'), (req, res) => {
  const teamId = req.teamAuth!.teamId;
  const taskId = String(req.params.id);
  const gate = ensureEventAcceptingPlay(teamId);
  if (!gate.ok) {
    res.status(gate.status).json({ error: gate.error, code: gate.code });
    return;
  }

  const teamTasks = evaluateTeamTaskStates(gate.event.id, teamId);
  const task = teamTasks.find((t) => t.id === taskId);
  if (!task) {
    res.status(404).json({ error: 'Task not found', code: 'NOT_FOUND' });
    return;
  }
  if (task.validationType !== 'PHYSICAL') {
    res.status(400).json({ error: 'QR verification is only for physical/fun tasks.', code: 'NOT_PHYSICAL_TASK' });
    return;
  }
  if (task.status === 'LOCKED') {
    res.status(409).json({ error: 'This task is locked until Checkpoint 1 completes.', code: 'TASK_LOCKED' });
    return;
  }
  if (task.status === 'COMPLETED') {
    res.status(409).json({ error: 'This task is already verified and completed.', code: 'ALREADY_COMPLETED' });
    return;
  }

  const jti = randomOpaqueToken(12);
  const ttlSec = config.qrTokenTtlSeconds;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlSec * 1000).toISOString();

  db.prepare(`
    INSERT INTO qr_verification_tokens (id, event_id, team_id, task_id, token_jti, expires_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(randomId('qrt_'), gate.event.id, teamId, taskId, jti, expiresAt, now.toISOString());

  const qrToken = signToken(
    {
      kind: 'qr_verify',
      jti,
      eventId: gate.event.id,
      teamId,
      taskId,
    },
    ttlSec
  );

  res.json({
    qrToken,
    expiresAt,
    ttlSeconds: ttlSec,
    taskCode: task.code,
    taskTitle: task.title,
    station: task.station,
  });
});

participantRouter.post('/tasks/:id/answer', requireTeamAuth, rateLimitMiddleware(30, 60_000, 'task-ans'), (req, res) => {
  const { answer, idempotencyKey } = req.body as { answer?: string; idempotencyKey?: string };
  const teamId = req.teamAuth!.teamId;
  const taskId = String(req.params.id);

  const gate = ensureEventAcceptingPlay(teamId);
  if (!gate.ok) {
    res.status(gate.status).json({ error: gate.error, code: gate.code });
    return;
  }

  if (gate.team.state === 'CHECKPOINT_WAIT' || gate.team.state === 'CHECKPOINT_2_WAIT') {
    res.status(409).json({ error: 'Your team is waiting at a checkpoint for organizer finalization.', code: 'CHECKPOINT_WAIT' });
    return;
  }

  if (idempotencyKey) {
    const cached = db
      .prepare('SELECT response_json FROM idempotency_keys WHERE key = ?')
      .get(`task:${teamId}:${taskId}:${idempotencyKey}`) as { response_json: string } | undefined;
    if (cached) {
      res.json(JSON.parse(cached.response_json));
      return;
    }
  }

  const taskRow = db
    .prepare('SELECT * FROM tasks WHERE id = ? AND event_id = ?')
    .get(taskId, gate.event.id) as
    | {
        id: string;
        code: string;
        category: 'TECHNICAL' | 'FUN';
        title: string;
        validation_type: 'TEXT' | 'NUMERIC' | 'MCQ' | 'PHYSICAL';
        accepted_answers_json: string;
        normalization_json: string;
        max_retries: number;
      }
    | undefined;

  if (!taskRow) {
    res.status(404).json({ error: 'Task not found', code: 'NOT_FOUND' });
    return;
  }
  if (taskRow.validation_type === 'PHYSICAL' || taskRow.category === 'FUN') {
    res.status(403).json({
      error: 'Physical tasks require Station Volunteer QR verification.',
      code: 'VOLUNTEER_VERIFICATION_REQUIRED',
    });
    return;
  }
  if (answer === undefined || String(answer).trim() === '') {
    res.status(400).json({ error: 'Answer cannot be empty', code: 'INVALID_INPUT' });
    return;
  }

  const result = withTransaction(() => {
    const teamTasks = evaluateTeamTaskStates(gate.event.id, teamId);
    const evaluated = teamTasks.find((t) => t.id === taskId);
    if (!evaluated) {
      return { status: 404, body: { error: 'Task not found', code: 'NOT_FOUND' } };
    }
    if (evaluated.status === 'LOCKED') {
      return { status: 409, body: { error: 'This task is locked until prerequisites are satisfied.', code: 'TASK_LOCKED' } };
    }
    if (evaluated.status === 'COMPLETED') {
      return {
        status: 200,
        body: { correct: true, alreadyCompleted: true, state: getTeamSanitizedState(teamId) },
      };
    }

    const attemptsUsed = (
      db.prepare('SELECT COUNT(*) as c FROM task_attempts WHERE team_id = ? AND task_id = ?').get(teamId, taskId) as { c: number }
    ).c;

    if (attemptsUsed >= taskRow.max_retries) {
      return {
        status: 429,
        body: { error: 'Maximum attempts reached for this task. Contact an administrator.', code: 'RETRY_LIMIT_EXCEEDED' },
      };
    }

    const accepted = JSON.parse(taskRow.accepted_answers_json) as string[];
    const rules = JSON.parse(taskRow.normalization_json) as { trim?: boolean; caseInsensitive?: boolean; numericTolerance?: number };
    const isCorrect = validateSubmittedAnswer(answer, accepted, taskRow.validation_type, rules);
    const now = new Date().toISOString();
    const attemptId = randomId('tatt_');

    const priorWrongCount = (
      db.prepare('SELECT COUNT(*) as c FROM task_attempts WHERE team_id = ? AND task_id = ? AND is_correct = 0').get(teamId, taskId) as { c: number }
    ).c;

    db.prepare(`
      INSERT INTO task_attempts (id, team_id, task_id, submitted_answer, is_correct, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(attemptId, teamId, taskId, String(answer).slice(0, 300), isCorrect ? 1 : 0, idempotencyKey || null, now);

    let sideEffects = null;
    let retryPenaltyApplied = 0;
    let isRetryPenalty = false;
    if (isCorrect) {
      db.prepare(`
        INSERT INTO task_completions (id, team_id, task_id, completed_by_type, verifier_id, notes, revoked, completed_at)
        VALUES (?, ?, ?, 'TEAM_ANSWER', NULL, NULL, 0, ?)
        ON CONFLICT(team_id, task_id) DO UPDATE SET revoked = 0, completed_by_type = 'TEAM_ANSWER', completed_at = excluded.completed_at
      `).run(randomId('cmp_'), teamId, taskId, now);

      recordActivity(gate.event.id, teamId, 'TASK_COMPLETED', `${gate.team.name} completed ${taskRow.code} (${taskRow.title})`, {
        taskCode: taskRow.code,
      });

      sideEffects = processTaskCompletionSideEffects(gate.event.id, teamId, taskId);
    } else {
      const penalties = gate.settings.gameplay.penalties;
      if (priorWrongCount >= 1 && penalties.applyRetryPenaltyInRound2 && penalties.questionRetryPenaltyPoints > 0) {
        isRetryPenalty = true;
        const retryNumber = priorWrongCount;
        const ledgerRes = applyPenaltyLedgerEntry({
          eventId: gate.event.id,
          teamId,
          penaltyType: 'QUESTION_RETRY',
          configuredPenalty: penalties.questionRetryPenaltyPoints,
          allowNegativeScore: penalties.allowNegativeScore,
          activityRef: `Task ${taskRow.code}`,
          referenceId: attemptId,
          notes: `Question retry #${retryNumber} on ${taskRow.code}`,
        });
        retryPenaltyApplied = ledgerRes.penaltyApplied;
        db.prepare(`
          INSERT INTO question_retry_events (
            id, event_id, team_id, attempt_id, source_type, question_id, question_label,
            retry_number, penalty_applied, previous_score, new_score, idempotency_key, created_at
          ) VALUES (?, ?, ?, ?, 'ROUND2_TASK', ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          randomId('qret_'),
          gate.event.id,
          teamId,
          attemptId,
          taskId,
          `Task ${taskRow.code}`,
          retryNumber,
          retryPenaltyApplied,
          ledgerRes.previousScore,
          ledgerRes.newScore,
          idempotencyKey || null,
          now
        );
        recordActivity(
          gate.event.id,
          teamId,
          'QUESTION_RETRY_PENALTY',
          `${gate.team.name} incurred -${retryPenaltyApplied} pt penalty on ${taskRow.code} retry #${retryNumber}`,
          { taskCode: taskRow.code, retryNumber, penaltyApplied: retryPenaltyApplied }
        );
      } else {
        recordActivity(gate.event.id, teamId, 'TASK_WRONG', `${gate.team.name} missed an attempt on ${taskRow.code}`, {
          taskCode: taskRow.code,
        });
      }
    }

    touchTeamActivity(teamId);
    const state = getTeamSanitizedState(teamId);
    const body = {
      correct: isCorrect,
      attemptsUsed: attemptsUsed + 1,
      maxRetries: taskRow.max_retries,
      retryPenaltyApplied,
      penaltyApplied: retryPenaltyApplied,
      newScore: state.team.points,
      isRetryPenalty,
      sideEffects,
      state,
    };

    if (idempotencyKey) {
      db.prepare('INSERT OR IGNORE INTO idempotency_keys (key, scope, response_json, created_at) VALUES (?, ?, ?, ?)').run(
        `task:${teamId}:${taskId}:${idempotencyKey}`,
        'task_answer',
        JSON.stringify(body),
        now
      );
    }

    return { status: 200, body, notifyViolation: isRetryPenalty };
  });

  if (result.status === 200) {
    if ((result.body as { correct?: boolean; isRetryPenalty?: boolean }).correct || (result.body as { isRetryPenalty?: boolean }).isRetryPenalty) {
      broadcastEventStateUpdate(gate.event.id);
    } else {
      realtime.broadcastAdmin('admin:monitor', getTeamMonitorSnapshot(gate.event.id));
    }
    if ('notifyViolation' in result && result.notifyViolation) {
      realtime.broadcastAdmin('admin:violation', {
        eventId: gate.event.id,
        isDemo: false,
        kind: 'QUESTION_RETRY',
        teamId,
        teamName: gate.team.name,
        penaltyApplied: (result.body as { retryPenaltyApplied?: number }).retryPenaltyApplied || 0,
      });
    }
  }

  res.status(result.status).json(result.body);
});

participantRouter.post('/feedback', requireTeamAuth, (req, res) => {
  const { responses } = req.body as { responses?: Record<string, unknown> };
  if (!responses || typeof responses !== 'object') {
    res.status(400).json({ error: 'Feedback responses object required', code: 'INVALID_INPUT' });
    return;
  }

  const teamId = req.teamAuth!.teamId;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO feedback_responses (id, team_id, responses_json, submitted_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(team_id) DO UPDATE SET responses_json = excluded.responses_json, submitted_at = excluded.submitted_at
  `).run(randomId('fb_'), teamId, JSON.stringify(responses), now);

  recordActivity(req.teamAuth!.eventId, teamId, 'FEEDBACK_SUBMITTED', 'Team submitted checkpoint feedback');
  res.json({ ok: true, state: getTeamSanitizedState(teamId) });
});

participantRouter.get('/fragments/:opaqueId/image', (req, res) => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload || (payload.kind !== 'team' && payload.kind !== 'staff')) {
    res.status(401).json({ error: 'Invalid token' });
    return;
  }

  const frag = db
    .prepare('SELECT id, asset_path FROM fragments WHERE opaque_id = ?')
    .get(req.params.opaqueId) as { id: string; asset_path: string } | undefined;
  if (!frag) {
    res.status(404).json({ error: 'Fragment not found' });
    return;
  }

  if (payload.kind === 'team') {
    const unlocked = db
      .prepare('SELECT id FROM fragment_unlocks WHERE team_id = ? AND fragment_id = ?')
      .get(payload.teamId, frag.id);
    if (!unlocked) {
      res.status(403).json({ error: 'Fragment has not been unlocked by your team yet', code: 'FRAGMENT_LOCKED' });
      return;
    }
  }

  const absPath = path.join(config.fragmentsDir, frag.asset_path);
  if (!fs.existsSync(absPath)) {
    res.status(404).json({ error: 'Fragment asset missing on server' });
    return;
  }

  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(absPath);
});

participantRouter.put('/reveal/placements', requireTeamAuth, (req, res) => {
  const { placements } = req.body as {
    placements?: Array<{ slotIndex: number; opaqueId: string; rotationDeg?: number; mirrorH?: boolean; mirrorV?: boolean }>;
  };
  if (!Array.isArray(placements)) {
    res.status(400).json({ error: 'placements array is required', code: 'INVALID_INPUT' });
    return;
  }

  const teamId = req.teamAuth!.teamId;
  const gate = ensureEventAcceptingPlay(teamId);
  if (!gate.ok) {
    res.status(gate.status).json({ error: gate.error, code: gate.code });
    return;
  }
  if (gate.team.state !== 'REVEAL_ACTIVE') {
    res.status(409).json({ error: 'Round 3 (Reveal) is not active for your team.', code: 'REVEAL_LOCKED' });
    return;
  }

  const seenSlots = new Set<number>();
  const seenOp = new Set<string>();
  const unlockedRows = db
    .prepare(`
      SELECT f.id, f.opaque_id
      FROM fragment_unlocks fu
      JOIN fragments f ON f.id = fu.fragment_id
      WHERE fu.team_id = ?
    `)
    .all(teamId) as Array<{ id: string; opaque_id: string }>;
  const fragIdByOpaque = new Map(unlockedRows.map((u) => [u.opaque_id, u.id]));

  for (const p of placements) {
    if (!Number.isInteger(p.slotIndex) || p.slotIndex < 0 || p.slotIndex > 15) {
      res.status(400).json({ error: 'Invalid slotIndex', code: 'INVALID_SLOT' });
      return;
    }
    if (seenSlots.has(p.slotIndex) || seenOp.has(p.opaqueId)) {
      res.status(400).json({ error: 'Duplicate slot or fragment in placement payload', code: 'DUPLICATE_PLACEMENT' });
      return;
    }
    if (!fragIdByOpaque.has(p.opaqueId)) {
      res.status(403).json({ error: 'Attempted to place an unowned fragment', code: 'FRAGMENT_LOCKED' });
      return;
    }
    seenSlots.add(p.slotIndex);
    seenOp.add(p.opaqueId);
  }

  const now = new Date().toISOString();
  const allowRot = gate.settings.gameplay.allowFragmentRotation;

  withTransaction(() => {
    db.prepare('DELETE FROM puzzle_placements WHERE team_id = ?').run(teamId);
    const ins = db.prepare(`
      INSERT INTO puzzle_placements (team_id, slot_index, fragment_id, rotation_deg, mirror_h, mirror_v, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of placements) {
      const rot = allowRot ? ((p.rotationDeg || 0) % 360 + 360) % 360 : 0;
      const mh = allowRot && p.mirrorH ? 1 : 0;
      const mv = allowRot && p.mirrorV ? 1 : 0;
      ins.run(teamId, p.slotIndex, fragIdByOpaque.get(p.opaqueId)!, rot, mh, mv, now);
    }
  });

  res.json({ ok: true, state: getTeamSanitizedState(teamId) });
});

participantRouter.post('/reveal/submit', requireTeamAuth, rateLimitMiddleware(20, 60_000, 'reveal-submit'), (req, res) => {
  const { placements } = req.body as {
    placements?: Array<{ slotIndex: number; opaqueId: string; rotationDeg?: number; mirrorH?: boolean; mirrorV?: boolean }>;
  };
  const teamId = req.teamAuth!.teamId;

  const gate = ensureEventAcceptingPlay(teamId);
  if (!gate.ok) {
    res.status(gate.status).json({ error: gate.error, code: gate.code });
    return;
  }
  if (gate.team.state !== 'REVEAL_ACTIVE') {
    res.status(409).json({ error: 'All 25 tasks must be verified and eligible before submitting the final puzzle.', code: 'REVEAL_LOCKED' });
    return;
  }

  const result = withTransaction(() => {
    const freshEvent = getEventById(gate.event.id);
    if (freshEvent.winner_team_id && gate.settings.gameplay.stopSubmissionsAfterWinner) {
      return {
        status: 409,
        body: { error: 'Another team has already been confirmed as the official winner!', code: 'WINNER_ALREADY_DECLARED' },
      };
    }

    const unlockedCount = (
      db.prepare('SELECT COUNT(*) as c FROM fragment_unlocks WHERE team_id = ?').get(teamId) as { c: number }
    ).c;
    if (unlockedCount < 16) {
      return { status: 409, body: { error: 'All 16 fragments are required before submitting.', code: 'FRAGMENTS_INCOMPLETE' } };
    }

    let candidatePlacements: Array<{ slotIndex: number; fragmentId: string; correctSlot: number; rotationDeg: number; mirrorH: number; mirrorV: number }> = [];

    if (Array.isArray(placements) && placements.length > 0) {
      if (placements.length !== 16) {
        return { status: 400, body: { error: 'All 16 slots must be occupied before calling BINGO!', code: 'SLOTS_INCOMPLETE' } };
      }
      const frags = db
        .prepare('SELECT id, opaque_id, correct_slot FROM fragments WHERE event_id = ?')
        .all(freshEvent.id) as Array<{ id: string; opaque_id: string; correct_slot: number }>;
      const fragByOpaque = new Map(frags.map((f) => [f.opaque_id, f]));

      const usedSlots = new Set<number>();
      const usedFrags = new Set<string>();
      const now = new Date().toISOString();
      db.prepare('DELETE FROM puzzle_placements WHERE team_id = ?').run(teamId);
      const ins = db.prepare(`
        INSERT INTO puzzle_placements (team_id, slot_index, fragment_id, rotation_deg, mirror_h, mirror_v, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      for (const p of placements) {
        const frag = fragByOpaque.get(p.opaqueId);
        if (!frag || !Number.isInteger(p.slotIndex) || p.slotIndex < 0 || p.slotIndex > 15) {
          return { status: 400, body: { error: 'Invalid puzzle submission.', code: 'INVALID_INPUT' } };
        }
        if (usedSlots.has(p.slotIndex) || usedFrags.has(frag.id)) {
          return { status: 400, body: { error: 'Duplicate slot or fragment.', code: 'DUPLICATE_PLACEMENT' } };
        }
        usedSlots.add(p.slotIndex);
        usedFrags.add(frag.id);
        const rot = gate.settings.gameplay.allowFragmentRotation ? ((p.rotationDeg || 0) % 360 + 360) % 360 : 0;
        const mh = gate.settings.gameplay.allowFragmentRotation && p.mirrorH ? 1 : 0;
        const mv = gate.settings.gameplay.allowFragmentRotation && p.mirrorV ? 1 : 0;
        ins.run(teamId, p.slotIndex, frag.id, rot, mh, mv, now);
        candidatePlacements.push({
          slotIndex: p.slotIndex,
          fragmentId: frag.id,
          correctSlot: frag.correct_slot,
          rotationDeg: rot,
          mirrorH: mh,
          mirrorV: mv,
        });
      }
    } else {
      candidatePlacements = db
        .prepare(`
          SELECT pp.slot_index as slotIndex, pp.fragment_id as fragmentId, f.correct_slot as correctSlot,
                 pp.rotation_deg as rotationDeg, pp.mirror_h as mirrorH, pp.mirror_v as mirrorV
          FROM puzzle_placements pp
          JOIN fragments f ON f.id = pp.fragment_id
          WHERE pp.team_id = ?
        `)
        .all(teamId) as typeof candidatePlacements;
    }

    if (candidatePlacements.length !== 16) {
      return { status: 400, body: { error: 'All 16 slots must be occupied before calling BINGO!', code: 'SLOTS_INCOMPLETE' } };
    }

    const wrongCount = candidatePlacements.filter(
      (p) => p.slotIndex !== p.correctSlot || p.rotationDeg !== 0 || p.mirrorH !== 0 || p.mirrorV !== 0
    ).length;

    if (wrongCount > 0) {
      recordActivity(freshEvent.id, teamId, 'PUZZLE_SUBMIT_WRONG', `${gate.team.name} submitted an incorrect poster arrangement`);
      const resp: Record<string, unknown> = {
        correct: false,
        message: 'Not quite aligned yet! Rearrange the fragments and try again.',
      };
      if (gate.settings.gameplay.allowPuzzleHints) {
        resp.correctSlotsCount = 16 - wrongCount;
      }
      return { status: 200, body: resp };
    }

    const now = new Date().toISOString();
    const isFirstWinner = !freshEvent.winner_team_id;
    const autoHostConfirm = gate.settings.gameplay.winnerPolicyMode === 'DIGITAL_FIRST_VALID' ? 1 : 0;

    if (isFirstWinner) {
      db.prepare(`
        UPDATE events
        SET winner_team_id = ?, won_at = ?, winner_confirmed_by_host = ?, updated_at = ?
        WHERE id = ? AND winner_team_id IS NULL
      `).run(teamId, now, autoHostConfirm, now, freshEvent.id);
    }

    db.prepare(`UPDATE teams SET state = 'FINISHED', finished_at = COALESCE(finished_at, ?), updated_at = ? WHERE id = ?`).run(
      now,
      now,
      teamId
    );

    if (isFirstWinner) {
      addLedgerEntry({
        eventId: freshEvent.id,
        teamId,
        delta: gate.settings.scoringRules.winnerBonus,
        reasonType: 'AUTO_RULE',
        notes: 'Official Round 3 Winner Bonus',
      });
      recordActivity(freshEvent.id, teamId, 'WINNER_DECLARED', `${gate.team.name} reconstructed the mystery poster and called BINGO!`);
    } else {
      recordActivity(freshEvent.id, teamId, 'PUZZLE_COMPLETED', `${gate.team.name} reconstructed the mystery poster`);
    }

    return {
      status: 200,
      body: {
        correct: true,
        isWinner: isFirstWinner,
        wonAt: now,
        state: getTeamSanitizedState(teamId),
      },
    };
  });

  if (result.status === 200 && (result.body as { correct?: boolean }).correct) {
    touchTeamActivity(teamId);
    broadcastEventStateUpdate(gate.event.id);
    if ((result.body as { isWinner?: boolean }).isWinner) {
      const lb = getPublicLeaderboard(gate.event.id);
      realtime.broadcastAll('winner:declared', lb.winner);
    }
  }

  res.status(result.status).json(result.body);
});
