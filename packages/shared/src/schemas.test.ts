import { describe, expect, it } from 'vitest';
import { geometrySchema } from './annotation.js';
import { simulatorDroneEnvelopeSchema } from './drone.js';
import { joinIncidentInputSchema } from './participant.js';

const envelope = {
  incidentId: 'inc1',
  droneId: 'alpha',
  name: 'Drone Alpha',
  timestamp: '2026-01-01T00:00:00Z',
  state: 'FLYING',
};

describe('contracts', () => {
  it('accepts different telemetry shapes', () => {
    for (const telemetry of [{ hotspotC: 410, batteryPct: 63 }, { gasPpm: 12, lidar: null }]) {
      expect(simulatorDroneEnvelopeSchema.safeParse({ ...envelope, telemetry }).success).toBe(true);
    }
  });

  it('rejects nested telemetry', () => {
    const result = simulatorDroneEnvelopeSchema.safeParse({ ...envelope, telemetry: { a: {} } });
    expect(result.success).toBe(false);
  });

  it('rejects an open polygon ring', () => {
    const ring = [[0, 0], [1, 0], [1, 1], [0, 1]];
    expect(geometrySchema.safeParse({ type: 'Polygon', coordinates: [ring] }).success).toBe(false);
  });

  it('does not let a joiner claim OWNER', () => {
    const input = { joinToken: 'x'.repeat(43), displayName: 'A', orgRole: 'Fire', kind: 'OWNER' };
    expect(joinIncidentInputSchema.safeParse(input).success).toBe(false);
  });
});
