export const FRESHNESS_STATES = [
  'LIVE',
  'DELAYED',
  'STALE',
  'DISCONNECTED',
  'UNAVAILABLE',
] as const;

export type FreshnessState = (typeof FRESHNESS_STATES)[number];

export const FRESHNESS_THRESHOLDS = {
  /** age < this is LIVE */
  liveBelowMs: 5_000,
  /** age > this is STALE; liveBelowMs..delayedMaxMs inclusive is DELAYED */
  delayedMaxMs: 15_000,
  /** frameSeq unchanged for longer than this is frozen */
  frameFrozenAfterMs: 10_000,
  /** Silence longer than this is a lost heartbeat. Must exceed delayedMaxMs. */
  heartbeatLostAfterMs: 30_000,
} as const;

export interface FreshnessInput {
  nowMs: number;
  /** Server-aligned time of the last update. null = never received. */
  lastUpdatedMs: number | null;
  isConnected: boolean;
  isAvailable: boolean;
  isFrozen?: boolean;
}

export function evaluateFreshness({
  nowMs,
  lastUpdatedMs,
  isConnected,
  isAvailable,
  isFrozen = false,
}: FreshnessInput): FreshnessState {
  if (!isAvailable || lastUpdatedMs === null || !Number.isFinite(lastUpdatedMs)) {
    return 'UNAVAILABLE';
  }
  const ageMs = nowMs - lastUpdatedMs;
  if (!isConnected || isFrozen || ageMs > FRESHNESS_THRESHOLDS.heartbeatLostAfterMs) {
    return 'DISCONNECTED';
  }
  if (ageMs < FRESHNESS_THRESHOLDS.liveBelowMs) return 'LIVE';
  if (ageMs <= FRESHNESS_THRESHOLDS.delayedMaxMs) return 'DELAYED';
  return 'STALE';
}

export interface FrameObservation {
  frameSeq: number;
  /** When this frameSeq was first seen. */
  changedAtMs: number;
}

/** A repeated frameSeq keeps the old timestamp, so an open socket cannot hide a frozen feed. */
export function observeFrame(
  previous: FrameObservation | null,
  frameSeq: number,
  nowMs: number,
): FrameObservation {
  if (previous !== null && previous.frameSeq === frameSeq) return previous;
  return { frameSeq, changedAtMs: nowMs };
}

export function isFrameFrozen(observation: FrameObservation, nowMs: number): boolean {
  return nowMs - observation.changedAtMs > FRESHNESS_THRESHOLDS.frameFrozenAfterMs;
}
