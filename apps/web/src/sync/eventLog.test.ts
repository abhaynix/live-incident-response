import type { IncidentEvent } from '@lir/shared';
import { describe, expect, it } from 'vitest';
import { emptyLog, hasGap, mergeEvents, orderedEvents } from './eventLog.js';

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

describe('mergeEvents', () => {
  it('holds the cursor at a gap and advances when replay fills it', () => {
    const live = mergeEvents(emptyLog, [event(1), event(4)]);
    expect(live.lastSeenSeq).toBe(1);
    expect(hasGap(live)).toBe(true);
    const synced = mergeEvents(live, [event(2), event(3), event(4)]);
    expect(synced.lastSeenSeq).toBe(4);
    expect(orderedEvents(synced).map((e) => e.seq)).toEqual([1, 2, 3, 4]);
  });

  it('returns the same log for duplicates', () => {
    const log = mergeEvents(emptyLog, [event(1)]);
    expect(mergeEvents(log, [event(1)])).toBe(log);
  });
});
