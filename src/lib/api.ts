import { useCallback, useEffect, useRef, useState } from 'react';
import type { OfficeEvent, OfficeRuntimeState } from '../../shared/types';

export async function apiRequest<T = unknown>(
  url: string,
  options?: RequestInit
): Promise<T> {
  const resp = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (!resp.ok) {
    const errText = await resp.text();
    let message = errText;
    try {
      const parsed = JSON.parse(errText) as { message?: string; error?: string };
      message = parsed.message || parsed.error || errText;
    } catch {
      if (errText.trim().startsWith('<')) {
        const preMatch = errText.match(/<pre>([\s\S]*?)<\/pre>/i);
        const rawSummary = (preMatch?.[1] || `HTTP ${resp.status}`).replace(/<[^>]+>/g, '').trim();
        message = rawSummary.includes('Cannot ')
          ? `Server API port 3001 masih versi lama (${rawSummary}). Tutup lalu jalankan ulang START-KANTOR-AI.bat.`
          : rawSummary;
      }
    }
    throw new Error(message || `HTTP ${resp.status}`);
  }
  return resp.json() as Promise<T>;
}

export function useOfficeSocket() {
  const [state, setState] = useState<OfficeRuntimeState | null>(null);
  const [latestEvent, setLatestEvent] = useState<OfficeEvent | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const refreshState = useCallback(async () => {
    try {
      const data = await apiRequest<OfficeRuntimeState>('/api/state');
      setState(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal terhubung ke server');
    }
  }, []);

  useEffect(() => {
    void refreshState();

    let closed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
        setError(null);
      };

      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data as string) as
            | { type: 'state_sync'; state: OfficeRuntimeState }
            | { type: 'office_event'; event: OfficeEvent };

          if (msg.type === 'state_sync') {
            setState(msg.state);
          } else if (msg.type === 'office_event') {
            setLatestEvent(msg.event);
            setState((prev) =>
              prev
                ? {
                    ...prev,
                    events: [msg.event, ...prev.events].slice(0, 140),
                  }
                : prev
            );
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closed) {
          reconnectTimer = setTimeout(connect, 1800);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [refreshState]);

  return { state, latestEvent, wsConnected, error, refreshState };
}
