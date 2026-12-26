import type { IncidentEvent, Session } from '@lir/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import type { SyncStatus } from '../sync/syncEngine.js';
import { OUTAGE_MS } from '../sync/useIncidentFeed.js';
import { createStep, openRequests } from './actions.js';
import { DRILL_MS, DRILL_TICK_MS, startDrill } from './drill.js';
import { hazard } from './payloads.js';
import { createRateMeter } from './rateMeter.js';
import { startStorm, STORM_CAP, STORM_RATES, type StormRate } from './storm.js';
import { Telemetry } from './Telemetry.js';

interface Props {
  session: Session;
  events: readonly IncidentEvent[];
  status: SyncStatus;
  lastSeenSeq: number;
  dropsPending: number;
  onDropFrames: (count: number) => void;
  onSimulateOutage: () => () => void;
  onNotice?: (message: string) => void;
}

const DROP_COUNT = 2;
const CONFLICT_NOTICE = 'Updated by another operator — synced to latest state';

export default function SimulatorPanel({
  session,
  events,
  status,
  lastSeenSeq,
  dropsPending,
  onDropFrames,
  onSimulateOutage,
  onNotice,
}: Props) {
  const [open, setOpen] = useState(false);
  const [rate, setRate] = useState<StormRate>(1);
  const [running, setRunning] = useState(false);
  const [sent, setSent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [drillTick, setDrillTick] = useState<number | null>(null);
  const [drilling, setDrilling] = useState(false);
  const storm = useRef<{ stop: () => void } | null>(null);
  const drill = useRef<{ stop: () => void } | null>(null);
  const [meter] = useState(() => createRateMeter());
  const counted = useRef(events.length);
  const context = useRef({ session, events });

  useEffect(() => {
    context.current = { session, events };
  }, [session, events]);

  useEffect(() => {
    meter.add(events.length - counted.current, performance.now());
    counted.current = events.length;
  }, [events, meter]);

  const stop = useCallback(() => {
    storm.current?.stop();
    drill.current?.stop();
  }, []);

  useEffect(() => {
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, [stop]);

  const fail = (err: unknown) => {
    console.error('simulator request failed', err);
    setError(err instanceof Error ? err.message : 'Request failed');
  };

  const spawn = () => {
    setError(null);
    const { centerLat, centerLng } = session.incident;
    api.createHazard(hazard({ lat: centerLat, lng: centerLng })).catch(fail);
  };

  const toggleStorm = () => {
    if (running) return storm.current?.stop();
    setError(null);
    setSent(0);
    setRunning(true);
    storm.current = startStorm({
      rate,
      step: createStep(api, () => context.current, {
        onConflict: () => onNotice?.(CONFLICT_NOTICE),
      }),
      onProgress: setSent,
      onStop: () => setRunning(false),
      onError: fail,
    });
  };

  const toggleDrill = () => {
    if (drilling) return drill.current?.stop();
    setError(null);
    setDrillTick(0);
    setDrilling(true);
    drill.current = startDrill({
      api,
      center: { lat: session.incident.centerLat, lng: session.incident.centerLng },
      canAdvance: session.kind === 'OWNER' || session.kind === 'OPERATOR',
      openRequests: openRequests(context.current.events),
      startOutage: onSimulateOutage,
      onProgress: setDrillTick,
      onStop: () => setDrilling(false),
      onError: fail,
    });
  };

  return (
    <div className="sim">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Demo Controls
      </button>
      {open && (
        <section className="sim-panel" aria-label="Demo controls">
          <Telemetry
            status={status}
            lastSeenSeq={lastSeenSeq}
            dropsPending={dropsPending}
            meter={meter}
          />
          <button type="button" onClick={toggleDrill} disabled={running}>
            {drilling ? 'Stop drill' : 'Full Chaos Drill'}
          </button>
          {drillTick !== null && (
            <p>
              Drill: {((drillTick * DRILL_TICK_MS) / 1000).toFixed(1)}s of about {DRILL_MS / 1000}s
              {!drilling && ' (ended)'}
            </p>
          )}
          <button type="button" onClick={spawn}>
            Spawn single hazard
          </button>
          <div className="row">
            <label>
              Rate{' '}
              <select
                value={rate}
                disabled={running}
                onChange={(e) => setRate(Number(e.target.value) as StormRate)}
              >
                {STORM_RATES.map((value) => (
                  <option key={value} value={value}>
                    {value}/sec
                  </option>
                ))}
              </select>
            </label>
            <button type="button" onClick={toggleStorm} disabled={drilling}>
              {running ? 'Stop storm' : 'Start storm'}
            </button>
          </div>
          <p>
            Storm events: {sent}/{STORM_CAP}
          </p>
          <button
            type="button"
            disabled={status !== 'CONNECTED' || drilling}
            onClick={() => onSimulateOutage()}
          >
            Simulate disconnect ({OUTAGE_MS / 1000}s)
          </button>
          <button
            type="button"
            disabled={status !== 'CONNECTED' || dropsPending > 0}
            onClick={() => onDropFrames(DROP_COUNT)}
          >
            Drop Next {DROP_COUNT} Frames
          </button>
          {error && <p role="alert">{error}</p>}
        </section>
      )}
    </div>
  );
}
