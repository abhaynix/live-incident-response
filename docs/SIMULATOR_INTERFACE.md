# Simulator interface

> **The drone interface is a contract only.** The schema exists and validates. No HTTP route, socket namespace or MQTT broker accepts it, and no drone scenario runs.

## Drone envelope

Source: `simulatorDroneEnvelopeSchema` in `packages/shared/src/drone.ts`. Unknown top-level keys are rejected. No frequency is defined in code.

| Field | Type | Required |
|---|---|---|
| `incidentId`, `droneId` | string, 1 to 64 | Yes |
| `name` | string, 1 to 60 | Yes |
| `timestamp` | ISO 8601 with offset | Yes |
| `state` | `DOCKED`, `LAUNCHING`, `FLYING`, `RETURNING_TO_LAUNCH`, `LANDING`, `OFFLINE` | Yes |
| `position` | `lat`, `lng`, optional `headingDeg`, `gimbalYawDeg`, `fovDeg` | No |
| `video` | `streamMode` (`OPTICAL`, `THERMAL`, `UNAVAILABLE`), `frameSeq`, `capturedAt`, optional `frameUrlOrData` | No |
| `warnings` | up to 20 of `code`, `severity` (`INFO`, `WARNING`, `CRITICAL`), `message` | No |
| `telemetry` | any key to string, number, boolean or null | Yes |

## Two drones, two telemetry schemas (FR-3.3)

Both examples pass the schema.

```json
{
  "incidentId": "inc_demo",
  "droneId": "drone-a",
  "name": "Thermal quad",
  "timestamp": "2026-12-27T10:00:00Z",
  "state": "FLYING",
  "position": { "lat": 18.6298, "lng": 73.7997, "headingDeg": 90, "fovDeg": 60 },
  "video": { "streamMode": "THERMAL", "frameSeq": 120, "capturedAt": "2026-12-27T10:00:00Z" },
  "telemetry": { "batteryPct": 71, "hotspotTempC": 312.5, "gimbalLocked": true }
}
```

```json
{
  "incidentId": "inc_demo",
  "droneId": "drone-b",
  "name": "Gas survey",
  "timestamp": "2026-12-27T10:00:00Z",
  "state": "RETURNING_TO_LAUNCH",
  "warnings": [{ "code": "LOW_BATTERY_RTL", "severity": "CRITICAL", "message": "Battery low, returning" }],
  "telemetry": { "voltage": 21.4, "vocPpm": 48, "windMs": 6.2, "sensorMode": "VOC", "payload": null }
}
```

## The working simulator: Demo Controls

Runs in the browser and calls the normal [REST API](API_AND_EVENTS.md). Needs `VITE_ENABLE_SIMULATOR=true` at build time.

| Control | Behaviour | Source |
|---|---|---|
| Spawn single hazard | One pin near the incident centre | `payloads.ts` |
| Start storm | 1, 5, 10 or 20 actions per second, stops at 100: pins, look requests, broadcasts, and look advances for owner or operator | `storm.ts`, `actions.ts` |
| Full Chaos Drill | About 12 s at 10 actions per second, with a 5 s disconnect starting at 4 s | `drill.ts` |
| Simulate disconnect (5s) | Closes this client's transport; real backoff and replay run | `useIncidentFeed.ts` |
| Drop Next 2 Frames | Discards 2 live events. The next one reveals the gap and triggers backfill | `frameDropper.ts` |

Sources are under `apps/web/src/simulator` and `apps/web/src/sync`. There is no reset: the ledger is append-only. `docker compose down -v` erases local data.

## Fault injection

| Fault | Available | How |
|---|---|---|
| Dropped packets | Yes | **Drop Next 2 Frames**, then create one more event |
| Lost connection | Yes | **Simulate disconnect (5s)** |
| Frozen video | No | Unit test only: `isFrameFrozen` |
| Low battery RTL warning | No | Contract only (see drone B) |
| Silent participant | No | No stillness detection |

## `apps/simulator`

A placeholder container. It reads `API_URL` and `LOG_LEVEL` and probes `GET /api/health` every 10 seconds.
