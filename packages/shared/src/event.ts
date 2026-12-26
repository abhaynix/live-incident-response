import { z } from 'zod';
import { idSchema, isoDateTimeSchema, latSchema, lngSchema } from './common.js';

export const incidentEventTypeSchema = z.enum([
  'INCIDENT_STARTED',
  'INCIDENT_CLOSED',
  'PARTICIPANT_JOINED',
  'PARTICIPANT_DISCONNECTED',
  'PARTICIPANT_LEFT',
  'PARTICIPANT_STALLED',
  'ZONE_CREATED',
  'ZONE_SUPERSEDED',
  'PIN_CREATED',
  'PHOTO_SHARED',
  'MESSAGE_SENT',
  'BROADCAST_ACKED',
  'DRONE_LOOK_REQUESTED',
  'DRONE_LOOK_UPDATED',
  'DRONE_WARNING',
  'SIMULATOR_FAULT_INJECTED',
]);

/** Append-only ledger row. `seq` and `createdAt` are assigned by the server. */
export const incidentEventSchema = z.strictObject({
  id: idSchema,
  incidentId: idSchema,
  seq: z.int().positive(),
  type: incidentEventTypeSchema,
  actorId: idSchema.nullable(),
  entityId: idSchema.nullable(),
  lat: latSchema.nullable(),
  lng: lngSchema.nullable(),
  payload: z.record(z.string(), z.json()),
  createdAt: isoDateTimeSchema,
});

export type IncidentEventType = z.infer<typeof incidentEventTypeSchema>;
export type IncidentEvent = z.infer<typeof incidentEventSchema>;
