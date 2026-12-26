import type { IncidentEvent } from '@lir/shared';

export interface EventLog {
  bySeq: ReadonlyMap<number, IncidentEvent>;
  /** Highest seq with no gap below it. Sync requests events after this value. */
  cursor: number;
}

export const emptyLog: EventLog = { bySeq: new Map(), cursor: 0 };

/** Idempotent and order independent: live pushes and replay pages can overlap. */
export function mergeEvents(log: EventLog, incoming: readonly IncidentEvent[]): EventLog {
  const fresh = incoming.filter((event) => !log.bySeq.has(event.seq));
  if (fresh.length === 0) return log;
  const bySeq = new Map(log.bySeq);
  for (const event of fresh) bySeq.set(event.seq, event);
  let cursor = log.cursor;
  while (bySeq.has(cursor + 1)) cursor += 1;
  return { bySeq, cursor };
}

export const hasGap = (log: EventLog): boolean => log.bySeq.size > log.cursor;

export const orderedEvents = (log: EventLog): IncidentEvent[] =>
  [...log.bySeq.values()].sort((a, b) => a.seq - b.seq);
