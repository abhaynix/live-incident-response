import { IDEMPOTENCY_MISMATCH_ERROR } from '@lir/shared';
import { describe, expect, it, vi } from 'vitest';
import { HttpError } from './errors.js';
import {
  canonicalJson,
  executeIdempotent,
  hashRequestBody,
  readIdempotencyKey,
  type IdempotencyStore,
  type StoredIdempotencyRecord,
} from './idempotency.js';

function memoryStore() {
  const rows = new Map<string, StoredIdempotencyRecord>();
  const keyOf = (scope: string, key: string) => `${scope}\0${key}`;
  const store: IdempotencyStore<Map<string, StoredIdempotencyRecord>> = {
    async find(scope, key) {
      return rows.get(keyOf(scope, key)) ?? null;
    },
    async save(tx, record) {
      const k = keyOf(record.scope, record.key);
      if (tx.has(k)) {
        const err = new Error('Unique constraint failed') as Error & { code: string };
        err.code = 'P2002';
        throw err;
      }
      tx.set(k, {
        requestHash: record.requestHash,
        statusCode: record.statusCode,
        responseBody: record.responseBody,
      });
    },
    async transaction(fn) {
      const draft = new Map(rows);
      const result = await fn(draft);
      rows.clear();
      for (const [k, v] of draft) rows.set(k, v);
      return result;
    },
  };
  return { store, rows };
}

describe('canonicalJson and hashRequestBody', () => {
  it('hashes identical payloads equally regardless of key order', () => {
    const a = { label: 'Leak', severity: 'WARNING', nested: { z: 1, a: 2 } };
    const b = { nested: { a: 2, z: 1 }, severity: 'WARNING', label: 'Leak' };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    expect(hashRequestBody(a)).toBe(hashRequestBody(b));
    expect(hashRequestBody(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('produces different hashes for different bodies', () => {
    expect(hashRequestBody({ label: 'A' })).not.toBe(hashRequestBody({ label: 'B' }));
  });
});

describe('readIdempotencyKey', () => {
  it('returns null when omitted and trims valid values', () => {
    expect(readIdempotencyKey(undefined)).toBeNull();
    expect(readIdempotencyKey('  abc-123  ')).toBe('abc-123');
  });

  it('rejects empty, array, or oversized keys', () => {
    expect(() => readIdempotencyKey('   ')).toThrow(HttpError);
    expect(() => readIdempotencyKey(['a', 'b'])).toThrow(HttpError);
    expect(() => readIdempotencyKey('x'.repeat(201))).toThrow(HttpError);
  });
});

describe('executeIdempotent', () => {
  it('replays the stored response without creating duplicates', async () => {
    const { store } = memoryStore();
    const afterCommit = vi.fn();
    let entities = 0;
    const body = { label: 'Gas cylinder', severity: 'CRITICAL', lat: 18.5, lng: 73.8 };

    const first = await executeIdempotent(store, {
      scope: 'POST:/api/hazards:inc1',
      key: 'idem-1',
      rawBody: body,
      work: async () => {
        entities += 1;
        return { statusCode: 201, body: { id: `h${entities}` }, afterCommit };
      },
    });
    const second = await executeIdempotent(store, {
      scope: 'POST:/api/hazards:inc1',
      key: 'idem-1',
      rawBody: { lng: 73.8, lat: 18.5, severity: 'CRITICAL', label: 'Gas cylinder' },
      work: async () => {
        entities += 1;
        return { statusCode: 201, body: { id: `h${entities}` }, afterCommit };
      },
    });

    expect(first).toEqual({ statusCode: 201, body: { id: 'h1' }, replayed: false });
    expect(second).toEqual({ statusCode: 201, body: { id: 'h1' }, replayed: true });
    expect(entities).toBe(1);
    expect(afterCommit).toHaveBeenCalledOnce();
  });

  it('throws 422 when reusing a key with a different payload', async () => {
    const { store } = memoryStore();
    await executeIdempotent(store, {
      scope: 'POST:/api/hazards:inc1',
      key: 'idem-2',
      rawBody: { label: 'Original' },
      work: async () => ({ statusCode: 201, body: { id: 'h1' } }),
    });

    await expect(
      executeIdempotent(store, {
        scope: 'POST:/api/hazards:inc1',
        key: 'idem-2',
        rawBody: { label: 'Changed' },
        work: async () => ({ statusCode: 201, body: { id: 'h2' } }),
      }),
    ).rejects.toMatchObject({ status: 422, message: IDEMPOTENCY_MISMATCH_ERROR });
  });

  it('recovers from concurrent P2002 races by returning the winning response', async () => {
    const rows = new Map<string, StoredIdempotencyRecord>();
    let saves = 0;
    const afterCommit = vi.fn();
    const store: IdempotencyStore<null> = {
      async find(scope, key) {
        return rows.get(`${scope}:${key}`) ?? null;
      },
      async save(_tx, record) {
        saves += 1;
        if (saves === 2) {
          const err = new Error('Unique constraint failed') as Error & { code: string };
          err.code = 'P2002';
          throw err;
        }
        rows.set(`${record.scope}:${record.key}`, {
          requestHash: record.requestHash,
          statusCode: record.statusCode,
          responseBody: record.responseBody,
        });
      },
      async transaction(fn) {
        return fn(null);
      },
    };

    const run = (id: string) =>
      executeIdempotent(store, {
        scope: 'POST:/api/incidents',
        key: 'race-key',
        rawBody: { title: 'Fire' },
        work: async () => ({ statusCode: 201, body: { id }, afterCommit }),
      });

    const [a, b] = await Promise.all([run('winner'), run('loser')]);
    expect(a).toEqual({ statusCode: 201, body: { id: 'winner' }, replayed: false });
    expect(b).toEqual({ statusCode: 201, body: { id: 'winner' }, replayed: true });
    expect(afterCommit).toHaveBeenCalledOnce();
  });

  it('executes directly when no key is provided', async () => {
    const { store, rows } = memoryStore();
    const outcome = await executeIdempotent(store, {
      scope: 'POST:/api/hazards:inc1',
      key: null,
      rawBody: { label: 'No key' },
      work: async () => ({ statusCode: 201, body: { id: 'h1' } }),
    });
    expect(outcome).toEqual({ statusCode: 201, body: { id: 'h1' }, replayed: false });
    expect(rows.size).toBe(0);
  });
});
