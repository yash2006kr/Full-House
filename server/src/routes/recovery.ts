import type { Request } from 'express';
import { Router } from 'express';
import { db, withTransaction } from '../db.js';
import { randomId, requireStaffAuth } from '../security.js';
import {
  broadcastEventStateUpdate,
  getEventViolationsSnapshot,
  getPrimaryEvent,
  getTeamSanitizedState,
  processTaskCompletionSideEffects,
  recalculateAllTeamScores,
  recordActivity,
  recordAudit,
  syncRulePointsForTeam,
  type TeamState,
} from '../engine.js';
import { realtime } from '../realtime.js';

function resolveRecoveryEvent(_req?: Request) {
  return getPrimaryEvent();
}

export const recoveryRouter = Router();
recoveryRouter.use(requireStaffAuth(['EVENT_ADMIN', 'SUPER_ADMIN']));

// Global Recovery: Restart Round 1, 2, or 3 for ALL teams in the active event
recoveryRouter.post('/all-teams/round-restart', (req, res) => {
  const { round, reason } = req.body as { round?: 1 | 2 | 3; reason?: string };
  if (round !== 1 && round !== 2 && round !== 3) {
    res.status(400).json({ error: 'round must be 1, 2, or 3' });
    return;
  }
  const event = resolveRecoveryEvent(req);
  const now = new Date().toISOString();
  const auditReason = reason?.trim() || `Administrator restarted Round ${round} for all teams`;

  const teamRows = db.prepare('SELECT id, name FROM teams WHERE event_id = ?').all(event.id) as Array<{
    id: string;
    name: string;
  }>;

  withTransaction(() => {
    if (round === 1) {
      db.prepare('DELETE FROM unlock_attempts WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM task_attempts WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM task_completions WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM fragment_unlocks WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM puzzle_placements WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM qr_verification_tokens WHERE event_id = ?').run(event.id);
      db.prepare('DELETE FROM team_task_overrides WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM feedback_responses WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM checkpoints WHERE event_id = ?').run(event.id);
      db.prepare('DELETE FROM team_tab_warnings WHERE event_id = ?').run(event.id);
      db.prepare('DELETE FROM question_retry_events WHERE event_id = ?').run(event.id);
      db.prepare("DELETE FROM point_ledger WHERE event_id = ? AND reason_type IN ('PENALTY_TAB_SWITCH', 'PENALTY_QUESTION_RETRY')").run(event.id);

      const nextState: TeamState = event.status === 'RUNNING' || event.status === 'PAUSED' ? 'UNLOCK_ACTIVE' : 'REGISTERED';
      db.prepare(`
        UPDATE teams
        SET state = ?,
            unlock_started_at = ?,
            unlock_completed_at = NULL,
            checkpoint_reached_at = NULL,
            checkpoint_tx_seq = NULL,
            checkpoint_rank = NULL,
            qualification_status = 'PENDING',
            checkpoint2_reached_at = NULL,
            checkpoint2_rank = NULL,
            checkpoint2_status = 'PENDING',
            tab_warning_count = 0,
            elimination_reason = NULL,
            eliminated_at = NULL,
            finished_at = NULL,
            updated_at = ?
        WHERE event_id = ?
      `).run(nextState, event.status === 'RUNNING' ? now : null, now, event.id);

      db.prepare(`
        UPDATE events
        SET checkpoint_status = 'OPEN',
            checkpoint2_status = 'OPEN',
            winner_team_id = NULL,
            won_at = NULL,
            winner_confirmed_by_host = 0,
            updated_at = ?
        WHERE id = ?
      `).run(now, event.id);
    } else if (round === 2) {
      db.prepare('DELETE FROM task_attempts WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM task_completions WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM fragment_unlocks WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM puzzle_placements WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM qr_verification_tokens WHERE event_id = ?').run(event.id);
      db.prepare('DELETE FROM feedback_responses WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM checkpoints WHERE event_id = ?').run(event.id);
      db.prepare('DELETE FROM team_tab_warnings WHERE event_id = ?').run(event.id);
      db.prepare("DELETE FROM question_retry_events WHERE event_id = ? AND source_type = 'ROUND2_TASK'").run(event.id);
      db.prepare("DELETE FROM point_ledger WHERE event_id = ? AND (reason_type = 'PENALTY_TAB_SWITCH' OR (reason_type = 'PENALTY_QUESTION_RETRY' AND activity_ref LIKE 'Task %'))").run(event.id);

      db.prepare(`
        UPDATE teams
        SET state = 'BINGO_SEQUENTIAL',
            unlock_completed_at = COALESCE(unlock_completed_at, ?),
            checkpoint_reached_at = NULL,
            checkpoint_tx_seq = NULL,
            checkpoint_rank = NULL,
            qualification_status = 'PENDING',
            checkpoint2_reached_at = NULL,
            checkpoint2_rank = NULL,
            checkpoint2_status = 'PENDING',
            tab_warning_count = 0,
            elimination_reason = NULL,
            eliminated_at = NULL,
            finished_at = NULL,
            updated_at = ?
        WHERE event_id = ?
      `).run(now, now, event.id);

      db.prepare(`
        UPDATE events
        SET checkpoint_status = 'OPEN',
            checkpoint2_status = 'OPEN',
            winner_team_id = NULL,
            won_at = NULL,
            winner_confirmed_by_host = 0,
            updated_at = ?
        WHERE id = ?
      `).run(now, event.id);
    } else if (round === 3) {
      db.prepare('DELETE FROM puzzle_placements WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM feedback_responses WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
      db.prepare('DELETE FROM team_tab_warnings WHERE event_id = ?').run(event.id);
      db.prepare("DELETE FROM point_ledger WHERE event_id = ? AND reason_type = 'PENALTY_TAB_SWITCH'").run(event.id);

      const allFrags = db.prepare('SELECT id FROM fragments WHERE event_id = ?').all(event.id) as Array<{ id: string }>;
      db.prepare(`
        UPDATE teams
        SET state = 'REVEAL_ACTIVE',
            unlock_completed_at = COALESCE(unlock_completed_at, ?),
            qualification_status = CASE WHEN qualification_status = 'ELIMINATED' THEN 'QUALIFIED' ELSE qualification_status END,
            tab_warning_count = 0,
            elimination_reason = NULL,
            eliminated_at = NULL,
            finished_at = NULL,
            updated_at = ?
        WHERE event_id = ?
      `).run(now, now, event.id);

      for (const tr of teamRows) {
        for (const f of allFrags) {
          db.prepare('INSERT OR IGNORE INTO fragment_unlocks (id, team_id, fragment_id, unlocked_at) VALUES (?, ?, ?, ?)').run(
            randomId('ful_'),
            tr.id,
            f.id,
            now
          );
        }
      }

      db.prepare(`
        UPDATE events
        SET winner_team_id = NULL,
            won_at = NULL,
            winner_confirmed_by_host = 0,
            updated_at = ?
        WHERE id = ?
      `).run(now, event.id);
    }

    recalculateAllTeamScores(event.id, req.staffAuth!.staffId);
    recordActivity(
      event.id,
      null,
      'ADMIN_INTERVENTION',
      `${req.staffAuth!.displayName} restarted Round ${round} for ALL teams (${teamRows.length} teams): ${auditReason}`
    );
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: `RECOVERY_ALL_TEAMS_RESTART_ROUND_${round}`,
      reason: auditReason,
      afterState: { round, affectedTeams: teamRows.length },
    });
  });

  realtime.broadcastAdmin('admin:violation', getEventViolationsSnapshot(event.id));
  broadcastEventStateUpdate(event.id, { includeAllTeams: true });
  res.json({ ok: true, round, affectedTeams: teamRows.length });
});

function captureTeamSnapshot(eventId: string, teamId: string, label: string, actorId: string): string {
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId);
  const unlockAttempts = db.prepare('SELECT * FROM unlock_attempts WHERE team_id = ?').all(teamId);
  const taskCompletions = db.prepare('SELECT * FROM task_completions WHERE team_id = ?').all(teamId);
  const fragmentUnlocks = db.prepare('SELECT * FROM fragment_unlocks WHERE team_id = ?').all(teamId);
  const puzzlePlacements = db.prepare('SELECT * FROM puzzle_placements WHERE team_id = ?').all(teamId);
  const taskOverrides = db.prepare('SELECT * FROM team_task_overrides WHERE team_id = ?').all(teamId);

  const snapshotId = randomId('snap_');
  db.prepare(`
    INSERT INTO recovery_snapshots (id, event_id, team_id, label, snapshot_json, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    snapshotId,
    eventId,
    teamId,
    label,
    JSON.stringify({ team, unlockAttempts, taskCompletions, fragmentUnlocks, puzzlePlacements, taskOverrides }),
    actorId,
    new Date().toISOString()
  );
  return snapshotId;
}

function restoreTeamFromSnapshotData(teamId: string, snap: {
  team: Record<string, unknown>;
  unlockAttempts: Array<Record<string, unknown>>;
  taskCompletions: Array<Record<string, unknown>>;
  fragmentUnlocks: Array<Record<string, unknown>>;
  puzzlePlacements: Array<Record<string, unknown>>;
  taskOverrides: Array<Record<string, unknown>>;
}): void {
  const t = snap.team;
  db.prepare(`
    UPDATE teams
    SET state = ?, unlock_started_at = ?, unlock_completed_at = ?,
        checkpoint_reached_at = ?, checkpoint_tx_seq = ?, checkpoint_rank = ?,
        qualification_status = ?, tab_warning_count = ?, elimination_reason = ?, eliminated_at = ?,
        finished_at = ?, time_extension_ms = ?, updated_at = ?
    WHERE id = ?
  `).run(
    t.state as string,
    (t.unlock_started_at as string) || null,
    (t.unlock_completed_at as string) || null,
    (t.checkpoint_reached_at as string) || null,
    (t.checkpoint_tx_seq as number) || null,
    (t.checkpoint_rank as number) || null,
    t.qualification_status as string,
    typeof t.tab_warning_count === 'number' ? t.tab_warning_count : 0,
    (t.elimination_reason as string) || null,
    (t.eliminated_at as string) || null,
    (t.finished_at as string) || null,
    (t.time_extension_ms as number) || 0,
    new Date().toISOString(),
    teamId
  );

  db.prepare('DELETE FROM unlock_attempts WHERE team_id = ?').run(teamId);
  for (const ua of snap.unlockAttempts) {
    db.prepare('INSERT INTO unlock_attempts (id, team_id, question_id, submitted_answer, is_correct, idempotency_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      ua.id as string, teamId, ua.question_id as string, ua.submitted_answer as string, ua.is_correct as number, (ua.idempotency_key as string) || null, ua.created_at as string
    );
  }

  db.prepare('DELETE FROM task_completions WHERE team_id = ?').run(teamId);
  for (const tc of snap.taskCompletions) {
    db.prepare('INSERT INTO task_completions (id, team_id, task_id, completed_by_type, verifier_id, notes, revoked, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      tc.id as string, teamId, tc.task_id as string, tc.completed_by_type as string, (tc.verifier_id as string) || null, (tc.notes as string) || null, tc.revoked as number, tc.completed_at as string
    );
  }

  db.prepare('DELETE FROM fragment_unlocks WHERE team_id = ?').run(teamId);
  for (const fu of snap.fragmentUnlocks) {
    db.prepare('INSERT INTO fragment_unlocks (id, team_id, fragment_id, unlocked_at) VALUES (?, ?, ?, ?)').run(
      fu.id as string, teamId, fu.fragment_id as string, fu.unlocked_at as string
    );
  }

  db.prepare('DELETE FROM puzzle_placements WHERE team_id = ?').run(teamId);
  for (const pp of snap.puzzlePlacements) {
    db.prepare('INSERT INTO puzzle_placements (team_id, slot_index, fragment_id, rotation_deg, mirror_h, mirror_v, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      teamId, pp.slot_index as number, pp.fragment_id as string, pp.rotation_deg as number, pp.mirror_h as number, pp.mirror_v as number, pp.updated_at as string
    );
  }

  db.prepare('DELETE FROM team_task_overrides WHERE team_id = ?').run(teamId);
  for (const ov of snap.taskOverrides || []) {
    db.prepare('INSERT INTO team_task_overrides (team_id, task_id, force_unlocked, force_locked, updated_at) VALUES (?, ?, ?, ?, ?)').run(
      teamId, ov.task_id as string, ov.force_unlocked as number, ov.force_locked as number, ov.updated_at as string
    );
  }
}

function notifyTeamAndBoards(eventId: string, teamId: string): void {
  realtime.sendToTeam(teamId, 'team:state', getTeamSanitizedState(teamId));
  realtime.broadcastAdmin('admin:violation', getEventViolationsSnapshot(eventId));
  broadcastEventStateUpdate(eventId);
}

/**
 * Deletes team_tab_warnings rows above `maxKeep` (0..2) and refunds any linked TAB_SWITCH ledger deductions,
 * then updates `teams.tab_warning_count` and clears `elimination_reason` / `eliminated_at` when < 3.
 */
function syncTeamWarningsAndClearElimination(
  teamId: string,
  maxKeep: number,
  opts?: { clearEliminationFields?: boolean }
): void {
  const clamped = Math.max(0, Math.min(2, Math.floor(maxKeep)));
  const removedWarnings = db
    .prepare('SELECT id FROM team_tab_warnings WHERE team_id = ? AND warning_number > ?')
    .all(teamId, clamped) as Array<{ id: string }>;

  if (removedWarnings.length > 0) {
    for (const w of removedWarnings) {
      db.prepare("DELETE FROM point_ledger WHERE team_id = ? AND reference_id = ? AND reason_type = 'PENALTY_TAB_SWITCH'").run(
        teamId,
        w.id
      );
    }
    db.prepare('DELETE FROM team_tab_warnings WHERE team_id = ? AND warning_number > ?').run(teamId, clamped);
  }
  if (clamped === 0) {
    db.prepare("DELETE FROM point_ledger WHERE team_id = ? AND reason_type = 'PENALTY_TAB_SWITCH'").run(teamId);
  }

  const now = new Date().toISOString();
  if (opts?.clearEliminationFields !== false) {
    db.prepare(`
      UPDATE teams
      SET tab_warning_count = ?, elimination_reason = NULL, eliminated_at = NULL, updated_at = ?
      WHERE id = ?
    `).run(clamped, now, teamId);
  } else {
    db.prepare('UPDATE teams SET tab_warning_count = ?, updated_at = ? WHERE id = ?').run(clamped, now, teamId);
  }
}

function repairTeamFragmentsFromCompletions(eventId: string, teamId: string, now: string): void {
  const completedRows = db
    .prepare('SELECT task_id FROM task_completions WHERE team_id = ? AND revoked = 0')
    .all(teamId) as Array<{ task_id: string }>;
  const completedTaskIds = new Set(completedRows.map((r) => r.task_id));
  const all25Done = completedTaskIds.size >= 25;

  const frags = db
    .prepare('SELECT id, assigned_task_id, is_final_sealed FROM fragments WHERE event_id = ?')
    .all(eventId) as Array<{
    id: string;
    assigned_task_id: string | null;
    is_final_sealed: number;
  }>;

  db.prepare('DELETE FROM fragment_unlocks WHERE team_id = ?').run(teamId);
  for (const f of frags) {
    const eligible =
      (f.assigned_task_id && completedTaskIds.has(f.assigned_task_id) && f.is_final_sealed === 0) ||
      (all25Done && f.is_final_sealed === 1);
    if (eligible) {
      db.prepare('INSERT OR IGNORE INTO fragment_unlocks (id, team_id, fragment_id, unlocked_at) VALUES (?, ?, ?, ?)').run(
        randomId('ful_'),
        teamId,
        f.id,
        now
      );
    }
  }
}

// Level 1: Session & Connection Recovery
recoveryRouter.post('/:teamId/session-revoke', (req, res) => {
  const { sessionId, revokeAll, reason } = req.body as { sessionId?: string; revokeAll?: boolean; reason?: string };
  const teamId = req.params.teamId;
  const event = resolveRecoveryEvent(req);

  withTransaction(() => {
    if (revokeAll) {
      db.prepare('UPDATE team_sessions SET revoked = 1 WHERE team_id = ?').run(teamId);
    } else if (sessionId) {
      db.prepare('UPDATE team_sessions SET revoked = 1 WHERE id = ? AND team_id = ?').run(sessionId, teamId);
    }
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_SESSION_REVOKE',
      targetTeamId: teamId,
      reason: reason || 'Revoked stale/duplicate team session',
      afterState: { sessionId, revokeAll },
    });
  });

  realtime.sendToTeam(teamId, 'session:revoked', { reason: reason || 'Session revoked by administrator' });
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/force-sync', (req, res) => {
  const teamId = req.params.teamId;
  const event = resolveRecoveryEvent(req);
  realtime.sendToTeam(teamId, 'team:state', getTeamSanitizedState(teamId));
  recordAudit({
    eventId: event.id,
    actorId: req.staffAuth!.staffId,
    actorRole: req.staffAuth!.role,
    actorName: req.staffAuth!.displayName,
    action: 'RECOVERY_FORCE_SYNC',
    targetTeamId: teamId,
    reason: 'Forced authoritative state resync to connected devices',
  });
  res.json({ ok: true });
});

// Level 2: Task & Verification Recovery
recoveryRouter.post('/:teamId/task-unlock', (req, res) => {
  const { taskId, reason } = req.body as { taskId?: string; reason?: string };
  if (!taskId) { res.status(400).json({ error: 'taskId required' }); return; }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;

  withTransaction(() => {
    db.prepare(`
      INSERT INTO team_task_overrides (team_id, task_id, force_unlocked, force_locked, updated_at)
      VALUES (?, ?, 1, 0, ?)
      ON CONFLICT(team_id, task_id) DO UPDATE SET force_unlocked = 1, force_locked = 0, updated_at = excluded.updated_at
    `).run(teamId, taskId, new Date().toISOString());

    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_TASK_UNLOCK',
      targetTeamId: teamId,
      reason: reason || 'Manual task unlock',
      afterState: { taskId, forceUnlocked: true },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/task-relock', (req, res) => {
  const { taskId, reason } = req.body as { taskId?: string; reason?: string };
  if (!taskId) { res.status(400).json({ error: 'taskId required' }); return; }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;

  withTransaction(() => {
    db.prepare(`
      INSERT INTO team_task_overrides (team_id, task_id, force_unlocked, force_locked, updated_at)
      VALUES (?, ?, 0, 1, ?)
      ON CONFLICT(team_id, task_id) DO UPDATE SET force_unlocked = 0, force_locked = 1, updated_at = excluded.updated_at
    `).run(teamId, taskId, new Date().toISOString());

    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_TASK_RELOCK',
      targetTeamId: teamId,
      reason: reason || 'Manual task relock',
      afterState: { taskId, forceLocked: true },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/task-reset-attempts', (req, res) => {
  const { taskId, reason } = req.body as { taskId?: string; reason?: string };
  if (!taskId) { res.status(400).json({ error: 'taskId required' }); return; }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;

  withTransaction(() => {
    db.prepare('DELETE FROM task_attempts WHERE team_id = ? AND task_id = ?').run(teamId, taskId);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_TASK_RESET_ATTEMPTS',
      targetTeamId: teamId,
      reason: reason || 'Reset task retry counter',
      afterState: { taskId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/task-complete', (req, res) => {
  const { taskId, reason } = req.body as { taskId?: string; reason?: string };
  if (!taskId || !reason?.trim()) {
    res.status(400).json({ error: 'taskId and reason are required' });
    return;
  }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;
  const now = new Date().toISOString();

  withTransaction(() => {
    const snapId = captureTeamSnapshot(event.id, teamId, `Before admin task complete (${taskId})`, req.staffAuth!.staffId);
    db.prepare(`
      INSERT INTO task_completions (id, team_id, task_id, completed_by_type, verifier_id, notes, revoked, completed_at)
      VALUES (?, ?, ?, 'ADMIN_OVERRIDE', ?, ?, 0, ?)
      ON CONFLICT(team_id, task_id) DO UPDATE SET revoked = 0, completed_by_type = 'ADMIN_OVERRIDE', verifier_id = excluded.verifier_id, notes = excluded.notes, completed_at = excluded.completed_at
    `).run(randomId('cmp_'), teamId, taskId, req.staffAuth!.staffId, reason, now);

    const sideEffects = processTaskCompletionSideEffects(event.id, teamId, taskId, req.staffAuth!.staffId);
    recordActivity(event.id, teamId, 'ADMIN_INTERVENTION', `${req.staffAuth!.displayName} marked task completed: ${reason}`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_TASK_MARK_COMPLETE',
      targetTeamId: teamId,
      reason,
      afterState: { taskId, sideEffects },
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/tasks-complete-up-to', (req, res) => {
  const { taskId, reason } = req.body as { taskId?: string; reason?: string };
  if (!taskId) {
    res.status(400).json({ error: 'taskId is required' });
    return;
  }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;
  const now = new Date().toISOString();

  const team = db
    .prepare('SELECT id, name, state, qualification_status, unlock_completed_at FROM teams WHERE id = ? AND event_id = ?')
    .get(teamId, event.id) as
    | { id: string; name: string; state: TeamState; qualification_status: string; unlock_completed_at: string | null }
    | undefined;
  if (!team) {
    res.status(404).json({ error: 'Team not found' });
    return;
  }

  const orderedTasks = db
    .prepare(`
      SELECT id, code, cell_index, sequential_order, category
      FROM tasks
      WHERE event_id = ?
      ORDER BY
        CASE WHEN sequential_order IS NOT NULL THEN 0 ELSE 1 END ASC,
        COALESCE(sequential_order, 999) ASC,
        CASE WHEN category = 'TECHNICAL' THEN 0 ELSE 1 END ASC,
        code ASC
    `)
    .all(event.id) as Array<{
    id: string;
    code: string;
    cell_index: number;
    sequential_order: number | null;
    category: 'TECHNICAL' | 'FUN';
  }>;

  const targetIdx = orderedTasks.findIndex((t) => t.id === taskId);
  if (targetIdx === -1) {
    res.status(404).json({ error: 'Task not found in active event' });
    return;
  }

  const tasksToComplete = orderedTasks.slice(0, targetIdx + 1);
  let lastSideEffects: ReturnType<typeof processTaskCompletionSideEffects> | null = null;

  withTransaction(() => {
    const snapId = captureTeamSnapshot(
      event.id,
      teamId,
      `Before solving Round 2 tasks through ${orderedTasks[targetIdx].code}`,
      req.staffAuth!.staffId
    );

    const nextBaseState: TeamState =
      team.state === 'REGISTERED' || team.state === 'UNLOCK_ACTIVE' || team.state === 'ELIMINATED'
        ? 'BINGO_SEQUENTIAL'
        : team.state;

    if (team.state === 'ELIMINATED') {
      syncTeamWarningsAndClearElimination(teamId, 0, { clearEliminationFields: true });
    }

    db.prepare(`
      UPDATE teams
      SET state = ?,
          unlock_completed_at = COALESCE(unlock_completed_at, ?),
          qualification_status = CASE WHEN qualification_status = 'ELIMINATED' THEN 'PENDING' ELSE qualification_status END,
          updated_at = ?
      WHERE id = ?
    `).run(nextBaseState, now, now, teamId);

    for (const tsk of tasksToComplete) {
      const existing = db
        .prepare('SELECT id, revoked FROM task_completions WHERE team_id = ? AND task_id = ?')
        .get(teamId, tsk.id) as { id: string; revoked: number } | undefined;

      if (!existing || existing.revoked === 1) {
        db.prepare(`
          INSERT INTO task_completions (id, team_id, task_id, completed_by_type, verifier_id, notes, revoked, completed_at)
          VALUES (?, ?, ?, 'ADMIN_OVERRIDE', ?, ?, 0, ?)
          ON CONFLICT(team_id, task_id) DO UPDATE SET revoked = 0, completed_by_type = 'ADMIN_OVERRIDE', verifier_id = excluded.verifier_id, notes = excluded.notes, completed_at = excluded.completed_at
        `).run(
          randomId('cmp_'),
          teamId,
          tsk.id,
          req.staffAuth!.staffId,
          reason?.trim() || `Auto-completed sequentially through ${orderedTasks[targetIdx].code}`,
          now
        );
      }
      lastSideEffects = processTaskCompletionSideEffects(event.id, teamId, tsk.id, req.staffAuth!.staffId);
    }

    const freshAfter = db.prepare('SELECT state FROM teams WHERE id = ?').get(teamId) as { state: TeamState };
    if (targetIdx >= 10 && targetIdx < 24 && freshAfter.state === 'CHECKPOINT_WAIT') {
      db.prepare(`UPDATE teams SET state = 'BINGO_OPEN', qualification_status = 'QUALIFIED', updated_at = ? WHERE id = ?`).run(
        now,
        teamId
      );
    }

    syncRulePointsForTeam(event.id, teamId, req.staffAuth!.staffId);
    recordActivity(
      event.id,
      teamId,
      'ADMIN_INTERVENTION',
      `${req.staffAuth!.displayName} completed ${tasksToComplete.length} Round 2 task(s) through ${orderedTasks[targetIdx].code}`
    );
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_TASKS_COMPLETE_UP_TO',
      targetTeamId: teamId,
      reason: reason?.trim() || `Solved Round 2 tasks T01 through ${orderedTasks[targetIdx].code}`,
      afterState: {
        targetTaskCode: orderedTasks[targetIdx].code,
        completedCountInBatch: tasksToComplete.length,
        sideEffects: lastSideEffects,
      },
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({
    ok: true,
    completedThrough: orderedTasks[targetIdx].code,
    tasksInBatch: tasksToComplete.length,
    state: getTeamSanitizedState(teamId),
  });
});

recoveryRouter.post('/:teamId/task-revoke', (req, res) => {
  const { taskId, reason } = req.body as { taskId?: string; reason?: string };
  if (!taskId || !reason?.trim()) {
    res.status(400).json({ error: 'taskId and reason are required' });
    return;
  }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;

  withTransaction(() => {
    const snapId = captureTeamSnapshot(event.id, teamId, `Before task completion revoke (${taskId})`, req.staffAuth!.staffId);
    db.prepare('UPDATE task_completions SET revoked = 1, notes = ? WHERE team_id = ? AND task_id = ?').run(reason, teamId, taskId);

    // Also revoke fragment tied to that task and remove from board placements if placed
    const frag = db.prepare('SELECT id FROM fragments WHERE event_id = ? AND assigned_task_id = ?').get(event.id, taskId) as { id: string } | undefined;
    if (frag) {
      db.prepare('DELETE FROM puzzle_placements WHERE team_id = ? AND fragment_id = ?').run(teamId, frag.id);
      db.prepare('DELETE FROM fragment_unlocks WHERE team_id = ? AND fragment_id = ?').run(teamId, frag.id);
    }

    // If team had unlocked REVEAL_ACTIVE from 25 tasks, step back to BINGO_OPEN cleanly
    const count = (db.prepare('SELECT COUNT(*) as c FROM task_completions WHERE team_id = ? AND revoked = 0').get(teamId) as { c: number }).c;
    if (count < 25) {
      db.prepare(`UPDATE teams SET state = 'BINGO_OPEN', updated_at = ? WHERE id = ? AND state = 'REVEAL_ACTIVE'`).run(
        new Date().toISOString(),
        teamId
      );
    }

    syncRulePointsForTeam(event.id, teamId, req.staffAuth!.staffId);
    recordActivity(event.id, teamId, 'ADMIN_INTERVENTION', `${req.staffAuth!.displayName} revoked task completion: ${reason}`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_TASK_REVOKE',
      targetTeamId: teamId,
      reason,
      afterState: { taskId },
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/volunteer-transfer', (req, res) => {
  const { taskId, targetTeamId, reason } = req.body as { taskId?: string; targetTeamId?: string; reason?: string };
  if (!taskId || !targetTeamId || !reason?.trim()) {
    res.status(400).json({ error: 'taskId, targetTeamId, and reason are required' });
    return;
  }
  const event = resolveRecoveryEvent(req);
  const sourceTeamId = req.params.teamId;
  const now = new Date().toISOString();

  withTransaction(() => {
    captureTeamSnapshot(event.id, sourceTeamId, 'Before wrong-team approval transfer (source)', req.staffAuth!.staffId);
    captureTeamSnapshot(event.id, targetTeamId, 'Before wrong-team approval transfer (target)', req.staffAuth!.staffId);

    db.prepare('UPDATE task_completions SET revoked = 1, notes = ? WHERE team_id = ? AND task_id = ?').run(`Transferred: ${reason}`, sourceTeamId, taskId);
    db.prepare(`
      INSERT INTO task_completions (id, team_id, task_id, completed_by_type, verifier_id, notes, revoked, completed_at)
      VALUES (?, ?, ?, 'ADMIN_OVERRIDE', ?, ?, 0, ?)
      ON CONFLICT(team_id, task_id) DO UPDATE SET revoked = 0, completed_by_type = 'ADMIN_OVERRIDE', verifier_id = excluded.verifier_id, notes = excluded.notes, completed_at = excluded.completed_at
    `).run(randomId('cmp_'), targetTeamId, taskId, req.staffAuth!.staffId, `Transferred from wrong team: ${reason}`, now);

    syncRulePointsForTeam(event.id, sourceTeamId, req.staffAuth!.staffId);
    processTaskCompletionSideEffects(event.id, targetTeamId, taskId, req.staffAuth!.staffId);

    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_VOLUNTEER_TRANSFER',
      targetTeamId,
      reason,
      beforeState: { sourceTeamId, taskId },
      afterState: { targetTeamId, taskId },
    });
  });

  notifyTeamAndBoards(event.id, sourceTeamId);
  notifyTeamAndBoards(event.id, targetTeamId);
  res.json({ ok: true });
});

// Level 3: Round, Qualification & Timer Recovery
recoveryRouter.post('/:teamId/round-transition', (req, res) => {
  const { targetState, qualificationStatus, reason } = req.body as {
    targetState?: TeamState;
    qualificationStatus?: 'PENDING' | 'QUALIFIED' | 'ELIMINATED';
    reason?: string;
  };
  if (!targetState || !reason?.trim()) {
    res.status(400).json({ error: 'targetState and reason are required' });
    return;
  }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;

  withTransaction(() => {
    const prev = db.prepare('SELECT state, qualification_status FROM teams WHERE id = ?').get(teamId) as {
      state: string;
      qualification_status: string;
    };
    const snapId = captureTeamSnapshot(event.id, teamId, `Before round transition to ${targetState}`, req.staffAuth!.staffId);
    const now = new Date().toISOString();

    let nextQualStatus = qualificationStatus || prev.qualification_status;
    if (targetState !== 'ELIMINATED' && !qualificationStatus && prev.qualification_status === 'ELIMINATED') {
      nextQualStatus = ['BINGO_OPEN', 'CHECKPOINT_2_WAIT', 'REVEAL_ACTIVE', 'FINISHED'].includes(targetState)
        ? 'QUALIFIED'
        : 'PENDING';
    }

    db.prepare('UPDATE teams SET state = ?, qualification_status = ?, updated_at = ? WHERE id = ?').run(
      targetState,
      nextQualStatus,
      now,
      teamId
    );

    if (targetState !== 'ELIMINATED') {
      if (prev.state === 'ELIMINATED') {
        syncTeamWarningsAndClearElimination(teamId, 0, { clearEliminationFields: true });
      } else {
        db.prepare('UPDATE teams SET elimination_reason = NULL, eliminated_at = NULL WHERE id = ?').run(teamId);
      }
    }

    if (targetState === 'UNLOCK_ACTIVE') {
      db.prepare('UPDATE teams SET unlock_completed_at = NULL WHERE id = ?').run(teamId);
    } else if (targetState === 'BINGO_SEQUENTIAL') {
      db.prepare('UPDATE teams SET unlock_completed_at = COALESCE(unlock_completed_at, ?) WHERE id = ?').run(now, teamId);
    }

    syncRulePointsForTeam(event.id, teamId, req.staffAuth!.staffId);
    recordActivity(
      event.id,
      teamId,
      'ADMIN_INTERVENTION',
      `${req.staffAuth!.displayName} changed team state ${prev.state} -> ${targetState} (${reason})`
    );
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_ROUND_TRANSITION',
      targetTeamId: teamId,
      reason,
      beforeState: prev,
      afterState: { state: targetState, qualificationStatus: nextQualStatus },
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/reset-warnings', (req, res) => {
  const { resetTo, reason } = req.body as { resetTo?: number; reason?: string };
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;
  const team = db
    .prepare(
      'SELECT id, name, state, tab_warning_count, elimination_reason, qualification_status, unlock_completed_at FROM teams WHERE id = ? AND event_id = ?'
    )
    .get(teamId, event.id) as
    | {
        id: string;
        name: string;
        state: TeamState;
        tab_warning_count: number;
        elimination_reason: string | null;
        qualification_status: string;
        unlock_completed_at: string | null;
      }
    | undefined;
  if (!team) {
    res.status(404).json({ error: 'Team not found' });
    return;
  }

  const nextWarnings = Math.max(0, Math.min(2, Number.isFinite(resetTo) ? Math.floor(Number(resetTo)) : 0));
  const now = new Date().toISOString();
  let nextState: TeamState = team.state;
  let nextQualStatus = team.qualification_status;

  if (team.state === 'ELIMINATED') {
    if (event.status === 'READY' || event.status === 'DRAFT') {
      nextState = 'REGISTERED';
    } else if (team.qualification_status === 'QUALIFIED') {
      nextState = 'BINGO_OPEN';
    } else if (team.unlock_completed_at) {
      nextState = 'BINGO_SEQUENTIAL';
    } else {
      nextState = 'UNLOCK_ACTIVE';
    }
    if (nextQualStatus === 'ELIMINATED') {
      nextQualStatus = 'PENDING';
    }
  }

  withTransaction(() => {
    const snapId = captureTeamSnapshot(event.id, teamId, `Before warning reset to ${nextWarnings}/3`, req.staffAuth!.staffId);
    syncTeamWarningsAndClearElimination(teamId, nextWarnings, { clearEliminationFields: true });
    db.prepare('UPDATE teams SET state = ?, qualification_status = ?, updated_at = ? WHERE id = ?').run(
      nextState,
      nextQualStatus,
      now,
      teamId
    );
    syncRulePointsForTeam(event.id, teamId, req.staffAuth!.staffId);

    const auditReason = reason?.trim() || `Reset tab-switch warnings from ${team.tab_warning_count}/3 to ${nextWarnings}/3`;
    recordActivity(
      event.id,
      teamId,
      'ADMIN_INTERVENTION',
      `${req.staffAuth!.displayName} reset ${team.name} warnings to ${nextWarnings}/3 (${nextState})`
    );
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_WARNINGS_RESET',
      targetTeamId: teamId,
      reason: auditReason,
      beforeState: {
        state: team.state,
        tabWarningCount: team.tab_warning_count,
        eliminationReason: team.elimination_reason,
      },
      afterState: {
        state: nextState,
        tabWarningCount: nextWarnings,
        eliminationReason: null,
        qualificationStatus: nextQualStatus,
      },
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true, state: nextState, tabWarningCount: nextWarnings });
});

recoveryRouter.post('/:teamId/reinstate-tab-elimination', (req, res) => {
  const { targetState, resetWarningsTo, reason } = req.body as {
    targetState?: TeamState;
    resetWarningsTo?: number;
    reason?: string;
  };
  if (!reason?.trim()) {
    res.status(400).json({ error: 'An explicit audit reason is required to reinstate an eliminated team.' });
    return;
  }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;
  const team = db
    .prepare('SELECT id, name, state, tab_warning_count, elimination_reason, qualification_status, unlock_completed_at FROM teams WHERE id = ? AND event_id = ?')
    .get(teamId, event.id) as
    | {
        id: string;
        name: string;
        state: TeamState;
        tab_warning_count: number;
        elimination_reason: string | null;
        qualification_status: string;
        unlock_completed_at: string | null;
      }
    | undefined;
  if (!team) {
    res.status(404).json({ error: 'Team not found' });
    return;
  }

  let inferredState: TeamState = 'UNLOCK_ACTIVE';
  if (targetState) {
    inferredState = targetState;
  } else if (event.status === 'READY' || event.status === 'DRAFT') {
    inferredState = 'REGISTERED';
  } else if (team.qualification_status === 'QUALIFIED') {
    inferredState = 'BINGO_OPEN';
  } else if (team.unlock_completed_at) {
    inferredState = 'BINGO_SEQUENTIAL';
  }

  const nextWarningCount = Math.max(0, Math.min(2, Number.isFinite(resetWarningsTo) ? Math.floor(Number(resetWarningsTo)) : 2));
  const nextQualStatus =
    team.qualification_status === 'ELIMINATED'
      ? ['BINGO_OPEN', 'CHECKPOINT_2_WAIT', 'REVEAL_ACTIVE', 'FINISHED'].includes(inferredState)
        ? 'QUALIFIED'
        : 'PENDING'
      : team.qualification_status;
  const now = new Date().toISOString();

  withTransaction(() => {
    const snapId = captureTeamSnapshot(event.id, teamId, 'Before tab-switch elimination reinstatement', req.staffAuth!.staffId);
    syncTeamWarningsAndClearElimination(teamId, nextWarningCount, { clearEliminationFields: true });
    db.prepare('UPDATE teams SET state = ?, qualification_status = ?, updated_at = ? WHERE id = ?').run(
      inferredState,
      nextQualStatus,
      now,
      teamId
    );

    syncRulePointsForTeam(event.id, teamId, req.staffAuth!.staffId);
    recordActivity(
      event.id,
      teamId,
      'ADMIN_INTERVENTION',
      `${req.staffAuth!.displayName} reinstated ${team.name} (${inferredState}, warnings reset to ${nextWarningCount}/3): ${reason.trim()}`
    );
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_TAB_REINSTATEMENT',
      targetTeamId: teamId,
      reason: reason.trim(),
      beforeState: {
        state: team.state,
        tabWarningCount: team.tab_warning_count,
        eliminationReason: team.elimination_reason,
      },
      afterState: {
        state: inferredState,
        tabWarningCount: nextWarningCount,
        eliminationReason: null,
      },
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true, state: inferredState, tabWarningCount: nextWarningCount });
});

recoveryRouter.post('/:teamId/round-restart', (req, res) => {
  const { round, reason } = req.body as { round?: 1 | 2 | 3; reason?: string };
  if (!round || !reason?.trim()) {
    res.status(400).json({ error: 'round (1, 2, or 3) and reason are required' });
    return;
  }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;
  const now = new Date().toISOString();

  withTransaction(() => {
    const snapId = captureTeamSnapshot(event.id, teamId, `Before Round ${round} restart`, req.staffAuth!.staffId);
    if (round === 1) {
      db.prepare('DELETE FROM unlock_attempts WHERE team_id = ?').run(teamId);
      db.prepare("DELETE FROM question_retry_events WHERE team_id = ? AND source_type = 'ROUND1_UNLOCK'").run(teamId);
      db.prepare("DELETE FROM point_ledger WHERE team_id = ? AND reason_type = 'PENALTY_QUESTION_RETRY' AND activity_ref LIKE 'Round 1%'").run(teamId);
      syncTeamWarningsAndClearElimination(teamId, 0, { clearEliminationFields: true });
      const nextState: TeamState = event.status === 'RUNNING' || event.status === 'PAUSED' ? 'UNLOCK_ACTIVE' : 'REGISTERED';
      db.prepare(`
        UPDATE teams
        SET state = ?,
            unlock_completed_at = NULL,
            checkpoint_reached_at = NULL,
            checkpoint_tx_seq = NULL,
            checkpoint_rank = NULL,
            qualification_status = 'PENDING',
            checkpoint2_reached_at = NULL,
            checkpoint2_rank = NULL,
            checkpoint2_status = 'PENDING',
            finished_at = NULL,
            updated_at = ?
        WHERE id = ?
      `).run(nextState, now, teamId);
      if (event.winner_team_id === teamId) {
        db.prepare('UPDATE events SET winner_team_id = NULL, won_at = NULL, winner_confirmed_by_host = 0, updated_at = ? WHERE id = ?').run(
          now,
          event.id
        );
      }
    } else if (round === 2) {
      db.prepare('DELETE FROM task_attempts WHERE team_id = ?').run(teamId);
      db.prepare('DELETE FROM task_completions WHERE team_id = ?').run(teamId);
      db.prepare('DELETE FROM fragment_unlocks WHERE team_id = ?').run(teamId);
      db.prepare('DELETE FROM puzzle_placements WHERE team_id = ?').run(teamId);
      db.prepare('DELETE FROM qr_verification_tokens WHERE team_id = ?').run(teamId);
      db.prepare("DELETE FROM question_retry_events WHERE team_id = ? AND source_type = 'ROUND2_TASK'").run(teamId);
      db.prepare("DELETE FROM point_ledger WHERE team_id = ? AND reason_type = 'PENALTY_QUESTION_RETRY' AND activity_ref LIKE 'Task %'").run(teamId);
      syncTeamWarningsAndClearElimination(teamId, 0, { clearEliminationFields: true });
      db.prepare(`
        UPDATE teams
        SET state = 'BINGO_SEQUENTIAL',
            unlock_completed_at = COALESCE(unlock_completed_at, ?),
            checkpoint_reached_at = NULL, checkpoint_tx_seq = NULL,
            checkpoint_rank = NULL, qualification_status = 'PENDING',
            checkpoint2_reached_at = NULL, checkpoint2_rank = NULL, checkpoint2_status = 'PENDING',
            finished_at = NULL,
            updated_at = ?
        WHERE id = ?
      `).run(now, now, teamId);
      if (event.winner_team_id === teamId) {
        db.prepare('UPDATE events SET winner_team_id = NULL, won_at = NULL, winner_confirmed_by_host = 0, updated_at = ? WHERE id = ?').run(
          now,
          event.id
        );
      }
    } else if (round === 3) {
      db.prepare('DELETE FROM puzzle_placements WHERE team_id = ?').run(teamId);
      syncTeamWarningsAndClearElimination(teamId, 0, { clearEliminationFields: true });
      const allFrags = db.prepare('SELECT id FROM fragments WHERE event_id = ?').all(event.id) as Array<{ id: string }>;
      for (const f of allFrags) {
        db.prepare('INSERT OR IGNORE INTO fragment_unlocks (id, team_id, fragment_id, unlocked_at) VALUES (?, ?, ?, ?)').run(
          randomId('ful_'),
          teamId,
          f.id,
          now
        );
      }
      db.prepare(`
        UPDATE teams
        SET state = 'REVEAL_ACTIVE',
            qualification_status = CASE WHEN qualification_status = 'ELIMINATED' THEN 'QUALIFIED' ELSE qualification_status END,
            finished_at = NULL,
            updated_at = ?
        WHERE id = ?
      `).run(now, teamId);
      if (event.winner_team_id === teamId) {
        db.prepare('UPDATE events SET winner_team_id = NULL, won_at = NULL, winner_confirmed_by_host = 0, updated_at = ? WHERE id = ?').run(
          now,
          event.id
        );
      }
    }
    syncRulePointsForTeam(event.id, teamId, req.staffAuth!.staffId);
    recordActivity(event.id, teamId, 'ADMIN_INTERVENTION', `${req.staffAuth!.displayName} restarted Round ${round} for team (${reason})`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: `RECOVERY_RESTART_ROUND_${round}`,
      targetTeamId: teamId,
      reason,
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/reinstate', (req, res) => {
  const { reason } = req.body as { reason?: string };
  if (!reason?.trim()) { res.status(400).json({ error: 'Reason required' }); return; }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;

  withTransaction(() => {
    const teamRow = db
      .prepare('SELECT id, unlock_completed_at FROM teams WHERE id = ?')
      .get(teamId) as { id: string; unlock_completed_at: string | null };
    const snapId = captureTeamSnapshot(event.id, teamId, 'Before reinstatement from ELIMINATED', req.staffAuth!.staffId);
    const techDone = (
      db.prepare("SELECT COUNT(*) as c FROM task_completions tc JOIN tasks t ON t.id = tc.task_id WHERE tc.team_id = ? AND tc.revoked = 0 AND t.category = 'TECHNICAL'").get(teamId) as { c: number }
    ).c;

    let nextState: TeamState = 'UNLOCK_ACTIVE';
    if (event.status === 'READY' || event.status === 'DRAFT') {
      nextState = 'REGISTERED';
    } else if (techDone >= 10 && event.checkpoint_status === 'FINALIZED') {
      nextState = 'BINGO_OPEN';
    } else if (teamRow.unlock_completed_at || techDone > 0) {
      nextState = 'BINGO_SEQUENTIAL';
    }

    syncTeamWarningsAndClearElimination(teamId, 0, { clearEliminationFields: true });
    db.prepare(`UPDATE teams SET state = ?, qualification_status = ?, updated_at = ? WHERE id = ?`).run(
      nextState,
      nextState === 'BINGO_OPEN' ? 'QUALIFIED' : 'PENDING',
      new Date().toISOString(),
      teamId
    );
    syncRulePointsForTeam(event.id, teamId, req.staffAuth!.staffId);
    recordActivity(event.id, teamId, 'TEAM_REINSTATED', `${req.staffAuth!.displayName} reinstated team into ${nextState} (${reason})`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_REINSTATE_TEAM',
      targetTeamId: teamId,
      reason,
      afterState: { state: nextState, qualificationStatus: nextState === 'BINGO_OPEN' ? 'QUALIFIED' : 'PENDING', tabWarningCount: 0 },
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/time-extend', (req, res) => {
  const { additionalMinutes, checkpointReachedAt, reason } = req.body as {
    additionalMinutes?: number;
    checkpointReachedAt?: string;
    reason?: string;
  };
  if (!reason?.trim()) { res.status(400).json({ error: 'Reason required' }); return; }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;

  withTransaction(() => {
    const prev = db.prepare('SELECT time_extension_ms, checkpoint_reached_at FROM teams WHERE id = ?').get(teamId) as {
      time_extension_ms: number;
      checkpoint_reached_at: string | null;
    };
    const deltaMs = typeof additionalMinutes === 'number' ? Math.round(additionalMinutes * 60_000) : 0;
    const newExt = prev.time_extension_ms + deltaMs;
    const newCp = checkpointReachedAt !== undefined ? checkpointReachedAt : prev.checkpoint_reached_at;
    db.prepare('UPDATE teams SET time_extension_ms = ?, checkpoint_reached_at = ?, updated_at = ? WHERE id = ?').run(
      newExt,
      newCp,
      new Date().toISOString(),
      teamId
    );
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_TIME_ADJUSTMENT',
      targetTeamId: teamId,
      reason,
      beforeState: prev,
      afterState: { timeExtensionMs: newExt, checkpointReachedAt: newCp },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

// Level 4: Puzzle & Snapshot Recovery
recoveryRouter.post('/:teamId/puzzle-clear', (req, res) => {
  const { reason } = req.body as { reason?: string };
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;

  withTransaction(() => {
    const snapId = captureTeamSnapshot(event.id, teamId, 'Before puzzle board clear', req.staffAuth!.staffId);
    db.prepare('DELETE FROM puzzle_placements WHERE team_id = ?').run(teamId);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_PUZZLE_CLEAR',
      targetTeamId: teamId,
      reason: reason || 'Cleared team puzzle board',
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/fragments-repair', (req, res) => {
  const { reason } = req.body as { reason?: string };
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;
  const now = new Date().toISOString();

  withTransaction(() => {
    const snapId = captureTeamSnapshot(event.id, teamId, 'Before fragment inventory repair', req.staffAuth!.staffId);
    repairTeamFragmentsFromCompletions(event.id, teamId, now);

    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_FRAGMENTS_REPAIR',
      targetTeamId: teamId,
      reason: reason || 'Reconciled team fragments from verified completions',
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/snapshot-create', (req, res) => {
  const { label } = req.body as { label?: string };
  const event = resolveRecoveryEvent(req);
  const id = captureTeamSnapshot(event.id, req.params.teamId, label || 'Manual Admin Checkpoint Snapshot', req.staffAuth!.staffId);
  res.status(201).json({ snapshotId: id });
});

recoveryRouter.post('/:teamId/snapshot-restore', (req, res) => {
  const { snapshotId, reason } = req.body as { snapshotId?: string; reason?: string };
  if (!snapshotId) { res.status(400).json({ error: 'snapshotId required' }); return; }
  const event = resolveRecoveryEvent(req);
  const teamId = req.params.teamId;
  const row = db
    .prepare('SELECT * FROM recovery_snapshots WHERE id = ? AND team_id = ?')
    .get(snapshotId, teamId) as { snapshot_json: string; label: string } | undefined;
  if (!row) { res.status(404).json({ error: 'Snapshot not found' }); return; }

  withTransaction(() => {
    const preRestoreSnap = captureTeamSnapshot(event.id, teamId, 'Auto-backup before snapshot restore', req.staffAuth!.staffId);
    const parsed = JSON.parse(row.snapshot_json);
    restoreTeamFromSnapshotData(teamId, parsed);
    syncRulePointsForTeam(event.id, teamId, req.staffAuth!.staffId);

    recordActivity(event.id, teamId, 'ADMIN_INTERVENTION', `${req.staffAuth!.displayName} restored team snapshot "${row.label}"`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_SNAPSHOT_RESTORE',
      targetTeamId: teamId,
      reason: reason || `Restored snapshot: ${row.label}`,
      rollbackData: { snapshotId: preRestoreSnap },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

// Level 5: Full Single-Team Reset (always saves snapshot first)
recoveryRouter.post('/:teamId/full-reset', (req, res) => {
  const { reason, confirmTeamCode } = req.body as { reason?: string; confirmTeamCode?: string };
  const teamId = req.params.teamId;
  const event = resolveRecoveryEvent(req);
  const team = db.prepare('SELECT id, team_code, name FROM teams WHERE id = ?').get(teamId) as { id: string; team_code: string; name: string } | undefined;
  if (!team) { res.status(404).json({ error: 'Team not found' }); return; }
  if (!reason?.trim() || confirmTeamCode?.toUpperCase() !== team.team_code.toUpperCase()) {
    res.status(400).json({ error: 'Reason and matching team code confirmation are required.' });
    return;
  }

  const now = new Date().toISOString();
  withTransaction(() => {
    const snapId = captureTeamSnapshot(event.id, teamId, 'Auto-backup before Level 5 full team reset', req.staffAuth!.staffId);
    db.prepare('DELETE FROM puzzle_placements WHERE team_id = ?').run(teamId);
    db.prepare('DELETE FROM fragment_unlocks WHERE team_id = ?').run(teamId);
    db.prepare('DELETE FROM task_completions WHERE team_id = ?').run(teamId);
    db.prepare('DELETE FROM task_attempts WHERE team_id = ?').run(teamId);
    db.prepare('DELETE FROM unlock_attempts WHERE team_id = ?').run(teamId);
    db.prepare('DELETE FROM team_task_overrides WHERE team_id = ?').run(teamId);
    db.prepare('DELETE FROM feedback_responses WHERE team_id = ?').run(teamId);
    db.prepare('DELETE FROM qr_verification_tokens WHERE team_id = ?').run(teamId);
    db.prepare('DELETE FROM question_retry_events WHERE team_id = ?').run(teamId);
    db.prepare("DELETE FROM point_ledger WHERE team_id = ? AND reason_type IN ('PENALTY_TAB_SWITCH', 'PENALTY_QUESTION_RETRY')").run(teamId);
    syncTeamWarningsAndClearElimination(teamId, 0, { clearEliminationFields: true });

    if (event.winner_team_id === teamId) {
      db.prepare('UPDATE events SET winner_team_id = NULL, won_at = NULL, winner_confirmed_by_host = 0, updated_at = ? WHERE id = ?').run(
        now,
        event.id
      );
    }

    const nextState: TeamState = event.status === 'RUNNING' ? 'UNLOCK_ACTIVE' : 'REGISTERED';
    db.prepare(`
      UPDATE teams
      SET state = ?, round1_ready = 0, round1_ready_at = NULL, unlock_started_at = ?, unlock_completed_at = NULL,
          checkpoint_reached_at = NULL, checkpoint_tx_seq = NULL, checkpoint_rank = NULL,
          qualification_status = 'PENDING', checkpoint2_reached_at = NULL, checkpoint2_rank = NULL,
          checkpoint2_status = 'PENDING', tab_warning_count = 0, elimination_reason = NULL, eliminated_at = NULL,
          finished_at = NULL, time_extension_ms = 0, updated_at = ?
      WHERE id = ?
    `).run(nextState, event.status === 'RUNNING' ? now : null, now, teamId);

    syncRulePointsForTeam(event.id, teamId, req.staffAuth!.staffId);
    recordActivity(event.id, teamId, 'ADMIN_INTERVENTION', `${req.staffAuth!.displayName} performed single-team reset on ${team.name}`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_LEVEL5_TEAM_RESET',
      targetTeamId: teamId,
      reason,
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

// Safe Audit Rollback using linked snapshot
recoveryRouter.post('/audit/:auditId/rollback', (req, res) => {
  const event = resolveRecoveryEvent(req);
  const auditRow = db
    .prepare('SELECT * FROM audit_logs WHERE id = ? AND event_id = ?')
    .get(req.params.auditId, event.id) as { id: string; target_team_id: string | null; rollback_data: string | null; rolled_back_at: string | null; action: string } | undefined;

  if (!auditRow) { res.status(404).json({ error: 'Audit record not found' }); return; }
  if (auditRow.rolled_back_at) { res.status(409).json({ error: 'This intervention has already been rolled back.' }); return; }
  if (!auditRow.rollback_data || !auditRow.target_team_id) {
    res.status(400).json({ error: 'No automatic rollback snapshot exists for this action.' });
    return;
  }

  const rollbackMeta = JSON.parse(auditRow.rollback_data) as { snapshotId?: string };
  if (!rollbackMeta.snapshotId) {
    res.status(400).json({ error: 'Rollback snapshot ID missing.' });
    return;
  }

  const snapRow = db
    .prepare('SELECT * FROM recovery_snapshots WHERE id = ?')
    .get(rollbackMeta.snapshotId) as { snapshot_json: string } | undefined;
  if (!snapRow) { res.status(404).json({ error: 'Snapshot data not found' }); return; }

  const teamId = auditRow.target_team_id;
  const now = new Date().toISOString();

  withTransaction(() => {
    restoreTeamFromSnapshotData(teamId, JSON.parse(snapRow.snapshot_json));
    syncRulePointsForTeam(event.id, teamId, req.staffAuth!.staffId);
    db.prepare('UPDATE audit_logs SET rolled_back_at = ? WHERE id = ?').run(now, auditRow.id);

    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_AUDIT_ROLLBACK',
      targetTeamId: teamId,
      reason: `Rolled back ${auditRow.action} (${auditRow.id})`,
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});
