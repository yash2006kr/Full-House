import { Router } from 'express';
import { db, withTransaction } from '../db.js';
import { randomId, requireStaffAuth } from '../security.js';
import {
  evaluateTeamTaskStates,
  getEventSettings,
  getPrimaryEvent,
  getPublicLeaderboard,
  getTeamSanitizedState,
  processTaskCompletionSideEffects,
  recordActivity,
} from '../engine.js';
import { realtime } from '../realtime.js';

export const volunteerRouter = Router();

volunteerRouter.use(requireStaffAuth(['STATION_VOLUNTEER', 'EVENT_ADMIN', 'SUPER_ADMIN']));

// List stations & tasks assigned to each station (plus volunteer's default station)
volunteerRouter.get('/stations', (req, res) => {
  const event = getPrimaryEvent();
  const stations = db.prepare('SELECT * FROM stations WHERE event_id = ? ORDER BY code ASC').all(event.id) as Array<{
    id: string;
    code: string;
    name: string;
    location_label: string;
    description: string;
  }>;

  const tasks = db
    .prepare("SELECT id, code, title, prompt, station_id FROM tasks WHERE event_id = ? AND validation_type = 'PHYSICAL' ORDER BY code ASC")
    .all(event.id) as Array<{ id: string; code: string; title: string; prompt: string; station_id: string | null }>;

  res.json({
    assignedStationId: req.staffAuth!.assignedStationId,
    role: req.staffAuth!.role,
    stations: stations.map((s) => ({
      ...s,
      tasks: tasks.filter((t) => t.station_id === s.id),
    })),
  });
});

// Search teams by code or name (for QR scan or manual lookup)
volunteerRouter.get('/teams/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  const event = getPrimaryEvent();
  const teams = q
    ? (db
        .prepare(`
          SELECT id, team_code as teamCode, name, state, qualification_status as qualificationStatus
          FROM teams
          WHERE event_id = ? AND (UPPER(team_code) LIKE UPPER(?) OR UPPER(name) LIKE UPPER(?))
          ORDER BY name ASC
          LIMIT 25
        `)
        .all(event.id, `%${q}%`, `%${q}%`) as Array<Record<string, unknown>>)
    : (db
        .prepare(`
          SELECT id, team_code as teamCode, name, state, qualification_status as qualificationStatus
          FROM teams
          WHERE event_id = ?
          ORDER BY name ASC
          LIMIT 50
        `)
        .all(event.id) as Array<Record<string, unknown>>);

  res.json({ teams });
});

// Inspect eligible physical tasks for a specific team (filtered to station if provided)
volunteerRouter.get('/team/:teamId/eligible', (req, res) => {
  const event = getPrimaryEvent();
  const stationId = typeof req.query.stationId === 'string' ? req.query.stationId : req.staffAuth!.assignedStationId;
  const team = db
    .prepare('SELECT id, team_code as teamCode, name, state, qualification_status as qualificationStatus FROM teams WHERE id = ? OR UPPER(team_code) = UPPER(?)')
    .get(req.params.teamId, req.params.teamId) as
    | { id: string; teamCode: string; name: string; state: string; qualificationStatus: string }
    | undefined;

  if (!team) {
    res.status(404).json({ error: 'Team not found', code: 'NOT_FOUND' });
    return;
  }

  // Enforce station lock for Station Volunteers
  if (req.staffAuth!.role === 'STATION_VOLUNTEER' && req.staffAuth!.assignedStationId && stationId && stationId !== req.staffAuth!.assignedStationId) {
    res.status(403).json({ error: 'Volunteers may only inspect their assigned station.', code: 'FORBIDDEN_STATION' });
    return;
  }

  const allTasks = evaluateTeamTaskStates(event.id, team.id);
  const physicalTasks = allTasks.filter((t) => t.validationType === 'PHYSICAL');

  // Also get raw task metadata for tasks assigned to this station so volunteer sees which are locked vs eligible
  const rawStationTasks = stationId
    ? (db
        .prepare("SELECT id, code, title, prompt, station_id FROM tasks WHERE event_id = ? AND station_id = ? AND validation_type = 'PHYSICAL'")
        .all(event.id, stationId) as Array<{ id: string; code: string; title: string; prompt: string; station_id: string }>)
    : (db
        .prepare("SELECT id, code, title, prompt, station_id FROM tasks WHERE event_id = ? AND validation_type = 'PHYSICAL'")
        .all(event.id) as Array<{ id: string; code: string; title: string; prompt: string; station_id: string }>);

  const evalMap = new Map(physicalTasks.map((t) => [t.id, t]));

  const stationTasks = rawStationTasks.map((rt) => {
    const ev = evalMap.get(rt.id);
    const status = ev?.status || 'LOCKED';
    const eligible = status === 'PENDING_VERIFICATION' || status === 'AVAILABLE';
    return {
      taskId: rt.id,
      code: rt.code,
      title: rt.title,
      prompt: rt.prompt,
      stationId: rt.station_id,
      status,
      eligible: eligible && event.status === 'RUNNING' && team.state !== 'ELIMINATED' && team.state !== 'EXPIRED',
      completedAt: ev?.completedAt || null,
    };
  });

  res.json({ team, eventStatus: event.status, tasks: stationTasks });
});

// Approve or Reject physical task verification
volunteerRouter.post('/approve', (req, res) => {
  const { teamId, taskId, stationId, decision, notes, idempotencyKey } = req.body as {
    teamId?: string;
    taskId?: string;
    stationId?: string;
    decision?: 'APPROVED' | 'REJECTED';
    notes?: string;
    idempotencyKey?: string;
  };

  if (!teamId || !taskId || !decision || !['APPROVED', 'REJECTED'].includes(decision)) {
    res.status(400).json({ error: 'teamId, taskId, and decision (APPROVED|REJECTED) are required', code: 'INVALID_INPUT' });
    return;
  }

  const event = getPrimaryEvent();
  const settings = getEventSettings(event.id);
  if (event.status !== 'RUNNING') {
    res.status(409).json({ error: `Cannot verify tasks while event is ${event.status}.`, code: 'EVENT_NOT_RUNNING' });
    return;
  }
  if (event.winner_team_id && settings.gameplay.stopSubmissionsAfterWinner) {
    res.status(409).json({ error: 'Competition already has an official winner.', code: 'WINNER_ALREADY_DECLARED' });
    return;
  }

  if (idempotencyKey) {
    const cached = db
      .prepare('SELECT response_json FROM idempotency_keys WHERE key = ?')
      .get(`vol:${req.staffAuth!.staffId}:${idempotencyKey}`) as { response_json: string } | undefined;
    if (cached) {
      res.json(JSON.parse(cached.response_json));
      return;
    }
  }

  const result = withTransaction(() => {
    const team = db
      .prepare('SELECT id, name, state FROM teams WHERE id = ? AND event_id = ?')
      .get(teamId, event.id) as { id: string; name: string; state: string } | undefined;
    if (!team) {
      return { status: 404, body: { error: 'Team not found', code: 'NOT_FOUND' } };
    }
    if (team.state === 'ELIMINATED' || team.state === 'EXPIRED') {
      return { status: 409, body: { error: `Team is ${team.state} and cannot receive approvals.`, code: 'TEAM_INELIGIBLE' } };
    }

    const task = db
      .prepare('SELECT id, code, title, validation_type, station_id FROM tasks WHERE id = ? AND event_id = ?')
      .get(taskId, event.id) as { id: string; code: string; title: string; validation_type: string; station_id: string | null } | undefined;
    if (!task || task.validation_type !== 'PHYSICAL') {
      return { status: 400, body: { error: 'Task is not a physical volunteer-verified task.', code: 'INVALID_TASK' } };
    }

    // Enforce station ownership for Station Volunteer role
    if (req.staffAuth!.role === 'STATION_VOLUNTEER') {
      const volStation = req.staffAuth!.assignedStationId || stationId;
      if (!volStation || task.station_id !== volStation) {
        return {
          status: 403,
          body: { error: 'You are not authorized to verify tasks outside your assigned station.', code: 'FORBIDDEN_STATION' },
        };
      }
    }

    const evalTasks = evaluateTeamTaskStates(event.id, team.id);
    const evalTask = evalTasks.find((t) => t.id === task.id);
    if (!evalTask || evalTask.status === 'LOCKED') {
      return {
        status: 409,
        body: { error: 'This task is still locked for this team (checkpoint not finalized or sequential tasks pending).', code: 'TASK_LOCKED' },
      };
    }

    if (evalTask.status === 'COMPLETED') {
      return {
        status: 200,
        body: { ok: true, duplicate: true, message: 'Task was already completed for this team (no duplicate increment).' },
      };
    }

    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO volunteer_approvals (id, event_id, team_id, task_id, station_id, volunteer_id, decision, notes, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomId('vapp_'),
      event.id,
      team.id,
      task.id,
      task.station_id,
      req.staffAuth!.staffId,
      decision,
      notes || null,
      idempotencyKey || null,
      now
    );

    if (decision === 'APPROVED') {
      db.prepare(`
        INSERT INTO task_completions (id, team_id, task_id, completed_by_type, verifier_id, notes, revoked, completed_at)
        VALUES (?, ?, ?, 'VOLUNTEER', ?, ?, 0, ?)
        ON CONFLICT(team_id, task_id) DO UPDATE SET revoked = 0, completed_by_type = 'VOLUNTEER', verifier_id = excluded.verifier_id, notes = excluded.notes, completed_at = excluded.completed_at
      `).run(randomId('cmp_'), team.id, task.id, req.staffAuth!.staffId, notes || null, now);

      const sideEffects = processTaskCompletionSideEffects(event.id, team.id, task.id, req.staffAuth!.staffId);
      recordActivity(event.id, team.id, 'VOLUNTEER_APPROVED', `${req.staffAuth!.displayName} verified ${task.code} (${task.title}) for ${team.name}`, {
        taskCode: task.code,
        volunteerId: req.staffAuth!.staffId,
      });

      const body = { ok: true, duplicate: false, decision, sideEffects };
      if (idempotencyKey) {
        db.prepare('INSERT OR IGNORE INTO idempotency_keys (key, scope, response_json, created_at) VALUES (?, ?, ?, ?)').run(
          `vol:${req.staffAuth!.staffId}:${idempotencyKey}`,
          'vol_approve',
          JSON.stringify(body),
          now
        );
      }
      return { status: 200, body };
    } else {
      recordActivity(event.id, team.id, 'VOLUNTEER_REJECTED', `${req.staffAuth!.displayName} rejected attempt on ${task.code} for ${team.name}`, {
        taskCode: task.code,
        notes,
      });
      return { status: 200, body: { ok: true, duplicate: false, decision } };
    }
  });

  if (result.status === 200 && (result.body as { decision?: string }).decision === 'APPROVED') {
    realtime.sendToTeam(teamId, 'team:state', getTeamSanitizedState(teamId));
    realtime.broadcastAll('leaderboard:update', getPublicLeaderboard(event.id));
    realtime.broadcastAdmin('admin:activity', { teamId, taskId });
  }

  res.status(result.status).json(result.body);
});

volunteerRouter.get('/history', (req, res) => {
  const event = getPrimaryEvent();
  const isVol = req.staffAuth!.role === 'STATION_VOLUNTEER';
  const rows = isVol
    ? db
        .prepare(`
          SELECT va.*, t.name as teamName, t.team_code as teamCode, tsk.code as taskCode, tsk.title as taskTitle, s.name as stationName, su.display_name as volunteerName
          FROM volunteer_approvals va
          JOIN teams t ON t.id = va.team_id
          JOIN tasks tsk ON tsk.id = va.task_id
          LEFT JOIN stations s ON s.id = va.station_id
          JOIN staff_users su ON su.id = va.volunteer_id
          WHERE va.event_id = ? AND (va.volunteer_id = ? OR va.station_id = ?)
          ORDER BY va.created_at DESC
          LIMIT 100
        `)
        .all(event.id, req.staffAuth!.staffId, req.staffAuth!.assignedStationId)
    : db
        .prepare(`
          SELECT va.*, t.name as teamName, t.team_code as teamCode, tsk.code as taskCode, tsk.title as taskTitle, s.name as stationName, su.display_name as volunteerName
          FROM volunteer_approvals va
          JOIN teams t ON t.id = va.team_id
          JOIN tasks tsk ON tsk.id = va.task_id
          LEFT JOIN stations s ON s.id = va.station_id
          JOIN staff_users su ON su.id = va.volunteer_id
          WHERE va.event_id = ?
          ORDER BY va.created_at DESC
          LIMIT 200
        `)
        .all(event.id);

  res.json({ history: rows });
});
