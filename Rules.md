# Engineering & AI Development Rules (`RULES.md`)

All AI coding assistants and contributors working in this repository MUST follow these rules strictly.

## 1. Pre-Implementation Explain-First Rule

- **Always explain before coding:** Before implementing any feature, component, endpoint, or bug fix, give a **short, simple explanation** covering:
  1. How it works (or why the current logic fails), and
  2. Which components, files, or layers it connects with.
- **No overexplaining:** Keep the pre-implementation note to **3–5 short bullets or 2–4 plain sentences**. Skip filler, long intros, and textbook explanations, then immediately build.

## 2. Scope & Anti-Creep Rules

- **Never build out-of-scope features:** Do not implement drone flight controls, mission planning, permanent user/org management, native mobile wrappers, or hardware drone SDKs.
- **Single cohesive product:** Every "Going Further" capability (2-minute Catch-Up Brief, Timeline Scrubber, Incident Report Export, Chaos Simulator Panel) must integrate cleanly into the main app—never as disconnected demo pages.

## 3. Freshness & Data Honesty Rules (NFR 8.1)

- **Exact 5 states only:** Every live data point must resolve to one of `LIVE`, `DELAYED`, `STALE`, `DISCONNECTED`, or `UNAVAILABLE` via `packages/shared/src/freshness.ts`.
- **Consistent thresholds:** Use the exact shared thresholds (`< 5s` Live, `5s–15s` Delayed, `> 15s` Stale, heartbeat lost or video frozen `> 10s` Disconnected). Never invent ad-hoc per-component timeouts.
- **Never fake live state:** Stale or disconnected data must visibly display its age (`"Last known · 38s ago"`) and warning styling. Frozen video feeds must trigger a visible overlay so responders never mistake a frozen frame for live video.

## 4. Schema-Agnostic Simulator Rules (FR-3.1 to FR-3.3)

- **Zero hardcoded telemetry columns:** Store drone telemetry as flexible JSON (`Record<string, string | number | boolean | null>`) and render all keys dynamically in the UI.
- **Common interface only:** All simulated drones must push data exclusively through the Common Simulator Interface (`apps/api` ingestion route or `/simulator` Socket namespace)—never by mutating frontend state directly.
- **Prove heterogeneity:** Default simulation scenarios must run at least **two drones reporting different telemetry fields** to verify schema-agnostic handling.

## 5. Security & Access Isolation Rules (NFR 8.4)

- **Unguessable tokens:** Generate incident join and review tokens with `crypto.randomBytes(32).toString('base64url')` and store only hashed values in PostgreSQL.
- **Strict incident scoping:** Every REST handler and Socket.IO event must extract `incidentId` from the verified incident-scoped JWT—never trust a raw `incidentId` from request bodies/params without matching the token claim.
- **Hard lockout on close:** Closing an incident must immediately set the Redis revocation key, disconnect all non-owner sockets in that room, and reject live API calls with `403`.
- **Input validation & hygiene:** Validate all external inputs with Zod, apply Helmet + rate limiting, and never hardcode secrets or tokens in source files.

## 6. Immutable History Rules (FR-5.1 to FR-5.3, NFR 8.5)

- **Append-only ledger:** Write every state-changing action to `IncidentEvent` with a monotonic sequence number and server-generated UTC timestamp.
- **No destructive edits:** When a hazard zone or boundary expands, create a new `MapAnnotation` and emit `ZONE_SUPERSEDED` referencing the previous version—never delete or overwrite historical geometry.
- **Read-only closed state:** Reject all write operations (`POST`/`PATCH`/`DELETE`/live Socket emits) on `CLOSED` incidents at the API middleware layer.

## 7. Mobile-First & Weak-Network Rules (NFR 8.2, NFR 8.3)

- **Dedicated Field UI:** Mobile viewports (`< 768px`) must render the map-first Field layout (sticky critical alert ACK bar, thumb-friendly bottom sheet, `>= 44px` tap targets)—never a shrunk desktop dashboard.
- **Bandwidth priority shedding:** Under degraded networks or Low-Bandwidth Mode, pause/degrade video streams first while preserving Critical Broadcasts, ACKs, Drone Warnings, Zones, and Positions.
- **Offline resilience:** Queue outbound field actions (ACKs, pins, messages) locally when offline, label them `"Pending sync"`, and flush automatically on reconnect.

## 8. Code Quality & Verification Rules

- **Strict TypeScript:** No `any`, no suppressed compiler errors (`@ts-ignore`), and shared contracts must live in `packages/shared`.
- **Explicit error handling:** Never write empty `catch` blocks; log structured errors via Pino on the backend and surface clear recovery UI states on the frontend.
- **Test before done:** Every core module must pass `tsc --noEmit` plus unit tests (Freshness Engine, access revocation) and Playwright E2E verification (simulated network drop -> freshness transitions -> reconnect; incident close -> live lockout -> read-only review).
