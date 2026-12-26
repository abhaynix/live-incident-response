import type { IncidentEvent } from '@lir/shared';
import { memo } from 'react';

const TEXT_KEYS = ['label', 'body', 'note', 'status', 'severity', 'displayName', 'participantName', 'title'];

const describe = ({ payload }: IncidentEvent): string =>
  TEXT_KEYS.map((key) => payload[key])
    .filter((value) => typeof value === 'string')
    .join(' · ');

interface RowProps {
  event: IncidentEvent;
  closed: boolean;
  onAck: (id: string) => void;
}

/** Ledger rows never change, so a row renders once unless the incident closes. */
const FeedRow = memo(function FeedRow({ event, closed, onAck }: RowProps) {
  const { entityId } = event;
  return (
    <li>
      <span>
        #{event.seq} {event.type} {describe(event)}
      </span>
      {!closed && event.payload['requiresAck'] === true && entityId && (
        <button type="button" onClick={() => onAck(entityId)}>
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
  return (
    <ol className="feed" reversed>
      {[...events].reverse().map((event) => (
        <FeedRow key={event.seq} event={event} closed={closed} onAck={onAck} />
      ))}
    </ol>
  );
});
