# API and events

Base path `/api`, JSON bodies. Schemas: `packages/shared/src/api.ts`. Routes: `apps/api/src/app.ts`.

## Auth

The `lir_session` cookie is set by create and join. **Session** means any participant; after close, only the owner passes.

## Errors

| Code | Meaning | Body |
|---|---|---|
| 400 | Invalid body, JSON or `Idempotency-Key` | `{"error":"Invalid request"}` |
| 401 | No valid session | `{"error":"No valid session"}` |
| 403 | Role not allowed, or incident closed | `{"error":"Incident is closed"}` |
| 404 | Unknown invite, request or broadcast | `{"error":"Invite link is not valid"}` |
| 409 | Version conflict or illegal status step | `VERSION_CONFLICT` with `currentVersion`, `current` |
| 422 | Idempotency key reused with another body | `IDEMPOTENCY_KEY_PAYLOAD_MISMATCH` |
| 429 | Rate limit (30/min create and join, 900/min others) | Standard `RateLimit` headers |
| 500 | Unexpected error, including a body over 16 KB | `{"error":"Internal error"}` |

## Endpoints

| Method and path | Auth | Success | Errors |
|---|---|---|---|
| `GET /healthz`, `/api/healthz` | None | 200 | |
| `GET /readyz`, `/api/readyz` | None | 200 | 503 |
| `GET /api/health` | None | 200 | 503 |
| `POST /api/incidents` | None | 201 | 400, 422, 429 |
| `POST /api/join` | Invite token | 201 | 400, 403, 404, 429 |
| `GET /api/session` | Session | 200 | 401, 403 |
| `GET /api/events?after=N` | Session | 200, 500 per page | 400, 401, 403 |
| `POST /api/hazards` | Session | 201 | 400, 401, 403, 422 |
| `POST /api/look-requests` | Session | 201 | 400, 401, 403, 422 |
| `PATCH /api/look-requests/:id` | Owner or operator | 200 | 400, 401, 403, 404, 409 |
| `POST /api/broadcasts` | Session | 201 | 400, 401, 403, 422 |
| `POST /api/broadcasts/:id/ack` | Session | 200 | 401, 403, 404 |
| `POST /api/incident/close` | Owner | 200 | 400, 401, 403, 409 |

Join, incident create and the three create routes (hazards, look requests, broadcasts) accept `Idempotency-Key` (1 to 200 characters).

## Examples

Ids are shortened.

**Create**

```json
POST /api/incidents
{ "title": "Warehouse fire", "type": "CHEMICAL_FIRE", "centerLat": 18.6298, "centerLng": 73.7997,
  "ownerName": "Asha", "ownerOrgRole": "Site Lead" }

201
{ "session": { "participantId": "p1", "kind": "OWNER",
    "incident": { "id": "i1", "title": "Warehouse fire", "type": "CHEMICAL_FIRE", "status": "ACTIVE",
      "centerLat": 18.6298, "centerLng": 73.7997, "startedAt": "2026-12-27T10:58:25.529Z",
      "closedAt": null, "ownerParticipantId": "p1", "version": 1 } },
  "joinToken": "<43 characters>", "reviewToken": "<43 characters>" }
```

**Join** returns the session object. `kind` is optional: `OPERATOR`, `FIELD` (default) or `REMOTE`. The web UI always joins as `FIELD`.

```json
POST /api/join
{ "joinToken": "<token>", "displayName": "Ravi", "orgRole": "Hazmat" }
```

**Hazard, look request, broadcast**

```json
POST /api/hazards        { "label": "Venting cylinder", "severity": "CRITICAL", "lat": 18.63, "lng": 73.8 }
201                      { "id": "a1" }

POST /api/look-requests  { "lat": 18.63, "lng": 73.8, "note": "Check Tank 3" }
201                      { "id": "r1", "version": 1 }

PATCH /api/look-requests/r1  { "status": "ACKNOWLEDGED", "expectedVersion": 1 }
200                          { "id": "r1", "version": 2 }

POST /api/broadcasts     { "body": "All crews pull back", "requiresAck": true }
201                      { "id": "m1" }

POST /api/broadcasts/m1/ack  {}
200                          { "id": "m1" }
```

`severity`: `INFO`, `WARNING`, `CRITICAL`. Look status moves one step at a time: `PENDING`, `ACKNOWLEDGED`, `ON_TARGET`, `COMPLETED`. A repeated ACK writes nothing.

**Close** takes `{}` or `{ "expectedVersion": 1 }` and returns `{ "id": "i1", "version": 2 }`.

**Replay**

```json
GET /api/events?after=2
{ "events": [ { "id": "e3", "incidentId": "i1", "seq": 3, "type": "PIN_CREATED",
  "actorId": "p2", "entityId": "a1", "lat": 18.63, "lng": 73.8,
  "payload": { "label": "Venting cylinder", "severity": "CRITICAL" },
  "createdAt": "2026-12-27T10:58:25.663Z" } ] }
```

**Readiness:** `{"status":"ready","checks":{"postgres":"ok","redis":"ok"}}`

## Socket.IO

Default namespace, path `/socket.io`, authenticated by the same cookie at handshake. Failure gives `connect_error` with `unauthorized`.

| Event | Direction | Payload |
|---|---|---|
| `incident:event` | Server to room | One ledger row, same shape as replay |
| `presence:count` | Server to room | Number of connected sockets |
| `ping:rtt` | Client to server, with callback | Send a timestamp; callback gets `{ clientTs, serverTs }` |

No payload carries a freshness state. `createdAt` is server time.

## Ledger event types

| Written today | Defined, never written |
|---|---|
| `INCIDENT_STARTED`, `INCIDENT_CLOSED`, `PARTICIPANT_JOINED`, `PARTICIPANT_DISCONNECTED`, `PIN_CREATED`, `MESSAGE_SENT`, `BROADCAST_ACKED`, `DRONE_LOOK_REQUESTED`, `DRONE_LOOK_UPDATED` | `PARTICIPANT_LEFT`, `PARTICIPANT_STALLED`, `ZONE_CREATED`, `ZONE_SUPERSEDED`, `PHOTO_SHARED`, `DRONE_WARNING`, `SIMULATOR_FAULT_INJECTED` |
