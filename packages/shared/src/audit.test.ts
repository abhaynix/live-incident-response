import { describe, expect, it } from 'vitest';
import {
  classifyEvent,
  computeIncidentMetrics,
  formatDuration,
  toAuditEntries,
} from './audit.js';
import { incidentEventTypeSchema, type IncidentEvent, type IncidentEventType } from './event.js';

function makeEvent(
  seq: number,
  type: IncidentEventType,
  createdAt: string,
  opts: {
    actorId?: string | null;
    entityId?: string | null;
    payload?: IncidentEvent['payload'];
  } = {},
): IncidentEvent {
  return {
    id: `ev-${seq}`,
    incidentId: 'inc-1',
    seq,
    type,
    actorId: opts.actorId ?? null,
    entityId: opts.entityId ?? null,
    lat: null,
    lng: null,
    payload: opts.payload ?? {},
    createdAt,
  };
}

describe('computeIncidentMetrics', () => {
  it('returns null MTTA/MTTR and clean integrity for an empty event list', () => {
    const metrics = computeIncidentMetrics([]);
    expect(metrics).toEqual({
      mttaMs: null,
      mttrMs: null,
      totalEvents: 0,
      activeDurationMs: 0,
      countsByCategory: { state_change: 0, hazard: 0, broadcast: 0, system: 0 },
      countsByType: {},
      ledgerIntegrity: { isContiguous: true, minSeq: null, maxSeq: null, missingSeqs: [] },
    });
    expect(toAuditEntries([])).toEqual([]);
  });

  it('computes MTTA and MTTR across mixed look request states and broadcast ACKs', () => {
    const events: IncidentEvent[] = [
      makeEvent(1, 'INCIDENT_STARTED', '2026-12-26T10:00:00.000Z', {
        actorId: 'owner-1',
        entityId: 'inc-1',
        payload: { title: 'Chemical fire' },
      }),
      // lr-1: completed (ACK in 1000ms, COMPLETED in 5000ms)
      makeEvent(2, 'DRONE_LOOK_REQUESTED', '2026-12-26T10:00:01.000Z', {
        actorId: 'field-1',
        entityId: 'lr-1',
        payload: { note: 'Tank 3', status: 'PENDING' },
      }),
      makeEvent(3, 'DRONE_LOOK_UPDATED', '2026-12-26T10:00:02.000Z', {
        actorId: 'owner-1',
        entityId: 'lr-1',
        payload: { status: 'ACKNOWLEDGED' },
      }),
      makeEvent(4, 'DRONE_LOOK_UPDATED', '2026-12-26T10:00:04.000Z', {
        actorId: 'owner-1',
        entityId: 'lr-1',
        payload: { status: 'ON_TARGET' },
      }),
      makeEvent(5, 'DRONE_LOOK_UPDATED', '2026-12-26T10:00:06.000Z', {
        actorId: 'owner-1',
        entityId: 'lr-1',
        payload: { status: 'COMPLETED' },
      }),
      // lr-2: only acknowledged (ACK in 3000ms, not completed)
      makeEvent(6, 'DRONE_LOOK_REQUESTED', '2026-12-26T10:00:02.000Z', {
        actorId: 'field-1',
        entityId: 'lr-2',
        payload: { note: 'North gate', status: 'PENDING' },
      }),
      makeEvent(7, 'DRONE_LOOK_UPDATED', '2026-12-26T10:00:05.000Z', {
        actorId: 'owner-1',
        entityId: 'lr-2',
        payload: { status: 'ACKNOWLEDGED' },
      }),
      // lr-3: stays PENDING (contributes to neither MTTA nor MTTR)
      makeEvent(8, 'DRONE_LOOK_REQUESTED', '2026-12-26T10:00:03.000Z', {
        actorId: 'field-1',
        entityId: 'lr-3',
        payload: { note: 'Roof', status: 'PENDING' },
      }),
      // bc-1: broadcast ACKed twice — only first ACK counts (2000ms)
      makeEvent(9, 'MESSAGE_SENT', '2026-12-26T10:00:04.000Z', {
        actorId: 'owner-1',
        entityId: 'bc-1',
        payload: { body: 'Pull back', requiresAck: true },
      }),
      makeEvent(10, 'BROADCAST_ACKED', '2026-12-26T10:00:06.000Z', {
        actorId: 'field-1',
        entityId: 'bc-1',
        payload: { participantName: 'Crew A' },
      }),
      makeEvent(11, 'BROADCAST_ACKED', '2026-12-26T10:00:09.000Z', {
        actorId: 'field-2',
        entityId: 'bc-1',
        payload: { participantName: 'Crew B' },
      }),
      makeEvent(12, 'INCIDENT_CLOSED', '2026-12-26T10:00:10.000Z', {
        actorId: 'owner-1',
        entityId: 'inc-1',
      }),
    ];

    // Shuffled order must yield identical deterministic results.
    const metrics = computeIncidentMetrics([...events].reverse());
    // MTTA = mean([1000, 3000, 2000]) = 2000ms
    expect(metrics.mttaMs).toBe(2_000);
    // MTTR = mean([5000]) = 5000ms
    expect(metrics.mttrMs).toBe(5_000);
    expect(metrics.totalEvents).toBe(12);
    expect(metrics.activeDurationMs).toBe(10_000);
    expect(metrics.countsByCategory).toEqual({
      state_change: 8,
      hazard: 0,
      broadcast: 3,
      system: 1,
    });
    expect(metrics.ledgerIntegrity).toEqual({
      isContiguous: true,
      minSeq: 1,
      maxSeq: 12,
      missingSeqs: [],
    });
  });

  it('detects sequence gaps in ledgerIntegrity', () => {
    const metrics = computeIncidentMetrics([
      makeEvent(1, 'INCIDENT_STARTED', '2026-12-26T10:00:00.000Z'),
      makeEvent(4, 'PIN_CREATED', '2026-12-26T10:00:05.000Z', {
        payload: { label: 'Smoke', severity: 'WARNING' },
      }),
    ]);
    expect(metrics.ledgerIntegrity).toEqual({
      isContiguous: false,
      minSeq: 1,
      maxSeq: 4,
      missingSeqs: [2, 3],
    });
  });
});

describe('toAuditEntries', () => {
  it('extracts exact stateDelta transitions and resolves actors from session events', () => {
    const events: IncidentEvent[] = [
      makeEvent(1, 'INCIDENT_STARTED', '2026-12-26T10:00:00.000Z', {
        actorId: 'owner-1',
        entityId: 'inc-1',
        payload: { title: 'Fire' },
      }),
      makeEvent(2, 'PARTICIPANT_JOINED', '2026-12-26T10:00:01.000Z', {
        actorId: 'u-2',
        entityId: 'u-2',
        payload: { displayName: 'Priya', orgRole: 'Drone Op' },
      }),
      makeEvent(3, 'DRONE_LOOK_REQUESTED', '2026-12-26T10:00:02.000Z', {
        actorId: 'u-2',
        entityId: 'lr-1',
        payload: { note: 'Check roof', status: 'PENDING' },
      }),
      makeEvent(4, 'DRONE_LOOK_UPDATED', '2026-12-26T10:00:03.000Z', {
        actorId: 'owner-1',
        entityId: 'lr-1',
        payload: { status: 'ACKNOWLEDGED' },
      }),
      makeEvent(5, 'DRONE_LOOK_UPDATED', '2026-12-26T10:00:04.000Z', {
        actorId: 'owner-1',
        entityId: 'lr-1',
        payload: { status: 'ON_TARGET' },
      }),
      makeEvent(6, 'DRONE_LOOK_UPDATED', '2026-12-26T10:00:05.000Z', {
        actorId: 'owner-1',
        entityId: 'lr-1',
        payload: { status: 'COMPLETED' },
      }),
      makeEvent(7, 'INCIDENT_CLOSED', '2026-12-26T10:00:06.000Z', {
        actorId: 'owner-1',
        entityId: 'inc-1',
      }),
    ];

    const entries = toAuditEntries(events);
    expect(entries).toHaveLength(7);
    expect(entries[2]?.actor).toEqual({ id: 'u-2', name: 'Priya', role: 'Drone Op' });
    expect(entries[2]?.stateDelta).toBeUndefined();
    expect(entries[3]?.stateDelta).toEqual({ from: 'PENDING', to: 'ACKNOWLEDGED' });
    expect(entries[4]?.stateDelta).toEqual({ from: 'ACKNOWLEDGED', to: 'ON_TARGET' });
    expect(entries[5]?.stateDelta).toEqual({ from: 'ON_TARGET', to: 'COMPLETED' });
    expect(entries[6]?.stateDelta).toEqual({ from: 'ACTIVE', to: 'CLOSED' });
    expect(entries[6]?.actor).toEqual({ id: 'owner-1', name: 'Incident Owner', role: 'OWNER' });
  });

  it('classifies every IncidentEventType exhaustively', () => {
    for (const type of incidentEventTypeSchema.options) {
      const category = classifyEvent(makeEvent(1, type, '2026-12-26T10:00:00.000Z'));
      expect(['state_change', 'hazard', 'broadcast', 'system']).toContain(category);
    }
  });
});

describe('formatDuration', () => {
  it('formats null, milliseconds, seconds, and minutes', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(420)).toBe('420ms');
    expect(formatDuration(1_400)).toBe('1.4s');
    expect(formatDuration(84_000)).toBe('1m 24s');
  });
});
