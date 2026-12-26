import { z } from 'zod';
import { idSchema, isoDateTimeSchema, latSchema, lngSchema } from './common.js';

/** GeoJSON position order is [lng, lat]. */
const positionSchema = z.tuple([lngSchema, latSchema]);

const linearRingSchema = z
  .array(positionSchema)
  .min(4)
  .refine(
    (ring) => ring[0]?.[0] === ring.at(-1)?.[0] && ring[0]?.[1] === ring.at(-1)?.[1],
    'Polygon ring must be closed',
  );

export const geometrySchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('Point'), coordinates: positionSchema }),
  z.strictObject({ type: z.literal('Polygon'), coordinates: z.array(linearRingSchema).min(1) }),
]);

export const annotationKindSchema = z.enum(['PIN', 'POLYGON', 'SECTOR', 'STAGING']);
export const annotationSeveritySchema = z.enum(['INFO', 'WARNING', 'CRITICAL']);
export const annotationStatusSchema = z.enum(['ACTIVE', 'SUPERSEDED']);

export const mapAnnotationSchema = z.strictObject({
  id: idSchema,
  incidentId: idSchema,
  kind: annotationKindSchema,
  label: z.string().trim().min(1).max(120),
  severity: annotationSeveritySchema,
  geometry: geometrySchema,
  status: annotationStatusSchema,
  supersededById: idSchema.nullable(),
  createdById: idSchema,
  createdAt: isoDateTimeSchema,
});

export type Geometry = z.infer<typeof geometrySchema>;
export type MapAnnotation = z.infer<typeof mapAnnotationSchema>;
