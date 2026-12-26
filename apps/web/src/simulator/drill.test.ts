import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api.js';
import { DRILL_MS, DRILL_OUTAGE_AT_MS, startDrill, type DrillOptions } from './drill.js';
import { createRateMeter } from './rateMeter.js';

function setup(overrides: Partial<DrillOptions> = {}) {
  let id = 0;
  const updates = new Map<string, string[]>();
  const api = {
    createHazard: vi.fn(() => Promise.resolve('h')),
    broadcast: vi.fn(() => Promise.resolve('b')),
    createLookRequest: vi.fn(() => Promise.resolve(`look${(id += 1)}`)),
    updateLookRequest: vi.fn((request: string, status: string) => {
      updates.set(request, [...(updates.get(request) ?? []), status]);
      return Promise.resolve(request);
    }),
  };
  const endOutage = vi.fn();
  const startOutage = vi.fn(() => endOutage);
  const onStop = vi.fn();
  const onError = vi.fn();
  const drill = startDrill({
    api,
    center: { lat: 0, lng: 0 },
    canAdvance: true,
    openRequests: [],
    startOutage,
    onProgress: vi.fn(),
    onStop,
    onError,
    ...overrides,
  });
  const actions = () => Object.values(api).reduce((n, fn) => n + fn.mock.calls.length, 0);
  return { api, updates, drill, actions, startOutage, endOutage, onStop, onError };
}

describe('chaos drill', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('runs 10 actions a second for 12 seconds and completes every look request', async () => {
    const t = setup();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.actions()).toBe(10);
    await vi.advanceTimersByTimeAsync(DRILL_MS);

    expect(t.actions()).toBe(120);
    expect(t.updates.size).toBe(t.api.createLookRequest.mock.calls.length);
    for (const steps of t.updates.values()) {
      expect(steps).toEqual(['ACKNOWLEDGED', 'ON_TARGET', 'COMPLETED']);
    }
    expect(t.onStop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('disconnects once, mid-drill', async () => {
    const t = setup();
    await vi.advanceTimersByTimeAsync(DRILL_OUTAGE_AT_MS);
    expect(t.startOutage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(DRILL_MS);
    expect(t.startOutage).toHaveBeenCalledOnce();
  });

  it('leaves no timer and ends the outage when stopped', async () => {
    const t = setup();
    await vi.advanceTimersByTimeAsync(5_000);
    t.drill.stop();
    t.drill.stop();
    const sent = t.actions();
    await vi.advanceTimersByTimeAsync(DRILL_MS);

    expect(t.actions()).toBe(sent);
    expect(t.endOutage).toHaveBeenCalledOnce();
    expect(t.onStop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not advance requests without the role for it', async () => {
    const t = setup({ canAdvance: false, openRequests: [['x', 'PENDING']] });
    await vi.advanceTimersByTimeAsync(DRILL_MS);
    expect(t.api.updateLookRequest).not.toHaveBeenCalled();
  });

  it('carries on past a 409 and stops on any other failure', async () => {
    const t = setup({ openRequests: [['x', 'PENDING']] });
    t.api.updateLookRequest.mockRejectedValueOnce(new ApiError(409, 'conflict'));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.onError).not.toHaveBeenCalled();
    t.api.broadcast.mockRejectedValueOnce(new ApiError(403, 'closed'));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.onError).toHaveBeenCalledOnce();
    expect(t.onStop).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('rate meter', () => {
  it('counts a rolling one second window', () => {
    const meter = createRateMeter();
    meter.add(3, 0);
    meter.add(2, 500);
    expect(meter.perSecond(999)).toBe(5);
    expect(meter.perSecond(1_200)).toBe(2);
    expect(meter.perSecond(1_600)).toBe(0);
  });
});
