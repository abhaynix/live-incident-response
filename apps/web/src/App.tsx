import { incidentSchema, type Session } from '@lir/shared';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, getVersionConflict } from './api.js';
import { AuditTimeline } from './audit/AuditTimeline.js';
import { Feed } from './Feed.js';
import { demoIncident } from './simulator/payloads.js';
import { ConnectionPill } from './sync/ConnectionPill.js';
import { orderedEvents } from './sync/eventLog.js';
import { useIncidentFeed } from './sync/useIncidentFeed.js';
import { InviteLink } from './ui/InviteLink.js';
import { Tabs } from './ui/Tabs.js';

const simulatorEnabled = import.meta.env['VITE_ENABLE_SIMULATOR'] === 'true';
const SimulatorPanel = lazy(() => import('./simulator/SimulatorPanel.js'));

const joinToken = new URLSearchParams(window.location.search).get('join');

const VIEWS = [
  { key: 'feed', label: 'Live Feed' },
  { key: 'audit', label: 'Audit Timeline' },
] as const;

export function App() {
  const [session, setSession] = useState<Session | null | 'loading'>('loading');
  const [invite, setInvite] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  /** Kept while the form values are unchanged, so a retry cannot join twice. */
  const joinAttempt = useRef({ values: '', key: '' });

  const fail = (err: unknown) => {
    console.error(err);
    setPending(false);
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

  if (session === 'loading') {
    return (
      <main className="start">
        <p className="loading">Loading...</p>
      </main>
    );
  }

  const start = () => {
    setPending(true);
    setError(null);
    api.createIncident(demoIncident()).then((result) => {
      setInvite(`${window.location.origin}/?join=${result.joinToken}`);
      setSession(result.session);
    }, fail);
  };

  const join = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    const form = new FormData(event.currentTarget);
    const name = String(form.get('name'));
    const role = String(form.get('role'));
    const values = JSON.stringify([name, role]);
    if (joinAttempt.current.values !== values) {
      joinAttempt.current = { values, key: crypto.randomUUID() };
    }
    api.join(joinToken ?? '', name, role, joinAttempt.current.key).then((joined) => {
      window.history.replaceState(null, '', '/');
      setSession(joined);
    }, fail);
  };

  if (session === null) {
    return (
      <main className="start">
        <div className="start-inner reveal">
          <h1>Live Incident Response</h1>
          <p className="lede">
            {joinToken
              ? 'You were invited to an incident. Enter your name and role to join.'
              : 'Start a demo incident, then invite another device to watch events sync live.'}
          </p>
          {joinToken ? (
            <form className="join" onSubmit={join}>
              <label className="field">
                Your name
                <input name="name" placeholder="Display name" required maxLength={60} />
              </label>
              <label className="field">
                Your role
                <input name="role" placeholder="Role or organization" required maxLength={60} />
              </label>
              <button type="submit" className="btn btn-primary" disabled={pending}>
                {pending ? 'Joining...' : 'Join incident'}
              </button>
            </form>
          ) : (
            <button type="button" className="btn btn-primary" onClick={start} disabled={pending}>
              {pending ? 'Starting...' : 'Start demo incident'}
            </button>
          )}
          {error && (
            <p className="alert alert-error" role="alert">
              {error}
            </p>
          )}
        </div>
      </main>
    );
  }

  return <Incident key={session.participantId} session={session} invite={invite} />;
}

const CONFLICT_NOTICE = 'Updated by another operator — synced to latest state';

function Incident({ session, invite }: { session: Session; invite: string | null }) {
  const feed = useIncidentFeed();
  const { log, status, attempt, recovered, lastSeenSeq, rttMs, activeClients } = feed;
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [view, setView] = useState<'feed' | 'audit'>('feed');
  const [reconciledIncident, setReconciledIncident] = useState(session.incident);
  const events = useMemo(() => orderedEvents(log), [log]);
  const closedEvent = events.find((e) => e.type === 'INCIDENT_CLOSED');
  const closedEventVersion = closedEvent?.payload['version'];
  const currentVersion =
    typeof closedEventVersion === 'number'
      ? Math.max(reconciledIncident.version, closedEventVersion)
      : reconciledIncident.version;
  const closed = reconciledIncident.status === 'CLOSED' || closedEvent !== undefined;

  const run = useCallback((action: () => Promise<unknown>) => {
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
  }, []);
  // Stable, so memoized feed rows are not re-rendered when other events arrive.
  const ack = useCallback((id: string) => run(() => api.ack(id)), [run]);

  return (
    <>
      <header className="bar">
        <div className="bar-inner">
          <h1 title={session.incident.title}>{session.incident.title}</h1>
          <ConnectionPill
            status={status}
            attempt={attempt}
            recovered={recovered}
            initial={lastSeenSeq === 0}
          />
          <div className="bar-meta">
            {status === 'CONNECTED' && (rttMs !== null || activeClients > 0) && (
              <span data-testid="live-telemetry">
                {rttMs !== null && <span>{rttMs}ms</span>}
                {rttMs !== null && activeClients > 0 && <span aria-hidden="true"> · </span>}
                {activeClients > 0 && <span>{activeClients} active</span>}
              </span>
            )}
            <span>
              {events.length} {events.length === 1 ? 'event' : 'events'}
            </span>
            <span data-testid="header-last-seen-seq">seq #{lastSeenSeq}</span>
          </div>
          <div className="bar-actions">
            {session.kind === 'OWNER' && !closed && (
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => run(() => api.closeIncident(currentVersion))}
              >
                End incident
              </button>
            )}
            {simulatorEnabled && !closed && (
              <Suspense fallback={null}>
                <SimulatorPanel
                  session={session}
                  events={events}
                  status={status}
                  lastSeenSeq={lastSeenSeq}
                  dropsPending={feed.dropsPending}
                  onDropFrames={feed.dropFrames}
                  onSimulateOutage={feed.simulateOutage}
                  onNotice={setNotice}
                />
              </Suspense>
            )}
          </div>
        </div>
      </header>
      <main className="workspace">
        {closed && <p className="alert alert-closed">Incident closed. Records are read-only.</p>}
        {notice && (
          <p className="alert alert-notice" role="status">
            {notice}
          </p>
        )}
        {invite && <InviteLink url={invite} />}
        {error && (
          <p className="alert alert-error" role="alert">
            {error}
          </p>
        )}
        <Tabs id="view" label="Workspace view" items={VIEWS} value={view} onChange={setView} />
        <div
          key={view}
          id="view-panel"
          className="tabpanel"
          role="tabpanel"
          aria-labelledby={`view-tab-${view}`}
        >
          {view === 'feed' ? (
            <Feed events={events} closed={closed} onAck={ack} />
          ) : (
            <AuditTimeline incidentId={session.incident.id} events={events} />
          )}
        </div>
      </main>
    </>
  );
}
