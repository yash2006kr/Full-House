import { Router } from 'express';
import { db, withTransaction } from '../db.js';
import {
  extractBearerToken,
  hashSecret,
  randomId,
  randomOpaqueToken,
  rateLimitMiddleware,
  requireTeamAuth,
  sha256,
  signToken,
  verifySecret,
  verifyToken,
} from '../security.js';
import { getPrimaryEvent, recordActivity } from '../engine.js';

export const authRouter = Router();

// Participant team login with teamCode + private PIN
authRouter.post('/team', rateLimitMiddleware(20, 60_000, 'login-team'), (req, res) => {
  const { teamCode, pin, deviceInfo } = req.body as { teamCode?: string; pin?: string; deviceInfo?: string };
  if (!teamCode || !pin) {
    res.status(400).json({ error: 'Team ID/code and PIN are required', code: 'INVALID_INPUT' });
    return;
  }

  const normalizedCode = teamCode.trim().toUpperCase();
  const team = db
    .prepare('SELECT id, event_id, team_code, name, pin_hash, state FROM teams WHERE UPPER(team_code) = ?')
    .get(normalizedCode) as
    | { id: string; event_id: string; team_code: string; name: string; pin_hash: string; state: string }
    | undefined;

  if (!team || !verifySecret(pin.trim(), team.pin_hash)) {
    res.status(401).json({ error: 'Invalid team code or PIN', code: 'INVALID_CREDENTIALS' });
    return;
  }

  const event = getPrimaryEvent();
  const now = new Date().toISOString();

  const result = withTransaction(() => {
    // If event is already running and team was still REGISTERED, activate Round 1
    if (event.status === 'RUNNING' && team.state === 'REGISTERED') {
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

    db.prepare('UPDATE teams SET last_heartbeat_at = ?, updated_at = ? WHERE id = ?').run(now, now, team.id);
    recordActivity(team.event_id, team.id, 'TEAM_LOGIN', `${team.name} authenticated and connected`, { sessionId });

    const token = signToken({
      kind: 'team',
      teamId: team.id,
      eventId: team.event_id,
      sessionId,
    });

    return { token, sessionId };
  });

  res.json({
    token: result.token,
    sessionId: result.sessionId,
    team: { id: team.id, teamCode: team.team_code, name: team.name },
  });
});

// Staff login (Super Admin, Event Admin, Station Volunteer)
authRouter.post('/staff', rateLimitMiddleware(20, 60_000, 'login-staff'), (req, res) => {
  const { username, password } = req.body as { username?: string; password?: string };
  if (!username || !password) {
    res.status(400).json({ error: 'Username and password are required', code: 'INVALID_INPUT' });
    return;
  }

  const staff = db
    .prepare('SELECT * FROM staff_users WHERE LOWER(username) = LOWER(?)')
    .get(username.trim()) as
    | {
        id: string;
        event_id: string;
        username: string;
        display_name: string;
        role: 'SUPER_ADMIN' | 'EVENT_ADMIN' | 'STATION_VOLUNTEER';
        password_hash: string;
        assigned_station_id: string | null;
        active: number;
      }
    | undefined;

  if (!staff || staff.active !== 1 || !verifySecret(password, staff.password_hash)) {
    res.status(401).json({ error: 'Invalid staff credentials', code: 'INVALID_CREDENTIALS' });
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

  const staff = db
    .prepare('SELECT id, username, display_name as displayName, role, assigned_station_id as assignedStationId, active FROM staff_users WHERE id = ?')
    .get(payload.staffId) as { active: number } | undefined;
  if (!staff || staff.active !== 1) {
    res.status(403).json({ error: 'Staff inactive' });
    return;
  }
  res.json({ kind: 'staff', staff });
});

authRouter.post('/team/heartbeat', requireTeamAuth, (req, res) => {
  res.json({ ok: true, serverTime: new Date().toISOString() });
});

// Helper used in admin routes if changing password
export { hashSecret };
