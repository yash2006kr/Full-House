import path from 'node:path';
import fs from 'node:fs';
import { Router } from 'express';
import { db, withTransaction } from '../db.js';
import { config } from '../config.js';
import { randomId, rateLimitMiddleware, requireTeamAuth, verifyToken, extractBearerToken } from '../security.js';
import {
  addLedgerEntry,
  computeRemainingMs,
  evaluateTeamTaskStates,
  getEventSettings,
  getPrimaryEvent,
  getPublicLeaderboard,
  getTeamSanitizedState,
  processTaskCompletionSideEffects,
  recordActivity,
  syncRulePointsForTeam,
  validateSubmittedAnswer,
} from '../engine.js';
import { realtime } from '../realtime.js';

export const participantRouter = Router();

// Public event landing information (no secrets, no answers)
participantRouter.get('/event/public-info', (_req, res) => {
  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);
  const teamCount = (db.prepare('SELECT COUNT(*) as c FROM teams WHERE event_id = ?').get(event.id) as { c: number }).c;

  res.json({
    serverTime: new Date().toISOString(),
    event: {
      id: event.id,
      name: event.name,
      status: event.status,
      checkpointStatus: event.checkpoint_status,
      startedAt: event.started_at,
      remainingMs: computeRemainingMs(event, settings),
      winnerTeamId: event.winner_team_id,
      teamCount,
      branding: settings.branding,
      timers: settings.timers,
      techWarzEnabled: settings.techWarzEnabled,
      leaderboardVisible: settings.leaderboardVisible,
    },
  });
});

// Authoritative team state sync
participantRouter.get('/team/state', requireTeamAuth, (req, res) => {
  const state = getTeamSanitizedState(req.teamAuth!.teamId);
  res.json(state);
});

function ensureEventAcceptingPlay(teamId: string): { ok: true; event: ReturnType<typeof getPrimaryEvent>; settings: ReturnType<typeof getEventSettings>; team: { id: string; name: string; state: string; time_extension_ms: number } } | { ok: false; status: number; code: string; error: string } {
  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);
  const team = db
    .prepare('SELECT id, name, state, time_extension_ms FROM teams WHERE id = ?')
    .get(teamId) as { id: string; name: string; state: string; time_extension_ms: number };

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
    return { ok: false, status: 403, code: 'TEAM_ELIMINATED', error: 'Your team was eliminated at Checkpoint 1.' };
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

// Round 1: Submit answer for one of the 5 unlock questions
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

  const q = db
    .prepare('SELECT * FROM unlock_questions WHERE id = ? AND event_id = ?')
    .get(questionId, gate.event.id) as
    | {
        id: string;
        question_order: number;
        title: string;
        accepted_answers_json: string;
        normalization_json: string;
        code_character: string;
        max_retries: number;
      }
    | undefined;

  if (!q) {
    res.status(404).json({ error: 'Unlock dossier not found', code: 'NOT_FOUND' });
    return;
  }

  const result = withTransaction(() => {
    const alreadySolved = db
      .prepare('SELECT id FROM unlock_attempts WHERE team_id = ? AND question_id = ? AND is_correct = 1')
      .get(teamId, q.id);

    if (alreadySolved) {
      const state = getTeamSanitizedState(teamId);
      return { status: 200, body: { correct: true, alreadySolved: true, revealedChar: q.code_character, state } };
    }

    const attemptsUsed = (
      db.prepare('SELECT COUNT(*) as c FROM unlock_attempts WHERE team_id = ? AND question_id = ?').get(teamId, q.id) as { c: number }
    ).c;

    if (attemptsUsed >= q.max_retries) {
      return {
        status: 429,
        body: { error: 'Retry limit reached for this dossier. Contact an administrator if assistance is needed.', code: 'RETRY_LIMIT_EXCEEDED' },
      };
    }

    const accepted = JSON.parse(q.accepted_answers_json) as string[];
    const rules = JSON.parse(q.normalization_json) as { trim?: boolean; caseInsensitive?: boolean };
    const isCorrect = validateSubmittedAnswer(answer, accepted, 'TEXT', rules);

    db.prepare(`
      INSERT INTO unlock_attempts (id, team_id, question_id, submitted_answer, is_correct, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(randomId('uatt_'), teamId, q.id, String(answer).slice(0, 200), isCorrect ? 1 : 0, idempotencyKey || null, new Date().toISOString());

    if (isCorrect) {
      recordActivity(gate.event.id, teamId, 'UNLOCK_QUESTION_SOLVED', `${gate.team.name} solved Dossier #${q.question_order}`);
      syncRulePointsForTeam(gate.event.id, teamId);
    } else {
      recordActivity(gate.event.id, teamId, 'UNLOCK_QUESTION_WRONG', `${gate.team.name} submitted an incorrect answer on Dossier #${q.question_order}`);
    }

    const state = getTeamSanitizedState(teamId);
    const body = {
      correct: isCorrect,
      revealedChar: isCorrect ? q.code_character : null,
      attemptsUsed: attemptsUsed + 1,
      maxRetries: q.max_retries,
      state,
    };

    if (idempotencyKey) {
      db.prepare('INSERT OR IGNORE INTO idempotency_keys (key, scope, response_json, created_at) VALUES (?, ?, ?, ?)').run(
        `unlock:${teamId}:${idempotencyKey}`,
        'unlock_answer',
        JSON.stringify(body),
        new Date().toISOString()
      );
    }
    return { status: 200, body };
  });

  if (result.status === 200 && (result.body as { correct?: boolean }).correct) {
    realtime.broadcastAll('leaderboard:update', getPublicLeaderboard(gate.event.id));
    realtime.broadcastAdmin('admin:activity', { teamId });
  }
  res.status(result.status).json(result.body);
});

// Round 1: Validate the 5-character final unlock code -> Transition to BINGO_SEQUENTIAL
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

  const questions = db
    .prepare('SELECT id, code_character FROM unlock_questions WHERE event_id = ? ORDER BY question_order ASC')
    .all(gate.event.id) as Array<{ id: string; code_character: string }>;

  const solvedIds = new Set(
    (db.prepare('SELECT question_id FROM unlock_attempts WHERE team_id = ? AND is_correct = 1').all(teamId) as Array<{ question_id: string }>).map(
      (r) => r.question_id
    )
  );

  // PDF rule: require all five questions solved before accepting the code
  if (solvedIds.size < questions.length) {
    res.status(409).json({
      error: `All ${questions.length} dossiers must be solved before entering the final unlock code (${solvedIds.size}/${questions.length} solved).`,
      code: 'DOSSIERS_INCOMPLETE',
    });
    return;
  }

  const expectedCode = questions.map((q) => q.code_character).join('').toUpperCase();
  const submittedCode = code.trim().toUpperCase();

  if (submittedCode !== expectedCode) {
    recordActivity(gate.event.id, teamId, 'UNLOCK_CODE_WRONG', `${gate.team.name} entered an incorrect Round 1 unlock code`);
    res.status(400).json({ error: 'Invalid unlock code. Verify the sequence from Dossiers 1–5.', code: 'INVALID_UNLOCK_CODE' });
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

  const state = getTeamSanitizedState(teamId);
  realtime.broadcastAll('leaderboard:update', getPublicLeaderboard(gate.event.id));
  realtime.broadcastAdmin('admin:activity', { teamId });
  res.json({ unlocked: true, state });
});

// Round 2: Get individual task details (strictly blocks locked tasks)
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

// Round 2: Submit answer for an unlocked technical task
participantRouter.post('/tasks/:id/answer', requireTeamAuth, rateLimitMiddleware(30, 60_000, 'task-ans'), (req, res) => {
  const { answer, idempotencyKey } = req.body as { answer?: string; idempotencyKey?: string };
  const teamId = req.teamAuth!.teamId;
  const taskId = String(req.params.id);

  const gate = ensureEventAcceptingPlay(teamId);
  if (!gate.ok) {
    res.status(gate.status).json({ error: gate.error, code: gate.code });
    return;
  }

  if (gate.team.state === 'CHECKPOINT_WAIT') {
    res.status(409).json({ error: 'Your team is waiting at Checkpoint 1 for admin finalization.', code: 'CHECKPOINT_WAIT' });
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
      error: 'Physical/Fun tasks must be verified by an assigned Station Volunteer.',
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
        body: { error: 'Maximum attempts reached for this task. Request admin assistance.', code: 'RETRY_LIMIT_EXCEEDED' },
      };
    }

    const accepted = JSON.parse(taskRow.accepted_answers_json) as string[];
    const rules = JSON.parse(taskRow.normalization_json) as { trim?: boolean; caseInsensitive?: boolean; numericTolerance?: number };
    const isCorrect = validateSubmittedAnswer(answer, accepted, taskRow.validation_type, rules);
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO task_attempts (id, team_id, task_id, submitted_answer, is_correct, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(randomId('tatt_'), teamId, taskId, String(answer).slice(0, 300), isCorrect ? 1 : 0, idempotencyKey || null, now);

    let sideEffects = null;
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
      recordActivity(gate.event.id, teamId, 'TASK_WRONG', `${gate.team.name} missed an attempt on ${taskRow.code}`, {
        taskCode: taskRow.code,
      });
    }

    const state = getTeamSanitizedState(teamId);
    const body = {
      correct: isCorrect,
      attemptsUsed: attemptsUsed + 1,
      maxRetries: taskRow.max_retries,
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

    return { status: 200, body };
  });

  if (result.status === 200 && (result.body as { correct?: boolean }).correct) {
    realtime.broadcastAll('leaderboard:update', getPublicLeaderboard(gate.event.id));
    realtime.broadcastAdmin('admin:activity', { teamId, taskId });
  }

  res.status(result.status).json(result.body);
});

// Checkpoint feedback submission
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

// Authorized fragment image delivery (never reveals unearned fragments!)
participantRouter.get('/fragments/:opaqueId/image', (req, res) => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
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

  // Staff can preview fragments; teams MUST have earned this fragment!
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

// Round 3: Save 4x4 puzzle board placements on server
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

  // Validate unique slots 0..15, unique opaqueIds, and ownership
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

// Round 3: Submit final BINGO! puzzle arrangement (atomic winner declaration)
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
    res.status(409).json({ error: 'All 25 tasks must be verified before submitting the final puzzle.', code: 'REVEAL_LOCKED' });
    return;
  }

  const result = withTransaction(() => {
    // Re-check winner inside IMMEDIATE transaction lock!
    const freshEvent = getPrimaryEvent();
    if (freshEvent.winner_team_id && gate.settings.gameplay.stopSubmissionsAfterWinner) {
      return {
        status: 409,
        body: { error: 'Another team has already been confirmed as the official winner!', code: 'WINNER_ALREADY_DECLARED' },
      };
    }

    // Verify team has all 16 unlocked fragments
    const unlockedCount = (
      db.prepare('SELECT COUNT(*) as c FROM fragment_unlocks WHERE team_id = ?').get(teamId) as { c: number }
    ).c;
    if (unlockedCount < 16) {
      return { status: 409, body: { error: 'All 16 fragments are required before submitting.', code: 'FRAGMENTS_INCOMPLETE' } };
    }

    // Use provided placements if sent, else read saved placements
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
      recordActivity(freshEvent.id, teamId, 'PUZZLE_SUBMIT_WRONG', `${gate.team.name} called BINGO with an incorrect schematic arrangement`);
      const resp: Record<string, unknown> = {
        correct: false,
        message: 'Schematic reconstruction mismatch. Review fragment alignment and try again!',
      };
      if (gate.settings.gameplay.allowPuzzleHints) {
        resp.correctSlotsCount = 16 - wrongCount;
      }
      return { status: 200, body: resp };
    }

    // VALID PUZZLE! Atomically declare winner if unset
    const now = new Date().toISOString();
    const isFirstWinner = !freshEvent.winner_team_id;

    if (isFirstWinner) {
      db.prepare(`UPDATE events SET winner_team_id = ?, won_at = ?, updated_at = ? WHERE id = ? AND winner_team_id IS NULL`).run(
        teamId,
        now,
        now,
        freshEvent.id
      );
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
      recordActivity(freshEvent.id, teamId, 'WINNER_DECLARED', `🏆 ${gate.team.name} reconstructed Project X and won FULL HOUSE!`);
    } else {
      recordActivity(freshEvent.id, teamId, 'PUZZLE_COMPLETED', `${gate.team.name} completed the schematic puzzle`);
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
    const lb = getPublicLeaderboard(gate.event.id);
    realtime.broadcastAll('leaderboard:update', lb);
    if ((result.body as { isWinner?: boolean }).isWinner) {
      realtime.broadcastAll('winner:declared', lb.winner);
    }
    realtime.broadcastAdmin('admin:activity', { teamId });
  }

  res.status(result.status).json(result.body);
});
