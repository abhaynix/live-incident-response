# AI Coding Agent Instructions (`AGENTS.md`)

This repository implements the **FlytBase Live Incident Response** web application. Read `PRD.md`, `TECH_STACK.md`, and `RULES.md` before making architectural or code changes.

## 1. Mandatory Pre-Implementation Rule: Explain First (Short & Simple)

**Before writing, editing, or generating any code for a feature, fix, or refactor, you MUST first explain it to the user in a short, simple summary:**

1. **How it works** (or what is broken and why, if debugging).
2. **Which components/files/layers it connects with** (e.g., `MapCanvas` -> `socketClient` -> `apps/api/routes/annotations` -> `Prisma IncidentEvent` + `Redis`).
3. **Keep it brief and plain:** Use 3–5 short bullet points or 2–4 crisp sentences. **Do not overexplain**, write essays, or dump theory.
4. Only start implementing after giving this short explanation.

*Example format:*
- **What it does:** Evaluates every live drone/participant update into one of the 5 freshness states (`Live`, `Delayed`, `Stale`, `Disconnected`, `Unavailable`).
- **How it works:** Compares server timestamp + `frameSeq` against current time on a 1s client tick and flips the badge if updates lag or freeze.
- **Connects with:** `packages/shared/src/freshness.ts` -> `apps/web/src/store/telemetrySlice.ts` -> `DroneCard` & `MapMarker`.

## 2. Source-of-Truth Files

- `PRD.md` — Product goals, personas, real-world scenarios (§4), functional & non-functional requirements.
- `TECH_STACK.md` — Monorepo layout, Prisma/Redis schemas, Common Simulator Interface, Freshness thresholds, bandwidth shedding order.
- `RULES.md` — Hard engineering, security, UX, and testing guardrails that must never be violated.

## 3. Repository Workflow & Ownership Order

Always implement changes **from shared contracts outward**:
1. **`packages/shared`**: Define/update TypeScript interfaces, Zod schemas, Socket event names, and pure Freshness Engine functions first.
2. **`apps/api`**: Implement REST endpoints, Socket.IO handlers, Redis presence/revocation checks, and append-only `IncidentEvent` writes.
3. **`apps/simulator`**: Wire new drone/crew/fault behaviors through the Common Simulator Interface (never bypass the API/Socket contract).
4. **`apps/web`**: Build or update Desktop Command Mode and Mobile Field Mode UI components, subscribing to shared freshness state.
5. **Verification**: Run typecheck (`tsc --noEmit`), unit tests (Vitest/Jest), and relevant Playwright E2E scenarios.

## 4. Non-Negotiable Domain Invariants

- **Zero-account external join:** Responders join via an unguessable link/QR with Name + Role only. Never add mandatory signup/login walls for incident participants.
- **Strict single-incident isolation & close lockout:** Every query and Socket room must be scoped to `incidentId`. Closing an incident immediately revokes live access and forces closed history to read-only.
- **No fixed drone telemetry schema:** Never hardcode drone telemetry columns in Prisma or the UI; render `telemetry: Record<string, unknown>` dynamically.
- **Honest freshness everywhere:** Every live metric, map pin, and video frame must render its real-time freshness state; frozen video frames must be detected via `frameSeq`/`capturedAt` and visually flagged.
- **Genuine Mobile Field Mode:** Treat mobile phone viewports as a first-class Field Responder experience (map-first, thumb-friendly bottom sheet, 1-tap Broadcast ACKs, low-bandwidth video shedding)—not a compressed desktop layout.
- **Immutable history:** Never overwrite zones or delete events in place; append versioned events (`ZONE_SUPERSEDED`, `BROADCAST_ACKED`) to `IncidentEvent`.

## 5. Communication Style

- Be direct, concrete, and engineering-focused.
- Clearly distinguish verified behavior from assumptions.
- When trade-offs exist (e.g., polling interval vs. battery, canvas vs. MJPEG video simulation), state the trade-off in 1–2 lines before choosing.
