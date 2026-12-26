import { LOOK_REQUEST_FLOW, type LookRequestStatus } from './api.js';
import type { IncidentEvent, IncidentEventType } from './event.js';

export type AuditCategory = 'state_change' | 'hazard' | 'broadcast' | 'system';

export interface AuditStateDelta {
  from: string;
  to: string;
}

export interface AuditActor {
  id: string | null;
  name: string;
  role: string;
}

export interface AuditEntry {
  seq: number;
  timestamp: string;
  actor: AuditActor;
  eventType: IncidentEventType;
  category: AuditCategory;
  summary: string;
  stateDelta?: AuditStateDelta;
}

export interface LedgerIntegrity {
  isContiguous: boolean;
  minSeq: number | null;
  maxSeq: number | null;
  missingSeqs: number[];
}

export interface IncidentMetrics {
  mttaMs: number | null;
  mttrMs: number | null;
  totalEvents: number;
  activeDurationMs: number;
  countsByCategory: Record<AuditCategory, number>;
  countsByType: Partial<Record<IncidentEventType, number>>;
  ledgerIntegrity: LedgerIntegrity;
}

type EventBase<T extends IncidentEventType> = Omit<IncidentEvent, 'type'> & { type: T };

/** Discriminated union covering every IncidentEventType for exhaustive switches. */
export type TypedIncidentEvent =
  | EventBase<'INCIDENT_STARTED'>
  | EventBase<'INCIDENT_CLOSED'>
  | EventBase<'PARTICIPANT_JOINED'>
  | EventBase<'PARTICIPANT_DISCONNECTED'>
  | EventBase<'PARTICIPANT_LEFT'>
  | EventBase<'PARTICIPANT_STALLED'>
  | EventBase<'ZONE_CREATED'>
  | EventBase<'ZONE_SUPERSEDED'>
  | EventBase<'PIN_CREATED'>
  | EventBase<'PHOTO_SHARED'>
  | EventBase<'MESSAGE_SENT'>
  | EventBase<'BROADCAST_ACKED'>
  | EventBase<'DRONE_LOOK_REQUESTED'>
  | EventBase<'DRONE_LOOK_UPDATED'>
  | EventBase<'DRONE_WARNING'>
  | EventBase<'SIMULATOR_FAULT_INJECTED'>;

/** Compile-time exhaustiveness helper for discriminated union switches. */
export function assertNever(value: never, context = 'Unexpected value'): never {
  throw new Error(`${context}: ${JSON.stringify(value)}`);
}

export function toTypedEvent(event: IncidentEvent): TypedIncidentEvent {
  return event as TypedIncidentEvent;
}

export function classifyEvent(event: IncidentEvent): AuditCategory {
  const typed = toTypedEvent(event);
  switch (typed.type) {
    case 'INCIDENT_CLOSED':
    case 'DRONE_LOOK_REQUESTED':
    case 'DRONE_LOOK_UPDATED':
      return 'state_change';
    case 'PIN_CREATED':
    case 'ZONE_CREATED':
    case 'ZONE_SUPERSEDED':
    case 'PHOTO_SHARED':
    case 'DRONE_WARNING':
      return 'hazard';
    case 'MESSAGE_SENT':
    case 'BROADCAST_ACKED':
      return 'broadcast';
    case 'INCIDENT_STARTED':
    case 'PARTICIPANT_JOINED':
    case 'PARTICIPANT_DISCONNECTED':
    case 'PARTICIPANT_LEFT':
    case 'PARTICIPANT_STALLED':
    case 'SIMULATOR_FAULT_INJECTED':
      return 'system';
    default:
      return assertNever(typed, 'Unhandled IncidentEvent type');
  }
}

function str(payload: IncidentEvent['payload'], key: string): string | null {
  const value = payload[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function asLookStatus(payload: IncidentEvent['payload']): LookRequestStatus | null {
  const value = str(payload, 'status');
  return value && (LOOK_REQUEST_FLOW as readonly string[]).includes(value)
    ? (value as LookRequestStatus)
    : null;
}

function previousLookStep(status: LookRequestStatus): string | null {
  const idx = LOOK_REQUEST_FLOW.indexOf(status);
  return idx > 0 ? (LOOK_REQUEST_FLOW[idx - 1] ?? null) : null;
}

function sortBySeq(events: readonly IncidentEvent[]): IncidentEvent[] {
  return [...events].sort((a, b) => a.seq - b.seq);
}

function buildSummary(typed: TypedIncidentEvent): string {
  const p = typed.payload;
  switch (typed.type) {
    case 'INCIDENT_STARTED':
      return `Incident started: ${str(p, 'title') ?? 'Untitled'}`;
    case 'INCIDENT_CLOSED':
      return 'Incident closed (ledger locked read-only)';
    case 'PARTICIPANT_JOINED': {
      const name = str(p, 'displayName') ?? 'Participant';
      const role = str(p, 'orgRole');
      return role ? `${name} joined (${role})` : `${name} joined`;
    }
    case 'PARTICIPANT_DISCONNECTED':
      return 'Participant disconnected';
    case 'PARTICIPANT_LEFT':
      return 'Participant left incident';
    case 'PARTICIPANT_STALLED':
      return 'Participant movement stalled';
    case 'ZONE_CREATED':
      return `Zone created: ${str(p, 'label') ?? typed.entityId ?? 'Unnamed zone'}`;
    case 'ZONE_SUPERSEDED':
      return `Zone superseded: ${str(p, 'label') ?? typed.entityId ?? 'Zone'}`;
    case 'PIN_CREATED': {
      const label = str(p, 'label') ?? 'Hazard pin';
      const severity = str(p, 'severity');
      return severity ? `${severity}: ${label}` : label;
    }
    case 'PHOTO_SHARED':
      return str(p, 'note') ?? 'Field photo shared';
    case 'MESSAGE_SENT':
      return str(p, 'body') ?? 'Broadcast message sent';
    case 'BROADCAST_ACKED': {
      const who = str(p, 'participantName') ?? 'Participant';
      return `${who} acknowledged broadcast`;
    }
    case 'DRONE_LOOK_REQUESTED':
      return str(p, 'note') ?? 'Drone look requested';
    case 'DRONE_LOOK_UPDATED': {
      const status = str(p, 'status') ?? 'UPDATED';
      return `Drone look request marked ${status}`;
    }
    case 'DRONE_WARNING':
      return str(p, 'message') ?? 'Drone warning raised';
    case 'SIMULATOR_FAULT_INJECTED':
      return str(p, 'reason') ?? str(p, 'label') ?? 'Simulator fault injected';
    default:
      return assertNever(typed, 'Unhandled IncidentEvent type');
  }
}

function emptyCounts(): Record<AuditCategory, number> {
  return { state_change: 0, hazard: 0, broadcast: 0, system: 0 };
}

function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const total = values.reduce((sum, v) => sum + v, 0);
  return Math.round(total / values.length);
}

/** Transforms raw IncidentEvent rows into structured, seq-ordered audit timeline entries. */
export function toAuditEntries(events: readonly IncidentEvent[]): AuditEntry[] {
  const ordered = sortBySeq(events);
  const actors = new Map<string, { name: string; role: string }>();
  const lookStatuses = new Map<string, LookRequestStatus>();
  const entries: AuditEntry[] = [];

  for (const raw of ordered) {
    const typed = toTypedEvent(raw);

    // Build actor directory as session events occur.
    if (typed.type === 'INCIDENT_STARTED' && typed.actorId) {
      actors.set(typed.actorId, {
        name: str(typed.payload, 'ownerName') ?? 'Incident Owner',
        role: str(typed.payload, 'ownerOrgRole') ?? 'OWNER',
      });
    } else if (typed.type === 'PARTICIPANT_JOINED') {
      const actorKey = typed.actorId ?? typed.entityId;
      if (actorKey) {
        actors.set(actorKey, {
          name: str(typed.payload, 'displayName') ?? actorKey,
          role: str(typed.payload, 'orgRole') ?? 'RESPONDER',
        });
      }
    }

    const knownActor = typed.actorId ? actors.get(typed.actorId) : undefined;
    const inlineName = str(typed.payload, 'participantName') ?? str(typed.payload, 'displayName');
    const actor: AuditActor = knownActor
      ? { id: typed.actorId, name: knownActor.name, role: knownActor.role }
      : typed.actorId
        ? { id: typed.actorId, name: inlineName ?? typed.actorId, role: 'PARTICIPANT' }
        : { id: null, name: 'System', role: 'SYSTEM' };

    let stateDelta: AuditStateDelta | undefined;
    if (typed.type === 'DRONE_LOOK_REQUESTED' && typed.entityId) {
      const status = asLookStatus(typed.payload) ?? 'PENDING';
      lookStatuses.set(typed.entityId, status);
    } else if (typed.type === 'DRONE_LOOK_UPDATED') {
      const to = asLookStatus(typed.payload);
      if (to) {
        const from =
          (typed.entityId ? lookStatuses.get(typed.entityId) : undefined) ??
          previousLookStep(to);
        if (typed.entityId) lookStatuses.set(typed.entityId, to);
        if (from && from !== to) stateDelta = { from, to };
      }
    } else if (typed.type === 'INCIDENT_CLOSED') {
      stateDelta = { from: 'ACTIVE', to: 'CLOSED' };
    }

    entries.push({
      seq: typed.seq,
      timestamp: typed.createdAt,
      actor,
      eventType: typed.type,
      category: classifyEvent(typed),
      summary: buildSummary(typed),
      ...(stateDelta ? { stateDelta } : {}),
    });
  }

  return entries;
}

/** Pure operational metrics (MTTA, MTTR, counts, duration, and ledger integrity). */
export function computeIncidentMetrics(events: readonly IncidentEvent[]): IncidentMetrics {
  const ordered = sortBySeq(events);
  const countsByCategory = emptyCounts();
  const countsByType: Partial<Record<IncidentEventType, number>> = {};

  if (ordered.length === 0) {
    return {
      mttaMs: null,
      mttrMs: null,
      totalEvents: 0,
      activeDurationMs: 0,
      countsByCategory,
      countsByType,
      ledgerIntegrity: { isContiguous: true, minSeq: null, maxSeq: null, missingSeqs: [] },
    };
  }

  const lookCreatedAt = new Map<string, number>();
  const lookAckedAt = new Map<string, number>();
  const lookCompletedAt = new Map<string, number>();
  const broadcastCreatedAt = new Map<string, number>();
  const broadcastFirstAckAt = new Map<string, number>();
  const seqSet = new Set<number>();

  let firstTime = Number.POSITIVE_INFINITY;
  let lastTime = Number.NEGATIVE_INFINITY;
  let closedTime: number | null = null;
  let minSeq = Number.POSITIVE_INFINITY;
  let maxSeq = Number.NEGATIVE_INFINITY;

  for (const raw of ordered) {
    const typed = toTypedEvent(raw);
    const time = Date.parse(typed.createdAt);
    if (!Number.isNaN(time)) {
      if (time < firstTime) firstTime = time;
      if (time > lastTime) lastTime = time;
      if (typed.type === 'INCIDENT_CLOSED' && closedTime === null) closedTime = time;
    }

    seqSet.add(typed.seq);
    if (typed.seq < minSeq) minSeq = typed.seq;
    if (typed.seq > maxSeq) maxSeq = typed.seq;

    const category = classifyEvent(typed);
    countsByCategory[category] += 1;
    countsByType[typed.type] = (countsByType[typed.type] ?? 0) + 1;

    switch (typed.type) {
      case 'DRONE_LOOK_REQUESTED':
        if (typed.entityId && !Number.isNaN(time) && !lookCreatedAt.has(typed.entityId)) {
          lookCreatedAt.set(typed.entityId, time);
        }
        break;
      case 'DRONE_LOOK_UPDATED': {
        const status = asLookStatus(typed.payload);
        if (typed.entityId && !Number.isNaN(time)) {
          if (status === 'ACKNOWLEDGED' && !lookAckedAt.has(typed.entityId)) {
            lookAckedAt.set(typed.entityId, time);
          } else if (status === 'COMPLETED' && !lookCompletedAt.has(typed.entityId)) {
            lookCompletedAt.set(typed.entityId, time);
          }
        }
        break;
      }
      case 'MESSAGE_SENT':
        if (typed.entityId && !Number.isNaN(time) && !broadcastCreatedAt.has(typed.entityId)) {
          broadcastCreatedAt.set(typed.entityId, time);
        }
        break;
      case 'BROADCAST_ACKED':
        if (typed.entityId && !Number.isNaN(time) && !broadcastFirstAckAt.has(typed.entityId)) {
          broadcastFirstAckAt.set(typed.entityId, time);
        }
        break;
      case 'INCIDENT_STARTED':
      case 'INCIDENT_CLOSED':
      case 'PARTICIPANT_JOINED':
      case 'PARTICIPANT_DISCONNECTED':
      case 'PARTICIPANT_LEFT':
      case 'PARTICIPANT_STALLED':
      case 'ZONE_CREATED':
      case 'ZONE_SUPERSEDED':
      case 'PIN_CREATED':
      case 'PHOTO_SHARED':
      case 'DRONE_WARNING':
      case 'SIMULATOR_FAULT_INJECTED':
        break;
      default:
        assertNever(typed, 'Unhandled IncidentEvent type');
    }
  }

  const ackDeltas: number[] = [];
  for (const [id, created] of lookCreatedAt) {
    const acked = lookAckedAt.get(id);
    if (acked !== undefined && acked >= created) ackDeltas.push(acked - created);
  }
  for (const [id, created] of broadcastCreatedAt) {
    const acked = broadcastFirstAckAt.get(id);
    if (acked !== undefined && acked >= created) ackDeltas.push(acked - created);
  }

  const completeDeltas: number[] = [];
  for (const [id, created] of lookCreatedAt) {
    const completed = lookCompletedAt.get(id);
    if (completed !== undefined && completed >= created) completeDeltas.push(completed - created);
  }

  const missingSeqs: number[] = [];
  for (let seq = 1; seq <= maxSeq; seq += 1) {
    if (!seqSet.has(seq)) missingSeqs.push(seq);
  }

  const endTime = closedTime ?? lastTime;
  const activeDurationMs =
    Number.isFinite(firstTime) && Number.isFinite(endTime) ? Math.max(0, endTime - firstTime) : 0;

  return {
    mttaMs: mean(ackDeltas),
    mttrMs: mean(completeDeltas),
    totalEvents: ordered.length,
    activeDurationMs,
    countsByCategory,
    countsByType,
    ledgerIntegrity: {
      isContiguous: missingSeqs.length === 0,
      minSeq: Number.isFinite(minSeq) ? minSeq : null,
      maxSeq: Number.isFinite(maxSeq) ? maxSeq : null,
      missingSeqs,
    },
  };
}

/** Formats durations cleanly for KPI display (e.g. `420ms`, `1.4s`, `2m 5s`, `—`). */
export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  if (ms < 1_000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(1)}s`;
  const totalSeconds = Math.round(ms / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds}s`;
}
