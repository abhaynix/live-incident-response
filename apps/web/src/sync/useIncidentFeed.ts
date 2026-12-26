import { incidentEventSchema, EVENTS_PAGE_SIZE, SOCKET_EVENTS } from '@lir/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { api, ApiError } from '../api.js';
import { createFrameDropper } from './frameDropper.js';
import { createSyncEngine, initialSyncState } from './syncEngine.js';

export const OUTAGE_MS = 5_000;
export const RTT_INTERVAL_MS = 5_000;
const RTT_TIMEOUT_MS = 4_000;

const simulatorEnabled = import.meta.env['VITE_ENABLE_SIMULATOR'] === 'true';
const noop = () => undefined;

const BACKOFF = {
  reconnection: true,
  reconnectionDelay: 500,
  reconnectionDelayMax: 10_000,
  randomizationFactor: 0.5,
};

const isLockout = (err: unknown) =>
  err instanceof ApiError && (err.status === 401 || err.status === 403);

export function useIncidentFeed() {
  const [state, setState] = useState(initialSyncState);
  const [rttMs, setRttMs] = useState<number | null>(null);
  const [activeClients, setActiveClients] = useState(0);
  const outageRef = useRef<(() => () => void) | null>(null);
  const dropRef = useRef<((count: number) => void) | null>(null);
  const [dropsPending, setDropsPending] = useState(0);

  useEffect(() => {
    const socket: Socket = io({ ...BACKOFF, autoConnect: false });
    const engine = createSyncEngine({
      fetchPage: api.events,
      pageSize: EVENTS_PAGE_SIZE,
      isLockout,
      onChange: setState,
    });
    const frames = createFrameDropper((event) => engine.receive(event), setDropsPending);
    dropRef.current = frames.drop;
    let disposed = false;
    let rejections = 0;
    let rejectedTimer: number | undefined;
    let outageTimer: number | undefined;
    let rttTimer: number | undefined;

    const stopRtt = () => {
      window.clearInterval(rttTimer);
      rttTimer = undefined;
      setRttMs(null);
    };

    const measureRtt = () => {
      if (disposed || !socket.connected) return;
      const started = performance.now();
      socket.timeout(RTT_TIMEOUT_MS).emit(SOCKET_EVENTS.pingRtt, Date.now(), (err: Error | null) => {
        if (disposed || err || !socket.connected) return;
        setRttMs(Math.max(0, Math.round(performance.now() - started)));
      });
    };

    const startRtt = () => {
      window.clearInterval(rttTimer);
      measureRtt();
      rttTimer = window.setInterval(measureRtt, RTT_INTERVAL_MS);
    };

    const dropped = () => (navigator.onLine ? engine.reconnecting() : engine.offline());

    /** socket.io does not retry a rejected handshake, so find out why and act. */
    const handleRejection = async () => {
      try {
        await api.events(Number.MAX_SAFE_INTEGER);
      } catch (err) {
        if (disposed) return;
        if (isLockout(err)) return engine.lockOut();
      }
      if (disposed) return;
      const delay = Math.min(
        BACKOFF.reconnectionDelayMax,
        BACKOFF.reconnectionDelay * 2 ** rejections,
      );
      rejections += 1;
      engine.attempt(rejections);
      rejectedTimer = window.setTimeout(() => socket.connect(), delay * (0.5 + Math.random()));
    };

    socket.on('connect', () => {
      rejections = 0;
      engine.connected();
      startRtt();
    });
    socket.on('disconnect', (reason) => {
      stopRtt();
      // The server ends the session on close and does not expect a retry.
      if (reason === 'io server disconnect') {
        setActiveClients(0);
        engine.lockOut();
      } else dropped();
    });
    socket.on('connect_error', () => {
      stopRtt();
      dropped();
      if (!socket.active) void handleRejection();
    });
    socket.io.on('reconnect_attempt', (attempt) => engine.attempt(attempt));
    socket.on(SOCKET_EVENTS.presenceCount, (count: unknown) => {
      if (typeof count === 'number' && Number.isInteger(count) && count >= 0) {
        setActiveClients(count);
      }
    });
    socket.on(SOCKET_EVENTS.incidentEvent, (raw: unknown) => {
      const parsed = incidentEventSchema.safeParse(raw);
      if (!parsed.success) {
        console.error('invalid event from server', parsed.error);
        return;
      }
      frames.receive(parsed.data);
    });

    const goOffline = () => engine.offline();
    const goOnline = () => (socket.connected ? engine.connected() : engine.reconnecting());
    window.addEventListener('offline', goOffline);
    window.addEventListener('online', goOnline);

    /**
     * Demo outage: drop the transport and leave the client no transport to use, so its
     * real backoff runs and fails until the outage ends.
     */
    outageRef.current = () => {
      if (!socket.connected || outageTimer !== undefined) return noop;
      const transports = socket.io.opts.transports ?? ['polling', 'websocket'];
      socket.io.opts.transports = [];
      let timer: number | undefined = undefined;
      /** Ends this outage, on time or early. Does nothing once it is over. */
      const end = () => {
        if (disposed || outageTimer !== timer) return;
        window.clearTimeout(timer);
        outageTimer = undefined;
        socket.io.opts.transports = transports;
        // Skip the rest of the pending backoff delay.
        socket.disconnect();
        socket.connect();
      };
      timer = outageTimer = window.setTimeout(end, OUTAGE_MS);
      socket.io.engine.close();
      return end;
    };

    socket.connect();

    return () => {
      disposed = true;
      outageRef.current = null;
      dropRef.current = null;
      window.removeEventListener('offline', goOffline);
      window.removeEventListener('online', goOnline);
      window.clearTimeout(outageTimer);
      window.clearTimeout(rejectedTimer);
      window.clearInterval(rttTimer);
      engine.dispose();
      socket.removeAllListeners();
      socket.io.off('reconnect_attempt');
      socket.disconnect();
    };
  }, []);

  /** Returns a function that ends the outage early. */
  const simulateOutage = useCallback(() => outageRef.current?.() ?? noop, []);
  const dropFrames = useCallback((count: number) => {
    if (simulatorEnabled) dropRef.current?.(count);
  }, []);
  const { log, status, attempt, recovered } = state;

  return {
    log,
    status,
    attempt,
    recovered,
    lastSeenSeq: log.lastSeenSeq,
    rttMs,
    activeClients,
    simulateOutage,
    dropFrames,
    dropsPending,
  };
}
