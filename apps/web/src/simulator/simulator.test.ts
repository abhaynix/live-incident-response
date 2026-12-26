import { createHazardInputSchema, createLookRequestInputSchema, type IncidentEvent } from '@lir/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openRequests } from './actions.js';
import { DEMO_CENTER, hazard, lookRequest } from './payloads.js';
import { startStorm, STORM_CAP, STORM_RATES } from './storm.js';

describe('payload generator', () => {
  it.each([0, 0.5, 0.999999])('produces valid contract payloads at random = %s', (value) => {
    const random = () => value;
    expect(createHazardInputSchema.safeParse(hazard(DEMO_CENTER, random)).success).toBe(true);
    expect(createLookRequestInputSchema.safeParse(lookRequest(DEMO_CENTER, random)).success).toBe(true);
  });
});

describe('storm', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const run = (rate: (typeof STORM_RATES)[number], step = vi.fn(() => Promise.resolve())) => {
    const onStop = vi.fn();
    const onError = vi.fn();
    const storm = startStorm({ rate, step, onStop, onError, onProgress: vi.fn() });
    return { storm, step, onStop, onError };
  };

  it.each(STORM_RATES)('fires %i per second', (rate) => {
    const { step } = run(rate);
    vi.advanceTimersByTime(2_000);
    expect(step).toHaveBeenCalledTimes(rate * 2);
  });

  it.each([10, 20] as const)('stops at 100 events at %i/sec and leaves no timer', (rate) => {
    const { step, onStop } = run(rate);
    vi.advanceTimersByTime(60_000);
    expect(STORM_CAP).toBe(100);
    expect(step).toHaveBeenCalledTimes(STORM_CAP);
    expect(onStop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops on demand, once', () => {
    const { storm, onStop } = run(1);
    storm.stop();
    storm.stop();
    expect(onStop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops after a failed step', async () => {
    const { onError, onStop } = run(1, vi.fn(() => Promise.reject(new Error('403'))));
    await vi.advanceTimersByTimeAsync(3_000);
    expect(onError).toHaveBeenCalledOnce();
    expect(onStop).toHaveBeenCalledOnce();
  });
});

describe('openRequests', () => {
  it('drops completed requests', () => {
    const event = (entityId: string, status: string) =>
      ({ type: 'DRONE_LOOK_UPDATED', entityId, payload: { status } }) as unknown as IncidentEvent;
    expect(openRequests([event('a', 'PENDING'), event('b', 'ON_TARGET'), event('b', 'COMPLETED')])).toEqual([
      ['a', 'PENDING'],
    ]);
  });
});
