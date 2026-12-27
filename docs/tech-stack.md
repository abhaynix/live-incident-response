# Tech Stack & System Architecture (`docs/tech-stack.md`)

> **Target design, not the as-built system.** Tailwind, shadcn/ui, React Router, Redux, the map, media upload and the simulator ingest route listed here are not implemented. See [ARCHITECTURE.md](ARCHITECTURE.md).

## 1. Architecture Philosophy

Designed for **real-time reliability, zero-friction reviewer setup (`docker compose up`), and schema flexibility** using a unified TypeScript monorepo. All domain types, Zod validators, and the 5-state Freshness Engine live in a shared package so frontend, backend, and simulator share a single source of truth.

## 2. Monorepo Structure

```text
live-incident-response/
├── apps/
│   ├── web/                # React 19 + Vite + TypeScript + Tailwind v4 + shadcn/ui
│   ├── api/                # Node.js 22+ + Express 4 (ESM) + Socket.IO + Prisma 6
│   └── simulator/          # Common Simulator Interface runner (Chemical Fire + Chaos faults)
├── packages/
│   └── shared/             # Shared TS types, Zod schemas, Freshness Engine state machine
├── tests/
│   └── e2e/                # Playwright E2E tests (network loss, freshness, lockout)
├── docker-compose.yml      # Postgres + Redis/Valkey + API + Web + Simulator
├── docs/
│   ├── prd.md
│   └── tech-stack.md
└── README.md
```

## 3. Technology Selections

| Layer | Technology | Rationale |
|---|---|---|
| **Language** | TypeScript (Strict Mode, ESM) | End-to-end type safety across Web, API, Simulator, and Shared contracts. |
| **Frontend Framework** | React 19 + Vite + React Router v7 | Fast HMR, modern hooks, minimal bundle overhead for weak mobile networks. |
| **UI & Styling** | Tailwind CSS v4 + shadcn/ui | Rapid, high-contrast tactical UI with crisp mobile touch targets and dark/light support. |
| **Client State** | Redux Toolkit (RTK) | Predictable high-frequency telemetry updates, normalized entity maps, and offline queue state. |
| **Interactive Mapping** | Leaflet (or MapLibre GL JS) + OSM tiles | Zero API-key dependency for reviewers; smooth polygons, custom markers, and camera FOV cones. |
| **Backend Runtime** | Node.js (22+/24) + Express 4 (ESM) | High-concurrency non-blocking I/O for WebSockets and telemetry fanout. |
| **Real-Time Layer** | Socket.IO (WebSocket + polling fallback) | Automatic reconnect, incident-scoped rooms, ACK callbacks, and resilient fallback on poor mobile networks. |
| **Primary Database** | PostgreSQL + Prisma 6 | ACID guarantees for the append-only `IncidentEvent` ledger and relational incident metadata. |
| **Ephemeral State & Cache** | Redis / Valkey | Low-latency presence TTLs, last-heartbeat timestamps, rate limiting, and instant closed-incident token revocation. |
| **Media Upload** | Multer + Sharp (client/server compression) | Fast thumbnail generation and low-bandwidth photo sharing for field responders. |
| **Validation & Security** | Zod, Helmet, JWT (`HttpOnly` cookies), Rate Limiting | Strict payload validation, single-incident session isolation, and hard lockout on close. |
| **Observability** | Pino structured logging (+ optional OpenTelemetry) | Traceable event ordering, latency metrics, and clean debugging. |
| **Testing & CI** | Vitest (unit), Jest/Supertest (API), Playwright (E2E), GitHub Actions | Automated verification of Freshness transitions, simulated packet loss, and read-only enforcement. |
| **Containerization** | Docker + Docker Compose | Single-command reproducible spin-up for reviewers. |

## 4. Core Data Design

### 4.1 PostgreSQL (Prisma 6) Models
- **`Incident`**: `id`, `title`, `type`, `status (ACTIVE | CLOSED)`, `joinTokenHash`, `reviewTokenHash`, `centerLat`, `centerLng`, `startedAt`, `closedAt`, `ownerParticipantId`.
- **`Participant`**: `id`, `incidentId`, `displayName`, `orgRole`, `kind (OWNER | OPERATOR | FIELD | REMOTE)`, `status (CONNECTED | DISCONNECTED | LEFT)`, `lastLat`, `lastLng`, `lastMovedAt`, `lastSeenAt`, `joinedAt`, `leftAt`.
- **`IncidentEvent` (Append-Only Immutable Ledger)**: `id`, `incidentId`, `seq (BigInt monotonic)`, `type`, `actorId`, `entityId`, `lat`, `lng`, `payload (Json)`, `createdAt`.
  - *Event types:* `INCIDENT_STARTED`, `INCIDENT_CLOSED`, `PARTICIPANT_JOINED`, `PARTICIPANT_DISCONNECTED`, `PARTICIPANT_LEFT`, `PARTICIPANT_STALLED`, `ZONE_CREATED`, `ZONE_SUPERSEDED`, `PIN_CREATED`, `PHOTO_SHARED`, `MESSAGE_SENT`, `BROADCAST_ACKED`, `DRONE_LOOK_REQUESTED`, `DRONE_LOOK_UPDATED`, `DRONE_WARNING`, `SIMULATOR_FAULT_INJECTED`.
- **`MapAnnotation`**: `id`, `incidentId`, `kind (PIN | POLYGON | SECTOR | STAGING)`, `label`, `severity`, `geometry (Json GeoJSON)`, `status (ACTIVE | SUPERSEDED)`, `supersededById`, `createdById`, `createdAt`.
- **`Message` & `MessageAck`**: `id`, `incidentId`, `channel (BROADCAST | GROUP | DIRECT)`, `targetRoleOrParticipantId`, `body`, `linkedAnnotationId`, `requiresAck`, `senderId`, `createdAt`; `MessageAck(messageId, participantId, status: DELIVERED | ACKED, updatedAt)`.
- **`DroneRequest`**: `id`, `incidentId`, `requestedById`, `mode (LOOK_AT_POINT | TRACK_PARTICIPANT)`, `lat`, `lng`, `targetParticipantId`, `note`, `status (PENDING | ACKNOWLEDGED | ON_TARGET | COMPLETED)`, `assignedDroneId`, `createdAt`.

### 4.2 Redis / Valkey Key Schema
- `incident:{id}:revoked` -> `"1"` (checked on every HTTP request and Socket handshake; triggers immediate disconnect on close).
- `incident:{id}:presence:{participantId}` -> JSON `{ status, lastSeenAt, lastMovedAt }` with TTL.
- `incident:{id}:drone:{droneId}:latest` -> Latest telemetry envelope + `frameSeq` + `capturedAt` for fast initial hydration on join/reconnect.

## 5. Common Simulator Interface Contract

Any simulated drone (or external adapter) connects via `POST /api/sim/ingest` or Socket namespace `/simulator` using a shared schema-agnostic envelope:

```typescript
export interface SimulatorDroneEnvelope {
  incidentId: string;
  droneId: string;
  name: string;
  timestamp: string; // ISO-8601 server/sim timestamp
  state: 'DOCKED' | 'LAUNCHING' | 'FLYING' | 'RETURNING_TO_LAUNCH' | 'LANDING' | 'OFFLINE';
  position?: {
    lat: number;
    lng: number;
    headingDeg?: number;
    gimbalYawDeg?: number;
    fovDeg?: number;
  };
  video?: {
    streamMode: 'OPTICAL' | 'THERMAL' | 'UNAVAILABLE';
    frameSeq: number;
    capturedAt: string;
    frameUrlOrData?: string;
  };
  warnings?: Array<{
    code: string;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    message: string;
  }>;
  // Arbitrary key-value telemetry — never fixed in advance (FR-3.3)
  telemetry: Record<string, string | number | boolean | null>;
}
```

## 6. Freshness Engine & Bandwidth Shedding

### 6.1 Shared Freshness Evaluator (`packages/shared/src/freshness.ts`)
Pure deterministic function `evaluateFreshness({ nowMs, lastUpdatedMs, isConnected, isAvailable, isFrozen })`:
1. If `!isAvailable` -> `'UNAVAILABLE'`
2. If `!isConnected || isFrozen` -> `'DISCONNECTED'`
3. Compute `ageMs = nowMs - lastUpdatedMs`:
   - `< 5_000` -> `'LIVE'`
   - `5_000` to `15_000` -> `'DELAYED'`
   - `> 15_000` -> `'STALE'`

### 6.2 Low-Bandwidth Priority Order (NFR 8.3)
When network degradation or Mobile Low-Bandwidth Mode is detected, shed traffic strictly in reverse priority order:
1. **Drop/Pause First:** Live drone video frame stream (fall back to manual `"Fetch Snapshot"`).
2. **Throttle Second:** Full-res ground photos (load lightweight thumbnails only) and high-frequency telemetry (downsample from 1Hz to 0.2Hz).
3. **Never Shed While Connected:** Critical Broadcasts & ACKs, Drone Warnings (RTL/low battery), No-Go Zone updates, and Participant/Drone map coordinates.
