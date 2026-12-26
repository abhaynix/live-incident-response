import { SOCKET_EVENTS } from '@lir/shared';
import type { PrismaClient } from '@prisma/client';
import type { Redis } from 'ioredis';
import { pino } from 'pino';
import { io as connectClient, type Socket as ClientSocket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { checkReadiness } from './probes.js';

describe('checkReadiness', () => {
  it('returns ready when both dependencies succeed', async () => {
    const result = await checkReadiness({
      postgres: async () => 1,
      redis: async () => 'PONG',
    });
    expect(result).toEqual({
      ready: true,
      status: 'ready',
      checks: { postgres: 'ok', redis: 'ok' },
    });
  });

  it('reports per-dependency failures and timeouts', async () => {
    const failed = await checkReadiness({
      postgres: async () => {
        throw new Error('pg down');
      },
      redis: async () => 'PONG',
    });
    expect(failed).toEqual({
      ready: false,
      status: 'not_ready',
      checks: { postgres: 'pg down', redis: 'ok' },
    });

    const timedOut = await checkReadiness(
      {
        postgres: async () => 1,
        redis: () => new Promise(() => undefined),
      },
      25,
    );
    expect(timedOut).toEqual({
      ready: false,
      status: 'not_ready',
      checks: { postgres: 'ok', redis: 'timeout' },
    });
  });
});

describe('observability HTTP probes and live WebSocket telemetry', () => {
  let base = '';
  let pgQuery = vi.fn(async () => [{ '?column?': 1 }]);
  let redisPing = vi.fn(async () => 'PONG');
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    let idSeq = 0;
    const nextId = (p: string) => `${p}${(idSeq += 1)}`;
    const incidents = new Map<string, Record<string, unknown>>();
    const participants = new Map<string, Record<string, unknown>>();

    const db = {
      $queryRaw: () => pgQuery(),
      incident: {
        async create({ data }: { data: Record<string, unknown> }) {
          const row = {
            ...data,
            id: nextId('inc'),
            status: 'ACTIVE',
            startedAt: new Date(),
            closedAt: null,
            ownerParticipantId: null,
            lastSeq: 1,
            version: 1,
          };
          incidents.set(row.id, row);
          return row;
        },
        async update({ where, data }: { where: { id: string }; data: Record<string, unknown> }) {
          const row = incidents.get(where.id);
          if (row) Object.assign(row, data);
          return row;
        },
        async updateMany() {
          return { count: 1 };
        },
        async findUniqueOrThrow({ where }: { where: { id: string } }) {
          return incidents.get(where.id);
        },
      },
      participant: {
        async create({ data }: { data: Record<string, unknown> }) {
          const row = { ...data, id: nextId('p'), status: 'JOINED', joinedAt: new Date() };
          participants.set(row.id, row);
          return row;
        },
        async findFirst({ where }: { where: { id: string; incidentId: string } }) {
          const p = participants.get(where.id);
          if (!p || p['incidentId'] !== where.incidentId) return null;
          return { ...p, incident: incidents.get(where.incidentId) };
        },
        async update() {
          return null;
        },
      },
      incidentEvent: {
        async create({ data }: { data: Record<string, unknown> }) {
          return {
            ...data,
            id: nextId('ev'),
            lat: data['lat'] ?? null,
            lng: data['lng'] ?? null,
            createdAt: new Date(),
          };
        },
      },
      async $transaction<R>(fn: (tx: unknown) => Promise<R>): Promise<R> {
        return fn(db);
      },
    } as unknown as PrismaClient;

    const redis = {
      ping: () => redisPing(),
      exists: async () => 0,
      set: async () => 'OK',
    } as unknown as Redis;

    app = createApp({
      db,
      redis,
      log: pino({ level: 'silent' }),
      jwtSecret: 'observability-test-secret-not-for-production',
      cookieSecure: false,
      readyzTimeoutMs: 50,
    });
    await new Promise<void>((resolve) => app.server.listen(0, resolve));
    const address = app.server.address();
    if (typeof address !== 'object' || !address) throw new Error('no port');
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves /api/healthz and /healthz without calling external dependencies', async () => {
    pgQuery.mockClear();
    redisPing.mockClear();
    for (const path of ['/api/healthz', '/healthz']) {
      const res = await fetch(base + path);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { status: string; uptimeSec: number };
      expect(body.status).toBe('ok');
      expect(typeof body.uptimeSec).toBe('number');
    }
    expect(pgQuery).not.toHaveBeenCalled();
    expect(redisPing).not.toHaveBeenCalled();
  });

  it('serves 200 on /api/readyz when healthy and 503 when a dependency fails', async () => {
    pgQuery = vi.fn(async () => [{ '?column?': 1 }]);
    redisPing = vi.fn(async () => 'PONG');
    for (const path of ['/api/readyz', '/readyz']) {
      const res = await fetch(base + path);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        status: 'ready',
        checks: { postgres: 'ok', redis: 'ok' },
      });
    }

    redisPing = vi.fn(async () => {
      throw new Error('redis unreachable');
    });
    const degraded = await fetch(base + '/api/readyz');
    expect(degraded.status).toBe(503);
    expect(await degraded.json()).toEqual({
      status: 'not_ready',
      checks: { postgres: 'ok', redis: 'redis unreachable' },
    });
  });

  it('echoes ping:rtt ack and broadcasts presence:count across sockets', async () => {
    pgQuery = vi.fn(async () => [{ '?column?': 1 }]);
    redisPing = vi.fn(async () => 'PONG');
    const created = await fetch(base + '/api/incidents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Drill',
        type: 'FIRE',
        centerLat: 18.5,
        centerLng: 73.8,
        ownerName: 'Owner',
        ownerOrgRole: 'Ops',
      }),
    });
    const cookie = created.headers.get('set-cookie')?.split(';')[0] ?? '';

    const waitForCount = (socket: ClientSocket, target: number) =>
      new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for count ${target}`)), 2_000);
        const handler = (count: number) => {
          if (count === target) {
            clearTimeout(timer);
            socket.off(SOCKET_EVENTS.presenceCount, handler);
            resolve(count);
          }
        };
        socket.on(SOCKET_EVENTS.presenceCount, handler);
      });

    const c1 = connectClient(base, {
      extraHeaders: { cookie },
      transports: ['websocket'],
      reconnection: false,
    });
    const c1Joined = waitForCount(c1, 1);
    await new Promise<void>((resolve) => c1.once('connect', () => resolve()));
    expect(await c1Joined).toBe(1);

    const ack = await new Promise<{ clientTs: number; serverTs: number }>((resolve) => {
      c1.emit(SOCKET_EVENTS.pingRtt, 12345, (payload: { clientTs: number; serverTs: number }) =>
        resolve(payload),
      );
    });
    expect(ack.clientTs).toBe(12345);
    expect(typeof ack.serverTs).toBe('number');

    const c1SeesTwo = waitForCount(c1, 2);
    const c2 = connectClient(base, {
      extraHeaders: { cookie },
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((resolve) => c2.once('connect', () => resolve()));
    expect(await c1SeesTwo).toBe(2);

    const c1SeesOne = waitForCount(c1, 1);
    c2.disconnect();
    expect(await c1SeesOne).toBe(1);
    c1.disconnect();
  });
});
