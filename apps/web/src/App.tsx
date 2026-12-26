import type { Session } from '@lir/shared';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api, ApiError } from './api.js';
import { Feed } from './Feed.js';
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

function Incident({ session, invite }: { session: Session; invite: string | null }) {
  const feed = useIncidentFeed();
  const { log, status, attempt, recovered, lastSeenSeq } = feed;
  const [error, setError] = useState<string | null>(null);
  const events = useMemo(() => orderedEvents(log), [log]);
  const closed =
    session.incident.status === 'CLOSED' || events.some((e) => e.type === 'INCIDENT_CLOSED');

  const run = useCallback((action: () => Promise<unknown>) => {
    setError(null);
    action().catch((err: unknown) => {
      console.error(err);
      setError(err instanceof Error ? err.message : 'Request failed');
    });
  }, []);
  // Stable, so memoized feed rows are not re-rendered when other events arrive.
  const ack = useCallback((id: string) => run(() => api.ack(id)), [run]);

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
        <span>{events.length} events</span>
        {session.kind === 'OWNER' && !closed && (
          <button type="button" onClick={() => run(api.closeIncident)}>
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
            />
          </Suspense>
        )}
      </header>
      <main>
        {closed && <p className="banner">Incident closed. Records are read-only.</p>}
        {invite && (
          <p>
            Invite link: <code>{invite}</code>
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <Feed events={events} closed={closed} onAck={ack} />
      </main>
    </>
  );
}
