import { describe, expect, it } from 'vitest';
import {
  evaluateFreshness,
  isFrameFrozen,
  observeFrame,
  type FreshnessInput,
  type FreshnessState,
} from './freshness.js';

const NOW = 1_000_000;

function at(ageMs: number, over: Partial<FreshnessInput> = {}): FreshnessState {
  return evaluateFreshness({
    nowMs: NOW,
    lastUpdatedMs: NOW - ageMs,
    isConnected: true,
    isAvailable: true,
    ...over,
  });
}

describe('evaluateFreshness', () => {
  it.each([
    [0, 'LIVE'],
    [4_999, 'LIVE'],
    [5_000, 'DELAYED'],
    [15_000, 'DELAYED'],
    [15_001, 'STALE'],
    [30_000, 'STALE'],
    [30_001, 'DISCONNECTED'],
  ] as const)('age %i ms -> %s', (age, state) => {
    expect(at(age)).toBe(state);
  });

  it('walks LIVE -> DELAYED -> STALE -> DISCONNECTED, then recovers', () => {
    expect([at(1_000), at(8_000), at(20_000), at(31_000), at(0)]).toEqual([
      'LIVE',
      'DELAYED',
      'STALE',
      'DISCONNECTED',
      'LIVE',
    ]);
  });

  it('closed socket or frozen source is DISCONNECTED even when data is new', () => {
    expect(at(0, { isConnected: false })).toBe('DISCONNECTED');
    expect(at(0, { isFrozen: true })).toBe('DISCONNECTED');
  });

  it('missing source or data is UNAVAILABLE and wins over everything', () => {
    expect(at(0, { isAvailable: false, isConnected: false })).toBe('UNAVAILABLE');
    expect(at(0, { lastUpdatedMs: null })).toBe('UNAVAILABLE');
    expect(at(0, { lastUpdatedMs: Number.NaN })).toBe('UNAVAILABLE');
  });
});

describe('frozen video detection', () => {
  it('keeps the first-seen time while frameSeq repeats', () => {
    const first = observeFrame(null, 7, 0);
    const repeat = observeFrame(first, 7, 9_000);
    expect(repeat).toBe(first);
    expect(isFrameFrozen(repeat, 10_000)).toBe(false);
    expect(isFrameFrozen(repeat, 10_001)).toBe(true);
  });

  it('resets when frameSeq changes, including a source restart', () => {
    const first = observeFrame(null, 7, 0);
    expect(observeFrame(first, 8, 12_000).changedAtMs).toBe(12_000);
    expect(observeFrame(first, 0, 13_000).changedAtMs).toBe(13_000);
  });
});
