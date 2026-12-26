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
      <div className="audit-kpis">
        <div className="kpi">
          <span className="kpi-label">MTTA</span>
          <strong className="kpi-value">{formatDuration(metrics.mttaMs)}</strong>
        </div>
        <div className="kpi">
          <span className="kpi-label">MTTR</span>
          <strong className="kpi-value">{formatDuration(metrics.mttrMs)}</strong>
        </div>
        <div className="kpi kpi-wide">
          <span className="kpi-label">Ledger Integrity</span>
          <strong className={`kpi-value ${isContiguous ? 'integrity-ok' : 'integrity-warn'}`}>
            {integrityLabel}
          </strong>
        </div>
      </div>

      <div className="audit-toolbar">
        <div className="filter-pills" role="group" aria-label="Filter audit entries">
          {FILTERS.map(({ key, label }) => {
            const count =
              key === 'all' ? metrics.totalEvents : metrics.countsByCategory[key];
            return (
              <button
                key={key}
                type="button"
                className={`filter-pill ${filter === key ? 'active' : ''}`}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label} ({count})
              </button>
            );
          })}
        </div>
        <button type="button" onClick={exportJson}>
          Export Audit JSON
        </button>
      </div>

      {visible.length === 0 ? (
        <p className="audit-empty">No events match the selected filter.</p>
      ) : (
        <ol className="timeline">
          {visible.map((entry) => (
            <li key={entry.seq} className={`timeline-item cat-${entry.category}`}>
              <div className="timeline-meta">
                <span className="seq-badge">#{entry.seq}</span>
                <time dateTime={entry.timestamp}>{formatTimestamp(entry.timestamp)}</time>
                <span className="actor-pill">
                  {entry.actor.name} · {entry.actor.role}
                </span>
                {entry.stateDelta && (
                  <span className="delta-chip">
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
    </section>
  );
}
