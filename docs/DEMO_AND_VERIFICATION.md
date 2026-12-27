# Demo and verification

About 6 minutes. Window **A** is the owner, window **B** is a responder. Start with `docker compose up --build`.

## 1. Outsider join (1 min)

1. In A, open http://localhost:8080 and select **Start demo incident**.
2. Open the invite link in a private window B, with the viewport at about 390 px (DevTools device mode).
3. Enter a name and role.

**Expect:** B shows **Live** with no account. A shows the join and `2 active`.

For a real phone on the same network, replace `localhost` in the link with the computer's IP. The phone can join, watch and ACK. It cannot create events over plain HTTP ([why](ARCHITECTURE.md#known-gaps)).

## 2. Live sync (1 min)

1. In A, open **Demo Controls**, select **Spawn single hazard**.
2. Select **Full Chaos Drill**.

**Expect:** B's feed fills in the same order, with matching `seq` numbers. The drill also disconnects A for 5 s; A then replays what it missed.

**Cannot be shown:** drone telemetry and map sync are not built.

## 3. Field collaboration (1 min)

1. In B, press **ACK** on a broadcast.
2. In A, open **Audit Timeline**, filter **Broadcasts**.

**Expect:** a `BROADCAST_ACKED` entry with B's name. Pressing ACK again adds nothing.

**Cannot be shown:** ground photo, note form, polygon or no-go zone.

## 4. Network loss (1.5 min)

1. In B, open **Demo Controls**, select **Simulate disconnect (5s)**.
2. In A, spawn a hazard.

**Expect in B:** `Reconnecting (attempt N)...`, then `Syncing missed events...`, `Synced (+N events)`, `Live`. The hazard appears once.

3. In B, select **Drop Next 2 Frames**, then spawn 3 hazards in A.

**Expect:** B ends with no missing `seq`.

**Cannot be shown:** `Live`, `Delayed`, `Stale`, `Disconnected` on data items. Verify the engine instead:

```bash
pnpm install && pnpm --filter @lir/shared test
```

## 5. Close and review (1.5 min)

1. In A, select **End incident** (no confirmation step).

**Expect in B:** closed banner, `Offline`. A reload shows the start screen.

2. In A, open **Audit Timeline**, filter, then **Export Audit JSON**.

**Expect:** the record stays readable for the owner. Ledger integrity shows a contiguous `seq` range.

3. In A's browser console, confirm writes are refused:

```js
await fetch('/api/broadcasts', { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ body: 'x', requiresAck: false }) }).then((r) => r.status); // 403
```

## Automated checks

| Command | Covers |
|---|---|
| `pnpm check` | Lint, types, unit tests, build |
| `pnpm --filter @lir/api test` with `DATABASE_URL` and `REDIS_URL` | Sequence, isolation, idempotency, concurrency, lockout |
| `pnpm test:e2e` with the stack running | Two-client delivery under 500 ms, disconnect replay, close |

See also the [traceability matrix](REQUIREMENTS_TRACEABILITY.md).

## Injected product bugs

Demo Controls injects network and load faults. `INJECT_BUGS` injects server-side product defects. The suite in `apps/api/oracle` uses only HTTP and Socket.IO and is not told which bug is on.

| Bug id | Defect | Invariant that fails |
|---|---|---|
| `duplicate-join` | Join ignores `Idempotency-Key` | A double-submitted join adds one participant |
| `double-ack` | Repeated ACK writes a second ledger row | A repeated ACK is recorded once |
| `stale-write` | `expectedVersion` is ignored on look requests | A write based on a stale version is rejected |
| `replay-skips-event` | Replay drops the first missed event | Replay returns every later event |
| `close-keeps-sockets` | Close leaves responder sockets open | Close drops live responder sockets |
| `cross-incident-ack` | ACK lookup ignores the incident | No cross-incident actions |

With `DATABASE_URL` (migrated) and `REDIS_URL` set:

```bash
pnpm bughunt                                # clean passes, each bug is caught
pnpm --filter @lir/api run bughunt --blind  # one secret bug or none, revealed after
```

Limits: all six are server bugs, and the invariants were written alongside them. This shows the suite detects these defect classes, not unknown ones. Client-side bugs are not injected.
