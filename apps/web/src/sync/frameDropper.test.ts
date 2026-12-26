import type { IncidentEvent } from '@lir/shared';
import { describe, expect, it, vi } from 'vitest';
import { orderedEvents } from './eventLog.js';
import { createFrameDropper } from './frameDropper.js';
import { createSyncEngine, initialSyncState } from './syncEngine.js';

const event = (seq: number) => ({ seq }) as IncidentEvent;

describe('dropped-frame gap injection', () => {
  it('backfills both dropped events when the third live frame arrives', async () => {
    const ledger = [event(1)];
    const fetchPage = vi.fn((after: number) => Promise.resolve(ledger.filter((e) => e.seq > after)));
    let state = initialSyncState;
    const engine = createSyncEngine({
      fetchPage,
      pageSize: 500,
      isLockout: () => false,
      onChange: (next) => (state = next),
    });
    const pending = vi.fn();
    const frames = createFrameDropper(engine.receive, pending);
    const publish = (seq: number) => {
      ledger.push(event(seq));
      frames.receive(event(seq));
    };

    engine.connected();
    await vi.waitFor(() => expect(state.status).toBe('CONNECTED'));
    frames.drop(2);
    publish(2);
    publish(3);
    expect(state.log.lastSeenSeq).toBe(1);
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(pending.mock.calls).toEqual([[2], [1], [0]]);

    publish(4);
    expect(state.status).toBe('SYNCING');
    expect(fetchPage).toHaveBeenLastCalledWith(1);
    await vi.waitFor(() => expect(state.status).toBe('CONNECTED'));
    expect(orderedEvents(state.log).map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    expect(state.log.lastSeenSeq).toBe(4);
    expect(state.recovered).toBe(2);
    engine.dispose();
  });
});
