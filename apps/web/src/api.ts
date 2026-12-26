import {
  createIncidentResultSchema,
  entityResultSchema,
  eventPageSchema,
  sessionSchema,
  type CreateBroadcastInput,
  type CreateHazardInput,
  type CreateIncidentInput,
  type CreateLookRequestInput,
  type LookRequestStatus,
} from '@lir/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request(path: string, method = 'GET', body?: unknown): Promise<unknown> {
  const res = await fetch(path, {
    method,
    signal: AbortSignal.timeout(10_000),
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new ApiError(res.status, `${method} ${path} failed (${res.status})`);
  return res.json();
}

const send = async (path: string, body: unknown, method = 'POST') =>
  entityResultSchema.parse(await request(path, method, body)).id;

export const api = {
  session: async () => sessionSchema.parse(await request('/api/session')),
  createIncident: async (input: CreateIncidentInput) =>
    createIncidentResultSchema.parse(await request('/api/incidents', 'POST', input)),
  join: async (joinToken: string, displayName: string, orgRole: string) =>
    sessionSchema.parse(await request('/api/join', 'POST', { joinToken, displayName, orgRole })),
  events: async (after: number) =>
    eventPageSchema.parse(await request(`/api/events?after=${after}`)).events,
  createHazard: (input: CreateHazardInput) => send('/api/hazards', input),
  createLookRequest: (input: CreateLookRequestInput) => send('/api/look-requests', input),
  updateLookRequest: (id: string, status: LookRequestStatus) =>
    send(`/api/look-requests/${id}`, { status }, 'PATCH'),
  broadcast: (input: CreateBroadcastInput) => send('/api/broadcasts', input),
  ack: (id: string) => send(`/api/broadcasts/${id}/ack`, {}),
  closeIncident: () => send('/api/incident/close', {}),
};

export type Api = typeof api;
