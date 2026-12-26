import { z } from 'zod';
import { idSchema, isoDateTimeSchema } from './common.js';

export const messageChannelSchema = z.enum(['BROADCAST', 'GROUP', 'DIRECT']);

const messageBase = {
  id: idSchema,
  incidentId: idSchema,
  body: z.string().trim().min(1).max(1000),
  linkedAnnotationId: idSchema.nullable(),
  requiresAck: z.boolean(),
  senderId: idSchema,
  createdAt: isoDateTimeSchema,
};

/** BROADCAST has no target. GROUP targets a role. DIRECT targets a participant id. */
export const messageSchema = z.discriminatedUnion('channel', [
  z.strictObject({
    ...messageBase,
    channel: z.literal('BROADCAST'),
    targetRoleOrParticipantId: z.null(),
  }),
  z.strictObject({
    ...messageBase,
    channel: z.literal('GROUP'),
    targetRoleOrParticipantId: z.string().min(1).max(60),
  }),
  z.strictObject({
    ...messageBase,
    channel: z.literal('DIRECT'),
    targetRoleOrParticipantId: idSchema,
  }),
]);

export const ackStatusSchema = z.enum(['DELIVERED', 'ACKED']);

export const messageAckSchema = z.strictObject({
  messageId: idSchema,
  participantId: idSchema,
  status: ackStatusSchema,
  updatedAt: isoDateTimeSchema,
});

export type MessageChannel = z.infer<typeof messageChannelSchema>;
export type Message = z.infer<typeof messageSchema>;
export type MessageAck = z.infer<typeof messageAckSchema>;
