import { z } from 'zod';
import { annotationSeveritySchema } from './annotation.js';
import { idSchema, latSchema, lngSchema } from './common.js';
import { incidentEventSchema } from './event.js';
import { incidentSchema } from './incident.js';
import { participantKindSchema } from './participant.js';

export const SOCKET_EVENTS = {
  incidentEvent: 'incident:event',
  pingRtt: 'ping:rtt',
  presenceCount: 'presence:count',
} as const;

export const EVENTS_PAGE_SIZE = 500;
export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
export const IDEMPOTENCY_MISMATCH_ERROR = 'IDEMPOTENCY_KEY_PAYLOAD_MISMATCH';
export const VERSION_CONFLICT_ERROR = 'VERSION_CONFLICT';

export const createHazardInputSchema = z.strictObject({
  label: z.string().trim().min(1).max(120),
  severity: annotationSeveritySchema,
  lat: latSchema,
  lng: lngSchema,
});

export const createLookRequestInputSchema = z.strictObject({
  lat: latSchema,
  lng: lngSchema,
  note: z.string().max(500).nullable(),
});

export const LOOK_REQUEST_FLOW = ['PENDING', 'ACKNOWLEDGED', 'ON_TARGET', 'COMPLETED'] as const;
export type LookRequestStatus = (typeof LOOK_REQUEST_FLOW)[number];

export function nextLookRequestStatus(current: LookRequestStatus): LookRequestStatus | null {
  return LOOK_REQUEST_FLOW[LOOK_REQUEST_FLOW.indexOf(current) + 1] ?? null;
}

export const updateLookRequestInputSchema = z.strictObject({
  status: z.enum(['ACKNOWLEDGED', 'ON_TARGET', 'COMPLETED']),
  expectedVersion: z.int().positive().optional(),
});

export const closeIncidentInputSchema = z.strictObject({
  expectedVersion: z.int().positive().optional(),
});

export const versionConflictSchema = z.strictObject({
  error: z.literal(VERSION_CONFLICT_ERROR),
  message: z.string(),
  currentVersion: z.int().positive(),
  current: z.record(z.string(), z.unknown()),
});

export const createBroadcastInputSchema = z.strictObject({
  body: z.string().trim().min(1).max(1000),
  requiresAck: z.boolean(),
});

export const sessionSchema = z.strictObject({
  participantId: idSchema,
  kind: participantKindSchema,
  incident: incidentSchema,
});

export const createIncidentResultSchema = z.strictObject({
  session: sessionSchema,
  joinToken: z.string(),
  reviewToken: z.string(),
});

export const eventPageSchema = z.strictObject({ events: z.array(incidentEventSchema) });
export const entityResultSchema = z.strictObject({
  id: idSchema,
  version: z.int().positive().optional(),
});

export type CreateHazardInput = z.infer<typeof createHazardInputSchema>;
export type CreateLookRequestInput = z.infer<typeof createLookRequestInputSchema>;
export type UpdateLookRequestInput = z.infer<typeof updateLookRequestInputSchema>;
export type CloseIncidentInput = z.infer<typeof closeIncidentInputSchema>;
export type CreateBroadcastInput = z.infer<typeof createBroadcastInputSchema>;
export type VersionConflict = z.infer<typeof versionConflictSchema>;
export type Session = z.infer<typeof sessionSchema>;
export type CreateIncidentResult = z.infer<typeof createIncidentResultSchema>;
