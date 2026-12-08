import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { verifyToken } from './security.js';
import { db } from './db.js';

interface ClientMeta {
  ws: WebSocket;
  kind: 'public' | 'team' | 'staff';
  teamId?: string;
  sessionId?: string;
  eventId?: string;
  staffId?: string;
  role?: string;
}

class RealtimeHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<ClientMeta>();
  private presenceHook: ((eventId: string, teamId: string, connected: boolean) => void) | null = null;

  onTeamPresenceChange(cb: (eventId: string, teamId: string, connected: boolean) => void): void {
    this.presenceHook = cb;
  }

  getTeamLiveConnectionCount(teamId: string): number {
    let count = 0;
    for (const c of this.clients) {
      if (c.kind === 'team' && c.teamId === teamId && c.ws.readyState === WebSocket.OPEN) {
        count++;
      }
    }
    return count;
  }

  isTeamWsConnected(teamId: string): boolean {
    return this.getTeamLiveConnectionCount(teamId) > 0;
  }

  attach(server: HttpServer): void {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws, req) => {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const token = url.searchParams.get('token');
      const meta: ClientMeta = { ws, kind: 'public' };
      const now = new Date().toISOString();

      if (token) {
        const payload = verifyToken(token);
        if (payload?.kind === 'team') {
          const session = db
            .prepare('SELECT revoked FROM team_sessions WHERE id = ? AND team_id = ?')
            .get(payload.sessionId, payload.teamId) as { revoked: number } | undefined;
          if (session && session.revoked === 0) {
            meta.kind = 'team';
            meta.teamId = payload.teamId;
            meta.sessionId = payload.sessionId;
            meta.eventId = payload.eventId;
            db.prepare('UPDATE teams SET last_heartbeat_at = ?, updated_at = ? WHERE id = ?').run(now, now, payload.teamId);
            db.prepare('UPDATE team_sessions SET last_seen_at = ? WHERE id = ?').run(now, payload.sessionId);
          }
        } else if (payload?.kind === 'staff') {
          const staff = db
            .prepare('SELECT active, deleted_at FROM staff_users WHERE id = ?')
            .get(payload.staffId) as { active: number; deleted_at: string | null } | undefined;
          if (staff && staff.active === 1 && !staff.deleted_at) {
            meta.kind = 'staff';
            meta.staffId = payload.staffId;
            meta.role = payload.role;
            meta.eventId = payload.eventId;
          }
        }
      }

      this.clients.add(meta);

      ws.send(JSON.stringify({ type: 'connected', kind: meta.kind, serverTime: now }));

      if (meta.kind === 'team' && meta.teamId && meta.eventId && this.presenceHook) {
        this.presenceHook(meta.eventId, meta.teamId, true);
      }

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { type?: string };
          if (msg.type === 'ping') {
            const pingNow = new Date().toISOString();
            if (meta.kind === 'team' && meta.teamId) {
              db.prepare('UPDATE teams SET last_heartbeat_at = ? WHERE id = ?').run(pingNow, meta.teamId);
              if (meta.sessionId) {
                db.prepare('UPDATE team_sessions SET last_seen_at = ? WHERE id = ?').run(pingNow, meta.sessionId);
              }
            }
            ws.send(JSON.stringify({ type: 'pong', serverTime: pingNow }));
          }
        } catch {
          // ignore malformed messages
        }
      });

      ws.on('close', () => {
        this.clients.delete(meta);
        if (meta.kind === 'team' && meta.teamId && meta.eventId) {
          const stillConnected = this.isTeamWsConnected(meta.teamId);
          try {
            if (db.isOpen !== false && !stillConnected) {
              db.prepare('UPDATE teams SET last_heartbeat_at = NULL WHERE id = ?').run(meta.teamId);
            }
            if (db.isOpen !== false && this.presenceHook) {
              this.presenceHook(meta.eventId, meta.teamId, stillConnected);
            }
          } catch {
            // ignore errors during shutdown
          }
        }
      });
    });
  }

  broadcastAll(type: string, payload: unknown): void {
    const packet = JSON.stringify({ type, payload, serverTime: new Date().toISOString() });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN) {
        c.ws.send(packet);
      }
    }
  }

  broadcastAdmin(type: string, payload: unknown): void {
    const packet = JSON.stringify({ type, payload, serverTime: new Date().toISOString() });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.kind === 'staff' && c.role !== 'STATION_VOLUNTEER') {
        c.ws.send(packet);
      }
    }
  }

  broadcastStaffAll(type: string, payload: unknown): void {
    const packet = JSON.stringify({ type, payload, serverTime: new Date().toISOString() });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.kind === 'staff') {
        c.ws.send(packet);
      }
    }
  }

  broadcastVolunteers(type: string, payload: unknown): void {
    const packet = JSON.stringify({ type, payload, serverTime: new Date().toISOString() });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.kind === 'staff' && c.role === 'STATION_VOLUNTEER') {
        c.ws.send(packet);
      }
    }
  }

  sendToTeam(teamId: string, type: string, payload: unknown): void {
    const packet = JSON.stringify({ type, payload, serverTime: new Date().toISOString() });
    for (const c of this.clients) {
      if (c.ws.readyState === WebSocket.OPEN && c.kind === 'team' && c.teamId === teamId) {
        c.ws.send(packet);
      }
    }
  }

  disconnectTeamSession(sessionId: string): void {
    for (const c of this.clients) {
      if (c.kind === 'team' && c.sessionId === sessionId) {
        try {
          c.ws.close(4001, 'Session signed out');
        } catch {
          // ignore
        }
      }
    }
  }
}

export const realtime = new RealtimeHub();
