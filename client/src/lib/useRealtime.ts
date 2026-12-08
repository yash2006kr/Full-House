import { useEffect, useRef, useState } from 'react';
import { getSupabaseClient, isSupabaseConfigured } from './supabase';
import { recordDiagnostic } from './diagnostics';

export type ConnectionState = 'CONNECTED' | 'RECONNECTING' | 'OFFLINE';

export function useRealtime(
  token: string | null,
  onMessage: (type: string, payload: unknown) => void,
  onReconnectSync?: () => void
): ConnectionState {
  const [status, setStatus] = useState<ConnectionState>('RECONNECTING');
  const onMessageRef = useRef(onMessage);
  const onReconnectRef = useRef(onReconnectSync);
  onMessageRef.current = onMessage;
  onReconnectRef.current = onReconnectSync;

  useEffect(() => {
    let closed = false;
    let fallbackPollTimer: number | null = null;

    const stopFallbackPolling = () => {
      if (fallbackPollTimer) {
        clearInterval(fallbackPollTimer);
        fallbackPollTimer = null;
      }
    };

    const startFallbackPolling = () => {
      if (fallbackPollTimer || !onReconnectRef.current) return;
      fallbackPollTimer = window.setInterval(() => {
        if (!closed && typeof navigator !== 'undefined' && navigator.onLine && onReconnectRef.current) {
          onReconnectRef.current();
        }
      }, 6_000);
    };

    // =========================================================================
    // Mode A: Production Supabase Realtime (Broadcast + Postgres Changes + Presence)
    // =========================================================================
    if (isSupabaseConfigured()) {
      const sb = getSupabaseClient();
      if (!sb) {
        setStatus('OFFLINE');
        startFallbackPolling();
        return () => {
          closed = true;
          stopFallbackPolling();
        };
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('OFFLINE');
      } else {
        setStatus('RECONNECTING');
      }

      const channel = sb
        .channel('fullhouse:live', {
          config: {
            broadcast: { self: false },
          },
        })
        .on('broadcast', { event: '*' }, (packet) => {
          if (closed) return;
          onMessageRef.current(packet.event, packet.payload ?? {});
        })
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'events' },
          (payload) => {
            if (closed) return;
            onMessageRef.current('event:status', { ...(payload.new as Record<string, unknown> || {}), source: 'postgres' });
            onReconnectRef.current?.();
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'event_results' },
          () => {
            if (closed) return;
            onMessageRef.current('winner:declared', { source: 'postgres' });
            onReconnectRef.current?.();
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'checkpoints' },
          (payload) => {
            if (closed) return;
            onMessageRef.current('checkpoint:finalized', { ...(payload.new as Record<string, unknown> || {}), checkpointUpdated: true });
            onReconnectRef.current?.();
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'team_presence' },
          () => {
            if (closed) return;
            onReconnectRef.current?.();
          }
        )
        .subscribe((subStatus) => {
          if (closed) return;
          if (subStatus === 'SUBSCRIBED') {
            setStatus('CONNECTED');
            stopFallbackPolling();
            onReconnectRef.current?.();
          } else if (subStatus === 'CLOSED' || subStatus === 'CHANNEL_ERROR' || subStatus === 'TIMED_OUT') {
            recordDiagnostic({
              category: 'REALTIME',
              action: `SupabaseRealtime:${subStatus}`,
              message: `Realtime channel transitioned to ${subStatus}; enabling fallback sync`,
            });
            setStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'OFFLINE' : 'RECONNECTING');
            startFallbackPolling();
          }
        });

      const handleOnline = () => {
        if (closed) return;
        setStatus('RECONNECTING');
        onReconnectRef.current?.();
      };
      const handleOffline = () => {
        setStatus('OFFLINE');
        startFallbackPolling();
      };
      const handleVisibility = () => {
        if (!closed && document.visibilityState === 'visible') {
          onReconnectRef.current?.();
        }
      };

      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
      document.addEventListener('visibilitychange', handleVisibility);

      return () => {
        closed = true;
        stopFallbackPolling();
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        document.removeEventListener('visibilitychange', handleVisibility);
        void sb.removeChannel(channel);
      };
    }

    // =========================================================================
    // Mode B: Local Node.js WebSocket (/ws)
    // =========================================================================
    let ws: WebSocket | null = null;
    let retryMs = 700;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let hasConnectedOnce = false;

    const clearSocketTimers = () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = () => {
      if (closed) return;
      clearSocketTimers();
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.onclose = null;
          ws.close();
        } catch {
          // ignore
        }
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('OFFLINE');
        return;
      }
      setStatus('RECONNECTING');

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = token ? `?token=${encodeURIComponent(token)}` : '';
      ws = new WebSocket(`${proto}//${window.location.host}/ws${qs}`);

      ws.onopen = () => {
        if (closed) {
          ws?.close();
          return;
        }
        setStatus('CONNECTED');
        stopFallbackPolling();
        retryMs = 700;
        if (hasConnectedOnce && onReconnectRef.current) {
          onReconnectRef.current();
        }
        hasConnectedOnce = true;

        pingTimer = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 12_000);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data) as { type: string; payload: unknown };
          onMessageRef.current(msg.type, msg.payload);
        } catch {
          // ignore malformed packet
        }
      };

      ws.onclose = () => {
        clearSocketTimers();
        if (closed) return;
        const nextStatus: ConnectionState = navigator.onLine ? 'RECONNECTING' : 'OFFLINE';
        setStatus(nextStatus);
        if (navigator.onLine) {
          startFallbackPolling();
          reconnectTimer = window.setTimeout(connect, retryMs);
          retryMs = Math.min(6_000, Math.floor(retryMs * 1.5));
        }
      };

      ws.onerror = () => {
        try {
          ws?.close();
        } catch {
          // ignore
        }
      };
    };

    const handleOnline = () => {
      if (closed) return;
      retryMs = 700;
      connect();
      onReconnectRef.current?.();
    };

    const handleOffline = () => {
      clearSocketTimers();
      stopFallbackPolling();
      setStatus('OFFLINE');
    };

    const handleVisibility = () => {
      if (closed || document.visibilityState !== 'visible') return;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        retryMs = 700;
        connect();
      }
      onReconnectRef.current?.();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);
    connect();

    return () => {
      closed = true;
      clearSocketTimers();
      stopFallbackPolling();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [token]);

  return status;
}
