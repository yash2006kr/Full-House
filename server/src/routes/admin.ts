import path from 'node:path';
import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { db, withTransaction } from '../db.js';
import { config } from '../config.js';
import {
  generatePin,
  generateTeamCode,
  hashSecret,
  randomId,
  requireStaffAuth,
} from '../security.js';
import {
  addLedgerEntry,
  checkSetupReadiness,
  computeCheckpointRankings,
  computeRemainingMs,
  getEventSettings,
  getPrimaryEvent,
  getPublicLeaderboard,
  getTeamPoints,
  getTeamSanitizedState,
  recalculateAllTeamScores,
  recordActivity,
  recordAudit,
  type TeamState,
} from '../engine.js';
import { generateDefaultPosterBuffer, splitPosterIntoFragments } from '../poster.js';
import { realtime } from '../realtime.js';

export const adminRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

adminRouter.use(requireStaffAuth(['EVENT_ADMIN', 'SUPER_ADMIN']));

function broadcastEveryTeamAndLeaderboard(eventId: string): void {
  const lb = getPublicLeaderboard(eventId);
  realtime.broadcastAll('leaderboard:update', lb);
  realtime.broadcastAdmin('admin:activity', { eventId });
  const teams = db.prepare('SELECT id FROM teams WHERE event_id = ?').all(eventId) as Array<{ id: string }>;
  for (const t of teams) {
    realtime.sendToTeam(t.id, 'team:state', getTeamSanitizedState(t.id));
  }
}

// A. Overview Dashboard
adminRouter.get('/overview', (_req, res) => {
  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);
  const readiness = checkSetupReadiness(event.id);
  const leaderboard = getPublicLeaderboard(event.id);

  const nowMs = Date.now();
  const teams = db.prepare('SELECT * FROM teams WHERE event_id = ?').all(event.id) as Array<{
    id: string;
    team_code: string;
    name: string;
    state: TeamState;
    last_heartbeat_at: string | null;
    qualification_status: string;
  }>;

  const onlineCutoffMs = 45_000;
  let disconnectedCount = 0;
  const connectivity = teams.map((t) => {
    const lastMs = t.last_heartbeat_at ? new Date(t.last_heartbeat_at).getTime() : 0;
    const online = lastMs > 0 && nowMs - lastMs <= onlineCutoffMs;
    if (!online && !['REGISTERED', 'ELIMINATED', 'EXPIRED', 'FINISHED'].includes(t.state)) {
      disconnectedCount++;
    }
    return {
      teamId: t.id,
      teamCode: t.team_code,
      name: t.name,
      state: t.state,
      online,
      lastHeartbeatAt: t.last_heartbeat_at,
    };
  });

  const totalCompletedTasks = (
    db
      .prepare('SELECT COUNT(*) as c FROM task_completions tc JOIN teams t ON t.id = tc.team_id WHERE t.event_id = ? AND tc.revoked = 0')
      .get(event.id) as { c: number }
  ).c;

  // Pending physical approvals = teams in BINGO_OPEN with uncompleted physical tasks
  const activeOpenTeams = teams.filter((t) => t.state === 'BINGO_OPEN').length;
  const completedFunTotal = (
    db
      .prepare("SELECT COUNT(*) as c FROM task_completions tc JOIN tasks tsk ON tsk.id = tc.task_id WHERE tsk.event_id = ? AND tsk.category = 'FUN' AND tc.revoked = 0")
      .get(event.id) as { c: number }
  ).c;
  const pendingVolunteerApprovals = Math.max(0, activeOpenTeams * 12 - completedFunTotal);

  const stateCounts: Record<string, number> = {};
  for (const t of teams) {
    stateCounts[t.state] = (stateCounts[t.state] || 0) + 1;
  }

  const recentActivity = db
    .prepare(`
      SELECT ta.*, t.name as teamName, t.team_code as teamCode
      FROM team_activity ta
      LEFT JOIN teams t ON t.id = ta.team_id
      WHERE ta.event_id = ?
      ORDER BY ta.created_at DESC
      LIMIT 40
    `)
    .all(event.id);

  const checkpointRemainingMs = event.checkpoint_deadline_at
    ? Math.max(0, new Date(event.checkpoint_deadline_at).getTime() - nowMs)
    : null;

  res.json({
    serverTime: new Date().toISOString(),
    event: {
      ...event,
      remainingMs: computeRemainingMs(event, settings),
      checkpointRemainingMs,
      configFrozen: event.config_frozen === 1,
    },
    settings,
    readiness,
    kpis: {
      totalRegisteredTeams: teams.length,
      activeTeams: teams.filter((t) => ['UNLOCK_ACTIVE', 'BINGO_SEQUENTIAL', 'BINGO_OPEN', 'REVEAL_ACTIVE'].includes(t.state)).length,
      waitingTeams: stateCounts['CHECKPOINT_WAIT'] || 0,
      qualifiedTeams: teams.filter((t) => t.qualification_status === 'QUALIFIED').length,
      eliminatedTeams: stateCounts['ELIMINATED'] || 0,
      disconnectedTeams: disconnectedCount,
      totalCompletedTasks,
      pendingVolunteerApprovals,
      currentLeader: leaderboard.teams[0]?.teamName || null,
      winner: leaderboard.winner,
    },
    stateDistribution: stateCounts,
    connectivity,
    leaderboard: leaderboard.teams,
    recentActivity,
  });
});

// C. Live Event Controls
adminRouter.post('/event/start', (req, res) => {
  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);
  const { forceOverride } = req.body as { forceOverride?: boolean };

  if (event.status === 'RUNNING') {
    res.status(409).json({ error: 'Event is already running.' });
    return;
  }
  const readiness = checkSetupReadiness(event.id);
  if (!readiness.ready && !forceOverride) {
    res.status(409).json({
      error: 'Event setup validation failed. Resolve checklist items before launching.',
      code: 'READINESS_FAILED',
      readiness,
    });
    return;
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const cpDeadlineIso = new Date(now.getTime() + settings.timers.checkpointDeadlineMinutes * 60_000).toISOString();

  withTransaction(() => {
    db.prepare(`
      UPDATE events
      SET status = 'RUNNING',
          started_at = COALESCE(started_at, ?),
          checkpoint_deadline_at = COALESCE(checkpoint_deadline_at, ?),
          config_frozen = 1,
          updated_at = ?
      WHERE id = ?
    `).run(nowIso, cpDeadlineIso, nowIso, event.id);

    db.prepare(`
      UPDATE teams
      SET state = 'UNLOCK_ACTIVE', unlock_started_at = COALESCE(unlock_started_at, ?), updated_at = ?
      WHERE event_id = ? AND state = 'REGISTERED'
    `).run(nowIso, nowIso, event.id);

    recordActivity(event.id, null, 'EVENT_STARTED', `Competition started by ${req.staffAuth!.displayName}`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'EVENT_START',
      reason: forceOverride ? 'Started with readiness override' : 'Normal event launch',
      afterState: { startedAt: nowIso, checkpointDeadlineAt: cpDeadlineIso },
    });
  });

  broadcastEveryTeamAndLeaderboard(event.id);
  res.json({ ok: true, startedAt: nowIso });
});

adminRouter.post('/event/pause', (req, res) => {
  const event = getPrimaryEvent();
  if (event.status !== 'RUNNING') {
    res.status(409).json({ error: 'Only a running event can be paused.' });
    return;
  }
  const nowIso = new Date().toISOString();
  const reason = (req.body as { reason?: string })?.reason || 'Administrative pause';

  withTransaction(() => {
    db.prepare(`UPDATE events SET status = 'PAUSED', paused_at = ?, updated_at = ? WHERE id = ?`).run(nowIso, nowIso, event.id);
    recordActivity(event.id, null, 'EVENT_PAUSED', `Competition paused: ${reason}`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'EVENT_PAUSE',
      reason,
    });
  });

  broadcastEveryTeamAndLeaderboard(event.id);
  res.json({ ok: true, pausedAt: nowIso });
});

adminRouter.post('/event/resume', (req, res) => {
  const event = getPrimaryEvent();
  if (event.status !== 'PAUSED' || !event.paused_at) {
    res.status(409).json({ error: 'Event is not paused.' });
    return;
  }
  const nowMs = Date.now();
  const pausedDuration = Math.max(0, nowMs - new Date(event.paused_at).getTime());
  const nowIso = new Date(nowMs).toISOString();
  const newTotalPaused = (event.total_paused_ms || 0) + pausedDuration;
  const newDeadline = event.checkpoint_deadline_at
    ? new Date(new Date(event.checkpoint_deadline_at).getTime() + pausedDuration).toISOString()
    : null;

  withTransaction(() => {
    db.prepare(`
      UPDATE events
      SET status = 'RUNNING', paused_at = NULL, total_paused_ms = ?, checkpoint_deadline_at = ?, updated_at = ?
      WHERE id = ?
    `).run(newTotalPaused, newDeadline, nowIso, event.id);
    recordActivity(event.id, null, 'EVENT_RESUMED', `Competition resumed (+${Math.round(pausedDuration / 1000)}s pause offset applied)`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'EVENT_RESUME',
      afterState: { pausedDurationMs: pausedDuration, totalPausedMs: newTotalPaused },
    });
  });

  broadcastEveryTeamAndLeaderboard(event.id);
  res.json({ ok: true, pausedDurationMs: pausedDuration });
});

adminRouter.post('/event/end', (req, res) => {
  const event = getPrimaryEvent();
  const nowIso = new Date().toISOString();
  const reason = (req.body as { reason?: string })?.reason || 'Organizer ended competition';

  withTransaction(() => {
    db.prepare(`UPDATE events SET status = 'ENDED', ended_at = COALESCE(ended_at, ?), updated_at = ? WHERE id = ?`).run(
      nowIso,
      nowIso,
      event.id
    );
    db.prepare(`
      UPDATE teams
      SET state = 'EXPIRED', updated_at = ?
      WHERE event_id = ? AND state NOT IN ('FINISHED', 'ELIMINATED', 'EXPIRED')
    `).run(nowIso, event.id);

    recordActivity(event.id, null, 'EVENT_ENDED', `Competition ended by ${req.staffAuth!.displayName}`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'EVENT_END',
      reason,
    });
  });

  broadcastEveryTeamAndLeaderboard(event.id);
  res.json({ ok: true, endedAt: nowIso });
});

adminRouter.post('/event/reset', (req, res) => {
  const { confirmText, reason } = req.body as { confirmText?: string; reason?: string };
  if (confirmText !== 'RESET_EVENT') {
    res.status(400).json({ error: 'Confirmation phrase RESET_EVENT is required.' });
    return;
  }
  const event = getPrimaryEvent();
  const nowIso = new Date().toISOString();

  withTransaction(() => {
    // Preserve audit logs! Clear gameplay progress tables cleanly
    db.prepare('DELETE FROM puzzle_placements WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
    db.prepare('DELETE FROM fragment_unlocks WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
    db.prepare('DELETE FROM task_completions WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
    db.prepare('DELETE FROM task_attempts WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
    db.prepare('DELETE FROM unlock_attempts WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
    db.prepare('DELETE FROM volunteer_approvals WHERE event_id = ?').run(event.id);
    db.prepare('DELETE FROM feedback_responses WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
    db.prepare('DELETE FROM point_ledger WHERE event_id = ?').run(event.id);
    db.prepare('DELETE FROM checkpoints WHERE event_id = ?').run(event.id);
    db.prepare('DELETE FROM team_task_overrides WHERE team_id IN (SELECT id FROM teams WHERE event_id = ?)').run(event.id);
    db.prepare('DELETE FROM team_activity WHERE event_id = ?').run(event.id);
    db.prepare('DELETE FROM tech_warz_scores WHERE event_id = ?').run(event.id);
    db.prepare('DELETE FROM idempotency_keys').run();

    db.prepare(`
      UPDATE teams
      SET state = 'REGISTERED',
          unlock_started_at = NULL,
          unlock_completed_at = NULL,
          checkpoint_reached_at = NULL,
          checkpoint_tx_seq = NULL,
          checkpoint_rank = NULL,
          qualification_status = 'PENDING',
          finished_at = NULL,
          time_extension_ms = 0,
          updated_at = ?
      WHERE event_id = ?
    `).run(nowIso, event.id);

    db.prepare(`
      UPDATE events
      SET status = 'READY',
          checkpoint_status = 'OPEN',
          started_at = NULL,
          paused_at = NULL,
          total_paused_ms = 0,
          ended_at = NULL,
          checkpoint_deadline_at = NULL,
          winner_team_id = NULL,
          won_at = NULL,
          config_frozen = 0,
          tx_counter = 0,
          updated_at = ?
      WHERE id = ?
    `).run(nowIso, event.id);

    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'EVENT_RESET',
      reason: reason || 'Full pre-event reset',
    });
  });

  broadcastEveryTeamAndLeaderboard(event.id);
  res.json({ ok: true });
});

// B. Team Management
adminRouter.get('/teams', (_req, res) => {
  const event = getPrimaryEvent();
  const teams = db.prepare('SELECT * FROM teams WHERE event_id = ? ORDER BY created_at ASC').all(event.id) as Array<{
    id: string;
    team_code: string;
    name: string;
    state: TeamState;
    members_json: string;
    unlock_completed_at: string | null;
    checkpoint_reached_at: string | null;
    checkpoint_rank: number | null;
    qualification_status: string;
    finished_at: string | null;
    time_extension_ms: number;
    last_heartbeat_at: string | null;
    created_at: string;
  }>;

  const nowMs = Date.now();
  const enriched = teams.map((t) => {
    const compCount = (db.prepare('SELECT COUNT(*) as c FROM task_completions WHERE team_id = ? AND revoked = 0').get(t.id) as { c: number }).c;
    const unlockCount = (db.prepare('SELECT COUNT(*) as c FROM unlock_attempts WHERE team_id = ? AND is_correct = 1').get(t.id) as { c: number }).c;
    const fragCount = (db.prepare('SELECT COUNT(*) as c FROM fragment_unlocks WHERE team_id = ?').get(t.id) as { c: number }).c;
    const lastMs = t.last_heartbeat_at ? new Date(t.last_heartbeat_at).getTime() : 0;
    return {
      id: t.id,
      teamCode: t.team_code,
      name: t.name,
      state: t.state,
      members: JSON.parse(t.members_json),
      unlockCompletedCount: unlockCount,
      tasksCompletedCount: compCount,
      fragmentsCount: fragCount,
      points: getTeamPoints(t.id),
      checkpointReachedAt: t.checkpoint_reached_at,
      checkpointRank: t.checkpoint_rank,
      qualificationStatus: t.qualification_status,
      finishedAt: t.finished_at,
      timeExtensionMs: t.time_extension_ms,
      online: lastMs > 0 && nowMs - lastMs <= 45_000,
      lastHeartbeatAt: t.last_heartbeat_at,
      createdAt: t.created_at,
    };
  });

  res.json({ teams: enriched });
});

adminRouter.post('/teams', (req, res) => {
  const { name, teamCode, pin, members } = req.body as {
    name?: string;
    teamCode?: string;
    pin?: string;
    members?: string[];
  };
  if (!name || !name.trim()) {
    res.status(400).json({ error: 'Team name is required' });
    return;
  }

  const event = getPrimaryEvent();
  const code = (teamCode?.trim() || generateTeamCode()).toUpperCase();
  const rawPin = pin?.trim() || generatePin();
  const id = randomId('tm_');
  const now = new Date().toISOString();
  const initialState: TeamState = event.status === 'RUNNING' ? 'UNLOCK_ACTIVE' : 'REGISTERED';

  try {
    db.prepare(`
      INSERT INTO teams (id, event_id, team_code, name, pin_hash, state, members_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, event.id, code, name.trim(), hashSecret(rawPin), initialState, JSON.stringify(members || []), now, now);
  } catch (err: unknown) {
    res.status(409).json({ error: `Team code ${code} already exists.` });
    return;
  }

  recordAudit({
    eventId: event.id,
    actorId: req.staffAuth!.staffId,
    actorRole: req.staffAuth!.role,
    actorName: req.staffAuth!.displayName,
    action: 'TEAM_CREATE',
    targetTeamId: id,
    afterState: { teamCode: code, name: name.trim() },
  });

  realtime.broadcastAll('leaderboard:update', getPublicLeaderboard(event.id));
  res.status(201).json({ team: { id, teamCode: code, name: name.trim(), pin: rawPin, state: initialState } });
});

adminRouter.post('/teams/import', (req, res) => {
  const { csvText } = req.body as { csvText?: string };
  if (!csvText || !csvText.trim()) {
    res.status(400).json({ error: 'csvText is required' });
    return;
  }
  const event = getPrimaryEvent();
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const created: Array<{ id: string; teamCode: string; name: string; pin: string }> = [];
  const errors: string[] = [];
  const now = new Date().toISOString();
  const initialState: TeamState = event.status === 'RUNNING' ? 'UNLOCK_ACTIVE' : 'REGISTERED';

  withTransaction(() => {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i === 0 && line.toLowerCase().startsWith('name')) continue;
      const cols = line.split(',').map((c) => c.trim());
      const name = cols[0];
      if (!name) continue;
      const code = (cols[1] || generateTeamCode()).toUpperCase();
      const pin = cols[2] || generatePin();
      const members = cols[3] ? cols[3].split(';').map((m) => m.trim()).filter(Boolean) : [];
      const id = randomId('tm_');
      try {
        db.prepare(`
          INSERT INTO teams (id, event_id, team_code, name, pin_hash, state, members_json, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, event.id, code, name, hashSecret(pin), initialState, JSON.stringify(members), now, now);
        created.push({ id, teamCode: code, name, pin });
      } catch {
        errors.push(`Line ${i + 1}: duplicate team code ${code}`);
      }
    }
  });

  recordAudit({
    eventId: event.id,
    actorId: req.staffAuth!.staffId,
    actorRole: req.staffAuth!.role,
    actorName: req.staffAuth!.displayName,
    action: 'TEAM_CSV_IMPORT',
    afterState: { importedCount: created.length, errors },
  });

  realtime.broadcastAll('leaderboard:update', getPublicLeaderboard(event.id));
  res.json({ created, errors });
});

adminRouter.post('/teams/generate-rehearsal', (req, res) => {
  const count = Math.min(25, Math.max(1, Number((req.body as { count?: number })?.count || 8)));
  const event = getPrimaryEvent();
  const now = new Date().toISOString();
  const initialState: TeamState = event.status === 'RUNNING' ? 'UNLOCK_ACTIVE' : 'REGISTERED';
  const generated: Array<{ id: string; teamCode: string; name: string; pin: string }> = [];

  withTransaction(() => {
    for (let i = 1; i <= count; i++) {
      const id = randomId('tm_');
      const code = generateTeamCode();
      const pin = generatePin();
      const name = `Unit ${code.slice(3, 7)}`;
      db.prepare(`
        INSERT INTO teams (id, event_id, team_code, name, pin_hash, state, members_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?)
      `).run(id, event.id, code, name, hashSecret(pin), initialState, now, now);
      generated.push({ id, teamCode: code, name, pin });
    }
  });

  recordAudit({
    eventId: event.id,
    actorId: req.staffAuth!.staffId,
    actorRole: req.staffAuth!.role,
    actorName: req.staffAuth!.displayName,
    action: 'REHEARSAL_TEAMS_GENERATED',
    afterState: { count: generated.length },
  });

  realtime.broadcastAll('leaderboard:update', getPublicLeaderboard(event.id));
  res.json({ teams: generated });
});

adminRouter.put('/teams/:id', (req, res) => {
  const { name, members, resetPin } = req.body as { name?: string; members?: string[]; resetPin?: boolean };
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(req.params.id) as { id: string; event_id: string; name: string } | undefined;
  if (!team) {
    res.status(404).json({ error: 'Team not found' });
    return;
  }

  let newPin: string | null = null;
  const now = new Date().toISOString();
  if (name !== undefined) {
    db.prepare('UPDATE teams SET name = ?, updated_at = ? WHERE id = ?').run(name.trim(), now, team.id);
  }
  if (members !== undefined) {
    db.prepare('UPDATE teams SET members_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(members), now, team.id);
  }
  if (resetPin) {
    newPin = generatePin();
    db.prepare('UPDATE teams SET pin_hash = ?, updated_at = ? WHERE id = ?').run(hashSecret(newPin), now, team.id);
  }

  recordAudit({
    eventId: team.event_id,
    actorId: req.staffAuth!.staffId,
    actorRole: req.staffAuth!.role,
    actorName: req.staffAuth!.displayName,
    action: 'TEAM_UPDATE',
    targetTeamId: team.id,
    afterState: { name, resetPin: Boolean(resetPin) },
  });

  realtime.broadcastAll('leaderboard:update', getPublicLeaderboard(team.event_id));
  res.json({ ok: true, newPin });
});

adminRouter.delete('/teams/:id', (req, res) => {
  const event = getPrimaryEvent();
  if (event.status === 'RUNNING' || event.status === 'PAUSED') {
    res.status(409).json({ error: 'Cannot delete teams while event is live. Eliminate or reset instead.' });
    return;
  }
  db.prepare('DELETE FROM teams WHERE id = ? AND event_id = ?').run(req.params.id, event.id);
  realtime.broadcastAll('leaderboard:update', getPublicLeaderboard(event.id));
  res.json({ ok: true });
});

// Detailed Team Profile
adminRouter.get('/teams/:id', (req, res) => {
  const teamId = req.params.id;
  const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(teamId) as Record<string, unknown> | undefined;
  if (!team) {
    res.status(404).json({ error: 'Team not found' });
    return;
  }

  const sanitized = getTeamSanitizedState(teamId);
  const sessions = db
    .prepare('SELECT id, device_info, ip_address, revoked, last_seen_at, created_at FROM team_sessions WHERE team_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(teamId);
  const allTasks = db
    .prepare(`
      SELECT t.*, s.name as station_name, tc.completed_at, tc.completed_by_type, tc.verifier_id, tc.notes as completion_notes,
             f.opaque_id as fragment_opaque_id, f.is_final_sealed
      FROM tasks t
      LEFT JOIN stations s ON s.id = t.station_id
      LEFT JOIN task_completions tc ON tc.task_id = t.id AND tc.team_id = ? AND tc.revoked = 0
      LEFT JOIN fragments f ON f.assigned_task_id = t.id
      WHERE t.event_id = ?
      ORDER BY t.cell_index ASC
    `)
    .all(teamId, sanitized.event.id);

  const taskAttempts = db
    .prepare(`
      SELECT ta.*, t.code as taskCode, t.title as taskTitle
      FROM task_attempts ta
      JOIN tasks t ON t.id = ta.task_id
      WHERE ta.team_id = ?
      ORDER BY ta.created_at DESC
      LIMIT 60
    `)
    .all(teamId);

  const volunteerHistory = db
    .prepare(`
      SELECT va.*, t.code as taskCode, t.title as taskTitle, su.display_name as volunteerName, st.name as stationName
      FROM volunteer_approvals va
      JOIN tasks t ON t.id = va.task_id
      JOIN staff_users su ON su.id = va.volunteer_id
      LEFT JOIN stations st ON st.id = va.station_id
      WHERE va.team_id = ?
      ORDER BY va.created_at DESC
    `)
    .all(teamId);

  const ledger = db
    .prepare('SELECT * FROM point_ledger WHERE team_id = ? ORDER BY created_at DESC')
    .all(teamId);

  const interventions = db
    .prepare('SELECT * FROM audit_logs WHERE target_team_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(teamId);

  const snapshots = db
    .prepare('SELECT id, label, created_at FROM recovery_snapshots WHERE team_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(teamId);

  const activity = db
    .prepare('SELECT * FROM team_activity WHERE team_id = ? ORDER BY created_at DESC LIMIT 60')
    .all(teamId);

  const feedback = db
    .prepare('SELECT * FROM feedback_responses WHERE team_id = ?')
    .get(teamId);

  res.json({
    ...sanitized,
    sessions,
    allTasksAdmin: allTasks,
    taskAttempts,
    volunteerHistory,
    ledger,
    interventions,
    snapshots,
    activity,
    feedback,
  });
});

// E. Checkpoint Management
adminRouter.get('/checkpoint/preview', (_req, res) => {
  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);
  const rankings = computeCheckpointRankings(event.id);
  const savedCheckpoint = db.prepare('SELECT * FROM checkpoints WHERE event_id = ? ORDER BY finalized_at DESC LIMIT 1').get(event.id);

  res.json({
    checkpointStatus: event.checkpoint_status,
    checkpointDeadlineAt: event.checkpoint_deadline_at,
    eliminationCount: settings.gameplay.eliminationCount,
    allowEliminationOverride: settings.gameplay.allowEliminationOverride,
    rankings,
    savedCheckpoint,
  });
});

adminRouter.put('/checkpoint/deadline', (req, res) => {
  const { deadlineIso } = req.body as { deadlineIso?: string };
  const event = getPrimaryEvent();
  if (event.checkpoint_status === 'FINALIZED') {
    res.status(409).json({ error: 'Checkpoint is already finalized.' });
    return;
  }
  db.prepare('UPDATE events SET checkpoint_deadline_at = ?, updated_at = ? WHERE id = ?').run(
    deadlineIso || null,
    new Date().toISOString(),
    event.id
  );
  recordAudit({
    eventId: event.id,
    actorId: req.staffAuth!.staffId,
    actorRole: req.staffAuth!.role,
    actorName: req.staffAuth!.displayName,
    action: 'CHECKPOINT_DEADLINE_UPDATED',
    afterState: { checkpointDeadlineAt: deadlineIso },
  });
  broadcastEveryTeamAndLeaderboard(event.id);
  res.json({ ok: true });
});

adminRouter.post('/checkpoint/finalize', (req, res) => {
  const { eliminationCountOverride, reason } = req.body as { eliminationCountOverride?: number; reason?: string };
  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);

  const result = withTransaction(() => {
    const freshEvent = getPrimaryEvent();
    if (freshEvent.checkpoint_status === 'FINALIZED') {
      return {
        status: 409,
        body: { error: 'Checkpoint has already been finalized. Duplicate elimination prevented.', code: 'ALREADY_FINALIZED' },
      };
    }

    const rankings = computeCheckpointRankings(freshEvent.id);
    const totalTeams = rankings.length;
    const elimCount =
      typeof eliminationCountOverride === 'number' && eliminationCountOverride >= 0
        ? eliminationCountOverride
        : settings.gameplay.eliminationCount;

    if (totalTeams <= elimCount && !settings.gameplay.allowEliminationOverride && typeof eliminationCountOverride !== 'number') {
      return {
        status: 409,
        body: {
          error: `Default policy eliminates ${elimCount} teams and requires more than ${elimCount} participating teams. Approve an explicit override count to proceed.`,
          code: 'INSUFFICIENT_TEAMS',
        },
      };
    }

    const effectiveElim = Math.min(elimCount, Math.max(0, totalTeams - 1));
    const cutoffIdx = totalTeams - effectiveElim;
    const now = new Date().toISOString();

    const snapshotEntries = rankings.map((entry, idx) => {
      const eliminated = idx >= cutoffIdx;
      const decision = eliminated ? 'ELIMINATED' : 'QUALIFIED';

      if (eliminated) {
        db.prepare(`
          UPDATE teams
          SET checkpoint_rank = ?, qualification_status = 'ELIMINATED', state = 'ELIMINATED', updated_at = ?
          WHERE id = ?
        `).run(entry.rank, now, entry.teamId);
        recordActivity(freshEvent.id, entry.teamId, 'TEAM_ELIMINATED', `${entry.name} eliminated at Checkpoint 1 (Rank #${entry.rank})`);
      } else {
        // Survivors with >= 10 technical tasks immediately move to BINGO_OPEN; others finish sequential 10 first
        const nextState: TeamState = entry.reachedCheckpoint ? 'BINGO_OPEN' : entry.state;
        db.prepare(`
          UPDATE teams
          SET checkpoint_rank = ?, qualification_status = 'QUALIFIED', state = ?, updated_at = ?
          WHERE id = ?
        `).run(entry.rank, nextState, now, entry.teamId);
      }

      return { ...entry, decision };
    });

    const cpId = randomId('cp_');
    db.prepare(`
      INSERT INTO checkpoints (id, event_id, finalized_by, elimination_count, snapshot_json, finalized_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(cpId, freshEvent.id, req.staffAuth!.staffId, effectiveElim, JSON.stringify(snapshotEntries), now);

    db.prepare(`UPDATE events SET checkpoint_status = 'FINALIZED', updated_at = ? WHERE id = ?`).run(now, freshEvent.id);

    recordActivity(freshEvent.id, null, 'CHECKPOINT_FINALIZED', `Checkpoint finalized (${effectiveElim} eliminated, ${totalTeams - effectiveElim} qualified)`);
    recordAudit({
      eventId: freshEvent.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'CHECKPOINT_FINALIZE',
      reason: reason || 'Official checkpoint elimination confirmation',
      afterState: { checkpointId: cpId, eliminationCount: effectiveElim, qualifiedCount: totalTeams - effectiveElim },
    });

    return { status: 200, body: { ok: true, checkpointId: cpId, snapshot: snapshotEntries } };
  });

  if (result.status === 200) {
    broadcastEveryTeamAndLeaderboard(event.id);
  }
  res.status(result.status).json(result.body);
});

// F. Task & Unlock Question Management
adminRouter.get('/unlock-questions', (_req, res) => {
  const event = getPrimaryEvent();
  const rows = db
    .prepare('SELECT * FROM unlock_questions WHERE event_id = ? ORDER BY question_order ASC')
    .all(event.id) as Array<Record<string, unknown>>;
  res.json({
    questions: rows.map((r) => ({
      ...r,
      acceptedAnswers: JSON.parse(r.accepted_answers_json as string),
      normalization: JSON.parse(r.normalization_json as string),
    })),
  });
});

adminRouter.put('/unlock-questions/:id', (req, res) => {
  const event = getPrimaryEvent();
  const { title, dossierTag, prompt, acceptedAnswers, codeCharacter, maxRetries, normalization, overrideFrozen, reason } = req.body as {
    title?: string;
    dossierTag?: string;
    prompt?: string;
    acceptedAnswers?: string[];
    codeCharacter?: string;
    maxRetries?: number;
    normalization?: { trim?: boolean; caseInsensitive?: boolean };
    overrideFrozen?: boolean;
    reason?: string;
  };

  if (event.config_frozen === 1 && !overrideFrozen) {
    res.status(409).json({ error: 'Configuration is frozen because event started. Enable live override with a reason.', code: 'CONFIG_FROZEN' });
    return;
  }

  const existing = db.prepare('SELECT * FROM unlock_questions WHERE id = ?').get(req.params.id) as {
    title: string;
    dossier_tag: string;
    prompt: string;
    accepted_answers_json: string;
    normalization_json: string;
    code_character: string;
    max_retries: number;
  } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Question not found' });
    return;
  }

  db.prepare(`
    UPDATE unlock_questions
    SET title = ?, dossier_tag = ?, prompt = ?, accepted_answers_json = ?, normalization_json = ?, code_character = ?, max_retries = ?
    WHERE id = ?
  `).run(
    title ?? existing.title,
    dossierTag ?? existing.dossier_tag,
    prompt ?? existing.prompt,
    acceptedAnswers ? JSON.stringify(acceptedAnswers) : existing.accepted_answers_json,
    normalization ? JSON.stringify(normalization) : existing.normalization_json,
    (codeCharacter ?? existing.code_character).slice(0, 1).toUpperCase(),
    maxRetries ?? existing.max_retries,
    req.params.id
  );

  recordAudit({
    eventId: event.id,
    actorId: req.staffAuth!.staffId,
    actorRole: req.staffAuth!.role,
    actorName: req.staffAuth!.displayName,
    action: 'UNLOCK_QUESTION_EDIT',
    reason: reason || (event.config_frozen ? 'Live config override' : 'Pre-event edit'),
    beforeState: existing,
    afterState: req.body,
  });

  res.json({ ok: true });
});

adminRouter.get('/tasks', (_req, res) => {
  const event = getPrimaryEvent();
  const tasks = db
    .prepare(`
      SELECT t.*, s.name as station_name, s.code as station_code,
             f.id as fragment_id, f.opaque_id as fragment_opaque_id, f.correct_slot as fragment_slot, f.is_final_sealed as fragment_final
      FROM tasks t
      LEFT JOIN stations s ON s.id = t.station_id
      LEFT JOIN fragments f ON f.assigned_task_id = t.id
      WHERE t.event_id = ?
      ORDER BY t.cell_index ASC
    `)
    .all(event.id) as Array<Record<string, unknown>>;

  res.json({
    configFrozen: event.config_frozen === 1,
    tasks: tasks.map((t) => ({
      ...t,
      acceptedAnswers: JSON.parse(t.accepted_answers_json as string),
      options: JSON.parse(t.options_json as string),
      normalization: JSON.parse(t.normalization_json as string),
    })),
  });
});

adminRouter.post('/tasks', (req, res) => {
  const event = getPrimaryEvent();
  const { code, category, title, prompt, codeSnippet, validationType, acceptedAnswers, options, normalization, sequentialOrder, cellIndex, stationId, maxRetries, pointsOverride, overrideFrozen, reason } = req.body as Record<string, unknown>;

  if (event.config_frozen === 1 && !overrideFrozen) {
    res.status(409).json({ error: 'Task config is frozen. Provide overrideFrozen + reason.', code: 'CONFIG_FROZEN' });
    return;
  }

  const id = randomId('tsk_');
  db.prepare(`
    INSERT INTO tasks (
      id, event_id, code, category, title, prompt, code_snippet, validation_type,
      accepted_answers_json, options_json, normalization_json, sequential_order,
      cell_index, station_id, max_retries, points_override
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    event.id,
    String(code),
    String(category),
    String(title),
    String(prompt),
    codeSnippet ? String(codeSnippet) : null,
    String(validationType),
    JSON.stringify(acceptedAnswers || []),
    JSON.stringify(options || []),
    JSON.stringify(normalization || { trim: true, caseInsensitive: true, numericTolerance: 0 }),
    sequentialOrder === null || sequentialOrder === undefined ? null : Number(sequentialOrder),
    Number(cellIndex),
    stationId ? String(stationId) : null,
    maxRetries ? Number(maxRetries) : 15,
    pointsOverride === null || pointsOverride === undefined ? null : Number(pointsOverride)
  );

  recordAudit({
    eventId: event.id,
    actorId: req.staffAuth!.staffId,
    actorRole: req.staffAuth!.role,
    actorName: req.staffAuth!.displayName,
    action: 'TASK_CREATE',
    reason: (reason as string) || 'Task created',
    afterState: { id, code, title },
  });

  res.status(201).json({ id });
});

adminRouter.put('/tasks/:id', (req, res) => {
  const event = getPrimaryEvent();
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(req.params.id) as {
    code: string;
    category: string;
    title: string;
    prompt: string;
    code_snippet: string | null;
    image_url: string | null;
    validation_type: string;
    accepted_answers_json: string;
    options_json: string;
    normalization_json: string;
    sequential_order: number | null;
    cell_index: number;
    station_id: string | null;
    max_retries: number;
    points_override: number | null;
  } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }
  const body = req.body as Record<string, unknown>;
  if (event.config_frozen === 1 && !body.overrideFrozen) {
    res.status(409).json({ error: 'Configuration frozen after start. Enable Live Override + reason to edit.', code: 'CONFIG_FROZEN' });
    return;
  }

  db.prepare(`
    UPDATE tasks
    SET code = ?, category = ?, title = ?, prompt = ?, code_snippet = ?, image_url = ?,
        validation_type = ?, accepted_answers_json = ?, options_json = ?, normalization_json = ?,
        sequential_order = ?, cell_index = ?, station_id = ?, max_retries = ?, points_override = ?
    WHERE id = ?
  `).run(
    body.code !== undefined ? String(body.code) : existing.code,
    body.category !== undefined ? String(body.category) : existing.category,
    body.title !== undefined ? String(body.title) : existing.title,
    body.prompt !== undefined ? String(body.prompt) : existing.prompt,
    body.codeSnippet !== undefined ? (body.codeSnippet ? String(body.codeSnippet) : null) : existing.code_snippet,
    body.imageUrl !== undefined ? (body.imageUrl ? String(body.imageUrl) : null) : existing.image_url,
    body.validationType !== undefined ? String(body.validationType) : existing.validation_type,
    body.acceptedAnswers ? JSON.stringify(body.acceptedAnswers) : existing.accepted_answers_json,
    body.options ? JSON.stringify(body.options) : existing.options_json,
    body.normalization ? JSON.stringify(body.normalization) : existing.normalization_json,
    body.sequentialOrder !== undefined ? (body.sequentialOrder === null ? null : Number(body.sequentialOrder)) : existing.sequential_order,
    body.cellIndex !== undefined ? Number(body.cellIndex) : existing.cell_index,
    body.stationId !== undefined ? (body.stationId ? String(body.stationId) : null) : existing.station_id,
    body.maxRetries !== undefined ? Number(body.maxRetries) : existing.max_retries,
    body.pointsOverride !== undefined ? (body.pointsOverride === null ? null : Number(body.pointsOverride)) : existing.points_override,
    req.params.id
  );

  recordAudit({
    eventId: event.id,
    actorId: req.staffAuth!.staffId,
    actorRole: req.staffAuth!.role,
    actorName: req.staffAuth!.displayName,
    action: 'TASK_UPDATE',
    reason: (body.reason as string) || 'Task updated',
    beforeState: { code: existing.code, title: existing.title },
    afterState: { code: body.code ?? existing.code, title: body.title ?? existing.title },
  });

  broadcastEveryTeamAndLeaderboard(event.id);
  res.json({ ok: true });
});

adminRouter.delete('/tasks/:id', (req, res) => {
  const event = getPrimaryEvent();
  if (event.config_frozen === 1) {
    res.status(409).json({ error: 'Cannot delete tasks after event launch.' });
    return;
  }
  const hasCompletions = (db.prepare('SELECT COUNT(*) as c FROM task_completions WHERE task_id = ?').get(req.params.id) as { c: number }).c;
  if (hasCompletions > 0) {
    res.status(409).json({ error: 'Cannot delete a task with existing completions.' });
    return;
  }
  db.prepare('DELETE FROM tasks WHERE id = ? AND event_id = ?').run(req.params.id, event.id);
  res.json({ ok: true });
});

// G. Poster & Fragment Management
adminRouter.get('/fragments', (_req, res) => {
  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);
  const fragments = db
    .prepare(`
      SELECT f.*, t.code as task_code, t.title as task_title, t.cell_index as task_cell_index
      FROM fragments f
      LEFT JOIN tasks t ON t.id = f.assigned_task_id
      WHERE f.event_id = ?
      ORDER BY f.correct_slot ASC
    `)
    .all(event.id);

  res.json({ posterPath: settings.posterPath, fragments });
});

adminRouter.get('/poster/preview', (_req, res) => {
  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);
  if (!settings.posterPath) {
    res.status(404).json({ error: 'No poster uploaded' });
    return;
  }
  const abs = path.join(config.postersDir, settings.posterPath);
  if (!fs.existsSync(abs)) {
    res.status(404).json({ error: 'Poster file missing' });
    return;
  }
  res.sendFile(abs);
});

async function applyNewPosterBuffer(eventId: string, slug: string, buffer: Buffer, actor: { staffId: string; role: string; displayName: string }) {
  const split = await splitPosterIntoFragments(buffer, slug);
  const existingFrags = db
    .prepare('SELECT correct_slot, assigned_task_id, is_final_sealed FROM fragments WHERE event_id = ? ORDER BY correct_slot ASC')
    .all(eventId) as Array<{ correct_slot: number; assigned_task_id: string | null; is_final_sealed: number }>;

  const prevBySlot = new Map(existingFrags.map((f) => [f.correct_slot, f]));

  withTransaction(() => {
    db.prepare('UPDATE event_settings SET poster_path = ?, updated_at = ? WHERE event_id = ?').run(
      split.posterPath,
      new Date().toISOString(),
      eventId
    );
    db.prepare('DELETE FROM puzzle_placements WHERE fragment_id IN (SELECT id FROM fragments WHERE event_id = ?)').run(eventId);
    db.prepare('DELETE FROM fragment_unlocks WHERE fragment_id IN (SELECT id FROM fragments WHERE event_id = ?)').run(eventId);
    db.prepare('DELETE FROM fragments WHERE event_id = ?').run(eventId);

    for (const frag of split.fragments) {
      const prev = prevBySlot.get(frag.slotIndex);
      db.prepare(`
        INSERT INTO fragments (id, event_id, opaque_id, correct_slot, assigned_task_id, is_final_sealed, asset_path)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        randomId('frg_'),
        eventId,
        frag.opaqueId,
        frag.slotIndex,
        prev?.assigned_task_id || null,
        prev?.is_final_sealed ?? (frag.slotIndex === 15 ? 1 : 0),
        frag.assetPath
      );
    }

    recordAudit({
      eventId,
      actorId: actor.staffId,
      actorRole: actor.role,
      actorName: actor.displayName,
      action: 'POSTER_SPLIT_UPDATED',
      afterState: { width: split.width, height: split.height, fragmentCount: split.fragments.length },
    });
  });

  return split;
}

adminRouter.post('/poster/upload', upload.single('poster'), async (req, res) => {
  const event = getPrimaryEvent();
  let buf: Buffer | null = req.file?.buffer || null;
  if (!buf && typeof (req.body as { dataUrl?: string })?.dataUrl === 'string') {
    const match = (req.body as { dataUrl: string }).dataUrl.match(/^data:image\/\w+;base64,(.+)$/);
    if (match) buf = Buffer.from(match[1], 'base64');
  }
  if (!buf) {
    res.status(400).json({ error: 'Poster image file or base64 dataUrl is required.' });
    return;
  }

  try {
    const split = await applyNewPosterBuffer(event.id, event.slug, buf, req.staffAuth!);
    res.json({ ok: true, width: split.width, height: split.height, fragmentCount: 16 });
  } catch (err) {
    res.status(400).json({ error: 'Failed to process image file. Upload PNG or JPEG.' });
  }
});

adminRouter.post('/poster/generate-default', async (req, res) => {
  const event = getPrimaryEvent();
  const buf = await generateDefaultPosterBuffer();
  const split = await applyNewPosterBuffer(event.id, event.slug, buf, req.staffAuth!);
  res.json({ ok: true, width: split.width, height: split.height, fragmentCount: 16 });
});

adminRouter.put('/fragments/assign', (req, res) => {
  const { assignments } = req.body as {
    assignments?: Array<{ fragmentId: string; assignedTaskId: string | null; isFinalSealed: boolean }>;
  };
  if (!Array.isArray(assignments)) {
    res.status(400).json({ error: 'assignments array is required' });
    return;
  }
  const event = getPrimaryEvent();

  const seenTasks = new Set<string>();
  let finalCount = 0;
  for (const a of assignments) {
    if (a.assignedTaskId) {
      if (seenTasks.has(a.assignedTaskId)) {
        res.status(400).json({ error: 'Two fragments cannot be assigned to the same task.' });
        return;
      }
      seenTasks.add(a.assignedTaskId);
    }
    if (a.isFinalSealed) finalCount++;
  }
  if (finalCount !== 1) {
    res.status(400).json({ error: 'Exactly one fragment must be designated as the sealed final fragment.' });
    return;
  }

  withTransaction(() => {
    // Clear assigned_task_id first to satisfy UNIQUE constraint during swaps
    db.prepare('UPDATE fragments SET assigned_task_id = NULL, is_final_sealed = 0 WHERE event_id = ?').run(event.id);
    for (const a of assignments) {
      db.prepare('UPDATE fragments SET assigned_task_id = ?, is_final_sealed = ? WHERE id = ? AND event_id = ?').run(
        a.assignedTaskId || null,
        a.isFinalSealed ? 1 : 0,
        a.fragmentId,
        event.id
      );
    }
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'FRAGMENTS_REASSIGNED',
      afterState: assignments,
    });
  });

  res.json({ ok: true });
});

// H. Stations & Volunteers Management
adminRouter.get('/stations', (_req, res) => {
  const event = getPrimaryEvent();
  const stations = db.prepare('SELECT * FROM stations WHERE event_id = ? ORDER BY code ASC').all(event.id);
  const staff = db
    .prepare('SELECT id, username, display_name, role, assigned_station_id, active, created_at FROM staff_users WHERE event_id = ? ORDER BY role ASC, username ASC')
    .all(event.id);
  res.json({ stations, staff });
});

adminRouter.post('/stations', (req, res) => {
  const { code, name, locationLabel, description } = req.body as {
    code?: string;
    name?: string;
    locationLabel?: string;
    description?: string;
  };
  if (!code || !name || !locationLabel) {
    res.status(400).json({ error: 'code, name, and locationLabel are required' });
    return;
  }
  const event = getPrimaryEvent();
  const id = randomId('stn_');
  db.prepare('INSERT INTO stations (id, event_id, code, name, location_label, description) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    event.id,
    code.trim().toUpperCase(),
    name.trim(),
    locationLabel.trim(),
    description || ''
  );
  res.status(201).json({ id });
});

adminRouter.put('/stations/:id', (req, res) => {
  const { name, locationLabel, description } = req.body as { name?: string; locationLabel?: string; description?: string };
  db.prepare('UPDATE stations SET name = COALESCE(?, name), location_label = COALESCE(?, location_label), description = COALESCE(?, description) WHERE id = ?').run(
    name ?? null,
    locationLabel ?? null,
    description ?? null,
    req.params.id
  );
  res.json({ ok: true });
});

adminRouter.post('/staff', (req, res) => {
  const { username, displayName, role, password, assignedStationId } = req.body as {
    username?: string;
    displayName?: string;
    role?: 'EVENT_ADMIN' | 'STATION_VOLUNTEER';
    password?: string;
    assignedStationId?: string | null;
  };
  if (!username || !displayName || !role || !password) {
    res.status(400).json({ error: 'username, displayName, role, and password are required' });
    return;
  }
  const event = getPrimaryEvent();
  const id = randomId('usr_');
  db.prepare(`
    INSERT INTO staff_users (id, event_id, username, display_name, role, password_hash, assigned_station_id, active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
  `).run(id, event.id, username.trim(), displayName.trim(), role, hashSecret(password), assignedStationId || null, new Date().toISOString());

  recordAudit({
    eventId: event.id,
    actorId: req.staffAuth!.staffId,
    actorRole: req.staffAuth!.role,
    actorName: req.staffAuth!.displayName,
    action: 'STAFF_CREATED',
    afterState: { username, role, assignedStationId },
  });

  res.status(201).json({ id });
});

adminRouter.put('/staff/:id', (req, res) => {
  const { assignedStationId, active, password, displayName } = req.body as {
    assignedStationId?: string | null;
    active?: boolean;
    password?: string;
    displayName?: string;
  };
  if (assignedStationId !== undefined) {
    db.prepare('UPDATE staff_users SET assigned_station_id = ? WHERE id = ?').run(assignedStationId, req.params.id);
  }
  if (active !== undefined) {
    db.prepare('UPDATE staff_users SET active = ? WHERE id = ?').run(active ? 1 : 0, req.params.id);
  }
  if (displayName) {
    db.prepare('UPDATE staff_users SET display_name = ? WHERE id = ?').run(displayName, req.params.id);
  }
  if (password) {
    db.prepare('UPDATE staff_users SET password_hash = ? WHERE id = ?').run(hashSecret(password), req.params.id);
  }
  res.json({ ok: true });
});

// I. Settings & Scoring
adminRouter.get('/settings', (_req, res) => {
  const event = getPrimaryEvent();
  res.json({
    event,
    settings: getEventSettings(event.id),
    readiness: checkSetupReadiness(event.id),
  });
});

adminRouter.put('/settings', (req, res) => {
  const event = getPrimaryEvent();
  const current = getEventSettings(event.id);
  const body = req.body as Partial<{
    eventName: string;
    branding: typeof current.branding;
    timers: typeof current.timers;
    gameplay: typeof current.gameplay;
    feedback: typeof current.feedback;
    scoringMode: 'OFFICIAL_SRS' | 'POINTS_BASED';
    scoringRules: typeof current.scoringRules;
    techWarzEnabled: boolean;
    techWarzConfig: typeof current.techWarzConfig;
    leaderboardVisible: boolean;
    reason: string;
  }>;

  const now = new Date().toISOString();
  withTransaction(() => {
    if (body.eventName) {
      db.prepare('UPDATE events SET name = ?, updated_at = ? WHERE id = ?').run(body.eventName, now, event.id);
    }

    db.prepare(`
      UPDATE event_settings
      SET branding_json = ?,
          timers_json = ?,
          gameplay_json = ?,
          feedback_json = ?,
          scoring_mode = ?,
          scoring_rules_json = ?,
          tech_warz_enabled = ?,
          tech_warz_config_json = ?,
          leaderboard_visible = ?,
          updated_at = ?
      WHERE event_id = ?
    `).run(
      JSON.stringify(body.branding ?? current.branding),
      JSON.stringify(body.timers ?? current.timers),
      JSON.stringify(body.gameplay ?? current.gameplay),
      JSON.stringify(body.feedback ?? current.feedback),
      body.scoringMode ?? current.scoringMode,
      JSON.stringify(body.scoringRules ?? current.scoringRules),
      body.techWarzEnabled !== undefined ? (body.techWarzEnabled ? 1 : 0) : current.techWarzEnabled ? 1 : 0,
      JSON.stringify(body.techWarzConfig ?? current.techWarzConfig),
      body.leaderboardVisible !== undefined ? (body.leaderboardVisible ? 1 : 0) : current.leaderboardVisible ? 1 : 0,
      now,
      event.id
    );

    if (body.scoringRules || body.scoringMode) {
      recalculateAllTeamScores(event.id, req.staffAuth!.staffId);
    }

    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'SETTINGS_UPDATED',
      reason: body.reason || 'Event configuration updated',
      beforeState: { scoringMode: current.scoringMode, techWarzEnabled: current.techWarzEnabled },
      afterState: { scoringMode: body.scoringMode ?? current.scoringMode, techWarzEnabled: body.techWarzEnabled ?? current.techWarzEnabled },
    });
  });

  broadcastEveryTeamAndLeaderboard(event.id);
  res.json({ ok: true, settings: getEventSettings(event.id), readiness: checkSetupReadiness(event.id) });
});

adminRouter.post('/scoring/adjust', (req, res) => {
  const { teamId, delta, reason, notes } = req.body as { teamId?: string; delta?: number; reason?: string; notes?: string };
  if (!teamId || typeof delta !== 'number' || delta === 0 || !reason?.trim()) {
    res.status(400).json({ error: 'teamId, non-zero numeric delta, and reason are required.' });
    return;
  }

  const event = getPrimaryEvent();
  const team = db.prepare('SELECT id, name FROM teams WHERE id = ?').get(teamId) as { id: string; name: string } | undefined;
  if (!team) {
    res.status(404).json({ error: 'Team not found' });
    return;
  }

  const beforePts = getTeamPoints(teamId);
  withTransaction(() => {
    addLedgerEntry({
      eventId: event.id,
      teamId,
      delta,
      reasonType: 'ADMIN_MANUAL',
      notes: `${reason}${notes ? ` — ${notes}` : ''}`,
      actorId: req.staffAuth!.staffId,
    });
    recordActivity(event.id, teamId, 'SCORE_ADJUSTED', `${req.staffAuth!.displayName} adjusted ${team.name} points by ${delta > 0 ? '+' : ''}${delta} (${reason})`);
    recordAudit({
      eventId: event.id,
      actorId: req.staffAuth!.staffId,
      actorRole: req.staffAuth!.role,
      actorName: req.staffAuth!.displayName,
      action: 'SCORE_MANUAL_ADJUSTMENT',
      targetTeamId: teamId,
      reason,
      beforeState: { points: beforePts },
      afterState: { points: beforePts + delta, delta, notes },
    });
  });

  broadcastEveryTeamAndLeaderboard(event.id);
  res.json({ ok: true, newPoints: beforePts + delta });
});

// Tech Warz Optional Finale Module
adminRouter.get('/tech-warz', (_req, res) => {
  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);
  const scores = db
    .prepare(`
      SELECT tw.*, t.name as team_name, t.team_code
      FROM tech_warz_scores tw
      JOIN teams t ON t.id = tw.team_id
      WHERE tw.event_id = ?
      ORDER BY tw.created_at DESC
    `)
    .all(event.id) as Array<{ team_id: string; team_name: string; team_code: string; stage: string; score: number }>;

  const totalsMap = new Map<string, { teamId: string; teamName: string; teamCode: string; totalScore: number; stages: Record<string, number> }>();
  for (const s of scores) {
    const entry = totalsMap.get(s.team_id) || {
      teamId: s.team_id,
      teamName: s.team_name,
      teamCode: s.team_code,
      totalScore: 0,
      stages: {},
    };
    entry.totalScore += s.score;
    entry.stages[s.stage] = (entry.stages[s.stage] || 0) + s.score;
    totalsMap.set(s.team_id, entry);
  }

  const standings = Array.from(totalsMap.values()).sort((a, b) => b.totalScore - a.totalScore);
  res.json({ enabled: settings.techWarzEnabled, config: settings.techWarzConfig, scores, standings });
});

adminRouter.post('/tech-warz/score', (req, res) => {
  const { teamId, stage, score, maxScore, judgeName, notes } = req.body as {
    teamId?: string;
    stage?: 'SPEED_KILL' | 'DEBUG_OR_DIE' | 'REVEAL_DEFENSE' | 'JUDGES';
    score?: number;
    maxScore?: number;
    judgeName?: string;
    notes?: string;
  };
  if (!teamId || !stage || typeof score !== 'number' || !judgeName) {
    res.status(400).json({ error: 'teamId, stage, numeric score, and judgeName are required.' });
    return;
  }
  const event = getPrimaryEvent();
  const id = randomId('tw_');
  db.prepare(`
    INSERT INTO tech_warz_scores (id, event_id, team_id, stage, score, max_score, judge_name, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, event.id, teamId, stage, score, maxScore || 100, judgeName, notes || '', new Date().toISOString());

  recordAudit({
    eventId: event.id,
    actorId: req.staffAuth!.staffId,
    actorRole: req.staffAuth!.role,
    actorName: req.staffAuth!.displayName,
    action: 'TECH_WARZ_SCORE',
    targetTeamId: teamId,
    afterState: { stage, score, judgeName },
  });

  res.status(201).json({ ok: true, id });
});

// Activity & Audit Logs + CSV Exports
adminRouter.get('/activity', (req, res) => {
  const event = getPrimaryEvent();
  const teamId = typeof req.query.teamId === 'string' ? req.query.teamId : '';
  const eventType = typeof req.query.eventType === 'string' ? req.query.eventType : '';

  let sql = `
    SELECT ta.*, t.name as teamName, t.team_code as teamCode
    FROM team_activity ta
    LEFT JOIN teams t ON t.id = ta.team_id
    WHERE ta.event_id = ?
  `;
  const params: string[] = [event.id];
  if (teamId) {
    sql += ' AND ta.team_id = ?';
    params.push(teamId);
  }
  if (eventType) {
    sql += ' AND ta.event_type = ?';
    params.push(eventType);
  }
  sql += ' ORDER BY ta.created_at DESC LIMIT 300';

  res.json({ activity: db.prepare(sql).all(...params) });
});

adminRouter.get('/audit', (req, res) => {
  const event = getPrimaryEvent();
  const teamId = typeof req.query.teamId === 'string' ? req.query.teamId : '';
  let sql = `
    SELECT al.*, t.name as targetTeamName, t.team_code as targetTeamCode
    FROM audit_logs al
    LEFT JOIN teams t ON t.id = al.target_team_id
    WHERE al.event_id = ?
  `;
  const params: string[] = [event.id];
  if (teamId) {
    sql += ' AND al.target_team_id = ?';
    params.push(teamId);
  }
  sql += ' ORDER BY al.created_at DESC LIMIT 300';
  res.json({ audit: db.prepare(sql).all(...params) });
});

function toCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    if (s.includes(',') || s.includes('"') || s.includes('\n')) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  };
  return [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
}

adminRouter.get('/export/:type', (req, res) => {
  const event = getPrimaryEvent();
  const type = req.params.type;
  let csv = '';

  if (type === 'teams') {
    const lb = getPublicLeaderboard(event.id);
    csv = toCsv(
      ['Rank', 'TeamCode', 'TeamName', 'State', 'TasksCompleted', 'TechCompleted', 'FunCompleted', 'Points', 'Qualification', 'Winner', 'FinishedAt'],
      lb.teams.map((t) => [t.rank, t.teamCode, t.teamName, t.state, t.tasksCompleted, t.techCompleted, t.funCompleted, t.points, t.qualificationStatus, t.isWinner ? 'YES' : 'NO', t.finishedAt || ''])
    );
  } else if (type === 'completions') {
    const rows = db
      .prepare(`
        SELECT t.team_code, t.name, tsk.code, tsk.title, tc.completed_by_type, tc.completed_at, tc.revoked
        FROM task_completions tc
        JOIN teams t ON t.id = tc.team_id
        JOIN tasks tsk ON tsk.id = tc.task_id
        WHERE t.event_id = ?
        ORDER BY tc.completed_at ASC
      `)
      .all(event.id) as Array<Record<string, unknown>>;
    csv = toCsv(
      ['TeamCode', 'TeamName', 'TaskCode', 'TaskTitle', 'CompletedBy', 'CompletedAt', 'Revoked'],
      rows.map((r) => [r.team_code, r.name, r.code, r.title, r.completed_by_type, r.completed_at, r.revoked])
    );
  } else if (type === 'checkpoints') {
    const ranks = computeCheckpointRankings(event.id);
    csv = toCsv(
      ['Rank', 'TeamCode', 'TeamName', 'Reached', 'TechCompleted', 'ElapsedMs', 'CheckpointReachedAt', 'QualificationStatus'],
      ranks.map((r) => [r.rank, r.teamCode, r.name, r.reachedCheckpoint, r.techCompletedCount, r.elapsedMs ?? '', r.checkpointReachedAt ?? '', r.qualificationStatus])
    );
  } else if (type === 'approvals') {
    const rows = db
      .prepare(`
        SELECT va.created_at, t.team_code, t.name as team_name, tsk.code as task_code, st.name as station_name, su.display_name as volunteer, va.decision, va.notes
        FROM volunteer_approvals va
        JOIN teams t ON t.id = va.team_id
        JOIN tasks tsk ON tsk.id = va.task_id
        LEFT JOIN stations st ON st.id = va.station_id
        JOIN staff_users su ON su.id = va.volunteer_id
        WHERE va.event_id = ?
        ORDER BY va.created_at DESC
      `)
      .all(event.id) as Array<Record<string, unknown>>;
    csv = toCsv(
      ['Timestamp', 'TeamCode', 'TeamName', 'TaskCode', 'Station', 'Volunteer', 'Decision', 'Notes'],
      rows.map((r) => [r.created_at, r.team_code, r.team_name, r.task_code, r.station_name, r.volunteer, r.decision, r.notes])
    );
  } else if (type === 'scores') {
    const rows = db
      .prepare(`
        SELECT pl.created_at, t.team_code, t.name, pl.delta, pl.reason_type, pl.notes
        FROM point_ledger pl
        JOIN teams t ON t.id = pl.team_id
        WHERE pl.event_id = ?
        ORDER BY pl.created_at DESC
      `)
      .all(event.id) as Array<Record<string, unknown>>;
    csv = toCsv(
      ['Timestamp', 'TeamCode', 'TeamName', 'Delta', 'Type', 'Notes'],
      rows.map((r) => [r.created_at, r.team_code, r.name, r.delta, r.reason_type, r.notes])
    );
  } else if (type === 'feedback') {
    const rows = db
      .prepare(`
        SELECT fr.submitted_at, t.team_code, t.name, fr.responses_json
        FROM feedback_responses fr
        JOIN teams t ON t.id = fr.team_id
        WHERE t.event_id = ?
      `)
      .all(event.id) as Array<Record<string, unknown>>;
    csv = toCsv(
      ['SubmittedAt', 'TeamCode', 'TeamName', 'ResponsesJSON'],
      rows.map((r) => [r.submitted_at, r.team_code, r.name, r.responses_json])
    );
  } else if (type === 'audit') {
    const rows = db
      .prepare('SELECT created_at, actor_name, actor_role, action, target_team_id, reason FROM audit_logs WHERE event_id = ? ORDER BY created_at DESC')
      .all(event.id) as Array<Record<string, unknown>>;
    csv = toCsv(
      ['Timestamp', 'Actor', 'Role', 'Action', 'TargetTeamId', 'Reason'],
      rows.map((r) => [r.created_at, r.actor_name, r.actor_role, r.action, r.target_team_id, r.reason])
    );
  } else {
    res.status(400).json({ error: 'Unknown export type' });
    return;
  }

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="fullhouse-${type}.csv"`);
  res.send(csv);
});
