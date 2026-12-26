import { incidentEventSchema, EVENTS_PAGE_SIZE, SOCKET_EVENTS } from '@lir/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { api, ApiError } from '../api.js';
import { emptyLog, hasGap, mergeEvents, type EventLog } from './eventLog.js';

export type LinkState = 'connected' | 'reconnecting' | 'offline' | 'test-outage';

export const OUTAGE_MS = 5_000;

export function useIncidentFeed() {
  const [log, setLog] = useState<EventLog>(emptyLog);
  const [link, setLink] = useState<LinkState>('reconnecting');
  const [recovered, setRecovered] = useState<number | null>(null);
  const logRef = useRef(emptyLog);
  const socketRef = useRef<Socket | null>(null);
  const outageRef = useRef<number | null>(null);

  useEffect(() => {
    let disposed = false;
    let syncing: Promise<void> | null = null;
    let connectedBefore = false;
    const socket = io({ autoConnect: false });
    socketRef.current = socket;

    const apply = (events: Parameters<typeof mergeEvents>[1]) => {
      logRef.current = mergeEvents(logRef.current, events);
      setLog(logRef.current);
    };

    const pull = async () => {
      for (;;) {
        const page = await api.events(logRef.current.cursor);
        if (disposed) return;
        apply(page);
        if (page.length < EVENTS_PAGE_SIZE) return;
      }
    };

    const sync = () => {
      syncing ??= pull()
        .catch((err: unknown) => {
          console.error('event sync failed', err);
          if (!disposed && !(err instanceof ApiError && err.status === 403)) setLink('reconnecting');
        })
        .finally(() => {
          syncing = null;
        });
      return syncing;
    };

    socket.on('connect', () => {
      const before = logRef.current.bySeq.size;
      const isReconnect = connectedBefore;
      connectedBefore = true;
      // An in-flight pull can predate this connection, so pull again after it.
      void sync()
        .then(sync)
        .then(() => {
          if (disposed || !socket.connected) return;
          setLink('connected');
          if (isReconnect) setRecovered(logRef.current.bySeq.size - before);
        });
    });
    socket.on('disconnect', (reason) => {
      if (outageRef.current !== null) return;
      // The server ends the session on close and does not expect a retry.
      setLink(reason === 'io server disconnect' ? 'offline' : 'reconnecting');
    });
    socket.on('connect_error', () => {
      if (outageRef.current === null) setLink(navigator.onLine ? 'reconnecting' : 'offline');
    });
    socket.on(SOCKET_EVENTS.incidentEvent, (raw: unknown) => {
      const parsed = incidentEventSchema.safeParse(raw);
      if (!parsed.success) {
        console.error('invalid event from server', parsed.error);
        return;
      }
      apply([parsed.data]);
      // The final event before a server disconnect arrives here, so no pull is needed for it.
      if (hasGap(logRef.current)) void sync();
    });

    const goOffline = () => setLink('offline');
    const goOnline = () => setLink(socket.connected ? 'connected' : 'reconnecting');
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);
    socket.connect();

    return () => {
      disposed = true;
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
      if (outageRef.current !== null) window.clearTimeout(outageRef.current);
      outageRef.current = null;
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, []);

  /** Cuts the transport, holds it down, then lets the client connect again and replay. */
  const simulateOutage = useCallback(() => {
    const socket = socketRef.current;
    if (!socket?.connected || outageRef.current !== null) return;
    setRecovered(null);
    setLink('test-outage');
    socket.io.reconnection(false);
    outageRef.current = window.setTimeout(() => {
      outageRef.current = null;
      setLink('reconnecting');
      socket.io.reconnection(true);
      socket.connect();
    }, OUTAGE_MS);
    socket.io.engine.close();
  }, []);

  return { log, link, recovered, simulateOutage };
}
