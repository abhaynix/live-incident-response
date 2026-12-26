import { useEffect, useState } from 'react';
import type { SyncStatus } from './syncEngine.js';

/** A replay often takes a few ms. Holding the label keeps the step readable. */
const MIN_SYNCING_MS = 600;

interface Props {
  status: SyncStatus;
  attempt: number;
  recovered: number | null;
  /** True until the first link is up, so page load does not read as a dropped socket. */
  initial: boolean;
}

export function ConnectionPill({ status, attempt, recovered, initial }: Props) {
  const [holding, setHolding] = useState(false);

  useEffect(() => {
    if (status === 'SYNCING') setHolding(true);
    else if (status !== 'CONNECTED') setHolding(false);
  }, [status]);

  useEffect(() => {
    if (!holding) return;
    const timer = window.setTimeout(() => setHolding(false), MIN_SYNCING_MS);
    return () => window.clearTimeout(timer);
  }, [holding]);

  const [tone, label] = describe(holding && status === 'CONNECTED' ? 'SYNCING' : status);
  return (
    <span className={`pill ${tone}`} role="status">
      <span className="dot" aria-hidden="true" />
      <span key={label} className="pill-label">
        {label}
      </span>
    </span>
  );

  function describe(shown: SyncStatus): [string, string] {
    if (shown === 'OFFLINE') return ['offline', 'Offline'];
    if (shown === 'SYNCING') return ['syncing', 'Syncing missed events...'];
    if (shown === 'RECONNECTING') {
      if (initial && attempt === 0) return ['reconnecting', 'Connecting...'];
      return ['reconnecting', `Reconnecting (attempt ${Math.max(1, attempt)})...`];
    }
    if (recovered !== null) {
      return ['synced', `Synced (+${recovered} ${recovered === 1 ? 'event' : 'events'})`];
    }
    return ['live', 'Live'];
  }
}
