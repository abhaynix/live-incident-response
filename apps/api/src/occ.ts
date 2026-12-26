import type { DroneRequest, Incident as WireIncident } from '@lir/shared';
import type { DroneRequest as DroneRequestRow, Incident as IncidentRow } from '@prisma/client';

export function toWireIncident(incident: IncidentRow): WireIncident {
  return {
    id: incident.id,
    title: incident.title,
    type: incident.type,
    status: incident.status,
    centerLat: incident.centerLat,
    centerLng: incident.centerLng,
    startedAt: incident.startedAt.toISOString(),
    closedAt: incident.closedAt?.toISOString() ?? null,
    ownerParticipantId: incident.ownerParticipantId,
    version: incident.version,
  };
}

export function toWireDroneRequest(row: DroneRequestRow): DroneRequest {
  const base = {
    id: row.id,
    incidentId: row.incidentId,
    requestedById: row.requestedById,
    note: row.note,
    status: row.status,
    assignedDroneId: row.assignedDroneId,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
  if (row.mode === 'TRACK_PARTICIPANT') {
    return {
      ...base,
      mode: 'TRACK_PARTICIPANT',
      lat: row.lat,
      lng: row.lng,
      targetParticipantId: row.targetParticipantId ?? '',
    };
  }
  return {
    ...base,
    mode: 'LOOK_AT_POINT',
    lat: row.lat ?? 0,
    lng: row.lng ?? 0,
    targetParticipantId: null,
  };
}
