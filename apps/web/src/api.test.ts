import type { IncidentEvent } from '@lir/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, getVersionConflict, type Api } from './api.js';
import { createStep, openRequestStates } from './simulator/actions.js';

describe('api idempotency and OCC client helpers', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const okJson = (body: unknown) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      }),
    );

  it('attaches a UUID Idempotency-Key header on POST creation calls', async () => {
    const fetchMock = vi.mocked(fetch).mockImplementation(() => okJson({ id: 'ent1' }));
    await api.createHazard({ label: 'Smoke', severity: 'WARNING', lat: 1, lng: 2 });
    await api.createLookRequest({ lat: 1, lng: 2, note: null });
    await api.broadcast({ body: 'Hold', requiresAck: true });

    for (const [, init] of fetchMock.mock.calls) {
      const headers = init?.headers as Record<string, string>;
      expect(headers['Idempotency-Key']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
    }
  });

  it('sends expectedVersion on updateLookRequest PATCH calls', async () => {
    const fetchMock = vi
      .mocked(fetch)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'lr1', version: 2 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );

    await api.updateLookRequest('lr1', 'ACKNOWLEDGED', 1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('/api/look-requests/lr1');
    expect(init?.method).toBe('PATCH');
    expect(JSON.parse(String(init?.body))).toEqual({ status: 'ACKNOWLEDGED', expectedVersion: 1 });
  });

  it('parses 409 VERSION_CONFLICT errors via getVersionConflict', async () => {
    const payload = {
      error: 'VERSION_CONFLICT',
      message: 'Resource was modified by another operator',
      currentVersion: 2,
      current: { id: 'lr1', status: 'ACKNOWLEDGED', version: 2 },
    };
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify(payload), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    );

    const err = await api.updateLookRequest('lr1', 'ACKNOWLEDGED', 1).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(getVersionConflict(err)).toEqual(payload);
  });
});

describe('createStep OCC reconciliation', () => {
  it('passes expectedVersion and reconciles without failing on VERSION_CONFLICT', async () => {
    const conflictPayload = {
      error: 'VERSION_CONFLICT' as const,
      message: 'Resource was modified by another operator',
      currentVersion: 2,
      current: { id: 'lr1', status: 'ACKNOWLEDGED', version: 2 },
    };
    const updateLookRequest = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(409, 'conflict', conflictPayload));
    const mockApi = {
      updateLookRequest,
      createHazard: vi.fn(),
      createLookRequest: vi.fn(),
      broadcast: vi.fn(),
    } as unknown as Api;
    const events: IncidentEvent[] = [
      {
        id: 'e1',
        incidentId: 'inc1',
        seq: 1,
        type: 'DRONE_LOOK_REQUESTED',
        actorId: 'u1',
        entityId: 'lr1',
        lat: 18.5,
        lng: 73.8,
        payload: { note: 'Check', status: 'PENDING', version: 1 },
        createdAt: '2026-01-01T00:00:00Z',
      },
    ];
    const onConflict = vi.fn();
    const step = createStep(
      mockApi,
      () => ({
        session: {
          participantId: 'u1',
          kind: 'OWNER',
          incident: {
            id: 'inc1',
            title: 'Fire',
            type: 'FIRE',
            status: 'ACTIVE',
            centerLat: 18.5,
            centerLng: 73.8,
            startedAt: '2026-01-01T00:00:00Z',
            closedAt: null,
            ownerParticipantId: 'u1',
            version: 1,
          },
        },
        events,
      }),
      { random: () => 0.1, onConflict },
    );

    expect(openRequestStates(events)).toEqual([{ id: 'lr1', status: 'PENDING', version: 1 }]);
    await expect(step()).resolves.toBeUndefined();
    expect(updateLookRequest).toHaveBeenCalledWith('lr1', 'ACKNOWLEDGED', 1);
    expect(onConflict).toHaveBeenCalledWith(conflictPayload);
  });
});
