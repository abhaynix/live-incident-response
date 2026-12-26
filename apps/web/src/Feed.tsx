import type { IncidentEvent } from '@lir/shared';
import { memo, useState } from 'react';

const TEXT_KEYS = ['label', 'body', 'note', 'status', 'displayName', 'participantName', 'title'];

const describe = ({ payload }: IncidentEvent): string =>
  TEXT_KEYS.map((key) => payload[key])
    .filter((value) => typeof value === 'string')
    .join(' · ');

interface RowProps {
  event: IncidentEvent;
  closed: boolean;
  /** Arrived while the feed was on screen. */
  fresh: boolean;
  onAck: (id: string) => void;
}

/** Ledger rows never change, so a row renders once unless the incident closes. */
const FeedRow = memo(function FeedRow({ event, closed, fresh, onAck }: RowProps) {
  const { entityId, payload } = event;
  const severity = typeof payload['severity'] === 'string' ? payload['severity'] : null;
  const text = describe(event);
  const className = ['event', severity && `sev-${severity.toLowerCase()}`, fresh && 'fresh']
    .filter(Boolean)
    .join(' ');
  return (
    <li className={className}>
      <span className="event-seq">#{event.seq}</span>
      <span className="event-main">
        {text && <span className="event-text">{text}</span>}
        <span className="event-meta">
          {severity && <span className="tag">{severity}</span>}
          <span className="event-type">{event.type}</span>
        </span>
      </span>
      {!closed && payload['requiresAck'] === true && entityId && (
        <button type="button" className="btn btn-primary" onClick={() => onAck(entityId)}>
          ACK
        </button>
      )}
    </li>
  );
});

interface Props {
  events: readonly IncidentEvent[];
  closed: boolean;
  onAck: (id: string) => void;
}

/** Newest first. Skipped entirely while the events are unchanged. */
export const Feed = memo(function Feed({ events, closed, onAck }: Props) {
  // The highest seq present when rows first appeared; only later rows are highlighted.
  const [baseline, setBaseline] = useState<number | null>(null);
  const newest = events.at(-1);
  if (baseline === null && newest) setBaseline(newest.seq);

  if (!newest) return <p className="empty">Waiting for events...</p>;

  return (
    <ol className="feed" reversed>
      {[...events].reverse().map((event) => (
        <FeedRow
          key={event.seq}
          event={event}
          closed={closed}
          fresh={baseline !== null && event.seq > baseline}
          onAck={onAck}
        />
      ))}
    </ol>
  );
});
