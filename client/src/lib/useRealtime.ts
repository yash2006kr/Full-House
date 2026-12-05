import { useEffect, useRef, useState } from 'react';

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
    let ws: WebSocket | null = null;
    let closed = false;
    let retryMs = 800;
    let timer: number | null = null;
    let pingTimer: number | null = null;
    let hasConnectedOnce = false;

    const connect = () => {
      if (closed) return;
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('OFFLINE');
      } else {
        setStatus('RECONNECTING');
      }

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const qs = token ? `?token=${encodeURIComponent(token)}` : '';
      ws = new WebSocket(`${proto}//${window.location.host}/ws${qs}`);

      ws.onopen = () => {
        setStatus('CONNECTED');
        retryMs = 800;
        if (hasConnectedOnce && onReconnectRef.current) {
          onReconnectRef.current();
        }
        hasConnectedOnce = true;

        pingTimer = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 15_000);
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
        if (pingTimer) clearInterval(pingTimer);
        if (closed) return;
        setStatus(navigator.onLine ? 'RECONNECTING' : 'OFFLINE');
        timer = window.setTimeout(connect, retryMs);
        retryMs = Math.min(8000, Math.floor(retryMs * 1.5));
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const handleOnline = () => {
      if (!closed) connect();
    };
    const handleOffline = () => {
      setStatus('OFFLINE');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    connect();

    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      if (pingTimer) clearInterval(pingTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      ws?.close();
    };
  }, [token]);

  return status;
}
