import {
  computeIncidentMetrics,
  formatDuration,
  toAuditEntries,
  type AuditCategory,
  type IncidentEvent,
} from '@lir/shared';
import { useMemo, useState } from 'react';

type FilterKey = 'all' | AuditCategory;

const FILTERS: readonly { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'state_change', label: 'State Changes' },
  { key: 'hazard', label: 'Hazards' },
  { key: 'broadcast', label: 'Broadcasts' },
  { key: 'system', label: 'System/Session' },
];

function formatTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

interface Props {
  incidentId: string;
  events: readonly IncidentEvent[];
}

export function AuditTimeline({ incidentId, events }: Props) {
  const [filter, setFilter] = useState<FilterKey>('all');

  const metrics = useMemo(() => computeIncidentMetrics(events), [events]);
  const entries = useMemo(() => toAuditEntries(events), [events]);
  const visible = useMemo(
    () => (filter === 'all' ? entries : entries.filter((entry) => entry.category === filter)),
    [entries, filter],
  );

  const { isContiguous, minSeq, maxSeq } = metrics.ledgerIntegrity;
  const integrityLabel =
    metrics.totalEvents === 0
      ? 'Immutable · 0 events'
      : isContiguous
        ? `Immutable · ${metrics.totalEvents} events · Seq ${minSeq}–${maxSeq}`
        : `Gap detected · ${metrics.totalEvents} events · Seq ${minSeq}–${maxSeq}`;

  const exportJson = () => {
    const payload = {
      incidentId,
      exportedAt: new Date().toISOString(),
      metrics,
      events,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit-${incidentId}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="audit" aria-label="Audit timeline">
      <dl className="stats">
        <div>
          <dt title="Mean time to acknowledge">MTTA</dt>
          <dd>{formatDuration(metrics.mttaMs)}</dd>
        </div>
        <div>
          <dt title="Mean time to resolve">MTTR</dt>
          <dd>{formatDuration(metrics.mttrMs)}</dd>
        </div>
        <div className="stat-wide">
          <dt>Ledger integrity</dt>
          <dd className={isContiguous ? 'integrity-ok' : 'integrity-warn'}>{integrityLabel}</dd>
        </div>
      </dl>

      <div className="audit-toolbar">
        <div className="filters" role="group" aria-label="Filter audit entries">
          {FILTERS.map(({ key, label }) => {
            const count =
              key === 'all' ? metrics.totalEvents : metrics.countsByCategory[key];
            return (
              <button
                key={key}
                type="button"
                className="btn chip"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label} <span className="chip-count">{count}</span>
              </button>
            );
          })}
        </div>
        <button type="button" className="btn" onClick={exportJson}>
          Export Audit JSON
        </button>
      </div>

      <div key={filter} className="timeline-wrap">
        {visible.length === 0 ? (
          <p className="empty">No events match the selected filter.</p>
        ) : (
          <ol className="timeline">
            {visible.map((entry) => (
              <li key={entry.seq} className={`timeline-item cat-${entry.category}`}>
                <div className="timeline-meta">
                  <span className="seq-badge">#{entry.seq}</span>
                  <time dateTime={entry.timestamp}>{formatTimestamp(entry.timestamp)}</time>
                  <span className="actor">
                    {entry.actor.name} · {entry.actor.role}
                  </span>
                  {entry.stateDelta && (
                    <span className="tag sev-info">
                      {entry.stateDelta.from} → {entry.stateDelta.to}
                    </span>
                  )}
                </div>
                <div className="timeline-body">
                  <span className="event-type">{entry.eventType}</span>
                  <span>{entry.summary}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
