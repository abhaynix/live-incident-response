import { z } from 'zod';
import { idSchema, isoDateTimeSchema, latSchema, lngSchema } from './common.js';

export const incidentStatusSchema = z.enum(['ACTIVE', 'CLOSED']);

/** Public shape. Token hashes never leave the API. */
export const incidentSchema = z.strictObject({
  id: idSchema,
  title: z.string().trim().min(1).max(120),
  type: z.string().trim().min(1).max(60),
  status: incidentStatusSchema,
  centerLat: latSchema,
  centerLng: lngSchema,
  startedAt: isoDateTimeSchema,
  closedAt: isoDateTimeSchema.nullable(),
  ownerParticipantId: idSchema.nullable(),
  version: z.int().positive(),
});

export const createIncidentInputSchema = incidentSchema
  .pick({ title: true, type: true, centerLat: true, centerLng: true })
  .extend({
    ownerName: z.string().trim().min(1).max(60),
    ownerOrgRole: z.string().trim().min(1).max(60),
  });

export type IncidentStatus = z.infer<typeof incidentStatusSchema>;
export type Incident = z.infer<typeof incidentSchema>;
export type CreateIncidentInput = z.infer<typeof createIncidentInputSchema>;
