import {
  nextLookRequestStatus,
  type IncidentEvent,
  type LatLng,
  type LookRequestStatus,
  type Session,
} from '@lir/shared';
import type { Api } from '../api.js';
import { broadcast, hazard, lookRequest, pick, type Random } from './payloads.js';

/** Latest status of each look request that can still move forward. */
export function openRequests(events: readonly IncidentEvent[]): [string, LookRequestStatus][] {
  const statuses = new Map<string, LookRequestStatus>();
  for (const { type, entityId, payload } of events) {
    if (!entityId || (type !== 'DRONE_LOOK_REQUESTED' && type !== 'DRONE_LOOK_UPDATED')) continue;
    statuses.set(entityId, payload['status'] as LookRequestStatus);
  }
  return [...statuses].filter(([, status]) => nextLookRequestStatus(status) !== null);
}

/** One storm event: advance an open request sometimes, otherwise create something new. */
export function createStep(
  api: Api,
  getContext: () => { session: Session; events: readonly IncidentEvent[] },
  random: Random = Math.random,
) {
  /** id -> status already being advanced, so one step is never sent twice. */
  const advancing = new Map<string, LookRequestStatus>();
  return async (): Promise<void> => {
    const { session, events } = getContext();
    const center: LatLng = { lat: session.incident.centerLat, lng: session.incident.centerLng };
    const canAdvance = session.kind === 'OWNER' || session.kind === 'OPERATOR';
    const open = openRequests(events).filter(([id, status]) => advancing.get(id) !== status);

    if (canAdvance && open.length > 0 && random() < 0.35) {
      const [id, status] = pick(open, random);
      const next = nextLookRequestStatus(status);
      if (next) {
        advancing.set(id, status);
        await api.updateLookRequest(id, next);
        return;
      }
    }
    const roll = random();
    if (roll < 0.6) await api.createHazard(hazard(center, random));
    else if (roll < 0.85) await api.createLookRequest(lookRequest(center, random));
    else await api.broadcast(broadcast(random));
  };
}
