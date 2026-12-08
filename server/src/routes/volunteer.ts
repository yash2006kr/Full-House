import { Router } from 'express';
import { db, withTransaction } from '../db.js';
import { randomId, rateLimitMiddleware, requireStaffAuth, verifyToken } from '../security.js';
import {
  broadcastEventStateUpdate,
  evaluateTeamTaskStates,
  getDemoEvent,
  getEventById,
  getEventSettings,
  getPrimaryEvent,
  getTeamSanitizedState,
  processTaskCompletionSideEffects,
  recordActivity,
  touchTeamActivity,
} from '../engine.js';
import { realtime } from '../realtime.js';

export const volunteerRouter = Router();

volunteerRouter.use(requireStaffAuth(['STATION_VOLUNTEER', 'EVENT_ADMIN', 'SUPER_ADMIN']));

function logScanAttempt(params: {
  eventId: string;
  volunteerId: string;
  volunteerName: string;
  stationId: string | null;
  teamId?: string | null;
  teamName?: string | null;
  taskId?: string | null;
  taskCode?: string | null;
  taskTitle?: string | null;
  outcome: string;
  message: string;
}) {
  db.prepare(`
    INSERT INTO volunteer_scan_logs (
      id, event_id, volunteer_id, volunteer_name, station_id,
      team_id, team_name, task_id, task_code, task_title, outcome, message, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    randomId('vscan_'),
    params.eventId,
    params.volunteerId,
    params.volunteerName,
    params.stationId,
    params.teamId ?? null,
    params.teamName ?? null,
    params.taskId ?? null,
    params.taskCode ?? null,
    params.taskTitle ?? null,
    params.outcome,
    params.message,
    new Date().toISOString()
  );
}

// Volunteer station metadata (does NOT expose team lists or manual selection controls)
volunteerRouter.get('/me', (req, res) => {
  const station = req.staffAuth!.assignedStationId
    ? (db
        .prepare('SELECT id, code, name, location_label as locationLabel FROM stations WHERE id = ?')
        .get(req.staffAuth!.assignedStationId) as { id: string; code: string; name: string; locationLabel: string } | undefined)
    : null;

  res.json({
    volunteer: {
      id: req.staffAuth!.staffId,
      displayName: req.staffAuth!.displayName,
      role: req.staffAuth!.role,
      station,
    },
  });
});

// QR-ONLY AUTOMATIC VERIFICATION
// Accepts ONLY { qrToken } decoded from the team's physical task QR code.
volunteerRouter.post('/scan', rateLimitMiddleware(60, 60_000, 'vol-scan'), (req, res) => {
  const { qrToken } = req.body as { qrToken?: string };
  const liveEvent = getPrimaryEvent();
  const staff = req.staffAuth!;

  if (!qrToken || typeof qrToken !== 'string') {
    logScanAttempt({
      eventId: liveEvent.id,
      volunteerId: staff.staffId,
      volunteerName: staff.displayName,
      stationId: staff.assignedStationId,
      outcome: 'INVALID_QR',
      message: 'Empty or unreadable QR payload.',
    });
    res.status(400).json({ outcome: 'INVALID_QR', error: 'Invalid QR code.' });
    return;
  }

  const rawQr = qrToken.trim();
  const isCompact = rawQr.startsWith('FH1:');
  const decodedRaw = isCompact ? null : verifyToken(rawQr);
  const decoded = decodedRaw?.kind === 'qr_verify' ? decodedRaw : null;

  let compactRow:
    | {
        id: string;
        event_id: string;
        team_id: string;
        task_id: string;
        expires_at: string;
        consumed_at: string | null;
      }
    | undefined;
  let targetEvent: ReturnType<typeof getPrimaryEvent> | null = null;

  if (isCompact) {
    compactRow = db
      .prepare('SELECT id, event_id, team_id, task_id, expires_at, consumed_at FROM qr_verification_tokens WHERE token_jti = ?')
      .get(rawQr) as typeof compactRow;
    if (compactRow) {
      try {
        targetEvent = getEventById(compactRow.event_id);
      } catch {
        targetEvent = null;
      }
    }
  } else if (decoded) {
    try {
      targetEvent = getEventById(decoded.eventId);
    } catch {
      targetEvent = null;
    }
  }

  if ((!isCompact && !decoded) || !targetEvent) {
    // Check if JWT expired vs tampered
    let outcome = 'INVALID_QR';
    let msg = 'Invalid or unrecognizable QR verification code.';
    if (!isCompact) {
      try {
        const parts = rawQr.split('.');
        if (parts.length === 2) {
          const raw = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { kind?: string; exp?: number };
          if (raw.kind === 'qr_verify' && typeof raw.exp === 'number' && raw.exp < Math.floor(Date.now() / 1000)) {
            outcome = 'EXPIRED_QR';
            msg = 'QR code expired. Ask the team to tap Request Verification QR again.';
          }
        }
      } catch {}
    }

    logScanAttempt({
      eventId: liveEvent.id,
      volunteerId: staff.staffId,
      volunteerName: staff.displayName,
      stationId: staff.assignedStationId,
      outcome,
      message: msg,
    });
    res.status(400).json({ outcome, error: msg });
    return;
  }

  const event = targetEvent;
  const settings = getEventSettings(event.id);
  const lookupJti = compactRow ? rawQr : decoded!.jti;
  const resolvedTeamId = compactRow ? compactRow.team_id : decoded!.teamId;
  const resolvedTaskId = compactRow ? compactRow.task_id : decoded!.taskId;

  const result = withTransaction(() => {
    const tokenRow = db
      .prepare('SELECT * FROM qr_verification_tokens WHERE token_jti = ?')
      .get(lookupJti) as
      | {
          id: string;
          team_id: string;
          task_id: string;
          expires_at: string;
          consumed_at: string | null;
        }
      | undefined;

    const team = db
      .prepare('SELECT id, name, state FROM teams WHERE id = ? AND event_id = ?')
      .get(resolvedTeamId, event.id) as { id: string; name: string; state: string } | undefined;

    const task = db
      .prepare('SELECT id, code, title, validation_type, station_id FROM tasks WHERE id = ? AND event_id = ?')
      .get(resolvedTaskId, event.id) as { id: string; code: string; title: string; validation_type: string; station_id: string | null } | undefined;

    if (!tokenRow || !team || !task || task.validation_type !== 'PHYSICAL') {
      logScanAttempt({
        eventId: event.id,
        volunteerId: staff.staffId,
        volunteerName: staff.displayName,
        stationId: staff.assignedStationId,
        teamId: team?.id,
        teamName: team?.name,
        taskId: task?.id,
        taskCode: task?.code,
        taskTitle: task?.title,
        outcome: 'INVALID_QR',
        message: 'Verification token does not match an active physical task.',
      });
      return { status: 400, body: { outcome: 'INVALID_QR', error: 'Invalid task QR token.' } };
    }

    // Check if task was already completed first -> return ALREADY VERIFIED cleanly
    const existingCompletion = db
      .prepare('SELECT id, completed_at FROM task_completions WHERE team_id = ? AND task_id = ? AND revoked = 0')
      .get(team.id, task.id) as { id: string; completed_at: string } | undefined;

    if (existingCompletion) {
      const msg = `ALREADY VERIFIED — ${team.name} already completed ${task.code} (${task.title}).`;
      logScanAttempt({
        eventId: event.id,
        volunteerId: staff.staffId,
        volunteerName: staff.displayName,
        stationId: staff.assignedStationId,
        teamId: team.id,
        teamName: team.name,
        taskId: task.id,
        taskCode: task.code,
        taskTitle: task.title,
        outcome: 'ALREADY_VERIFIED',
        message: msg,
      });
      return {
        status: 200,
        body: {
          ok: true,
          alreadyVerified: true,
          outcome: 'ALREADY_VERIFIED',
          message: msg,
          teamName: team.name,
          taskCode: task.code,
          taskTitle: task.title,
        },
      };
    }

    if (tokenRow.consumed_at) {
      const msg = 'QR code has already been used. Ask the team to generate a fresh QR if needed.';
      logScanAttempt({
        eventId: event.id,
        volunteerId: staff.staffId,
        volunteerName: staff.displayName,
        stationId: staff.assignedStationId,
        teamId: team.id,
        teamName: team.name,
        taskId: task.id,
        taskCode: task.code,
        taskTitle: task.title,
        outcome: 'ALREADY_USED',
        message: msg,
      });
      return { status: 409, body: { outcome: 'ALREADY_USED', error: msg } };
    }

    if (new Date(tokenRow.expires_at).getTime() < Date.now()) {
      const msg = 'QR code expired. Ask the team to refresh their QR code.';
      logScanAttempt({
        eventId: event.id,
        volunteerId: staff.staffId,
        volunteerName: staff.displayName,
        stationId: staff.assignedStationId,
        teamId: team.id,
        teamName: team.name,
        taskId: task.id,
        taskCode: task.code,
        taskTitle: task.title,
        outcome: 'EXPIRED_QR',
        message: msg,
      });
      return { status: 410, body: { outcome: 'EXPIRED_QR', error: msg } };
    }

    if (event.status !== 'RUNNING') {
      return { status: 409, body: { outcome: 'EVENT_NOT_RUNNING', error: `Event is currently ${event.status}.` } };
    }
    if (event.winner_team_id && settings.gameplay.stopSubmissionsAfterWinner) {
      return { status: 409, body: { outcome: 'EVENT_ENDED', error: 'A winner has already been declared.' } };
    }
    if (team.state === 'ELIMINATED' || team.state === 'EXPIRED') {
      const msg = `${team.name} is ${team.state} and no longer eligible.`;
      logScanAttempt({
        eventId: event.id,
        volunteerId: staff.staffId,
        volunteerName: staff.displayName,
        stationId: staff.assignedStationId,
        teamId: team.id,
        teamName: team.name,
        taskId: task.id,
        taskCode: task.code,
        taskTitle: task.title,
        outcome: 'TEAM_INELIGIBLE',
        message: msg,
      });
      return { status: 409, body: { outcome: 'TEAM_INELIGIBLE', error: msg } };
    }

    // Enforce volunteer's assigned station if they are locked to a specific station (match by station code across live/demo)
    if (staff.role === 'STATION_VOLUNTEER' && staff.assignedStationId) {
      const assignedSt = db.prepare('SELECT code FROM stations WHERE id = ?').get(staff.assignedStationId) as { code: string } | undefined;
      const taskSt = task.station_id
        ? (db.prepare('SELECT code, name FROM stations WHERE id = ?').get(task.station_id) as { code: string; name: string } | undefined)
        : undefined;
      if (!assignedSt || !taskSt || assignedSt.code !== taskSt.code) {
        const msg = `${task.code} belongs to ${taskSt?.name || 'another station'}, not your assigned station.`;
        logScanAttempt({
          eventId: event.id,
          volunteerId: staff.staffId,
          volunteerName: staff.displayName,
          stationId: staff.assignedStationId,
          teamId: team.id,
          teamName: team.name,
          taskId: task.id,
          taskCode: task.code,
          taskTitle: task.title,
          outcome: 'WRONG_STATION',
          message: msg,
        });
        return { status: 403, body: { outcome: 'WRONG_STATION', error: msg } };
      }
    }

    const evalTasks = evaluateTeamTaskStates(event.id, team.id);
    const evalTask = evalTasks.find((t) => t.id === task.id);
    if (!evalTask || evalTask.status === 'LOCKED') {
      const msg = `${task.code} is not unlocked yet for ${team.name}.`;
      logScanAttempt({
        eventId: event.id,
        volunteerId: staff.staffId,
        volunteerName: staff.displayName,
        stationId: staff.assignedStationId,
        teamId: team.id,
        teamName: team.name,
        taskId: task.id,
        taskCode: task.code,
        taskTitle: task.title,
        outcome: 'TASK_LOCKED',
        message: msg,
      });
      return { status: 409, body: { outcome: 'TASK_LOCKED', error: msg } };
    }

    // Consume token + record approval + mark completion atomically
    const now = new Date().toISOString();
    const consumeRes = db
      .prepare('UPDATE qr_verification_tokens SET consumed_at = ?, consumed_by_volunteer_id = ? WHERE id = ? AND consumed_at IS NULL')
      .run(now, staff.staffId, tokenRow.id);

    if (consumeRes.changes === 0) {
      return { status: 409, body: { outcome: 'ALREADY_USED', error: 'QR token was just consumed.' } };
    }

    db.prepare(`
      INSERT INTO volunteer_approvals (
        id, event_id, team_id, task_id, station_id, volunteer_id,
        volunteer_name_snapshot, qr_token_id, decision, notes, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', 'Verified via QR scan', ?)
    `).run(randomId('vapp_'), event.id, team.id, task.id, task.station_id, staff.staffId, staff.displayName, tokenRow.id, now);

    db.prepare(`
      INSERT INTO task_completions (id, team_id, task_id, completed_by_type, verifier_id, notes, revoked, completed_at)
      VALUES (?, ?, ?, 'VOLUNTEER', ?, 'QR scan verified', 0, ?)
      ON CONFLICT(team_id, task_id) DO UPDATE SET revoked = 0, completed_by_type = 'VOLUNTEER', verifier_id = excluded.verifier_id, completed_at = excluded.completed_at
    `).run(randomId('cmp_'), team.id, task.id, staff.staffId, now);

    const sideEffects = processTaskCompletionSideEffects(event.id, team.id, task.id, staff.staffId);
    touchTeamActivity(team.id);
    const successMsg = `Approved ${task.code} (${task.title}) for ${team.name}`;

    logScanAttempt({
      eventId: event.id,
      volunteerId: staff.staffId,
      volunteerName: staff.displayName,
      stationId: task.station_id,
      teamId: team.id,
      teamName: team.name,
      taskId: task.id,
      taskCode: task.code,
      taskTitle: task.title,
      outcome: 'APPROVED',
      message: successMsg,
    });

    recordActivity(event.id, team.id, 'VOLUNTEER_APPROVED', `${team.name} completed ${task.code} (${task.title}) via QR verification`, {
      taskCode: task.code,
      taskTitle: task.title,
      volunteerId: staff.staffId,
      volunteerName: staff.displayName,
    });

    return {
      status: 200,
      teamId: team.id,
      taskId: task.id,
      body: {
        ok: true,
        alreadyVerified: false,
        outcome: 'APPROVED',
        message: successMsg,
        teamName: team.name,
        taskCode: task.code,
        taskTitle: task.title,
        sideEffects,
      },
    };
  });

  realtime.broadcastVolunteers('volunteer:scan_update', {
    volunteerId: staff.staffId,
    outcome: (result.body as { outcome?: string }).outcome,
    isDemo: event.is_demo === 1,
  });
  if (result.status === 200 && !(result.body as { alreadyVerified?: boolean }).alreadyVerified && 'teamId' in result && result.teamId) {
    realtime.sendToTeam(result.teamId, 'team:state', getTeamSanitizedState(result.teamId));
    broadcastEventStateUpdate(event.id);
  } else if (event.is_demo === 0) {
    realtime.broadcastAdmin('admin:activity', { scanAttempt: true });
  }

  res.status(result.status).json({ ...(result.body as object), isDemo: event.is_demo === 1 });
});

// Volunteer-specific scan history (only scans performed by this volunteer, scoped cleanly to Live or Demo env)
volunteerRouter.get('/history', (req, res) => {
  const isDemoReq = req.header('x-fh-environment') === 'demo' || req.query.env === 'demo';
  const event = isDemoReq ? getDemoEvent() : getPrimaryEvent();
  const rows = db
    .prepare(`
      SELECT id, team_name as teamName, task_code as taskCode, task_title as taskTitle,
             outcome, message, created_at as createdAt
      FROM volunteer_scan_logs
      WHERE event_id = ? AND volunteer_id = ?
      ORDER BY created_at DESC
      LIMIT 100
    `)
    .all(event.id, req.staffAuth!.staffId) as Array<{
    id: string;
    teamName: string | null;
    taskCode: string | null;
    taskTitle: string | null;
    outcome: string;
    message: string;
    createdAt: string;
  }>;

  res.json({
    approvedScans: rows.filter((r) => r.outcome === 'APPROVED'),
    otherScans: rows.filter((r) => r.outcome !== 'APPROVED'),
    allScans: rows,
  });
});
