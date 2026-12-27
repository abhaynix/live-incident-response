# Requirements traceability

Source: [prd.md](prd.md). The PRD numbers moments as section 4 and non-functional requirements as section 6. The NFR 8.1 to 8.5 labels below assume the order Freshness, Devices, Networks, Security, Integrity; check them against the official FlytBase PDF.

**Implemented**: works end to end. **Partial**: some of it works. **Planned**: no user-visible behaviour.

## Summary

| Status | Functional (20) | NFR (5) |
|---|---|---|
| Implemented | 4 | 1 |
| Partial | 11 | 4 |
| Planned | 5 | 0 |

## Access and lifecycle

| ID | Requirement | Status | Source | Verify |
|---|---|---|---|---|
| FR-1.1 | Start with title, type, location | Partial | `apps/api/src/app.ts`, `apps/web/src/simulator/payloads.ts` | API accepts all fields. The UI only starts a fixed demo incident |
| FR-1.2 | Unguessable invite link, code or QR | Partial | `apps/api/src/auth.ts`, `apps/web/src/ui/InviteLink.tsx` | Start an incident. A link appears; it is gone after a reload. No code or QR |
| FR-1.3 | Join with name and role only | Implemented | `apps/web/src/App.tsx`, `POST /api/join` | Open the link in a private window |
| FR-1.4 | Live roster with status | Partial | `apps/api/src/app.ts` | Feed shows joins and disconnects; header shows active count. No roster or `left` |
| FR-1.5 | End cuts live access | Implemented | `apps/api/src/app.ts` | **End incident**; the other window goes Offline |
| FR-1.6 | Tokens isolate one incident | Implemented | `apps/api/src/auth.ts`, `apps/api/test/app.int.test.ts` | Integration test "isolates incidents and locks out non-owners on close" |

## Live picture and drones

| ID | Requirement | Status | Source | Verify |
|---|---|---|---|---|
| FR-2.1 | Status and elapsed duration | Partial | `apps/web/src/App.tsx` | Closed banner appears. No running duration |
| FR-2.2 | Positions and stillness | Planned | Fields only: `apps/api/prisma/schema.prisma` | Not available |
| FR-2.3 | Drones on map, video, warnings | Planned | Schema only: `packages/shared/src/drone.ts` | Not available |
| FR-2.4 | Geometry, active and superseded | Partial | `POST /api/hazards`, `packages/shared/src/annotation.ts` | Pins reach the feed with severity. No map, polygons or versioning |
| FR-3.1 | Common Simulator Interface | Planned | Schema only: `packages/shared/src/drone.ts` | No ingest endpoint |
| FR-3.2 | Drone panel with freshness | Planned | None | Not available |
| FR-3.3 | Schema-free telemetry | Partial | `packages/shared/src/drone.ts` | Contract accepts any keys ([examples](SIMULATOR_INTERFACE.md)). Nothing renders them |

## Contribution and communication

| ID | Requirement | Status | Source | Verify |
|---|---|---|---|---|
| FR-4.1 | Notes, hazards, photos | Partial | `POST /api/hazards` | **Spawn single hazard**. No authoring form or photos |
| FR-4.2 | Broadcast, group, direct | Partial | `POST /api/broadcasts`, `/ack` | Run the drill, press **ACK** elsewhere. No compose form, delivery view, group or direct |
| FR-4.3 | Pins, zones, look requests from map | Partial | `POST /api/look-requests` | Run the drill and watch `PENDING` to `COMPLETED`. No map or zones |
| FR-4.4 | Items linked to place, author, time | Partial | `apps/api/src/ledger.ts` | Events carry actor and time; pins and look requests carry coordinates |

## History and review

| ID | Requirement | Status | Source | Verify |
|---|---|---|---|---|
| FR-5.1 | 2 minute catch-up brief | Planned | None | Late joiners get the full feed, not a brief |
| FR-5.2 | Review link, scrubber, export | Partial | `apps/web/src/audit/AuditTimeline.tsx`, `packages/shared/src/audit.ts` | **Audit Timeline**: filters, MTTA, MTTR, **Export Audit JSON**. The review token is issued but no endpoint accepts it |
| FR-5.3 | Closed history read-only | Implemented | `apps/api/src/ledger.ts`, init migration | A write after close returns 403 |

## Non-functional

| ID | Requirement | Status | Source | Verify |
|---|---|---|---|---|
| 8.1 | 5-state freshness on all live data | Partial | `packages/shared/src/freshness.ts` | `pnpm --filter @lir/shared test`. Not shown in UI |
| 8.2 | Separate mobile field and desktop UI | Partial | `apps/web/src/styles.css` | One responsive layout. No map-first field view |
| 8.3 | Backoff, offline queue, shedding | Partial | `apps/web/src/sync` | **Simulate disconnect**. No queue or shedding |
| 8.4 | Random tokens, scoped JWT, revocation | Partial | `apps/api/src/auth.ts` | Works, with the [known gaps](ARCHITECTURE.md#known-gaps) |
| 8.5 | Ordered append-only log, 403 or 409 | Implemented | `apps/api/src/ledger.ts` | Audit view shows ledger integrity |

## Moments that matter

| Moment | Coverage |
|---|---|
| Knowing where everyone is | Not covered. No positions or map |
| Pointing at the same thing | Partial. Pins have coordinates and labels, shown as feed text |
| Sharing what you see | Partial. Hazard pins with severity. No photos |
| Talking to each other | Partial. Broadcast with ACK only |
| Asking the drone team | Partial. Look request queue states. No routing to a drone, no "track my crew" in the API |
| Knowing what to trust | Partial. Link state and gap recovery. No freshness, frozen video or battery warnings |
| People coming and going | Partial. Join, disconnect, close lockout. No leave or handover |
| Looking back | Partial. Audit timeline and JSON export |
