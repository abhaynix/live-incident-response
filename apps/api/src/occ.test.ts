import type { PrismaClient } from '@prisma/client';
import type { Redis } from 'ioredis';
import { pino } from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';

interface IncidentRow {
  id: string;
  title: string;
  type: string;
  status: 'ACTIVE' | 'CLOSED';
  joinTokenHash: string;
  reviewTokenHash: string;
  centerLat: number;
  centerLng: number;
  startedAt: Date;
  closedAt: Date | null;
  ownerParticipantId: string | null;
  lastSeq: number;
  version: number;
}

interface ParticipantRow {
  id: string;
  incidentId: string;
  displayName: string;
  orgRole: string;
  kind: 'OWNER' | 'OPERATOR' | 'FIELD' | 'REMOTE';
  status: 'JOINED' | 'CONNECTED' | 'DISCONNECTED' | 'LEFT';
  joinedAt: Date;
}

interface EventRow {
  id: string;
  incidentId: string;
  seq: number;
  type: string;
  actorId: string | null;
  entityId: string | null;
  lat: number | null;
  lng: number | null;
  payload: Record<string, unknown>;
  createdAt: Date;
}

interface DroneRequestRow {
  id: string;
  incidentId: string;
  requestedById: string;
  mode: 'LOOK_AT_POINT' | 'TRACK_PARTICIPANT';
  lat: number | null;
  lng: number | null;
  targetParticipantId: string | null;
  note: string | null;
  status: 'PENDING' | 'ACKNOWLEDGED' | 'ON_TARGET' | 'COMPLETED';
  assignedDroneId: string | null;
  version: number;
  createdAt: Date;
}

interface IdempotencyRow {
  id: string;
  scope: string;
  key: string;
  requestHash: string;
  statusCode: number;
  responseBody: unknown;
  createdAt: Date;
}

function createFakeDb() {
  let seqId = 0;
  const nextId = (prefix: string) => `${prefix}${(seqId += 1)}`;
  const incidents = new Map<string, IncidentRow>();
  const participants = new Map<string, ParticipantRow>();
  const events: EventRow[] = [];
  const pins = new Map<string, { id: string; incidentId: string }>();
  const requests = new Map<string, DroneRequestRow>();
  const idempotency = new Map<string, IdempotencyRow>();
  let txQueue = Promise.resolve();

  const txClient = {
    incident: {
      async create({ data }: { data: Partial<IncidentRow> }) {
        const row: IncidentRow = {
          id: nextId('inc'),
          title: data.title ?? '',
          type: data.type ?? '',
          status: 'ACTIVE',
          joinTokenHash: data.joinTokenHash ?? '',
          reviewTokenHash: data.reviewTokenHash ?? '',
          centerLat: data.centerLat ?? 0,
          centerLng: data.centerLng ?? 0,
          startedAt: new Date(),
          closedAt: null,
          ownerParticipantId: null,
          lastSeq: data.lastSeq ?? 0,
          version: data.version ?? 1,
        };
        incidents.set(row.id, row);
        return { ...row };
      },
      async findUniqueOrThrow({ where }: { where: { id: string } }) {
        const row = incidents.get(where.id);
        if (!row) throw new Error('Incident not found');
        return { ...row };
      },
      async update({ where, data }: { where: { id: string }; data: Partial<IncidentRow> }) {
        const row = incidents.get(where.id);
        if (!row) throw new Error('Incident not found');
        Object.assign(row, data);
        return { ...row };
      },
      async updateMany({
        where,
        data,
      }: {
        where: { id: string; status?: string; version?: number };
        data: { lastSeq?: { increment: number }; version?: { increment: number }; status?: 'CLOSED'; closedAt?: Date };
      }) {
        const row = incidents.get(where.id);
        if (!row) return { count: 0 };
        if (where.status && row.status !== where.status) return { count: 0 };
        if (where.version !== undefined && row.version !== where.version) return { count: 0 };
        if (data.lastSeq) row.lastSeq += data.lastSeq.increment;
        if (data.version) row.version += data.version.increment;
        if (data.status) row.status = data.status;
        if (data.closedAt) row.closedAt = data.closedAt;
        return { count: 1 };
      },
    },
    participant: {
      async create({ data }: { data: Omit<ParticipantRow, 'id' | 'status' | 'joinedAt'> }) {
        const row: ParticipantRow = { ...data, id: nextId('p'), status: 'JOINED', joinedAt: new Date() };
        participants.set(row.id, row);
        return { ...row };
      },
      async findFirst({ where }: { where: { id: string; incidentId: string } }) {
        const p = participants.get(where.id);
        if (!p || p.incidentId !== where.incidentId) return null;
        const incident = incidents.get(p.incidentId);
        if (!incident) return null;
        return { ...p, incident: { ...incident } };
      },
    },
    incidentEvent: {
      async create({ data }: { data: Omit<EventRow, 'id' | 'createdAt' | 'lat' | 'lng'> & { lat?: number; lng?: number } }) {
        const row: EventRow = {
          ...data,
          id: nextId('ev'),
          lat: data.lat ?? null,
          lng: data.lng ?? null,
          createdAt: new Date(),
        };
        events.push(row);
        return { ...row };
      },
      async findMany({ where }: { where: { incidentId: string; seq: { gt: number } } }) {
        return events
          .filter((e) => e.incidentId === where.incidentId && e.seq > where.seq.gt)
          .sort((a, b) => a.seq - b.seq);
      },
    },
    mapAnnotation: {
      async create({ data }: { data: { incidentId: string } }) {
        const row = { id: nextId('pin'), incidentId: data.incidentId };
        pins.set(row.id, row);
        return row;
      },
    },
    droneRequest: {
      async create({ data }: { data: Partial<DroneRequestRow> }) {
        const row: DroneRequestRow = {
          id: nextId('lr'),
          incidentId: data.incidentId ?? '',
          requestedById: data.requestedById ?? '',
          mode: data.mode ?? 'LOOK_AT_POINT',
          lat: data.lat ?? null,
          lng: data.lng ?? null,
          targetParticipantId: data.targetParticipantId ?? null,
          note: data.note ?? null,
          status: 'PENDING',
          assignedDroneId: null,
          version: data.version ?? 1,
          createdAt: new Date(),
        };
        requests.set(row.id, row);
        return { ...row };
      },
      async findFirst({ where }: { where: { id: string; incidentId: string } }) {
        const row = requests.get(where.id);
        return row && row.incidentId === where.incidentId ? { ...row } : null;
      },
      async findFirstOrThrow({ where }: { where: { id: string; incidentId: string } }) {
        const row = requests.get(where.id);
        if (!row || row.incidentId !== where.incidentId) throw new Error('Not found');
        return { ...row };
      },
      async updateMany({
        where,
        data,
      }: {
        where: { id: string; incidentId: string; version: number };
        data: { status: DroneRequestRow['status']; version: { increment: number } };
      }) {
        const row = requests.get(where.id);
        if (!row || row.incidentId !== where.incidentId || row.version !== where.version) {
          return { count: 0 };
        }
        row.status = data.status;
        row.version += data.version.increment;
        return { count: 1 };
      },
    },
    idempotencyKey: {
      async findUnique({ where }: { where: { scope_key: { scope: string; key: string } } }) {
        const row = idempotency.get(`${where.scope_key.scope}\0${where.scope_key.key}`);
        return row ? { ...row } : null;
      },
      async create({ data }: { data: Omit<IdempotencyRow, 'id' | 'createdAt'> }) {
        const k = `${data.scope}\0${data.key}`;
        if (idempotency.has(k)) {
          const err = new Error('Unique constraint failed') as Error & { code: string };
          err.code = 'P2002';
          throw err;
        }
        const row: IdempotencyRow = { ...data, id: nextId('ik'), createdAt: new Date() };
        idempotency.set(k, row);
        return { ...row };
      },
    },
    async $transaction<R>(fn: (tx: unknown) => Promise<R>): Promise<R> {
      const prev = txQueue;
      let release!: () => void;
      txQueue = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        return await fn(txClient);
      } finally {
        release();
      }
    },
  };

  return {
    db: txClient as unknown as PrismaClient,
    pins,
    events,
    incidents,
  };
}

describe('HTTP idempotency and OCC endpoints', () => {
  let base = '';
  let fake: ReturnType<typeof createFakeDb>;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    fake = createFakeDb();
    const redis = {
      exists: async () => 0,
      set: async () => 'OK',
      ping: async () => 'PONG',
    } as unknown as Redis;
    app = createApp({
      db: fake.db,
      redis,
      log: pino({ level: 'silent' }),
      jwtSecret: 'unit-test-secret-not-for-production',
      cookieSecure: false,
    });
    await new Promise<void>((resolve) => app.server.listen(0, resolve));
    const address = app.server.address();
    if (typeof address !== 'object' || !address) throw new Error('no port');
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  async function call(
    path: string,
    options: { method?: string; cookie?: string; body?: unknown; key?: string } = {},
  ) {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (options.cookie) headers['cookie'] = options.cookie;
    if (options.key) headers['Idempotency-Key'] = options.key;
    const res = await fetch(base + path, {
      method: options.method ?? 'POST',
      headers,
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    return {
      status: res.status,
      cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '',
      data: (await res.json()) as Record<string, unknown>,
    };
  }

  const createIncident = (key?: string) =>
    call('/api/incidents', {
      ...(key ? { key } : {}),
      body: {
        title: 'Warehouse Fire',
        type: 'CHEMICAL_FIRE',
        centerLat: 18.5,
        centerLng: 73.8,
        ownerName: 'Lead',
        ownerOrgRole: 'Ops',
      },
    });

  it('replays POST with same Idempotency-Key once and returns 422 on payload mismatch', async () => {
    const inc = await createIncident('inc-key-1');
    const incReplay = await createIncident('inc-key-1');
    expect(inc.status).toBe(201);
    expect(incReplay.status).toBe(201);
    expect(incReplay.data).toEqual(inc.data);
    expect(fake.incidents.size).toBe(1);

    const hazard = { label: 'Drum leak', severity: 'CRITICAL', lat: 18.5, lng: 73.8 };
    const first = await call('/api/hazards', {
      cookie: inc.cookie,
      body: hazard,
      key: 'haz-key-1',
    });
    const replay = await call('/api/hazards', {
      cookie: inc.cookie,
      body: { lat: 18.5, lng: 73.8, severity: 'CRITICAL', label: 'Drum leak' },
      key: 'haz-key-1',
    });
    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.data).toEqual(first.data);
    expect(fake.pins.size).toBe(1);
    expect(fake.events.filter((e) => e.type === 'PIN_CREATED')).toHaveLength(1);

    const mismatch = await call('/api/hazards', {
      cookie: inc.cookie,
      body: { ...hazard, label: 'Changed' },
      key: 'haz-key-1',
    });
    expect(mismatch.status).toBe(422);
    expect(mismatch.data['error']).toBe('IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
  });

  it('allows exactly one winner on concurrent PATCHes at version 1 and returns 409 VERSION_CONFLICT for the loser', async () => {
    const inc = await createIncident();
    const look = await call('/api/look-requests', {
      cookie: inc.cookie,
      body: { lat: 18.5, lng: 73.8, note: 'North gate' },
      key: 'lr-key-1',
    });
    expect(look.status).toBe(201);
    expect(look.data['version']).toBe(1);

    const path = `/api/look-requests/${String(look.data['id'])}`;
    const results = await Promise.all([
      call(path, { method: 'PATCH', cookie: inc.cookie, body: { status: 'ACKNOWLEDGED', expectedVersion: 1 } }),
      call(path, { method: 'PATCH', cookie: inc.cookie, body: { status: 'ACKNOWLEDGED', expectedVersion: 1 } }),
    ]);

    const ok = results.filter((r) => r.status === 200);
    const conflicts = results.filter((r) => r.status === 409);
    expect(ok).toHaveLength(1);
    expect(ok[0]?.data['version']).toBe(2);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.data).toMatchObject({
      error: 'VERSION_CONFLICT',
      message: 'Resource was modified by another operator',
      currentVersion: 2,
      current: { id: look.data['id'], status: 'ACKNOWLEDGED', version: 2 },
    });

    const updatedEvents = fake.events.filter(
      (e) => e.entityId === look.data['id'] && e.type === 'DRONE_LOOK_UPDATED',
    );
    expect(updatedEvents).toHaveLength(1);
    expect(updatedEvents[0]?.payload['version']).toBe(2);
  });
});
