# Product Requirements Document (PRD): Live Incident Response

## 1. Product Overview

**Live Incident Response** is a real-time, browser-based incident coordination web application that bridges **FlytBase Cockpit** (used internally by drone operators) with **external emergency responders** (firefighters, police, paramedics, site security, utility/hazmat crews, and post-incident reviewers) during active emergencies.

### Problem Statement
During a live incident (e.g., an industrial chemical warehouse fire, a missing-child search, a data center break-in, or industrial estate flooding), dozens of people across multiple organizations respond simultaneously while conditions change every minute. Today:
- **P1 — Fragmented Visibility:** Each team sees only its own slice; drone pilots do not know where ground crews are, and ground crews cannot see the aerial/thermal view.
- **P2 — Access Barrier:** The richest live view lives inside Cockpit, which is locked to the drone operator's organization. External responders cannot create accounts or install software mid-emergency.
- **P3 — Information Decay:** Aerial observations degrade as they are relayed over phone calls, radio, and ad-hoc chat groups.
- **P4 — Spatial Ambiguity:** Verbal references ("Tank 3", "behind Building C") mean different things to different teams.
- **P5 — Dishonest Freshness:** Forwarded photos, verbal positions, and frozen video frames look current even when dangerously outdated.
- **P6 — Lost History:** Late arrivals require manual verbal briefings, and post-incident reviews or dispute resolutions rely on scattered chats and memory.

## 2. Goals & Strict Non-Goals

### Goals
- **G1 — Instant External Onboarding:** Bring external responders into a single live incident in seconds with zero account creation, zero app install, and zero training.
- **G2 — Shared Live Picture:** Give every participant the same real-time view of drones, cameras, ground participants, and evolving incident boundaries.
- **G3 — Two-Way Ground Contribution:** Let anyone on site contribute geo-anchored observations, photos, hazard zones, and targeted communications.
- **G4 — Honest Freshness:** Clearly surface the exact freshness state of every live data point so stale or disconnected data is never mistaken for live truth.
- **G5 — Field-Ready Resilience:** Work reliably on mobile phones over weak, unstable networks, degrading gracefully under bandwidth pressure.
- **G6 — Immutable Record & Catch-Up:** Preserve everything chronologically so late joiners self-brief in minutes and reviewers can reconstruct the full incident afterward.

### Non-Goals (Out of Scope)
- Flying, piloting, or mission-planning drones (flight control stays strictly in Cockpit).
- Replacing responder radio or agency dispatch/command systems.
- Permanent multi-tenant organization, user account, or fleet management.
- Native iOS/Android mobile apps (browser-only web application).
- Direct integration with physical drone hardware (drones connect via a Common Simulator Interface).

## 3. Target Personas

| Persona | Environment | Primary Needs |
|---|---|---|
| **Incident Owner** | Ops center / site lead (Desktop or Tablet) | Start an incident, share secure single-incident access fast, monitor who is connected, and close the incident to revoke live access. |
| **Drone Operator** | Remote ops center (Desktop) | See where ground crews are moving, receive geo-tagged look requests from ground teams, and keep drone status/warnings visible. |
| **Field Participant** | On-site fire/police/paramedic/utility crew (Phone, weak network, hands busy) | At-a-glance map, big tap targets, short impossible-to-miss alerts with 1-tap ACK, quick photo/hazard pin sharing. |
| **Remote Participant** | Command post / HQ (Laptop or Desktop) | Full multi-pane situational awareness, zone/sector coordination, broadcast confirmation tracking, and shift handover. |
| **Reviewer** | Management, insurer, regulator, trainer (Desktop, post-incident) | Read-only chronological timeline to audit decisions, settle disputes, and export incident reports. |

## 4. Core User Moments ("Moments That Matter")

The product must natively handle every scenario below without forcing users into external tools:

1. **Spatial Awareness:** See all ground crews on the map, automatically flag a participant who stops moving for an extended threshold (e.g., 10 minutes), and show each drone's **camera heading / field-of-view cone** so ground teams know where it is looking.
2. **Shared Spatial Reference:** Drop exact pins ("Tank 3"), draw and **version** no-go perimeters (visibly superseding old boundaries when the fire expands), mark upwind staging points, and assign non-overlapping search sectors.
3. **Ground-to-Air Sharing:** Field responders attach photos, notes, and hazard warnings (venting gas cylinder, solvent store, rising water) anchored directly to exact map coordinates.
4. **Targeted Comms & Delivery Confirmation:**
   - **Broadcast (One-to-All):** Critical orders (e.g., "All crews pull back") with explicit **per-participant ACK tracking** showing who received, who acknowledged, and who was offline/in a dead spot.
   - **Group / Role Channels:** Message specific teams (e.g., Hazmat + Tank crews).
   - **1:1 Direct Messaging:** Private pilot-to-crew-leader coordination.
5. **Drone Look Requests:** Ground crews tap any map location ("Check behind Building C") or request `"Track my crew"`; requests route to the Drone Operator queue without requiring responders to know which drone is assigned.
6. **Trust & Failure Visibility:** Flag unstable viewer connections, detect **frozen video frames** (never let a frozen image appear live), surface **low-battery Return-to-Launch (RTL)** warnings before a drone leaves, and distinguish silent/offline participants from active ones.
7. **Dynamic Membership & Lifecycle:** Bring in latecomers (gas utility, hazmat) via link/QR with instant self-briefing, support seamless shift handovers, clearly show when someone leaves, and immediately cut off all live access when the incident closes.
8. **Post-Incident Audit:** Reconstruct exact timelines to answer compliance/dispute questions (e.g., whether a pull-back order preceded or followed a tank failure) from an uneditable record.

## 5. Functional Requirements

### 5.1 Access & Lifecycle (G1)
- **FR-1.1:** Incident owner can start a new incident with title, type, and initial location.
- **FR-1.2:** Starting an incident generates an unguessable, incident-scoped invite link/code/QR shareable over any channel.
- **FR-1.3:** Invited participants join in seconds by entering display name and role/organization tag—no signup, no password, no install.
- **FR-1.4:** Real-time roster displays all participants and their live status (`joined`, `connected`, `disconnected`, `left`).
- **FR-1.5:** Incident owner can end the incident; ending immediately terminates live sessions and blocks further live access.
- **FR-1.6:** Access tokens strictly isolate a single incident and expose zero other operator data.

### 5.2 Shared Live Picture & Drones (G2)
- **FR-2.1:** Display live incident status (`ACTIVE` / `CLOSED`) and running elapsed duration.
- **FR-2.2:** Display real-time participant positions on the shared map as they move, including stillness/inactivity indicators.
- **FR-2.3:** Display all connected drones on the map with position, heading/camera direction, live video/thermal feed, state, and active warnings.
- **FR-2.4:** Display evolving incident geometry (polygons, perimeters, staging areas, hazards) with clear active vs. superseded state.
- **FR-3.1:** Connect one or more simulated drones via a **Common Simulator Interface**.
- **FR-3.2:** Present a unified drone panel showing state, telemetry, position, live view, warnings, and per-item freshness state.
- **FR-3.3:** **Schema-agnostic telemetry:** Never assume fixed telemetry fields; dynamically render any key-value telemetry fields a simulated drone reports.

### 5.3 Contribution & Communication (G3)
- **FR-4.1:** Any participant can share on-site observations (notes, hazards, compressed photos) visible to everyone.
- **FR-4.2:** Support Broadcast (All + ACK tracking), Group/Role, and 1:1 Direct communication.
- **FR-4.3:** Any participant can drop geo-anchored pins, draw/update zones, or tap the map to submit a Drone Look Request.
- **FR-4.4:** Every shared item, photo, and message remains permanently linked to its spatial coordinates, author, role, and timestamp.

### 5.4 History, Catch-Up & Review (G6)
- **FR-5.1:** Late joiners see an automatic **2-Minute Catch-Up Brief** summarizing active hazards, current zones, drone warnings, and critical broadcasts without interrupting active responders.
- **FR-5.2:** Post-incident reviewers (via a dedicated read-only review link) can inspect start/end times, participant join/leave/disconnect logs, drone telemetry/warning events, zone changes, messages, ACKs, and simulator events via a filterable **Timeline Scrubber** and exportable report.
- **FR-5.3:** Closed incident history is strictly immutable and read-only.

## 6. Non-Functional Requirements

### 6.1 Mandatory 5-State Freshness Model (G4)
Every piece of live data (drone telemetry, drone video feed, participant position, viewer connection) MUST always be in exactly one visible state with consistent thresholds:

| State | Definition | Default Threshold |
|---|---|---|
| **Live** | Updating as expected | Age `< 5s` & connected |
| **Delayed** | Updating, but lagging behind | Age `5s–15s` or high latency |
| **Stale** | No recent update; last known value displayed clearly as old | Age `> 15s` |
| **Disconnected** | Source or viewer lost connection (or video frame frozen `> 10s`) | Heartbeat lost / socket closed / frame unchanged `> 10s` |
| **Unavailable** | Source never existed, was removed, or does not report this field | Missing / unsupported field |

*Invariant:* Old, frozen, or disconnected information must **never** appear live.

### 6.2 Device, Network, Security & Record Integrity (G5, G6)
- **Devices:** Responsive modern browser web app with a dedicated **Mobile Field UI** (map-first, thumb-accessible controls, high-contrast alerts) distinct from the **Desktop Command UI**.
- **Networks:** Automatic reconnection with exponential backoff, offline outbound action queue, and **priority bandwidth shedding** (when bandwidth drops, live video degrades/pauses first; critical alerts, ACKs, zones, and positions are last to go).
- **Security:** Cryptographically random join tokens, incident-scoped JWTs, immediate server-side revocation on close, and strict tenant/incident query isolation.
- **Integrity:** Monotonically ordered, server-timestamped append-only event log; closed records reject all write/mutation requests (`403` / `409`).

## 7. Built-In Evaluation Simulator & Success Measures

To demonstrate all requirements cleanly, the product ships with an integrated **Multi-Drone Incident Simulator & Chaos Panel** (Chemical Storage Warehouse Fire scenario with 2 drones emitting different telemetry schemas, moving/stalling ground crews, and one-click fault injection for network lag, frozen video, low-battery RTL, and crew signal drop).

### Acceptance Criteria
1. Mobile user joins via link and sees the live incident in `< 10s` with zero help or signup.
2. All §4 moments are executable end-to-end without leaving the app.
3. Simulated network loss and frozen video frames accurately transition every UI element through `Live -> Delayed -> Stale -> Disconnected`.
4. A late joiner can understand the current situation solely from the Catch-Up Brief and map.
5. A post-incident reviewer can reconstruct the exact sequence of a disputed order strictly from the read-only record.
