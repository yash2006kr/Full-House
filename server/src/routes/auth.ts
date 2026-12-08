import { Router } from 'express';
import { db, withTransaction } from '../db.js';
import {
  checkRateLimit,
  extractBearerToken,
  hashSecret,
  hmacLookup,
  randomId,
  randomOpaqueToken,
  rateLimitMiddleware,
  requireTeamAuth,
  sha256,
  signToken,
  verifySecret,
  verifyToken,
} from '../security.js';
import { broadcastEventStateUpdate, getEventById, recordActivity } from '../engine.js';
import { realtime } from '../realtime.js';

export const authRouter = Router();

// Participant Team Login: Team Leader Email + Common Team Access Code
authRouter.post('/team', rateLimitMiddleware(200, 60_000, 'login-team-ip'), (req, res) => {
  const { leaderEmail, accessCode, pin, deviceInfo } = req.body as {
    leaderEmail?: string;
    accessCode?: string;
    pin?: string;
    deviceInfo?: string;
  };

  const submittedCode = (accessCode ?? pin ?? '').trim();
  const submittedEmail = (leaderEmail ?? '').trim().toLowerCase();

  if (submittedEmail) {
    const emailLimit = checkRateLimit(`login-team-email:${submittedEmail}`, 15, 60_000);
    if (!emailLimit.allowed) {
      res.status(429).json({
        error: `Too many login attempts for this email. Wait ${emailLimit.retryAfterSec}s.`,
        code: 'RATE_LIMITED',
      });
      return;
    }
  }

  if (!submittedCode || !submittedEmail) {
    res.status(400).json({
      error: 'Team Leader Email and Common 4-Digit Access Code are required.',
      code: 'INVALID_INPUT',
    });
    return;
  }

  if (!/^\d{4}$/.test(submittedCode)) {
    res.status(400).json({
      error: 'Common Team Access Code must be exactly 4 digits.',
      code: 'INVALID_CODE_FORMAT',
    });
    return;
  }

  const candidates = db
    .prepare(`
      SELECT t.id, t.event_id, t.team_code, t.name, t.leader_email, t.state, t.is_demo,
             e.status as event_status, e.common_access_code_hash
      FROM teams t
      JOIN events e ON e.id = t.event_id
      WHERE LOWER(t.leader_email) = ?
      ORDER BY t.is_demo ASC, t.created_at ASC
    `)
    .all(submittedEmail) as Array<{
    id: string;
    event_id: string;
    team_code: string;
    name: string;
    leader_email: string;
    state: string;
    is_demo: number;
    event_status: string;
    common_access_code_hash: string | null;
  }>;

  const team = candidates.find(
    (c) => Boolean(c.common_access_code_hash) && verifySecret(submittedCode, c.common_access_code_hash!)
  );

  if (!team) {
    res.status(401).json({ error: 'Invalid Team Leader Email or Common Team Access Code.', code: 'INVALID_CREDENTIALS' });
    return;
  }

  const now = new Date().toISOString();

  const result = withTransaction(() => {
    if (team.event_status === 'RUNNING' && team.state === 'REGISTERED') {
      db.prepare(`UPDATE teams SET state = 'UNLOCK_ACTIVE', unlock_started_at = COALESCE(unlock_started_at, ?), updated_at = ? WHERE id = ?`).run(
        now,
        now,
        team.id
      );
    }

    const sessionId = randomId('ses_');
    const rawSessionSeed = randomOpaqueToken(16);
    db.prepare(`
      INSERT INTO team_sessions (id, team_id, token_hash, device_info, ip_address, revoked, last_seen_at, created_at)
      VALUES (?, ?, ?, ?, ?, 0, ?, ?)
    `).run(sessionId, team.id, sha256(rawSessionSeed), deviceInfo || 'web', req.ip || 'unknown', now, now);

    db.prepare(
      'UPDATE teams SET logged_in_at = COALESCE(logged_in_at, ?), last_activity_at = ?, last_heartbeat_at = ?, updated_at = ? WHERE id = ?'
    ).run(now, now, now, now, team.id);
    recordActivity(team.event_id, team.id, 'TEAM_LOGIN', `${team.name} signed in and connected`, { sessionId, isDemo: team.is_demo === 1 });

    const token = signToken({
      kind: 'team',
      teamId: team.id,
      eventId: team.event_id,
      sessionId,
    });

    return { token, sessionId };
  });

  broadcastEventStateUpdate(team.event_id);
  res.json({
    token: result.token,
    sessionId: result.sessionId,
    team: { id: team.id, teamCode: team.team_code, name: team.name, isDemo: team.is_demo === 1 },
  });
});

// Single-field Administrator Access Code login
authRouter.post('/admin', rateLimitMiddleware(10, 60_000, 'login-admin'), (req, res) => {
  const { accessCode } = req.body as { accessCode?: string };
  if (!accessCode || !accessCode.trim()) {
    res.status(400).json({ error: 'Administrator Access Code is required.', code: 'INVALID_INPUT' });
    return;
  }

  const code = accessCode.trim();
  const lookupHmac = hmacLookup(`staff_code:${code}`);
  const staff = db
    .prepare("SELECT * FROM staff_users WHERE access_code_hmac = ? AND role IN ('SUPER_ADMIN', 'EVENT_ADMIN') AND deleted_at IS NULL")
    .get(lookupHmac) as
    | {
        id: string;
        event_id: string;
        username: string;
        display_name: string;
        role: 'SUPER_ADMIN' | 'EVENT_ADMIN';
        password_hash: string;
        assigned_station_id: string | null;
        active: number;
      }
    | undefined;

  if (!staff || staff.active !== 1 || !verifySecret(code, staff.password_hash)) {
    res.status(401).json({ error: 'Invalid Administrator Access Code.', code: 'INVALID_CREDENTIALS' });
    return;
  }

  const token = signToken({
    kind: 'staff',
    staffId: staff.id,
    eventId: staff.event_id,
    username: staff.username,
    displayName: staff.display_name,
    role: staff.role,
    assignedStationId: null,
  });

  res.json({
    token,
    staff: {
      id: staff.id,
      username: staff.username,
      displayName: staff.display_name,
      role: staff.role,
      assignedStationId: null,
    },
  });
});

// Single-field Volunteer Access Code login
authRouter.post('/volunteer', rateLimitMiddleware(15, 60_000, 'login-volunteer'), (req, res) => {
  const { accessCode } = req.body as { accessCode?: string };
  if (!accessCode || !accessCode.trim()) {
    res.status(400).json({ error: 'Volunteer Access Code is required.', code: 'INVALID_INPUT' });
    return;
  }

  const code = accessCode.trim();
  const lookupHmac = hmacLookup(`staff_code:${code}`);
  const staff = db
    .prepare("SELECT * FROM staff_users WHERE access_code_hmac = ? AND role = 'STATION_VOLUNTEER' AND deleted_at IS NULL")
    .get(lookupHmac) as
    | {
        id: string;
        event_id: string;
        username: string;
        display_name: string;
        role: 'STATION_VOLUNTEER';
        password_hash: string;
        assigned_station_id: string | null;
        active: number;
      }
    | undefined;

  if (!staff || staff.active !== 1 || !verifySecret(code, staff.password_hash)) {
    res.status(401).json({ error: 'Invalid or revoked Volunteer Access Code.', code: 'INVALID_CREDENTIALS' });
    return;
  }

  const token = signToken({
    kind: 'staff',
    staffId: staff.id,
    eventId: staff.event_id,
    username: staff.username,
    displayName: staff.display_name,
    role: staff.role,
    assignedStationId: staff.assigned_station_id,
  });

  res.json({
    token,
    staff: {
      id: staff.id,
      username: staff.username,
      displayName: staff.display_name,
      role: staff.role,
      assignedStationId: staff.assigned_station_id,
    },
  });
});

authRouter.post('/logout', (req, res) => {
  const token = extractBearerToken(req);
  if (token) {
    const payload = verifyToken(token);
    if (payload?.kind === 'team') {
      db.prepare('UPDATE team_sessions SET revoked = 1 WHERE id = ?').run(payload.sessionId);
      realtime.disconnectTeamSession(payload.sessionId);
      try {
        getEventById(payload.eventId);
        broadcastEventStateUpdate(payload.eventId);
      } catch {
        // ignore if event missing
      }
    }
  }
  res.json({ ok: true });
});

authRouter.get('/me', (req, res) => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired token' });
    return;
  }
  if (payload.kind === 'team') {
    const session = db
      .prepare('SELECT revoked FROM team_sessions WHERE id = ?')
      .get(payload.sessionId) as { revoked: number } | undefined;
    if (!session || session.revoked === 1) {
      res.status(401).json({ error: 'Session revoked', code: 'SESSION_REVOKED' });
      return;
    }
    const team = db
      .prepare('SELECT id, team_code, name, state FROM teams WHERE id = ?')
      .get(payload.teamId) as { id: string; team_code: string; name: string; state: string } | undefined;
    res.json({ kind: 'team', team });
    return;
  }

  if (payload.kind !== 'staff') {
    res.status(401).json({ error: 'Invalid session token type' });
    return;
  }

  const staff = db
    .prepare(`
      SELECT su.id, su.username, su.display_name as displayName, su.role,
             su.assigned_station_id as assignedStationId, su.active, su.deleted_at,
             st.name as stationName, st.location_label as stationLocation
      FROM staff_users su
      LEFT JOIN stations st ON st.id = su.assigned_station_id
      WHERE su.id = ?
    `)
    .get(payload.staffId) as { active: number; deleted_at: string | null } | undefined;
  if (!staff || staff.active !== 1 || staff.deleted_at) {
    res.status(403).json({ error: 'Staff account inactive or revoked' });
    return;
  }
  res.json({ kind: 'staff', staff });
});

authRouter.post('/team/heartbeat', requireTeamAuth, (_req, res) => {
  res.json({ ok: true, serverTime: new Date().toISOString() });
});

export { hashSecret };
