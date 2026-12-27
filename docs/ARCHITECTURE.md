# Architecture

As built. For the original target design see [tech-stack.md](tech-stack.md). Related: [API and events](API_AND_EVENTS.md), [traceability](REQUIREMENTS_TRACEABILITY.md).

## System context

```mermaid
flowchart LR
  Owner["Incident owner"] --> App["Live Incident Response"]
  Responder["Outside responder"] --> App
  Cockpit["FlytBase Cockpit"] -. "not integrated" .-> App
```

## Components

| Component | Responsibility | Source |
|---|---|---|
| `web` | nginx: serves the React build, proxies `/api`, `/socket.io`, `/healthz`, `/readyz` | `docker/nginx.conf`, `apps/web` |
| `api` | Auth, validation, writes, ledger, fanout, presence | `apps/api/src` |
| PostgreSQL | Incident state and append-only ledger | `apps/api/prisma` |
| Valkey | One revocation key per closed incident | `apps/api/src/app.ts` |
| `shared` | Zod contracts, freshness engine, audit metrics | `packages/shared/src` |
| `simulator` | Calls `GET /api/health` every 10 s. Nothing else | `apps/simulator/src/index.ts` |

Rate limit counters live in API memory, so they apply per instance. There is no Socket.IO adapter, so one API instance is supported.

## Real-time data flow

```mermaid
sequenceDiagram
  participant A as Client A
  participant API
  participant DB as PostgreSQL
  participant B as Client B
  A->>API: POST /api/hazards (Idempotency-Key)
  API->>DB: BEGIN, lock incident row, take next seq
  API->>DB: insert pin, ledger row, idempotency record
  DB-->>API: COMMIT
  API-->>B: incident:event
  API-->>A: incident:event
  API-->>A: 201 { id }
```

* The row lock serialises writers of one incident, so `seq` follows commit order and has no gaps. The cost: one write at a time per incident.
* A retried create with the same key and body returns the stored response and writes nothing.
* Look request updates and close use a `version` column (optimistic concurrency). A stale version gets 409.

## Schema-free telemetry

`simulatorDroneEnvelopeSchema` in `packages/shared/src/drone.ts` fixes the envelope and leaves `telemetry` open: any key of 1 to 60 characters, with a string, number, boolean or null value.

**Not built:** no endpoint ingests the envelope, nothing stores it and no component renders it. A panel would iterate over the keys of `telemetry`. See [Simulator interface](SIMULATOR_INTERFACE.md).

## Freshness engine

`evaluateFreshness` is a pure function; thresholds are in the [README table](../README.md#freshness-thresholds). `observeFrame` keeps the first-seen time of a `frameSeq`, so an open socket cannot hide a frozen video.

| Layer | State today |
|---|---|
| Server heartbeat or TTL | None of its own. Disconnect detection is Socket.IO's ping (engine defaults: 25 s interval, 20 s timeout) |
| Server presence | Sets `lastSeenAt`; writes `PARTICIPANT_DISCONNECTED` when a participant's last socket closes |
| Client drift detection | Not built. No server clock alignment |
| UI freshness badges | Not built. The header shows link state only |

## Weak networks and recovery

```mermaid
stateDiagram-v2
  [*] --> Reconnecting
  Reconnecting --> Syncing: socket connected
  Syncing --> Connected: replay complete
  Connected --> Syncing: seq gap
  Connected --> Reconnecting: link lost
  Connected --> Offline: browser offline or lockout
  Offline --> Reconnecting: browser online
```

* The client keeps the highest contiguous `seq` and replays later events in pages of 500.
* Live events that arrive during a replay are buffered and merged by `seq`.
* Reconnect uses exponential backoff from 0.5 s to 10 s with jitter.
* **Not built:** offline action queue and bandwidth triage. A write made without a network fails and shows an error. The planned shedding order is in [tech-stack.md](tech-stack.md).

## Security model

| Control | Implementation |
|---|---|
| Invite token | 32 random bytes, base64url. The `Incident` table stores only the SHA-256 hash |
| Session | HS256 JWT in an `HttpOnly`, `SameSite=Strict` cookie, 12 hours, one participant in one incident |
| Isolation | Incident id comes only from the token; queries filter by it |
| Revocation on close | Database status, Redis key, and disconnect of all non-owner sockets |
| Input | Strict Zod schemas, 16 KB body limit, `helmet` on API responses |
| Rate limits | 30 per minute for create and join, 900 per minute for other `/api` calls |

One browser profile holds one session.

### Known gaps

| Gap | Effect |
|---|---|
| `POST /api/incidents` with `Idempotency-Key` stores the response, **including raw join and review tokens**, in `IdempotencyKey.responseBody` | Database read access exposes usable invite tokens. The web client always sends the header |
| `/api/readyz` returns the raw dependency error text | Leaks internal detail on failure |
| A body over 16 KB returns 500, not 413 | Wrong error code |
| The web client uses `crypto.randomUUID`, which browsers offer only in secure contexts | Over plain HTTP on a non-localhost address, creating incidents, pins, look requests and broadcasts fails. Join and ACK still work |

## Record integrity

* A database trigger rejects `UPDATE` and `DELETE` on `IncidentEvent` (migration `20261226000000_init`).
* Every write takes the lock with `status = ACTIVE`, so a closed incident rejects all writes with 403.
* The owner keeps read access. Everyone else gets 403.
* The trigger protects the ledger only. Other tables rely on the API.
