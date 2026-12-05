# 06 · Orchestration on Vercel Workflow

How durable work is organized: which workflows exist, what each step does,
how the API wakes a session, and which limits shape the design.

Workflow API facts were read from `workflow-sdk.dev/docs` and
`vercel.com/docs/workflows` on 2026-12-05. Code below is a **sketch**, not
checked against an installed SDK version.

## What Workflow gives us, and what it does not

| Need | Workflow gives it? | Notes |
| --- | --- | --- |
| Durable steps with retries | Yes | `"use step"` functions are cached and retried. |
| Waiting for minutes or days at no cost | Yes | `sleep()`, hooks. A suspended run uses no compute. Run length is unlimited. |
| Being woken from outside | Yes | `createHook({ token })` in the workflow, `resumeHook(token, payload)` from a route. |
| Streams to clients | Yes | `getWritable()` in steps, `getRun(id).getReadable({ startIndex })` in routes. |
| Atomic "commit DB row + start workflow" | **No** | We keep a tiny outbox + sweeper. |
| Exactly-once external effects | **No** | Steps can re-run. Every external call needs an idempotency key. |
| A step longer than one Function call | **No** | Max 800 s on Pro (1800 s beta). Long agent work lives in the sandbox, not in a step. |
| Authorization of hook callers | **No** | A hook token routes; it does not authenticate. Our API checks the caller. |

So T3 Code's custom engine (orchestrator, outbox table, effect worker, retry
scheduler, lease handling for effects) is mostly replaced by Workflow. What we
keep from T3 Code is the **domain discipline**: command ids, turn states,
separate completion and settlement, and "retire vs replay" after a crash.

## The workflows

| Workflow | Started by | Lives for | Purpose |
| --- | --- | --- | --- |
| `sessionActivation` | API (first message after sleep), sweeper, sandbox webhook | One sandbox lifetime | Create + restore the sandbox, run turns, settle, stop. |
| `buildGolden` | Manual / CI when `infra/golden/versions.json` changes | Minutes | Build and register a golden snapshot in a region. |
| `buildProjectImage` | Push to default branch, nightly (phase 2) | Minutes | Build a project snapshot. |
| `sweeper` | Cron (every minute) | Seconds | Re-wake sessions with queued turns and no live activation. Expire stale leases. Recover `starting` turns whose activation is gone: back to `queued` if the runner never took the message, else `lost`. Delete orphan `item_live_tail` rows. |
| `bundleCleanup` | Cron (daily) | Minutes | Delete old bundles beyond the retention rule; delete archived sessions' data. |

### Why one run per activation?

We compared three shapes:

| Shape | Good | Bad |
| --- | --- | --- |
| One run per session, forever | One place to look. | Runs for weeks; hits the 25,000 events-per-run limit; code upgrades must replay old runs. |
| One run per turn | Small, simple runs. | The sandbox outlives the run, so nobody owns it between turns. Warm reuse needs extra coordination. |
| **One run per activation** | A run owns exactly one sandbox, start to stop. Bounded. New deploys take effect at the next activation. | A wake-up must decide "resume the live run or start a new one". |

**Proposed: one run per activation.**

![State diagram of one sandbox activation: Cold, Starting, Restoring, Ready, Running, Settling, Stopping, Lost](images/activation-states.png)
*Figure: one run drives one activation, from Starting to Stopping. The session
itself persists between runs.*

## `sessionActivation`, step by step

```ts
// apps/server/workflows/session-activation.ts — sketch
import { createHook, sleep } from "workflow";

export async function sessionActivation(sessionId: string) {
  "use workflow";

  const lease = await acquireLease(sessionId);            // step
  if (!lease) return { skipped: "another activation owns the session" };

  // Wake-ups: new message, interrupt, sandbox stopped. The token includes the
  // generation, so a new run never collides with an old run that is still stopping.
  using wake = createHook<WakeSignal>({ token: `ses:${sessionId}:wake:${lease.generation}` });
  await wake.getConflict();                               // registers the hook now
  let nextWake = wake.then(() => "wake" as const);        // create once, race the same promise

  const box = await provisionSandbox(sessionId, lease);   // step: create from golden + restore bundle
  try {
    for (;;) {
      const turn = await claimNextTurn(sessionId, lease); // step: adopt a fast-path turn, or queued → starting, or null
      if (turn) {
        await prepareTurn(box, turn);                     // step: extend sandbox timeout, mark inbox ready
        const outcome = await waitForTurnEnd(turn, box);  // hook + stored state + watchdog (below)
        await settleTurn(turn, outcome);                  // step
        continue;
      }
      const woke = await Promise.race([
        nextWake,
        sleep(idleTtl(sessionId)).then(() => "idle" as const),
      ]);
      if (woke === "wake") nextWake = wake.then(() => "wake" as const); // a new promise only after the old one resolved
      if (woke === "idle" && (await beginStop(sessionId, lease)) === "stop") break; // step, under the session lock
    }
  } finally {
    await stopSandbox(box, lease);                        // step: check last bundle, stop, record usage
    const queued = await releaseLease(sessionId, lease);  // step: also reports turns queued meanwhile
    if (queued) await startNextActivation(sessionId);     // step: hand off (see Races)
  }
}
```

### Steps

| Step | Does | Idempotency |
| --- | --- | --- |
| `acquireLease` | `UPDATE sessions SET lease_generation = lease_generation + 1, lease_run_id = $run … WHERE id = $id AND (lease_run_id IS NULL OR lease_expires_at < now())`. | The run id is the owner. A retry by the same run is a no-op. |
| `provisionSandbox` | `Sandbox.create` from the newest golden snapshot in the region, with timeout, network policy and env. Runs `runner restore`. Waits for `session.ready`. | Sandbox name is deterministic: `ses-<id>-g<generation>`. A retry uses `Sandbox.getOrCreate` and skips finished restore phases. |
| `claimNextTurn` | Under the session lock. First, **adopts** a turn the API already started for this generation ([fast path](#waking-a-session)) that this run has not settled, whatever its status now: `starting`, `running`, `waiting_for_input`, or already ended. Otherwise moves the oldest `queued` turn → `starting`, with an `attempt` row. | Conditional update on status; adoption is keyed by turn id. |
| `prepareTurn` | `sandbox.extendTimeout(turnBudget)`. Marks the inbox message deliverable for this generation, if the API has not already, and rings the inbox [doorbell](./15-realtime-transport.md#redis-doorbells). | Safe to repeat. |
| `settleTurn` | Creates hook `turn:<id>:settled` and awaits `getConflict()` so it is registered, then reads the stored settlement before it waits (the API may have settled the turn already). The API resumes the hook when it stores the bundle, points the session at it and writes `turn.settled` (one transaction). If no bundle arrives in time, reads the stored settlement once more, then marks it `failed`. | Keyed by turn id. |
| `beginStop` | Under the session lock. If any turn is `queued`, `starting`, `running` or `waiting_for_input`, returns `busy` and the loop goes on. Otherwise moves the activation `ready` → `stopping` and returns `stop`. From then on the API's fast path is off, so new messages stay `queued`. | Conditional update on activation status. |
| `stopSandbox` | Confirms the last settled bundle is the newest; then `sandbox.stop()`; stores CPU and network usage. | `stop()` is safe to call again. |
| `releaseLease` | Clears `lease_run_id` if it still matches. In the same transaction, reports whether any turn is `queued`. | Conditional. |
| `startNextActivation` | Starts a new `sessionActivation` for turns that arrived while this one was stopping. | A second start loses `acquireLease` and returns. |

Steps that append events (such as `activation.ready`) or make an inbox row
deliverable use the same `packages/db` helper as the API, so they ring the
[doorbell](./15-realtime-transport.md#redis-doorbells) too.

### Waiting for a turn to end

The runner, not the workflow, watches the harness. The workflow only waits:

```ts
async function waitForTurnEnd(turn: Turn, box: Box) {
  using done = createHook<TurnEnd>({ token: `turn:${turn.id}:end` });
  await done.getConflict();                            // registered before we read the stored state
  const ended = done.then((r) => r);                   // create once, race the same promise every pass
  for (;;) {
    const stored = await readTurnEnd(turn);            // step: Postgres is the truth, the hook only wakes us
    if (stored) return stored;
    const r = await Promise.race([ended, sleep("2m").then(() => null)]);
    if (r) return r;                                   // runner reported turn.ended (via API)
    const health = await checkRunnerHealth(box, turn); // step: last heartbeat, sandbox.status
    if (health === "dead") return { outcome: "lost" } as const;
  }
}
```

- The API resumes `turn:<id>:end` when it stores the runner's `turn.ended`
  event.
- **Hooks only wake the workflow.** A hook is registered only when the
  workflow suspends, so each wait first awaits `getConflict()` (which
  registers it), then reads the stored turn state, and reads it again after
  every wake-up or check. On the fast path a short turn can end before the
  hook exists; the stored state catches that.
- **Each hook's promise is created once** and raced on every pass. Workflow's
  docs warn that a fresh `.then()` per race can lose an event that arrives
  between two races (workflow-sdk.dev hooks guide, read 2026-12-05).
- The sandbox **lifecycle webhook** `sandbox.session.stopped` resumes the same
  hook with `lost`, so we do not wait for the next 2-minute check.
- Each 2-minute check costs a few workflow events. A one-hour turn costs about
  150 events. Fine under the 25,000 limit.

### Lost turns

If a turn is `lost` (sandbox died mid-turn):

1. Mark the attempt and the turn `lost`.
2. Finish this activation (`stopSandbox` is a no-op on a dead box).
3. The user sees "The sandbox stopped during this turn. Changes after the last
   saved turn were lost." with a **Retry** button.
4. Retry queues a new turn that continues from the last bundle. Like T3 Code's
   restart continuation, its prompt says: "Your previous turn was cut off.
   Check what was already done before repeating actions."

We **do not** auto-retry a lost turn in phase 1: the agent may have pushed a
branch or called an API. A person decides. (T3 Code retires process-bound
effects rather than replaying them, for the same reason.)

## Waking a session

```mermaid
sequenceDiagram
  participant A as API route
  participant P as Postgres
  participant W as Workflow
  A->>P: BEGIN, insert message + turn(queued) + outbox(wake), COMMIT
  A->>W: resumeHook("ses:<id>:wake:<generation>")
  alt hook exists (activation is live)
    W-->>A: ok
  else HookNotFoundError
    A->>W: start(sessionActivation, [sessionId])
  end
  A->>P: delete outbox(wake)
  Note over A,P: if anything above fails, the sweeper<br/>retries outbox rows every minute
```

**Fast path for a warm, idle sandbox (Proposed, P25).** The message
transaction locks the session row (`SELECT … FOR UPDATE`). `claimNextTurn`,
`beginStop` and the runner's event batches take the same lock, each for one
short transaction. The API takes the fast path only if **all** of these hold:

- the session's activation is `ready`, its generation is the current lease
  generation, and the lease has not expired;
- no turn is `queued`, `starting`, `running` or `waiting_for_input`;
- the last turn's settlement is `settled`, or a member chose to continue
  without it;
- the sandbox has at least 5 minutes before its timeout
  (`session_activations.sandbox_deadline`), so it cannot expire before the
  workflow extends it.

Then, in the same transaction, the turn goes straight to `starting` (with its
attempt row) and the inbox row is deliverable at once. After the commit the
API rings the inbox doorbell, and the runner's waiting long-poll returns the
message at once, usually before the workflow wakes. The API
still resumes the wake hook. The workflow then **adopts** the turn in
`claimNextTurn`, whatever its status by then, extends the sandbox timeout, and
waits for the turn to end and settle. This keeps the workflow off the path a
message takes (about 0.1–0.4 s instead of 0.5–2.5 s; estimates, measured in
spike S9). In every other case the message takes the normal path above.

A steer sent when no turn is running becomes a normal message.

Races, and why they are safe:

- **Two starts at once:** both runs call `acquireLease`; one wins, the other
  returns at once. The winner drains all queued turns.
- **A message lands while the activation is stopping:** `beginStop` and the
  message transaction take the same session lock. Either the message commits
  first (`beginStop` sees the turn and returns `busy`), or `beginStop` commits
  first (the activation is `stopping`, so the message stays `queued`). While
  the run stops, its wake hook still exists, so the API's `resumeHook`
  succeeds but changes nothing. That is why `releaseLease` checks for queued
  turns and the run starts the next activation itself. After the run ends,
  `resumeHook` fails and the API starts one. A start that loses
  `acquireLease` returns at once; the sweeper is the last safety net. The new
  run's wake hook carries the new generation, so it cannot collide with the
  old run's hook while that run is still stopping.
- **The runner beats the workflow:** on the fast path the turn may already be
  `running`, or even ended, when the workflow wakes. `claimNextTurn` adopts it
  in any status, and `waitForTurnEnd` reads the stored state before it waits.
- **The sandbox dies while a turn is `starting`:** the sweeper puts the turn
  back to `queued` if the runner never took the message, else marks it
  `lost`.
- **The wake hook fires twice:** the loop just checks for turns again.

## What the workflow never does

- **Stream tokens.** Runner events go runner → API → Postgres → SSE.
- **Handle approvals.** Requests and answers go through events and the inbox.
  The workflow does not need to know.
- **Hold secrets.** Step arguments and results are stored in the Workflow
  event log. Secrets are looked up inside a step and used at once.

## Limits that shape the design

From `vercel.com/docs/workflows/pricing` and `vercel.com/docs/functions/limitations`
(2026-12-05):

| Limit | Value | Consequence |
| --- | --- | --- |
| Step duration | One Function invocation: 300 s default, 800 s max on Pro (1800 s beta) | Long work runs in the sandbox. `provisionSandbox` must finish in 800 s, so a slow install runs detached and is polled. |
| Run duration / sleep | Unlimited | Idle timers and long turns are fine. |
| Events per run | 25,000 (Node runtime) | One run per activation; no per-token events in the workflow. |
| Steps per run | 10,000 | Same. |
| Payload per step input/output | 50 MB | Pass ids, not data. |
| Hook token | 255 bytes | `ses:<id>:wake:<generation>` is short. |
| Replay per orchestration attempt | 240 s | Keep workflow code light; replay slows past about 2,000 events. |

Sandbox limits are in [sandbox lifecycle](./04-sandbox-lifecycle.md).

## Observability

- Workflow runs: `npx workflow web` locally; the Vercel dashboard in
  production. Tag runs with `sessionId` and `generation`.
- Our own `session_activations` table records sandbox name, region, golden
  image, start, stop, stop reason, CPU and network usage per activation.
- Runner logs: the runner writes its own log to `/vercel/sandbox/runner/log`
  and ships the tail with each heartbeat batch.

## Alternatives considered

- **Vercel's `durable-harness`** (beta; Claude Code and Codex experimental).
  It drives the CLI from a Function with the Agent SDK, keeps a durable log in
  the Workflow "World", and uses a Drive at `/workspace` for files. It is the
  closest existing product to Hatchery. Reasons we do not build on it in phase
  1: Claude Code and Codex support is experimental and pinned to specific
  versions; the CLI stops when the driving Function goes away; it assumes model
  calls through AI Gateway; and its session state is its own log, not the
  harness's native files that we want to own. **Open:** re-check it before
  building, and borrow from it freely (queue handover, `restart` stream event,
  session ownership checks).
- **T3 Code's own engine** (outbox + effect worker on SQLite). Replaced by
  Workflow, except for the one wake outbox above.
- **A long-lived worker service** (a VM or container polling a queue). Breaks
  the "serverless control plane" decision.
