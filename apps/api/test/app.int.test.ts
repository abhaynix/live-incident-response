import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Redis } from 'ioredis';
import { pino } from 'pino';
import { io as connect } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

const { DATABASE_URL, REDIS_URL } = process.env;

/** Needs a migrated Postgres and a Redis. Skipped when they are not configured. */
describe.skipIf(!DATABASE_URL || !REDIS_URL)('api integration', () => {
  let base = '';
  let db: PrismaClient;
  let redis: Redis;
  let app: ReturnType<typeof createApp>;

  beforeAll(async () => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL }) });
    redis = new Redis(REDIS_URL ?? '');
    app = createApp({
      db,
      redis,
      log: pino({ level: 'silent' }),
      jwtSecret: 'integration-test-secret-not-for-production',
      cookieSecure: false,
    });
    await new Promise<void>((resolve) => app.server.listen(0, resolve));
    const address = app.server.address();
    if (typeof address !== 'object' || !address) throw new Error('no port');
    base = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await app.close();
    await db.$disconnect();
    await redis.quit();
  });

  async function call(
    path: string,
    cookie = '',
    body?: unknown,
    method = body ? 'POST' : 'GET',
    headers: Record<string, string> = {},
  ) {
    const res = await fetch(base + path, {
      method,
      headers: { cookie, 'content-type': 'application/json', ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return {
      status: res.status,
      cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '',
      data: (await res.json()) as Record<string, never>,
    };
  }

  const start = () =>
    call('/api/incidents', '', {
      title: 'Fire',
      type: 'FIRE',
      centerLat: 18.5,
      centerLng: 73.8,
      ownerName: 'Owner',
      ownerOrgRole: 'Ops',
    });

  const events = async (cookie: string, after = 0) =>
    (await call(`/api/events?after=${after}`, cookie)).data['events'] as unknown as {
      seq: number;
      type: string;
    }[];

  it('keeps seq gapless under concurrent writes', async () => {
    const { cookie } = await start();
    const hazard = { label: 'Cylinder', severity: 'WARNING', lat: 18.5, lng: 73.8 };
    await Promise.all(Array.from({ length: 10 }, () => call('/api/hazards', cookie, hazard)));
    expect((await events(cookie)).map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('rejects skipped look-request steps and repeats no ACK', async () => {
    const { cookie } = await start();
    const look = await call('/api/look-requests', cookie, { lat: 1, lng: 1, note: null });
    const path = `/api/look-requests/${String(look.data['id'])}`;
    expect((await call(path, cookie, { status: 'COMPLETED' }, 'PATCH')).status).toBe(409);
    expect((await call(path, cookie, { status: 'ACKNOWLEDGED' }, 'PATCH')).status).toBe(200);

    const sent = await call('/api/broadcasts', cookie, { body: 'Pull back', requiresAck: true });
    const ack = `/api/broadcasts/${String(sent.data['id'])}/ack`;
    await call(ack, cookie, {});
    await call(ack, cookie, {});
    const all = await events(cookie);
    expect(all.filter((e) => e.type === 'BROADCAST_ACKED')).toHaveLength(1);
    expect(all.map((e) => e.seq)).toEqual(all.map((_, i) => i + 1));
  });

  it('isolates incidents and locks out non-owners on close', async () => {
    const owner = await start();
    const other = await start();
    const joined = await call('/api/join', '', {
      joinToken: owner.data['joinToken'],
      displayName: 'Crew',
      orgRole: 'Fire',
    });
    expect(joined.status).toBe(201);

    const socket = connect(base, {
      extraHeaders: { cookie: joined.cookie },
      transports: ['websocket'],
      reconnection: false,
    });
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
    const dropped = new Promise<string>((resolve) => socket.once('disconnect', resolve));

    expect((await call('/api/incident/close', joined.cookie, {})).status).toBe(403);
    expect(await events(other.cookie)).toHaveLength(1);
    expect((await call('/api/incident/close', owner.cookie, {})).status).toBe(200);
    expect(await dropped).toBe('io server disconnect');
    expect((await call('/api/events', joined.cookie)).status).toBe(403);
    expect((await call('/api/events', owner.cookie)).status).toBe(200);
    const write = await call('/api/broadcasts', owner.cookie, { body: 'x', requiresAck: false });
    expect(write.status).toBe(403);
  });

  it('replays POSTs with the same Idempotency-Key and rejects payload mismatch with 422', async () => {
    const { cookie } = await start();
    const key = crypto.randomUUID();
    const hazard = { label: 'Valve leak', severity: 'CRITICAL', lat: 18.5, lng: 73.8 };
    const first = await call('/api/hazards', cookie, hazard, 'POST', { 'Idempotency-Key': key });
    const replay = await call('/api/hazards', cookie, hazard, 'POST', { 'Idempotency-Key': key });
    expect(first.status).toBe(201);
    expect(replay.status).toBe(201);
    expect(replay.data).toEqual(first.data);

    const all = await events(cookie);
    expect(all.filter((e) => e.type === 'PIN_CREATED')).toHaveLength(1);

    const mismatch = await call(
      '/api/hazards',
      cookie,
      { ...hazard, label: 'Different label' },
      'POST',
      { 'Idempotency-Key': key },
    );
    expect(mismatch.status).toBe(422);
    expect(mismatch.data['error']).toBe('IDEMPOTENCY_KEY_PAYLOAD_MISMATCH');
  });

  it('enforces optimistic concurrency on concurrent look-request PATCHes', async () => {
    const { cookie } = await start();
    const look = await call('/api/look-requests', cookie, { lat: 18.5, lng: 73.8, note: 'Tank 3' });
    expect(look.status).toBe(201);
    expect(look.data['version']).toBe(1);
    const path = `/api/look-requests/${String(look.data['id'])}`;

    const results = await Promise.all([
      call(path, cookie, { status: 'ACKNOWLEDGED', expectedVersion: 1 }, 'PATCH'),
      call(path, cookie, { status: 'ACKNOWLEDGED', expectedVersion: 1 }, 'PATCH'),
    ]);
    const ok = results.filter((r) => r.status === 200);
    const conflicts = results.filter((r) => r.status === 409);
    expect(ok).toHaveLength(1);
    expect(ok[0]?.data['version']).toBe(2);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]?.data['error']).toBe('VERSION_CONFLICT');
    expect(conflicts[0]?.data['currentVersion']).toBe(2);
  });
});
