import { nextLookRequestStatus, type LatLng, type LookRequestStatus } from '@lir/shared';
import { ApiError, type Api } from '../api.js';
import { broadcast, hazard, lookRequest, type Random } from './payloads.js';

export const DRILL_TICK_MS = 100;
export const DRILL_MS = 12_000;
/** The disconnect starts here, so it ends and replays before the drill does. */
export const DRILL_OUTAGE_AT_MS = 4_000;
const BURST_TICKS = DRILL_MS / DRILL_TICK_MS;
/** Hard stop, in case look requests are still open after the burst. */
export const DRILL_MAX_TICKS = BURST_TICKS + 40;

/** One look request per three advances, which is what it takes to complete it. */
const PATTERN = [
  'hazard',
  'look',
  'advance',
  'broadcast',
  'advance',
  'hazard',
  'advance',
  'broadcast',
] as const;

export interface DrillOptions {
  api: Pick<Api, 'createHazard' | 'createLookRequest' | 'updateLookRequest' | 'broadcast'>;
  center: LatLng;
  /** Only an owner or operator may move a look request forward. */
  canAdvance: boolean;
  openRequests: readonly (readonly [string, LookRequestStatus])[];
  /** Starts the disconnect and returns a function that ends it early. */
  startOutage: () => () => void;
  onProgress: (tick: number) => void;
  onStop: () => void;
  onError: (err: unknown) => void;
  random?: Random;
}

/** A scripted run at one action per tick against the real API. */
export function startDrill({
  api,
  center,
  canAdvance,
  openRequests,
  startOutage,
  onProgress,
  onStop,
  onError,
  random = Math.random,
}: DrillOptions) {
  /** Requests ready to move on. One being updated is absent, so steps stay in order. */
  const ready = canAdvance ? openRequests.map(([id, status]) => ({ id, status })) : [];
  let tick = 0;
  let inFlight = 0;
  let endOutage: (() => void) | undefined;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stop = () => {
    if (timer === null) return;
    clearInterval(timer);
    timer = null;
    endOutage?.();
    onStop();
  };

  const advance = async (item: { id: string; status: LookRequestStatus }) => {
    const next = nextLookRequestStatus(item.status);
    if (!next) return;
    try {
      await api.updateLookRequest(item.id, next);
    } catch (err) {
      // Someone else moved it first. Leave it to them.
      if (err instanceof ApiError && err.status === 409) return;
      throw err;
    }
    if (nextLookRequestStatus(next)) ready.push({ id: item.id, status: next });
  };

  const createLook = async () => {
    const id = await api.createLookRequest(lookRequest(center, random));
    if (canAdvance) ready.push({ id, status: 'PENDING' });
  };

  const act = (): Promise<unknown> | null => {
    const bursting = tick < BURST_TICKS;
    const kind = bursting ? PATTERN[tick % PATTERN.length] : 'advance';
    if (kind === 'look') return createLook();
    if (kind === 'broadcast') return api.broadcast(broadcast(random));
    if (kind === 'advance') {
      const item = ready.shift();
      if (item) return advance(item);
    }
    return bursting ? api.createHazard(hazard(center, random)) : null;
  };

  timer = setInterval(() => {
    if (tick === DRILL_OUTAGE_AT_MS / DRILL_TICK_MS) endOutage = startOutage();
    const request = act();
    if (request) {
      inFlight += 1;
      request.then(
        () => {
          inFlight -= 1;
        },
        (err: unknown) => {
          inFlight -= 1;
          if (timer === null) return;
          onError(err);
          stop();
        },
      );
    }
    tick += 1;
    onProgress(tick);
    const drained = tick >= BURST_TICKS && ready.length === 0 && inFlight === 0;
    if (drained || tick >= DRILL_MAX_TICKS) stop();
  }, DRILL_TICK_MS);

  return { stop };
}
