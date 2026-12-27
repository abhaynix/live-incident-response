import {
  createIncidentResultSchema,
  entityResultSchema,
  eventPageSchema,
  IDEMPOTENCY_KEY_HEADER,
  sessionSchema,
  versionConflictSchema,
  type CreateBroadcastInput,
  type CreateHazardInput,
  type CreateIncidentInput,
  type CreateLookRequestInput,
  type LookRequestStatus,
  type VersionConflict,
} from '@lir/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly data?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function getVersionConflict(err: unknown): VersionConflict | null {
  if (!(err instanceof ApiError) || err.status !== 409 || !err.data) return null;
  const parsed = versionConflictSchema.safeParse(err.data);
  return parsed.success ? parsed.data : null;
}

const newIdempotencyKey = (): string => crypto.randomUUID();

async function request(
  path: string,
  method = 'GET',
  body?: unknown,
  idempotencyKey?: string,
): Promise<unknown> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (idempotencyKey) headers[IDEMPOTENCY_KEY_HEADER] = idempotencyKey;

  const res = await fetch(path, {
    method,
    signal: AbortSignal.timeout(10_000),
    ...(Object.keys(headers).length === 0 ? {} : { headers }),
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    let data: Record<string, unknown> | undefined;
    try {
      const json: unknown = await res.json();
      if (json && typeof json === 'object' && !Array.isArray(json)) {
        data = json as Record<string, unknown>;
      }
    } catch {
      data = undefined;
    }
    throw new ApiError(res.status, `${method} ${path} failed (${res.status})`, data);
  }
  return res.json();
}

const send = async (path: string, body: unknown, method = 'POST', idempotencyKey?: string) =>
  entityResultSchema.parse(await request(path, method, body, idempotencyKey)).id;

export const api = {
  session: async () => sessionSchema.parse(await request('/api/session')),
  createIncident: async (input: CreateIncidentInput, idempotencyKey = newIdempotencyKey()) =>
    createIncidentResultSchema.parse(await request('/api/incidents', 'POST', input, idempotencyKey)),
  join: async (joinToken: string, displayName: string, orgRole: string, idempotencyKey?: string) =>
    sessionSchema.parse(
      await request('/api/join', 'POST', { joinToken, displayName, orgRole }, idempotencyKey),
    ),
  events: async (after: number) =>
    eventPageSchema.parse(await request(`/api/events?after=${after}`)).events,
  createHazard: (input: CreateHazardInput, idempotencyKey = newIdempotencyKey()) =>
    send('/api/hazards', input, 'POST', idempotencyKey),
  createLookRequest: (input: CreateLookRequestInput, idempotencyKey = newIdempotencyKey()) =>
    send('/api/look-requests', input, 'POST', idempotencyKey),
  updateLookRequest: async (id: string, status: LookRequestStatus, expectedVersion?: number) =>
    entityResultSchema.parse(
      await request(
        `/api/look-requests/${id}`,
        'PATCH',
        expectedVersion === undefined ? { status } : { status, expectedVersion },
      ),
    ).id,
  broadcast: (input: CreateBroadcastInput, idempotencyKey = newIdempotencyKey()) =>
    send('/api/broadcasts', input, 'POST', idempotencyKey),
  ack: (id: string) => send(`/api/broadcasts/${id}/ack`, {}),
  closeIncident: (expectedVersion?: number) =>
    send('/api/incident/close', expectedVersion === undefined ? {} : { expectedVersion }),
};

export type Api = typeof api;
