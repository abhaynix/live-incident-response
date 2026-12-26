import {
  nextLookRequestStatus,
  type IncidentEvent,
  type LatLng,
  type LookRequestStatus,
  type Session,
  type VersionConflict,
} from '@lir/shared';
import { getVersionConflict, type Api } from '../api.js';
import { broadcast, hazard, lookRequest, pick, type Random } from './payloads.js';

export interface OpenRequestState {
  id: string;
  status: LookRequestStatus;
  version: number;
}

/** Latest status and OCC version of each look request that can still move forward. */
export function openRequestStates(
  events: readonly IncidentEvent[],
  reconciled: ReadonlyMap<string, { status: LookRequestStatus; version: number }> = new Map(),
): OpenRequestState[] {
  const states = new Map<string, { status: LookRequestStatus; version: number }>();
  for (const { type, entityId, payload } of events) {
    if (!entityId || (type !== 'DRONE_LOOK_REQUESTED' && type !== 'DRONE_LOOK_UPDATED')) continue;
    const rawVersion = payload['version'];
    const version =
      typeof rawVersion === 'number' && Number.isInteger(rawVersion) && rawVersion > 0
        ? rawVersion
        : (states.get(entityId)?.version ?? 0) + 1;
    states.set(entityId, {
      status: payload['status'] as LookRequestStatus,
      version,
    });
  }
  for (const [id, latest] of reconciled) {
    const existing = states.get(id);
    if (!existing || latest.version >= existing.version) states.set(id, latest);
  }
  return [...states.entries()]
    .filter(([, state]) => nextLookRequestStatus(state.status) !== null)
    .map(([id, state]) => ({ id, ...state }));
}

/** Latest status of each look request that can still move forward. */
export function openRequests(events: readonly IncidentEvent[]): [string, LookRequestStatus][] {
  return openRequestStates(events).map(({ id, status }) => [id, status]);
}

export interface StepOptions {
  random?: Random;
  onConflict?: (conflict: VersionConflict) => void;
}

/** One storm event: advance an open request sometimes, otherwise create something new. */
export function createStep(
  api: Api,
  getContext: () => { session: Session; events: readonly IncidentEvent[] },
  randomOrOptions: Random | StepOptions = Math.random,
) {
  const random = typeof randomOrOptions === 'function' ? randomOrOptions : (randomOrOptions.random ?? Math.random);
  const onConflict = typeof randomOrOptions === 'function' ? undefined : randomOrOptions.onConflict;
  /** id -> version already being advanced, so one step is never sent twice. */
  const advancing = new Map<string, number>();
  const reconciled = new Map<string, { status: LookRequestStatus; version: number }>();

  return async (): Promise<void> => {
    const { session, events } = getContext();
    const center: LatLng = { lat: session.incident.centerLat, lng: session.incident.centerLng };
    const canAdvance = session.kind === 'OWNER' || session.kind === 'OPERATOR';
    const open = openRequestStates(events, reconciled).filter(
      ({ id, version }) => advancing.get(id) !== version,
    );

    if (canAdvance && open.length > 0 && random() < 0.35) {
      const target = pick(open, random);
      const next = nextLookRequestStatus(target.status);
      if (next) {
        advancing.set(target.id, target.version);
        try {
          await api.updateLookRequest(target.id, next, target.version);
        } catch (err) {
          const conflict = getVersionConflict(err);
          if (!conflict) throw err;
          const currentStatus = conflict.current['status'];
          if (typeof currentStatus === 'string') {
            reconciled.set(target.id, {
              status: currentStatus as LookRequestStatus,
              version: conflict.currentVersion,
            });
          }
          onConflict?.(conflict);
        }
        return;
      }
    }
    const roll = random();
    if (roll < 0.6) await api.createHazard(hazard(center, random));
    else if (roll < 0.85) await api.createLookRequest(lookRequest(center, random));
    else await api.broadcast(broadcast(random));
  };
}
