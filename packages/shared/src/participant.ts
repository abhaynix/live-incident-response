import { z } from 'zod';
import { idSchema, isoDateTimeSchema, latSchema, lngSchema } from './common.js';

export const participantKindSchema = z.enum(['OWNER', 'OPERATOR', 'FIELD', 'REMOTE']);
export const participantStatusSchema = z.enum(['JOINED', 'CONNECTED', 'DISCONNECTED', 'LEFT']);

export const participantSchema = z.strictObject({
  id: idSchema,
  incidentId: idSchema,
  displayName: z.string().trim().min(1).max(60),
  orgRole: z.string().trim().min(1).max(60),
  kind: participantKindSchema,
  status: participantStatusSchema,
  lastLat: latSchema.nullable(),
  lastLng: lngSchema.nullable(),
  lastMovedAt: isoDateTimeSchema.nullable(),
  lastSeenAt: isoDateTimeSchema.nullable(),
  joinedAt: isoDateTimeSchema,
  leftAt: isoDateTimeSchema.nullable(),
});

export const joinIncidentInputSchema = z.strictObject({
  joinToken: z.string().min(32).max(128),
  displayName: participantSchema.shape.displayName,
  orgRole: participantSchema.shape.orgRole,
  kind: participantKindSchema.exclude(['OWNER']).default('FIELD'),
});

export type ParticipantKind = z.infer<typeof participantKindSchema>;
export type ParticipantStatus = z.infer<typeof participantStatusSchema>;
export type Participant = z.infer<typeof participantSchema>;
export type JoinIncidentInput = z.infer<typeof joinIncidentInputSchema>;
