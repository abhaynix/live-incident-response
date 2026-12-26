import { createHash } from 'node:crypto';
import { HttpError, idempotencyMismatchError } from './errors.js';

const MAX_KEY_LENGTH = 200;

/** Deterministic JSON serialization with recursively sorted object keys. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** SHA-256 hex digest of the canonicalized request body. */
export function hashRequestBody(body: unknown): string {
  return createHash('sha256').update(canonicalJson(body)).digest('hex');
}

export function readIdempotencyKey(header: string | string[] | undefined): string | null {
  if (header === undefined) return null;
  if (typeof header !== 'string') {
    throw new HttpError(400, 'Invalid Idempotency-Key header');
  }
  const key = header.trim();
  if (!key || key.length > MAX_KEY_LENGTH) {
    throw new HttpError(400, 'Invalid Idempotency-Key header');
  }
  return key;
}

export function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

export interface StoredIdempotencyRecord {
  requestHash: string;
  statusCode: number;
  responseBody: unknown;
}

export interface IdempotencyStore<Tx> {
  find(scope: string, key: string): Promise<StoredIdempotencyRecord | null>;
  save(
    tx: Tx,
    record: {
      scope: string;
      key: string;
      requestHash: string;
      statusCode: number;
      responseBody: unknown;
    },
  ): Promise<void>;
  transaction<R>(fn: (tx: Tx) => Promise<R>): Promise<R>;
}

export interface IdempotentResult<T> {
  statusCode: number;
  body: T;
  replayed: boolean;
}

export interface IdempotentWorkResult<T> {
  statusCode: number;
  body: T;
  afterCommit?: () => void;
}

/**
 * Executes a creation mutation with optional transactional idempotency.
 * When `key` is provided:
 * - Matching `(scope, key)` + `requestHash` returns the stored response without mutating.
 * - Matching `(scope, key)` with a different `requestHash` throws 422.
 * - Concurrent `P2002` races re-read and return the winning response (or 422 on mismatch).
 */
export async function executeIdempotent<Tx, T>(
  store: IdempotencyStore<Tx>,
  options: {
    scope: string;
    key: string | null;
    rawBody: unknown;
    work: (tx: Tx) => Promise<IdempotentWorkResult<T>>;
  },
): Promise<IdempotentResult<T>> {
  const { scope, key, rawBody, work } = options;
  if (key === null) {
    const outcome = await store.transaction(work);
    outcome.afterCommit?.();
    return { statusCode: outcome.statusCode, body: outcome.body, replayed: false };
  }

  const requestHash = hashRequestBody(rawBody);
  const existing = await store.find(scope, key);
  if (existing) {
    if (existing.requestHash !== requestHash) throw idempotencyMismatchError();
    return {
      statusCode: existing.statusCode,
      body: existing.responseBody as T,
      replayed: true,
    };
  }

  try {
    const outcome = await store.transaction(async (tx) => {
      const result = await work(tx);
      await store.save(tx, {
        scope,
        key,
        requestHash,
        statusCode: result.statusCode,
        responseBody: result.body,
      });
      return result;
    });
    outcome.afterCommit?.();
    return { statusCode: outcome.statusCode, body: outcome.body, replayed: false };
  } catch (err) {
    if (!isUniqueConstraintError(err)) throw err;
    const winner = await store.find(scope, key);
    if (!winner) throw err;
    if (winner.requestHash !== requestHash) throw idempotencyMismatchError();
    return {
      statusCode: winner.statusCode,
      body: winner.responseBody as T,
      replayed: true,
    };
  }
}
