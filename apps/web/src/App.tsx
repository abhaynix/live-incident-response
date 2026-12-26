import { incidentSchema, type IncidentEvent, type Session } from '@lir/shared';
import { lazy, Suspense, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError, getVersionConflict } from './api.js';
import { AuditTimeline } from './audit/AuditTimeline.js';
import { demoIncident } from './simulator/payloads.js';
import { ConnectionPill } from './sync/ConnectionPill.js';
import { orderedEvents } from './sync/eventLog.js';
import { useIncidentFeed } from './sync/useIncidentFeed.js';

const simulatorEnabled = import.meta.env['VITE_ENABLE_SIMULATOR'] === 'true';
const SimulatorPanel = lazy(() => import('./simulator/SimulatorPanel.js'));

const joinToken = new URLSearchParams(window.location.search).get('join');

export function App() {
  const [session, setSession] = useState<Session | null | 'loading'>('loading');
  const [invite, setInvite] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fail = (err: unknown) => {
    console.error(err);
    setError(err instanceof Error ? err.message : 'Request failed');
  };

  useEffect(() => {
    if (joinToken) return setSession(null);
    api.session().then(setSession, (err: unknown) => {
      // 401 and 403 mean "no live session", which is the normal start screen.
      if (!(err instanceof ApiError && (err.status === 401 || err.status === 403))) fail(err);
      setSession(null);
    });
  }, []);

  if (session === 'loading') return <p>Loading...</p>;

  const start = () => {
    api.createIncident(demoIncident()).then((result) => {
      setInvite(`${window.location.origin}/?join=${result.joinToken}`);
      setSession(result.session);
    }, fail);
  };

  const join = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    api.join(joinToken ?? '', String(form.get('name')), String(form.get('role'))).then((joined) => {
      window.history.replaceState(null, '', '/');
      setSession(joined);
    }, fail);
  };

  if (session === null) {
    return (
      <main>
        <h1>Live Incident Response</h1>
        {joinToken ? (
          <form onSubmit={join}>
            <input name="name" placeholder="Display name" required maxLength={60} />
            <input name="role" placeholder="Role or organization" required maxLength={60} />
            <button type="submit">Join incident</button>
          </form>
        ) : (
          <button type="button" onClick={start}>
            Start demo incident
          </button>
        )}
        {error && <p role="alert">{error}</p>}
      </main>
    );
  }

  return <Incident key={session.participantId} session={session} invite={invite} />;
}

const CONFLICT_NOTICE = 'Updated by another operator — synced to latest state';

function Incident({ session, invite }: { session: Session; invite: string | null }) {
  const {
    log,
    status,
    attempt,
    recovered,
    lastSeenSeq,
    rttMs,
    activeClients,
    simulateOutage,
  } = useIncidentFeed();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState<'feed' | 'audit'>('feed');
  const [reconciledIncident, setReconciledIncident] = useState(session.incident);
  const events = orderedEvents(log);
  const closedEvent = events.find((e) => e.type === 'INCIDENT_CLOSED');
  const closedEventVersion = closedEvent?.payload['version'];
  const currentVersion =
    typeof closedEventVersion === 'number'
      ? Math.max(reconciledIncident.version, closedEventVersion)
      : reconciledIncident.version;
  const closed = reconciledIncident.status === 'CLOSED' || closedEvent !== undefined;

  const run = (action: () => Promise<unknown>) => () => {
    setError(null);
    action().catch((err: unknown) => {
      const conflict = getVersionConflict(err);
      if (conflict) {
        const parsed = incidentSchema.safeParse(conflict.current);
        if (parsed.success) setReconciledIncident(parsed.data);
        setNotice(CONFLICT_NOTICE);
        return;
      }
      console.error(err);
      setError(err instanceof Error ? err.message : 'Request failed');
    });
  };

  return (
    <>
      <header>
        <strong>{session.incident.title}</strong>
        <ConnectionPill
          status={status}
          attempt={attempt}
          recovered={recovered}
          initial={lastSeenSeq === 0}
        />
        {status === 'CONNECTED' && (rttMs !== null || activeClients > 0) && (
          <span className="live-telemetry" data-testid="live-telemetry">
            {rttMs !== null && <span>{rttMs}ms</span>}
            {rttMs !== null && activeClients > 0 && <span aria-hidden="true"> · </span>}
            {activeClients > 0 && <span>{activeClients} active</span>}
          </span>
        )}
        <span>{events.length} events</span>
        <span className="seq-readout" data-testid="last-seen-seq">
          seq #{lastSeenSeq}
        </span>
        {session.kind === 'OWNER' && !closed && (
          <button type="button" onClick={run(() => api.closeIncident(currentVersion))}>
            End incident
          </button>
        )}
        {simulatorEnabled && !closed && (
          <Suspense fallback={null}>
            <SimulatorPanel
              session={session}
              events={events}
              status={status}
              onSimulateOutage={simulateOutage}
              onNotice={setNotice}
            />
          </Suspense>
        )}
      </header>
      <main>
        {closed && <p className="banner">Incident closed. Records are read-only.</p>}
        {notice && (
          <p className="notice" role="status">
            {notice}
          </p>
        )}
        {invite && (
          <p>
            Invite link: <code>{invite}</code>
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="view-toggle" role="tablist" aria-label="Workspace view">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'feed'}
            className={view === 'feed' ? 'active' : ''}
            onClick={() => setView('feed')}
          >
            Live Feed
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'audit'}
            className={view === 'audit' ? 'active' : ''}
            onClick={() => setView('audit')}
          >
            Audit Timeline
          </button>
        </div>
        {view === 'feed' ? (
          <ol className="feed" reversed>
            {[...events].reverse().map((event) => (
              <li key={event.seq}>
                <span>
                  #{event.seq} {event.type} {describe(event)}
                </span>
                {!closed && event.payload['requiresAck'] === true && event.entityId && (
                  <button type="button" onClick={run(() => api.ack(event.entityId ?? ''))}>
                    ACK
                  </button>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <AuditTimeline incidentId={session.incident.id} events={events} />
        )}
      </main>
    </>
  );
}

function describe({ payload }: IncidentEvent): string {
  return ['label', 'body', 'note', 'status', 'severity', 'displayName', 'participantName', 'title']
    .map((key) => payload[key])
    .filter((value) => typeof value === 'string')
    .join(' · ');
}
