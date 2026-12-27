/**
 * Black-box product invariants over HTTP and Socket.IO. No imports from src and no
 * knowledge of INJECT_BUGS: a failure here comes from observed behaviour only.
 */
import { io as connect } from 'socket.io-client';
import { describe, expect, it } from 'vitest';

const base = process.env['ORACLE_BASE_URL'] ?? '';

interface Body {
  [key: string]: unknown;
}

async function call(path: string, cookie = '', body?: unknown, method = body ? 'POST' : 'GET', key?: string) {
  const res = await fetch(base + path, {
    method,
    headers: {
      cookie,
      'content-type': 'application/json',
      ...(key ? { 'Idempotency-Key': key } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return {
    status: res.status,
    cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '',
    data: (await res.json()) as Body,
  };
}

async function start() {
  const res = await call('/api/incidents', '', {
    title: 'Oracle',
    type: 'FIRE',
    centerLat: 18.5,
    centerLng: 73.8,
    ownerName: 'Owner',
    ownerOrgRole: 'Ops',
  });
  expect(res.status).toBe(201);
  return { cookie: res.cookie, token: String(res.data['joinToken']) };
}

const join = (joinToken: string, key?: string) =>
  call('/api/join', '', { joinToken, displayName: 'Crew', orgRole: 'Fire' }, 'POST', key);

async function events(cookie: string, after = 0) {
  const res = await call(`/api/events?after=${after}`, cookie);
  return res.data['events'] as { seq: number; type: string }[];
}

const count = async (cookie: string, type: string) =>
  (await events(cookie)).filter((event) => event.type === type).length;

const broadcast = async (cookie: string) =>
  String((await call('/api/broadcasts', cookie, { body: 'Pull back', requiresAck: true })).data['id']);

describe.skipIf(!base)('product invariants', () => {
  it('a double-submitted join adds one participant', async () => {
    const owner = await start();
    const key = crypto.randomUUID();
    await Promise.all([join(owner.token, key), join(owner.token, key)]);
    expect(await count(owner.cookie, 'PARTICIPANT_JOINED')).toBe(1);
  });

  it('a repeated ACK is recorded once', async () => {
    const owner = await start();
    const ack = `/api/broadcasts/${await broadcast(owner.cookie)}/ack`;
    await call(ack, owner.cookie, {});
    await call(ack, owner.cookie, {});
    expect(await count(owner.cookie, 'BROADCAST_ACKED')).toBe(1);
  });

  it('a write based on a stale version is rejected', async () => {
    const { cookie } = await start();
    const look = await call('/api/look-requests', cookie, { lat: 1, lng: 1, note: null });
    const path = `/api/look-requests/${String(look.data['id'])}`;
    const first = await call(path, cookie, { status: 'ACKNOWLEDGED', expectedVersion: 1 }, 'PATCH');
    expect(first.status).toBe(200);
    const stale = await call(path, cookie, { status: 'ON_TARGET', expectedVersion: 1 }, 'PATCH');
    expect(stale.status).toBe(409);
  });

  it('replay after any seq returns every later event', async () => {
    const { cookie } = await start();
    for (let i = 0; i < 3; i += 1) await broadcast(cookie);
    const all = (await events(cookie)).map((event) => event.seq);
    expect(all).toEqual([1, 2, 3, 4]);
    for (const after of all) {
      expect((await events(cookie, after)).map((event) => event.seq)).toEqual(
        all.filter((seq) => seq > after),
      );
    }
  });

  it('closing an incident drops live responder sockets', async () => {
    const owner = await start();
    const crew = await join(owner.token);
    const socket = connect(base, {
      extraHeaders: { cookie: crew.cookie },
      transports: ['websocket'],
      reconnection: false,
    });
    try {
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
      });
      const dropped = new Promise<boolean>((resolve) => {
        socket.once('disconnect', () => resolve(true));
        setTimeout(() => resolve(false), 3_000);
      });
      expect((await call('/api/incident/close', owner.cookie, {})).status).toBe(200);
      expect(await dropped, 'responder socket still open after close').toBe(true);
    } finally {
      socket.close();
    }
  });

  it('one incident cannot act on another incident broadcast', async () => {
    const mine = await start();
    const theirs = await start();
    const id = await broadcast(theirs.cookie);
    const res = await call(`/api/broadcasts/${id}/ack`, mine.cookie, {});
    expect(res.status).toBe(404);
  });
});
