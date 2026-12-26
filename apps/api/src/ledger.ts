import type { IncidentEvent, IncidentEventType } from '@lir/shared';
import type { Prisma, IncidentEvent as EventRow } from '@prisma/client';
import { HttpError } from './errors.js';

export interface NewEvent {
  type: IncidentEventType;
  actorId: string | null;
  entityId: string | null;
  lat?: number;
  lng?: number;
  payload: Prisma.InputJsonObject;
}

export function toWireEvent(row: EventRow): IncidentEvent {
  return {
    id: row.id,
    incidentId: row.incidentId,
    seq: row.seq,
    type: row.type as IncidentEventType,
    actorId: row.actorId,
    entityId: row.entityId,
    lat: row.lat,
    lng: row.lng,
    payload: row.payload as IncidentEvent['payload'],
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Takes the incident row lock first. Writers for one incident are serialized,
 * and a CLOSED incident rejects the whole transaction.
 */
export async function lockActiveIncident(
  tx: Prisma.TransactionClient,
  incidentId: string,
): Promise<number> {
  const { count } = await tx.incident.updateMany({
    where: { id: incidentId, status: 'ACTIVE' },
    data: { lastSeq: { increment: 1 } },
  });
  if (count === 0) throw new HttpError(403, 'Incident is closed');
  const { lastSeq } = await tx.incident.findUniqueOrThrow({ where: { id: incidentId } });
  return lastSeq;
}

export async function writeEvent(
  tx: Prisma.TransactionClient,
  incidentId: string,
  seq: number,
  event: NewEvent,
): Promise<IncidentEvent> {
  return toWireEvent(await tx.incidentEvent.create({ data: { ...event, incidentId, seq } }));
}
