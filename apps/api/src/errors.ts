import { IDEMPOTENCY_MISMATCH_ERROR, VERSION_CONFLICT_ERROR } from '@lir/shared';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function idempotencyMismatchError(): HttpError {
  return new HttpError(422, IDEMPOTENCY_MISMATCH_ERROR, {
    error: IDEMPOTENCY_MISMATCH_ERROR,
    message: 'Idempotency-Key was already used with a different request payload',
  });
}

export function versionConflictError(
  currentVersion: number,
  current: Record<string, unknown>,
): HttpError {
  return new HttpError(409, VERSION_CONFLICT_ERROR, {
    error: VERSION_CONFLICT_ERROR,
    message: 'Resource was modified by another operator',
    currentVersion,
    current,
  });
}
