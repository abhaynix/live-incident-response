import { useEffect, useState } from 'react';
import type { SyncStatus } from '../sync/syncEngine.js';
import type { RateMeter } from './rateMeter.js';

const REFRESH_MS = 200;

interface Props {
  status: SyncStatus;
  lastSeenSeq: number;
  dropsPending: number;
  meter: RateMeter;
}

export function Telemetry({ status, lastSeenSeq, dropsPending, meter }: Props) {
  const [rate, setRate] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => setRate(meter.perSecond(performance.now())), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [meter]);

  return (
    <dl className="telemetry" aria-label="Telemetry">
      <div>
        <dt>lastSeenSeq</dt>
        <dd data-testid="last-seen-seq">{lastSeenSeq}</dd>
      </div>
      <div>
        <dt>events/sec</dt>
        <dd data-testid="event-rate">{rate}</dd>
      </div>
      <div>
        <dt>sync state</dt>
        <dd data-testid="sync-state">{status}</dd>
      </div>
      {dropsPending > 0 && <p>Dropping the next {dropsPending} live frames</p>}
    </dl>
  );
}
