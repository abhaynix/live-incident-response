# Live Incident Response

Give outside responders scoped, real-time web access to one live incident, with no account and no install. Built for the FlytBase brief: the bridge between Cockpit operators and everyone else on site.

**Live demo:** https://abhay-jadhav-2xqsif-46acdb-130-210-39-252.sslip.io/

[![CI](https://github.com/abhaynix/live-incident-response/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/abhaynix/live-incident-response/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![React](https://img.shields.io/badge/React-19-149eca)
![Express](https://img.shields.io/badge/Express-4-444)
![Socket.IO](https://img.shields.io/badge/Socket.IO-4-010101)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791)

> **Status: core coordination loop, not the full PRD.** Join, live event sync with gap recovery, hazard pins, drone look requests, broadcast ACK, close lockout and an audit timeline work. There is **no map, no drone telemetry ingestion, no video, no photos and no freshness display**. See the [traceability matrix](docs/REQUIREMENTS_TRACEABILITY.md).

## Problem and solution

| Cockpit only | This app |
|---|---|
| Outside crews cannot get in without an account | One invite link, then name and role |
| Updates travel by phone and radio | Every participant gets the same ordered event stream |
| A dropped link can leave an old screen that looks current | The header shows the link state and replays missed events |
| The record is scattered across chats | One append-only ledger per incident, read-only after close |

## Key capabilities

| Capability | State | Today |
|---|---|---|
| Scoped access and teardown | Working | 256-bit invite token, per-incident cookie, instant lockout on close |
| Shared live picture | Partial | Live event feed and active client count. No map, roster or boundaries |
| Schema-free drone telemetry | Contract only | Zod schema accepts any telemetry keys. No ingest endpoint or panel |
| Field collaboration | Partial | Hazard pins, look requests, broadcast ACK. No photos, group or direct messages |
| 5-state freshness engine | Engine only | Implemented and unit tested. The UI does not use it yet |
| Mobile and weak networks | Partial | Responsive UI, backoff and replay. No offline queue or bandwidth shedding |
| Replay | Partial | Audit timeline with filters and JSON export. No scrubber or review link |

## Architecture

```mermaid
flowchart LR
  subgraph Browsers
    O["Owner"]
    F["Field responder"]
    D["Demo Controls<br/>(in-browser simulator)"]
  end
  O & F -->|"REST + Socket.IO"| W["web: nginx + React build"]
  D -->|"same REST API"| W
  W -->|"/api, /socket.io"| A["api: Express + Socket.IO"]
  A -->|"state + append-only ledger"| P[("PostgreSQL 16")]
  A -->|"revocation keys"| R[("Valkey 8")]
  S["simulator container<br/>(health probe only)"] -->|"GET /api/health"| A
```

Writes use REST. Each write commits the state change and its ledger row in one transaction, then the server pushes the row to the incident's room. Details: [Architecture](docs/ARCHITECTURE.md).

## Quick start

Needs Docker with Compose.

```bash
docker compose up --build
```

1. Open http://localhost:8080 and select **Start demo incident**.
2. Copy the invite link and open it in a private window. Join with a name and role.
3. In the first window, open **Demo Controls** and select **Full Chaos Drill**.

No `.env` file is needed. To change a value, run `cp .env.example .env`. No incident is seeded and there are no fixed demo URLs: each start creates a new one. Full script: [Demo and verification](docs/DEMO_AND_VERIFICATION.md).

| Variable | Default | Purpose |
|---|---|---|
| `POSTGRES_PASSWORD` | `lir_local_dev` | Database password. Applied only when the volume is first created |
| `WEB_PORT` | `8080` | Host port for the UI |
| `API_PORT` | `3000` | API port outside Docker. Compose fixes it at 3000 |
| `LOG_LEVEL` | `info` | Log level for API and simulator |
| `JWT_SECRET` | random at start | 32+ characters. If empty, sessions end when the API restarts |
| `COOKIE_SECURE` | `false` | Set `true` behind HTTPS |
| `VITE_ENABLE_SIMULATOR` | `true` | Shows Demo Controls. Build-time value |

### Without Docker

Needs Node 22+, pnpm 10 and your own PostgreSQL and Redis.

```bash
pnpm install
pnpm check   # lint, typecheck, unit tests, build
export DATABASE_URL=postgresql://USER:PASS@localhost:5432/lir
export REDIS_URL=redis://localhost:6379
pnpm --filter @lir/api exec prisma migrate deploy
pnpm --filter @lir/api dev   # terminal 1, port 3000
pnpm --filter @lir/web dev   # terminal 2, port 5173
```

For Demo Controls in the Vite server, put `VITE_ENABLE_SIMULATOR=true` in `.env`. With both URLs set, `pnpm --filter @lir/api test` also runs the integration tests. With the Compose stack running, `pnpm test:e2e` runs Playwright (first run: `pnpm --filter @lir/e2e exec playwright install chromium`).

## Freshness thresholds

From [`packages/shared/src/freshness.ts`](packages/shared/src/freshness.ts). Rules apply in this order. **The UI does not display these states yet.**

| State | Rule |
|---|---|
| `UNAVAILABLE` | Source not available, or never sent an update |
| `DISCONNECTED` | Not connected, or video frame unchanged for more than 10,000 ms, or age above 30,000 ms |
| `LIVE` | Age below 5,000 ms |
| `DELAYED` | Age 5,000 ms to 15,000 ms |
| `STALE` | Age above 15,000 ms, up to 30,000 ms |

## Documentation

| File | Contents |
|---|---|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, data flow, freshness, recovery, security, integrity |
| [REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md) | Every requirement: status, files, how to verify |
| [API_AND_EVENTS.md](docs/API_AND_EVENTS.md) | REST endpoints and Socket.IO events |
| [SIMULATOR_INTERFACE.md](docs/SIMULATOR_INTERFACE.md) | Drone envelope contract and fault injection |
| [DEMO_AND_VERIFICATION.md](docs/DEMO_AND_VERIFICATION.md) | 6 minute reviewer walkthrough |
| [prd.md](docs/prd.md) | Product requirements |
| [tech-stack.md](docs/tech-stack.md) | Original target design, not the as-built system |

## Out of scope

* Drone flight control or mission planning
* Permanent user accounts, organisations or fleet management
* Native iOS or Android apps
* Direct integration with drone hardware
* Replacing agency radio or dispatch systems

## Project structure

```text
.
├── apps
│   ├── api          Express, Socket.IO, Prisma schema and migrations
│   ├── web          React UI, sync engine, Demo Controls
│   └── simulator    API health probe (no drone scenario yet)
├── packages/shared  Zod contracts, types, freshness engine, audit metrics
├── tests/e2e        Playwright specs
├── docker           nginx config
├── docs
├── docker-compose.yml
└── Dockerfile
```
