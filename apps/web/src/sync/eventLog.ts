import type { IncidentEvent } from '@lir/shared';

export interface EventLog {
  bySeq: ReadonlyMap<number, IncidentEvent>;
  /** Highest seq with no gap below it. Sync requests events after this value. */
  lastSeenSeq: number;
}

export const emptyLog: EventLog = { bySeq: new Map(), lastSeenSeq: 0 };

/** Deduplicates by seq, so it is idempotent: live pushes and replay pages can overlap. */
export function mergeEvents(log: EventLog, incoming: readonly IncidentEvent[]): EventLog {
  const fresh = incoming.filter((event) => !log.bySeq.has(event.seq));
  if (fresh.length === 0) return log;
  const bySeq = new Map(log.bySeq);
  for (const event of fresh) bySeq.set(event.seq, event);
  let lastSeenSeq = log.lastSeenSeq;
  while (bySeq.has(lastSeenSeq + 1)) lastSeenSeq += 1;
  return { bySeq, lastSeenSeq };
}

export const hasGap = (log: EventLog): boolean => log.bySeq.size > log.lastSeenSeq;

export const orderedEvents = (log: EventLog): IncidentEvent[] =>
  [...log.bySeq.values()].sort((a, b) => a.seq - b.seq);
