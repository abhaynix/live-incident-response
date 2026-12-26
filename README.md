# Live Incident Response

Browser-based coordination for live incidents: drone operators and external responders share one picture, and old data must never look live.

**Status: Phase 1 (foundation).** Shared contracts, the freshness engine, service skeletons and the Compose stack exist. Incident APIs, authentication, real-time transport, the drone scenario and the incident UI are not implemented yet.

## System Architecture

```mermaid
flowchart LR
  Browser -->|"HTTP, host port 8080"| Web["web: nginx + React build"]
  Web -->|"/api/* proxy"| API["api: Express"]
  Sim["simulator: Node"] -->|"GET /api/health every 10 s"| API
  API -->|"SELECT 1"| PG[("PostgreSQL 16")]
  API -->|"PING"| Redis[("Valkey 8")]
```

There is no WebSocket, SSE or data polling yet. nginx and the Vite dev server already proxy `/socket.io`, but the API has no Socket.IO server. PostgreSQL and Valkey are used only by the health check.

| Workspace | Contents |
|---|---|
| `apps/api` | Express service with env validation, Helmet, Pino, health check, graceful shutdown |
| `apps/web` | React + Vite page that shows API health |
| `apps/simulator` | Process that probes the API. No scenario yet |
| `packages/shared` | Zod contracts, inferred types, freshness engine, unit tests |
| `tests/e2e` | Playwright smoke test on a mobile viewport |
| `docs` | Product requirements and target design |

The apps declare `@lir/shared` as a dependency but do not import it yet.

## Key Engineering Decisions and Trade-offs

* **One contract source.** Types come from Zod schemas, so compile-time and runtime shapes cannot drift. The cost is a build of `shared` before the apps can type check against it.
* **Freshness is a pure function.** `evaluateFreshness` receives `nowMs` as input, so tests need no timers. Callers must supply server-aligned timestamps, or client clock skew changes the result.
* **Explicit thresholds.** `LIVE` below 5 s, `DELAYED` from 5 s to 15 s, `STALE` above 15 s, `DISCONNECTED` after 30 s of silence, on a closed connection or on a frozen source. `UNAVAILABLE` means no source or no data. The 30 s value is a project choice that keeps `STALE` reachable.
* **Frozen video is detected by `frameSeq`.** A repeated sequence keeps its first-seen time and is frozen after 10 s, even if the connection stays open.
* **Open telemetry keys, closed value types.** The simulator envelope accepts any key (1 to 60 characters) with a string, number, boolean or null value. New drone types need no schema change, but nested objects are rejected.
* **Health reflects dependencies.** `/api/health` returns 503 if PostgreSQL or Valkey fails, and Compose starts dependent services only after it passes. A dependency outage therefore marks the API unhealthy.

Reconnect handling and idempotency are not implemented.

## Quick Start (Docker)

```bash
docker compose up --build
```

Open http://localhost:8080. The page shows `API: ok`.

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

## Local Development and Verification

Needs Node 22 or later and pnpm 10.

```bash
pnpm install
pnpm check
```

`pnpm check` runs ESLint, a `shared` build plus type checks in all workspaces, Vitest unit tests, then the production build.

End-to-end test, with the Compose stack running:

```bash
pnpm --filter @lir/e2e exec playwright install chromium   # first run only
pnpm test:e2e
```

Set `E2E_BASE_URL` to test a different address.

## API and Real-Time Events

| Type | Name | Behavior |
|---|---|---|
| REST | `GET /api/health` | `200 {"status":"ok"}` or `503 {"status":"degraded"}` |
| Real-time | none | Not implemented |

`packages/shared` defines the incident event types and the drone envelope. No service emits or accepts them yet.

## Detailed Docs

These describe the target system, not only what exists today.

* [Product requirements](docs/prd.md)
* [Tech stack and architecture](docs/tech-stack.md)

## Demo

<!-- TODO: Add demo GIF or screenshot here -->
