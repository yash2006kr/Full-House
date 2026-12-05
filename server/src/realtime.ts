import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import { verifyToken } from './security.js';
import { db } from './db.js';

interface ClientMeta {
  ws: WebSocket;
  kind: 'public' | 'team' | 'staff';
  teamId?: string;
  staffId?: string;
  role?: string;
}

class RealtimeHub {
  private wss: WebSocketServer | null = null;
  private clients = new Set<ClientMeta>();

  attach(server: HttpServer): void {
    this.wss = new WebSocketServer({ server, path: '/ws' });

    this.wss.on('connection', (ws, req) => {
      const url = new URL(req.url || '/ws', 'http://localhost');
      const token = url.searchParams.get('token');
      const meta: ClientMeta = { ws, kind: 'public' };

      if (token) {
        const payload = verifyToken(token);
        if (payload?.kind === 'team') {
          const session = db
            .prepare('SELECT revoked FROM team_sessions WHERE id = ? AND team_id = ?')
            .get(payload.sessionId, payload.teamId) as { revoked: number } | undefined;
          if (session && session.revoked === 0) {
            meta.kind = 'team';
            meta.teamId = payload.teamId;
          }
        } else if (payload?.kind === 'staff') {
          meta.kind = 'staff';
          meta.staffId = payload.staffId;
          meta.role = payload.role;
        }
      }

      this.clients.add(meta);

      ws.send(JSON.stringify({ type: 'connected', kind: meta.kind, serverTime: new Date().toISOString() }));

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { type?: string };
          if (msg.type === 'ping') {
            if (meta.kind === 'team' && meta.teamId) {
              db.prepare('UPDATE teams SET last_heartbeat_at = ? WHERE id = ?').run(
                new Date().toISOString(),
                meta.teamId
              );
            }
            ws.send(JSON.stringify({ type: 'pong', serverTime: new Date().toISOString() }));
          }
        } catch {
          // ignore malformed messages
        }
      });

      ws.on('close', () => {
        this.clients.delete(meta);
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
      if (c.ws.readyState === WebSocket.OPEN && c.kind === 'staff') {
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
}

export const realtime = new RealtimeHub();
