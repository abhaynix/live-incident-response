import { z } from 'zod';
import { idSchema, isoDateTimeSchema, latSchema, lngSchema } from './common.js';

const droneRequestBase = {
  id: idSchema,
  incidentId: idSchema,
  requestedById: idSchema,
  note: z.string().max(500).nullable(),
  status: z.enum(['PENDING', 'ACKNOWLEDGED', 'ON_TARGET', 'COMPLETED']),
  assignedDroneId: idSchema.nullable(),
  version: z.int().positive(),
  createdAt: isoDateTimeSchema,
};

export const droneRequestSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    ...droneRequestBase,
    mode: z.literal('LOOK_AT_POINT'),
    lat: latSchema,
    lng: lngSchema,
    targetParticipantId: z.null(),
  }),
  z.strictObject({
    ...droneRequestBase,
    mode: z.literal('TRACK_PARTICIPANT'),
    lat: latSchema.nullable(),
    lng: lngSchema.nullable(),
    targetParticipantId: idSchema,
  }),
]);

export const droneStateSchema = z.enum([
  'DOCKED',
  'LAUNCHING',
  'FLYING',
  'RETURNING_TO_LAUNCH',
  'LANDING',
  'OFFLINE',
]);

export const telemetryValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);

/** Common Simulator Interface. Telemetry keys are never fixed (FR-3.3). */
export const simulatorDroneEnvelopeSchema = z.strictObject({
  incidentId: idSchema,
  droneId: idSchema,
  name: z.string().min(1).max(60),
  timestamp: isoDateTimeSchema,
  state: droneStateSchema,
  position: z
    .strictObject({
      lat: latSchema,
      lng: lngSchema,
      headingDeg: z.number().min(0).max(360).optional(),
      gimbalYawDeg: z.number().min(-360).max(360).optional(),
      fovDeg: z.number().positive().max(180).optional(),
    })
    .optional(),
  video: z
    .strictObject({
      streamMode: z.enum(['OPTICAL', 'THERMAL', 'UNAVAILABLE']),
      frameSeq: z.int().nonnegative(),
      capturedAt: isoDateTimeSchema,
      frameUrlOrData: z.string().max(500_000).optional(),
    })
    .optional(),
  warnings: z
    .array(
      z.strictObject({
        code: z.string().min(1).max(60),
        severity: z.enum(['INFO', 'WARNING', 'CRITICAL']),
        message: z.string().min(1).max(300),
      }),
    )
    .max(20)
    .optional(),
  telemetry: z.record(z.string().min(1).max(60), telemetryValueSchema),
});

export type DroneRequest = z.infer<typeof droneRequestSchema>;
export type DroneState = z.infer<typeof droneStateSchema>;
export type TelemetryValue = z.infer<typeof telemetryValueSchema>;
export type SimulatorDroneEnvelope = z.infer<typeof simulatorDroneEnvelopeSchema>;
