import type { IncidentEvent } from '@lir/shared';
import { emptyLog, hasGap, mergeEvents, type EventLog } from './eventLog.js';

export type SyncStatus = 'CONNECTED' | 'RECONNECTING' | 'SYNCING' | 'OFFLINE';

export interface SyncState {
  status: SyncStatus;
  log: EventLog;
  /** Reconnect attempts since the link dropped. 0 while connected. */
  attempt: number;
  /** Events recovered by the last replay. Null once the highlight expires. */
  recovered: number | null;
}

export const SYNCED_HIGHLIGHT_MS = 3_000;
const RETRY_BASE_MS = 500;
const RETRY_MAX_MS = 10_000;

export const initialSyncState: SyncState = {
  status: 'RECONNECTING',
  log: emptyLog,
  attempt: 0,
  recovered: null,
};

export interface SyncEngineOptions {
  /** One page of events with seq greater than `after`, ascending. */
  fetchPage: (after: number) => Promise<IncidentEvent[]>;
  pageSize: number;
  /** True when the server refuses this session, so retrying is pointless. */
  isLockout: (err: unknown) => boolean;
  onChange: (state: SyncState) => void;
  random?: () => number;
}

/**
 * The client sync state machine. It owns no socket: the caller reports link changes
 * and live events, and the engine decides what to apply, buffer or fetch.
 */
export function createSyncEngine({
  fetchPage,
  pageSize,
  isLockout,
  onChange,
  random = Math.random,
}: SyncEngineOptions) {
  let state = initialSyncState;
  /** Live events held back until a replay has resolved. */
  let buffer: IncidentEvent[] = [];
  /** Bumped to discard the result of a replay that a link change made obsolete. */
  let generation = 0;
  let recoveredInCycle = 0;
  let failures = 0;
  let hasSynced = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;

  const update = (patch: Partial<SyncState>) => {
    state = { ...state, ...patch };
    onChange(state);
  };

  const cancelReplay = () => {
    generation += 1;
    clearTimeout(retryTimer);
    clearTimeout(highlightTimer);
  };

  const takeBuffer = (replayed: readonly IncidentEvent[] = []): EventLog => {
    const log = mergeEvents(state.log, [...replayed, ...buffer]);
    buffer = [];
    return log;
  };

  async function replay(current: number): Promise<void> {
    const startSeq = state.log.lastSeenSeq;
    const replayed: IncidentEvent[] = [];
    let failure: { err: unknown } | null = null;
    try {
      for (let after = startSeq; ; ) {
        const page = await fetchPage(after);
        if (current !== generation) return;
        replayed.push(...page);
        const last = page.at(-1)?.seq ?? after;
        if (page.length < pageSize || last <= after) break;
        after = last;
      }
    } catch (err) {
      if (current !== generation) return;
      failure = { err };
    }

    // Missed events are those only the replay delivered, not ones also seen live.
    const live = new Set(buffer.map((event) => event.seq));
    recoveredInCycle += replayed.filter((e) => !state.log.bySeq.has(e.seq) && !live.has(e.seq)).length;
    // Pages fetched before a failure are kept, so the retry resumes from there.
    const log = takeBuffer(replayed);

    if (failure) {
      console.error('event sync failed', failure.err);
      update({ log });
      if (isLockout(failure.err)) return lockOut();
      return retry(current);
    }
    if (hasGap(log)) {
      update({ log });
      // Go again at once while progressing, otherwise back off.
      return log.lastSeenSeq > startSeq ? replay(current) : retry(current);
    }

    const recovered = hasSynced && recoveredInCycle > 0 ? recoveredInCycle : null;
    hasSynced = true;
    recoveredInCycle = 0;
    failures = 0;
    update({ log, status: 'CONNECTED', recovered });
    if (recovered !== null) {
      highlightTimer = setTimeout(() => update({ recovered: null }), SYNCED_HIGHLIGHT_MS);
    }
  }

  function retry(current: number): void {
    const jitter = 0.5 + random();
    const delay = Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** failures * jitter);
    failures += 1;
    retryTimer = setTimeout(() => void replay(current), delay);
  }

  function startSync(): void {
    cancelReplay();
    failures = 0;
    update({ status: 'SYNCING', attempt: 0, recovered: null });
    void replay(generation);
  }

  function lockOut(): void {
    cancelReplay();
    // No more replay is possible, so show what arrived, e.g. INCIDENT_CLOSED.
    update({ status: 'OFFLINE', log: takeBuffer(), recovered: null });
  }

  return {
    /** The transport is up: replay everything after lastSeenSeq. */
    connected: startSync,
    reconnecting() {
      cancelReplay();
      update({ status: 'RECONNECTING', recovered: null });
    },
    attempt(attempt: number) {
      update({ attempt });
    },
    /** The browser has no network. The buffer is kept for the next sync. */
    offline() {
      cancelReplay();
      update({ status: 'OFFLINE', recovered: null });
    },
    lockOut,
    receive(event: IncidentEvent) {
      const { status, log } = state;
      if (event.seq <= log.lastSeenSeq) return;
      if (status !== 'CONNECTED') {
        buffer.push(event);
        return;
      }
      if (event.seq === log.lastSeenSeq + 1) {
        update({ log: mergeEvents(log, [event]) });
        return;
      }
      buffer.push(event);
      startSync();
    },
    dispose: cancelReplay,
  };
}
