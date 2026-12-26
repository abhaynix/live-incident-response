import type { IncidentEvent, Session } from '@lir/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import type { SyncStatus } from '../sync/syncEngine.js';
import { OUTAGE_MS } from '../sync/useIncidentFeed.js';
import { createStep } from './actions.js';
import { hazard } from './payloads.js';
import { startStorm, STORM_CAP, STORM_RATES, type StormRate } from './storm.js';

interface Props {
  session: Session;
  events: readonly IncidentEvent[];
  status: SyncStatus;
  onSimulateOutage: () => void;
  onNotice?: (message: string) => void;
}

const CONFLICT_NOTICE = 'Updated by another operator — synced to latest state';

export default function SimulatorPanel({ session, events, status, onSimulateOutage, onNotice }: Props) {
  const [open, setOpen] = useState(false);
  const [rate, setRate] = useState<StormRate>(1);
  const [running, setRunning] = useState(false);
  const [sent, setSent] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const storm = useRef<{ stop: () => void } | null>(null);
  const context = useRef({ session, events });

  useEffect(() => {
    context.current = { session, events };
  }, [session, events]);

  const stop = useCallback(() => storm.current?.stop(), []);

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
    if (running) return stop();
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

  return (
    <div className="sim">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        Demo Controls
      </button>
      {open && (
        <section className="sim-panel" aria-label="Demo controls">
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
            <button type="button" onClick={toggleStorm}>
              {running ? 'Stop storm' : 'Start storm'}
            </button>
          </div>
          <p>
            Storm events: {sent}/{STORM_CAP}
          </p>
          <button type="button" disabled={status !== 'CONNECTED'} onClick={onSimulateOutage}>
            Simulate disconnect ({OUTAGE_MS / 1000}s)
          </button>
          {error && <p role="alert">{error}</p>}
        </section>
      )}
    </div>
  );
}
