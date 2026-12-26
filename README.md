# Live Incident Response

[![CI](https://github.com/abhaynix/live-incident-response/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/abhaynix/live-incident-response/actions/workflows/ci.yml)

A browser app for drone operators and outside responders who work on the same live incident. Its main rule: old data must never look live.

**Status: core API and demo simulator.** Incident creation, invite-link join, scoped sessions, hazard pins, drone look requests, broadcasts with ACK, the event ledger and replay after reconnect work. Photos, zone drawing and versioning, group and direct messages, stillness alerts, the map UI, the drone scenario and the review mode are not implemented.

## System architecture

```mermaid
flowchart LR
  Browser -->|"REST, host port 8080"| Web["web: nginx + React build"]
  Browser <-->|"Socket.IO"| Web
  Web -->|"/api and /socket.io proxy"| API["api: Express + Socket.IO"]
  Sim["simulator: Node"] -->|"GET /api/health every 10 s"| API
  API -->|"Prisma"| PG[("PostgreSQL 16: state + ledger")]
  API -->|"revocation keys"| Redis[("Valkey 8")]
```

Writes go over REST. The server pushes each committed event over Socket.IO to the incident's room.

| Workspace | Contents |
|---|---|
| `apps/api` | Express routes, Socket.IO, Prisma schema and migration, integration tests |
| `apps/web` | Join screen, event feed, connection pill, demo controls |
| `apps/simulator` | Process that probes the API. No drone scenario yet |
| `packages/shared` | Zod contracts, inferred types, freshness engine |
| `tests/e2e` | Playwright test: disconnect, replay and close lockout |
| `docs` | Product requirements and target design |

## Engineering decisions and trade-offs

* Each write locks the incident row, changes state and appends to the ledger in one transaction. `seq` follows commit order and has no gaps. The cost: writes for one incident run one at a time.
* A database trigger rejects `UPDATE` and `DELETE` on the ledger.
* The client keeps the highest contiguous `seq` (`lastSeenSeq`) and replays later events, page by page, after a reconnect or when a live event skips a number. Live events that arrive during a replay are buffered, then merged by `seq`.
* The header pill shows the sync state: `Live`, `Reconnecting (attempt N)`, `Syncing missed events`, `Synced (+N events)` or `Offline`. Reconnects use exponential backoff from 0.5 s to 10 s with jitter.
* Sessions are `HttpOnly`, `SameSite=Strict` JWT cookies for one incident. The incident id comes only from the token. One browser profile holds one session.
* Closing an incident rejects every write, sets a Redis revocation key and disconnects non-owner sockets. The owner keeps read access.
* A repeated ACK writes nothing. Other creates have no idempotency key, so a retry can create a duplicate.
* The freshness engine (`LIVE` below 5 s, `DELAYED` to 15 s, `STALE` above 15 s, `DISCONNECTED` after 30 s or a frame frozen 10 s) is tested but not yet used by the UI.
* Prisma runs with `engineType = "client"` and the `pg` driver adapter, with no native query engine.
* Rate limits are held in API memory, so they apply per instance.

## Demo controls

With `VITE_ENABLE_SIMULATOR=true`, the header has a **Demo Controls** button:

* Spawn one hazard pin.
* Run a storm at 1, 5, 10 or 20 events per second. It stops at 100 events. It creates hazards, look requests and broadcasts, and the owner also advances open look requests.
* Run the Full Chaos Drill: about 12 seconds of mixed traffic at 10 actions per second against the real API, look requests stepped to `COMPLETED` (owner or operator), and a 5 second disconnect after 4 seconds.
* Drop the next 2 live frames on the client. The third one skips a `seq`, so the sync engine backfills the gap. Nothing shows until another event arrives.
* Read `lastSeenSeq`, events per second and the sync state in the drawer.
* Cut the connection for 5 seconds. Start a storm first, then watch the missed events arrive.

The simulator uses the same REST API as any client. There is no reset, because the ledger is append-only. To erase all local data, run `docker compose down -v`.

## Quick start (Docker)

```bash
docker compose up --build
```

Open http://localhost:8080 and select **Start demo incident**. Open the invite link in a private window to join as a second person.

| Service | Role | Host port |
|---|---|---|
| `web` | nginx, static UI and API proxy | `8080` (`WEB_PORT`) |
| `api` | Express on port 3000 | none |
| `simulator` | API probe | none |
| `postgres` | PostgreSQL 16, volume `pgdata` | none |
| `redis` | Valkey 8 | none |

Compose works without a `.env` file. To change values, copy `.env.example` to `.env`.

| Variable | Required / Default | Purpose |
|---|---|---|
| `POSTGRES_PASSWORD` | Optional, `lir_local_dev` | Database password. Change it outside local use. PostgreSQL applies it only when `pgdata` is first created |
| `WEB_PORT` | Optional, `8080` | Host port for the UI |
| `API_PORT` | Optional, `3000` | API listen port outside Docker. Compose fixes it at `3000` and ignores this value |
| `LOG_LEVEL` | Optional, `info` | Pino log level for API and simulator |
| `JWT_SECRET` | Optional, random at start | Signs session cookies, 32 characters or more. If empty, sessions end when the API restarts |
| `COOKIE_SECURE` | Optional, `false` | Set `true` behind HTTPS |
| `VITE_ENABLE_SIMULATOR` | Optional, `true` | Shows Demo Controls. Build-time value: rebuild after a change |

## Local development and verification

Needs Node 22 or later and pnpm 10.

```bash
pnpm install
pnpm check
```

`pnpm check` runs ESLint, a `shared` build plus type checks in all workspaces, Vitest unit tests, then the production build.

API integration tests need a migrated PostgreSQL and Redis. They are skipped unless both URLs are set:

```bash
DATABASE_URL=... REDIS_URL=... pnpm --filter @lir/api test
```

End-to-end test, with the Compose stack running:

```bash
pnpm --filter @lir/e2e exec playwright install chromium   # first run only
pnpm test:e2e
```

Set `E2E_BASE_URL` to test a different address.

## API and real-time events

| Method and path | Purpose |
|---|---|
| `GET /api/health` | 200 or 503 |
| `POST /api/incidents` | Start an incident, get join and review tokens |
| `POST /api/join` | Join with an invite token |
| `GET /api/session` | Current participant and incident |
| `GET /api/events?after=seq` | Ledger replay, 500 per page |
| `POST /api/hazards` | Drop a hazard pin |
| `POST /api/look-requests`, `PATCH /api/look-requests/:id` | Request a drone look; owner or operator advances it |
| `POST /api/broadcasts`, `POST /api/broadcasts/:id/ack` | Send and acknowledge |
| `POST /api/incident/close` | Owner only |

Socket.IO sends one event, `incident:event`, with a ledger row. The review token is stored but no endpoint accepts it yet.

## Detailed docs

These describe the target system, not only what exists today.

* [Product requirements](docs/prd.md)
* [Tech stack and architecture](docs/tech-stack.md)

## Demo

<!-- TODO: Add demo GIF or screenshot here -->
