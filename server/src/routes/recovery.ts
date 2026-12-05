import { Router } from 'express';
import { db, withTransaction } from '../db.js';
import { randomId, requireStaffAuth } from '../security.js';
import {
  getPrimaryEvent,
  getPublicLeaderboard,
  getTeamSanitizedState,
  processTaskCompletionSideEffects,
  recordActivity,
  recordAudit,
  syncRulePointsForTeam,
  type TeamState,
} from '../engine.js';
import { realtime } from '../realtime.js';

export const recoveryRouter = Router();
recoveryRouter.use(requireStaffAuth(['EVENT_ADMIN', 'SUPER_ADMIN']));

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
        qualification_status = ?, finished_at = ?, time_extension_ms = ?, updated_at = ?
    WHERE id = ?
  `).run(
    t.state as string,
    (t.unlock_started_at as string) || null,
    (t.unlock_completed_at as string) || null,
    (t.checkpoint_reached_at as string) || null,
    (t.checkpoint_tx_seq as number) || null,
    (t.checkpoint_rank as number) || null,
    t.qualification_status as string,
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
  realtime.broadcastAll('leaderboard:update', getPublicLeaderboard(eventId));
  realtime.broadcastAdmin('admin:activity', { teamId });
}

// Level 1: Session & Connection Recovery
recoveryRouter.post('/:teamId/session-revoke', (req, res) => {
  const { sessionId, revokeAll, reason } = req.body as { sessionId?: string; revokeAll?: boolean; reason?: string };
  const teamId = req.params.teamId;
  const event = getPrimaryEvent();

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
  const event = getPrimaryEvent();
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
  const event = getPrimaryEvent();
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
  const event = getPrimaryEvent();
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
  const event = getPrimaryEvent();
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
  const event = getPrimaryEvent();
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

recoveryRouter.post('/:teamId/task-revoke', (req, res) => {
  const { taskId, reason } = req.body as { taskId?: string; reason?: string };
  if (!taskId || !reason?.trim()) {
    res.status(400).json({ error: 'taskId and reason are required' });
    return;
  }
  const event = getPrimaryEvent();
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
  const event = getPrimaryEvent();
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
  const event = getPrimaryEvent();
  const teamId = req.params.teamId;

  withTransaction(() => {
    const prev = db.prepare('SELECT state, qualification_status FROM teams WHERE id = ?').get(teamId) as { state: string; qualification_status: string };
    const snapId = captureTeamSnapshot(event.id, teamId, `Before round transition to ${targetState}`, req.staffAuth!.staffId);
    const now = new Date().toISOString();

    db.prepare('UPDATE teams SET state = ?, qualification_status = COALESCE(?, qualification_status), updated_at = ? WHERE id = ?').run(
      targetState,
      qualificationStatus || null,
      now,
      teamId
    );

    if (targetState === 'UNLOCK_ACTIVE') {
      db.prepare('UPDATE teams SET unlock_completed_at = NULL WHERE id = ?').run(teamId);
    } else if (targetState === 'BINGO_SEQUENTIAL') {
      db.prepare('UPDATE teams SET unlock_completed_at = COALESCE(unlock_completed_at, ?) WHERE id = ?').run(now, teamId);
    }

    recordActivity(event.id, teamId, 'ADMIN_INTERVENTION', `${req.staffAuth!.displayName} changed team state ${prev.state} -> ${targetState} (${reason})`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_ROUND_TRANSITION',
      targetTeamId: teamId,
      reason,
      beforeState: prev,
      afterState: { state: targetState, qualificationStatus },
      rollbackData: { snapshotId: snapId },
    });
  });

  notifyTeamAndBoards(event.id, teamId);
  res.json({ ok: true });
});

recoveryRouter.post('/:teamId/round-restart', (req, res) => {
  const { round, reason } = req.body as { round?: 1 | 2 | 3; reason?: string };
  if (!round || !reason?.trim()) {
    res.status(400).json({ error: 'round (1, 2, or 3) and reason are required' });
    return;
  }
  const event = getPrimaryEvent();
  const teamId = req.params.teamId;
  const now = new Date().toISOString();

  withTransaction(() => {
    const snapId = captureTeamSnapshot(event.id, teamId, `Before Round ${round} restart`, req.staffAuth!.staffId);
    if (round === 1) {
      db.prepare('DELETE FROM unlock_attempts WHERE team_id = ?').run(teamId);
      db.prepare(`UPDATE teams SET state = 'UNLOCK_ACTIVE', unlock_completed_at = NULL, updated_at = ? WHERE id = ?`).run(now, teamId);
    } else if (round === 2) {
      db.prepare('DELETE FROM task_attempts WHERE team_id = ?').run(teamId);
      db.prepare('DELETE FROM task_completions WHERE team_id = ?').run(teamId);
      db.prepare('DELETE FROM fragment_unlocks WHERE team_id = ?').run(teamId);
      db.prepare('DELETE FROM puzzle_placements WHERE team_id = ?').run(teamId);
      db.prepare(`
        UPDATE teams
        SET state = 'BINGO_SEQUENTIAL', checkpoint_reached_at = NULL, checkpoint_tx_seq = NULL,
            checkpoint_rank = NULL, qualification_status = 'PENDING', updated_at = ?
        WHERE id = ?
      `).run(now, teamId);
    } else if (round === 3) {
      db.prepare('DELETE FROM puzzle_placements WHERE team_id = ?').run(teamId);
      db.prepare(`UPDATE teams SET state = 'REVEAL_ACTIVE', finished_at = NULL, updated_at = ? WHERE id = ?`).run(now, teamId);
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
  const event = getPrimaryEvent();
  const teamId = req.params.teamId;

  withTransaction(() => {
    const snapId = captureTeamSnapshot(event.id, teamId, 'Before reinstatement from ELIMINATED', req.staffAuth!.staffId);
    const techDone = (
      db.prepare("SELECT COUNT(*) as c FROM task_completions tc JOIN tasks t ON t.id = tc.task_id WHERE tc.team_id = ? AND tc.revoked = 0 AND t.category = 'TECHNICAL'").get(teamId) as { c: number }
    ).c;
    const nextState: TeamState = techDone >= 10 && event.checkpoint_status === 'FINALIZED' ? 'BINGO_OPEN' : 'BINGO_SEQUENTIAL';
    db.prepare(`UPDATE teams SET state = ?, qualification_status = 'QUALIFIED', updated_at = ? WHERE id = ?`).run(
      nextState,
      new Date().toISOString(),
      teamId
    );
    recordActivity(event.id, teamId, 'TEAM_REINSTATED', `${req.staffAuth!.displayName} reinstated team into ${nextState} (${reason})`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'RECOVERY_REINSTATE_TEAM',
      targetTeamId: teamId,
      reason,
      afterState: { state: nextState, qualificationStatus: 'QUALIFIED' },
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
  const event = getPrimaryEvent();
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
  const event = getPrimaryEvent();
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
  const event = getPrimaryEvent();
  const teamId = req.params.teamId;
  const now = new Date().toISOString();

  withTransaction(() => {
    const snapId = captureTeamSnapshot(event.id, teamId, 'Before fragment inventory repair', req.staffAuth!.staffId);
    const completedRows = db
      .prepare('SELECT task_id FROM task_completions WHERE team_id = ? AND revoked = 0')
      .all(teamId) as Array<{ task_id: string }>;
    const completedTaskIds = new Set(completedRows.map((r) => r.task_id));
    const all25Done = completedTaskIds.size >= 25;

    const frags = db.prepare('SELECT id, assigned_task_id, is_final_sealed FROM fragments WHERE event_id = ?').all(event.id) as Array<{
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
  const event = getPrimaryEvent();
  const id = captureTeamSnapshot(event.id, req.params.teamId, label || 'Manual Admin Checkpoint Snapshot', req.staffAuth!.staffId);
  res.status(201).json({ snapshotId: id });
});

recoveryRouter.post('/:teamId/snapshot-restore', (req, res) => {
  const { snapshotId, reason } = req.body as { snapshotId?: string; reason?: string };
  if (!snapshotId) { res.status(400).json({ error: 'snapshotId required' }); return; }
  const event = getPrimaryEvent();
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
  const event = getPrimaryEvent();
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

    const nextState: TeamState = event.status === 'RUNNING' ? 'UNLOCK_ACTIVE' : 'REGISTERED';
    db.prepare(`
      UPDATE teams
      SET state = ?, unlock_started_at = ?, unlock_completed_at = NULL,
          checkpoint_reached_at = NULL, checkpoint_tx_seq = NULL, checkpoint_rank = NULL,
          qualification_status = 'PENDING', finished_at = NULL, time_extension_ms = 0, updated_at = ?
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
  const event = getPrimaryEvent();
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
