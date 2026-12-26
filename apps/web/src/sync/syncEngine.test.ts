import type { IncidentEvent } from '@lir/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { orderedEvents } from './eventLog.js';
import { createSyncEngine, initialSyncState, SYNCED_HIGHLIGHT_MS } from './syncEngine.js';

const event = (seq: number): IncidentEvent => ({
  id: `e${seq}`,
  incidentId: 'i',
  seq,
  type: 'PIN_CREATED',
  actorId: null,
  entityId: null,
  lat: null,
  lng: null,
  payload: {},
  createdAt: '2026-01-01T00:00:00Z',
});

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => event(from + i));

const forbidden = new Error('forbidden');

/** An engine whose replay requests are resolved by hand. */
function setup(pageSize = 500) {
  const requests: {
    after: number;
    resolve: (page: IncidentEvent[]) => void;
    reject: (err: unknown) => void;
  }[] = [];
  let state = initialSyncState;
  const engine = createSyncEngine({
    fetchPage: (after) =>
      new Promise((resolve, reject) => requests.push({ after, resolve, reject })),
    pageSize,
    isLockout: (err) => err === forbidden,
    onChange: (next) => (state = next),
    random: () => 0.5,
  });
  const flush = () => vi.advanceTimersByTimeAsync(0);
  const answer = async (page: IncidentEvent[]) => {
    requests.at(-1)?.resolve(page);
    await flush();
  };
  const fail = async (err: unknown) => {
    requests.at(-1)?.reject(err);
    await flush();
  };
  /** Completes the first sync with events 1..upTo. */
  const goLive = async (upTo: number) => {
    engine.connected();
    await answer(range(1, upTo));
  };
  return {
    engine,
    requests,
    answer,
    fail,
    goLive,
    state: () => state,
    seqs: () => orderedEvents(state.log).map((e) => e.seq),
  };
}

describe('sync engine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('buffers out-of-order live events while syncing, then merges them in order', async () => {
    const t = setup();
    t.engine.connected();
    t.engine.receive(event(5));
    t.engine.receive(event(4));
    expect(t.state().status).toBe('SYNCING');
    expect(t.seqs()).toEqual([]);

    await t.answer(range(1, 3));
    expect(t.state().status).toBe('CONNECTED');
    expect(t.seqs()).toEqual([1, 2, 3, 4, 5]);
    expect(t.state().log.lastSeenSeq).toBe(5);
    expect(t.requests).toHaveLength(1);
  });

  it('deduplicates by seq across replay, buffer and late live events', async () => {
    const t = setup();
    await t.goLive(3);
    t.engine.reconnecting();
    t.engine.connected();
    t.engine.receive(event(5));
    t.engine.receive(event(5));
    await t.answer(range(3, 5));
    t.engine.receive(event(2));
    t.engine.receive(event(5));

    expect(t.seqs()).toEqual([1, 2, 3, 4, 5]);
    // Only 4 was missed: 3 was already held and 5 also arrived live.
    expect(t.state().recovered).toBe(1);
    expect(t.requests).toHaveLength(2);
  });

  it('backfills when live seq jumps from 15 to 17', async () => {
    const t = setup();
    await t.goLive(15);
    t.engine.receive(event(17));
    expect(t.state().status).toBe('SYNCING');
    expect(t.requests.at(-1)?.after).toBe(15);
    expect(t.seqs().at(-1)).toBe(15);

    await t.answer(range(16, 17));
    expect(t.state()).toMatchObject({ status: 'CONNECTED', recovered: 1 });
    expect(t.seqs()).toEqual(range(1, 17).map((e) => e.seq));
  });

  it('loops over full pages until it has caught up', async () => {
    const t = setup(2);
    t.engine.connected();
    await t.answer(range(1, 2));
    await t.answer(range(3, 4));
    expect(t.state().status).toBe('SYNCING');
    await t.answer([event(5)]);

    expect(t.requests.map((r) => r.after)).toEqual([0, 2, 4]);
    expect(t.state()).toMatchObject({ status: 'CONNECTED', recovered: null });
    expect(t.state().log.lastSeenSeq).toBe(5);
  });

  it('retries a failed replay with growing delays, keeping the buffer', async () => {
    const t = setup();
    t.engine.connected();
    t.engine.receive(event(2));
    await t.fail(new Error('network'));
    await vi.advanceTimersByTimeAsync(500);
    expect(t.requests).toHaveLength(2);
    await t.fail(new Error('network'));
    await vi.advanceTimersByTimeAsync(999);
    expect(t.requests).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await t.answer([event(1), event(2)]);

    expect(t.state().status).toBe('CONNECTED');
    expect(t.seqs()).toEqual([1, 2]);
  });

  it('ignores a replay that resolves after the link dropped', async () => {
    const t = setup();
    t.engine.connected();
    t.engine.reconnecting();
    await t.answer(range(1, 3));

    expect(t.state().status).toBe('RECONNECTING');
    expect(t.seqs()).toEqual([]);
  });

  it('goes offline on lockout and still shows the final buffered event', async () => {
    const t = setup();
    await t.goLive(1);
    t.engine.receive(event(3));
    await t.fail(forbidden);

    expect(t.state().status).toBe('OFFLINE');
    expect(t.seqs()).toEqual([1, 3]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.requests).toHaveLength(2);
  });

  it('clears the synced highlight after a few seconds', async () => {
    const t = setup();
    await t.goLive(1);
    t.engine.connected();
    await t.answer([event(2)]);
    expect(t.state().recovered).toBe(1);
    await vi.advanceTimersByTimeAsync(SYNCED_HIGHLIGHT_MS);
    expect(t.state().recovered).toBeNull();
  });
});
