# 06 · Orchestration on Vercel Workflow

How durable work is organized: which workflows exist, what each step does,
how the API wakes a session, and which limits shape the design.

**Decided:** the server uses Vercel Workflow (D3). An activation is one
workflow run's hold on the lease (D23). Details below are **Proposed** unless
marked Decided or Open.

This doc describes sandbox-hosted harnesses, the only kind today (D37). The
Hatchery harness will be function-hosted (D39): it saves its progress and
spreads a long turn across Workflow steps, under the same event, harness input and
capability contract (D38). Its open parts are in O15.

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
| Atomic "commit DB row + start workflow" | **No** | We keep a tiny outbox + recovery job. |
| Exactly-once external effects | **No** | Steps can re-run. Every external call needs an idempotency key. |
| A step longer than one Function call | **No** | Max 800 s on Pro (1800 s beta). Long agent work lives in the sandbox, not in a step. |
| Authorization of hook callers | **No** | A hook token routes; it does not authenticate. Our API checks the caller. |

So T3 Code's custom engine (orchestrator, outbox table, effect worker, retry
scheduler, lease handling for effects) is mostly replaced by Workflow. What we
keep from T3 Code is the **domain discipline**: command ids, turn states,
separate [ended and saved milestones](./07-data-model.md#turns-and-the-timeline) (Decided, D25), and "retire vs replay"
after a crash.

## The workflows

| Workflow | Started by | Lives for | Purpose |
| --- | --- | --- | --- |
| `sessionActivation` | API (first message of a `new` session, or the first after it stopped), recovery job, sandbox webhook | One hold on the lease; at most one sandbox (Decided, D23) | Check the credential; create and restore the sandbox, run turns, wait for saving, stop and release the lease. |
| `buildHarnessSnapshot` | Manual / CI when `infra/harness-snapshot/versions.json` changes | Minutes | Build and register a harness snapshot in a region. |
| `buildProjectSnapshot` | Push to default branch, nightly (phase 2) | Minutes | Build a project snapshot. |
| `sessionRecovery` | Cron (every minute) | Seconds | Re-wake sessions with queued turns and no live activation. Close activations whose lease expired as `lost` and clear the lease. Recover `starting` turns only after the old lease ended or expired: back to `queued` if their message is not `consumed`, otherwise `lost` (Decided, D33). Delete orphan `command_output_tails` rows. |
| `bundleCleanup` | Cron (daily) | Minutes | Delete old bundles beyond the retention rule; delete archived sessions' data; delete expired [command receipts](./08-api-and-streaming.md#commands) (Proposed, P28). |

### Why one run per activation?

We compared three shapes:

| Shape | Good | Bad |
| --- | --- | --- |
| One run per session, forever | One place to look. | Runs for weeks; hits the 25,000 events-per-run limit; code upgrades must replay old runs. |
| One run per turn | Small, simple runs. | The sandbox outlives the run, so nobody owns it between turns. Ready sandbox reuse needs extra coordination. |
| **One run per activation** | A run that wins the lease owns at most one sandbox, start to stop. A losing run writes nothing. Bounded. New deploys take effect at the next activation. | A wake-up must decide "resume the live run or start a new one". |

**Decided (D23): one activation = one workflow run's hold on the lease = at
most one sandbox.** The run may stop before it creates a sandbox, for example
when the credential is `invalid`. A run that loses the lease is not an
activation. It starts when the run wins the lease and ends when the lease
is released or expires. The `try/finally` starts as soon as the lease is won.

![State diagram: No sandbox, Starting, Restoring, Ready, Running, Saving, Stopping, Lost; an activation starts at lease acquisition and may stop without a sandbox](images/activation-states.png)
*Figure: one run drives one activation, from winning the lease to releasing
it; it can stop before a sandbox exists (Decided, D23). The session persists
between runs.*

## `sessionActivation`, step by step

```ts
// apps/server/workflows/session-activation.ts — sketch
import { createHook, sleep } from "workflow";

export async function sessionActivation(sessionId: string) {
  "use workflow";

  const lease = await acquireLease(sessionId);            // step
  if (!lease) return { skipped: "another activation owns the session" };

  try {
    // The generation keeps this hook separate from an older run still stopping.
    using wake = createHook<WakeSignal>({ token: `ses:${sessionId}:wake:${lease.generation}` });
    await wake.getConflict();                            // registers the hook now
    let nextWake = wake.then(() => "wake" as const);     // create once, race the same promise

    const box = await provisionSandbox(sessionId, lease); // step: credential check, create, restore, open harness
    if (!box) return;                                    // invalid credential; no sandbox
    for (;;) {
      const turn = await claimNextTurn(sessionId, lease); // step: adopt a direct-start turn, or queued → starting, or null
      if (turn) {
        await prepareTurn(box, turn);                     // step: extend sandbox timeout, mark harness input deliverable
        const outcome = await waitForTurnEnd(turn, box);  // hook + stored state + runner health check (below)
        await waitForTurnSaved(turn, outcome);            // hook + stored save state (below)
        if (outcome.outcome === "lost") break;            // a lost turn ends this activation
        continue;
      }
      const woke = await Promise.race([
        nextWake,
        sleep(idleTtl(sessionId)).then(() => "idle" as const),
      ]);
      if (woke === "wake") nextWake = wake.then(() => "wake" as const); // a new promise only after the old one resolved
      if (woke === "idle" && (await beginStop(sessionId, lease)) === "stop") break; // step, under the session-row lock
    }
  } finally {
    await stopSandbox(sessionId, lease);                  // step: find recorded sandbox; no-op if none; check bundle, stop, record usage
    const queued = await releaseLease(sessionId, lease);  // step: also reports turns queued meanwhile
    if (queued) await startNextActivation(sessionId);     // step: hand off (see Races)
  }
}
```

### Steps and waits

| Step or wait | Does | Idempotency |
| --- | --- | --- |
| `acquireLease` | Claims the lease only if it is free or expired: `UPDATE sessions SET lease_generation = lease_generation + 1, lease_run_id = $run … WHERE id = $id AND (lease_run_id IS NULL OR lease_expires_at < now())`. In the same transaction, inserts `session_activations`, pins `sessions.credential_id` on that row and appends `activation.started`. Sets a short `lease_expires_at` until a sandbox exists. An expired lease's old activation is closed as `lost`. A losing run writes nothing (Decided, D23). | The run id identifies the lease holder. A retry by the same run returns its existing lease. |
| `provisionSandbox` | Checks the pinned credential (`invalid` → stop with no sandbox, `stop_reason = invalid`, session `failed`; see [13](./13-provider-credentials.md)). Before creating its sandbox, stops any sandbox still recorded on an earlier activation, including one just closed as `lost`. Creates from the newest harness snapshot in the region, with timeout, network policy and env. Runs `runner restore` and waits for `session.ready` under the [harness lifetime rules](./05-harness-adapters.md#the-runner) (Decided, D24). Sets `lease_expires_at` to the sandbox deadline plus grace. | Sandbox name is deterministic: `ses-<id>-g<generation>`. A retry uses `Sandbox.getOrCreate` and skips finished restore phases. |
| `claimNextTurn` | Under the session-row lock. First, **adopts** a turn the API already started for this generation ([direct start](#waking-a-session)) that this run has not yet handled, whatever its status now: `starting`, `running`, `waiting_for_input`, or already ended. Otherwise moves the oldest `queued` turn → `starting`, with its `initial` attempt row. A re-queued, never-sent turn keeps its attempt; the claim points it at this activation (Decided, D22). | Conditional update on status; adoption is keyed by turn id. |
| `prepareTurn` | `sandbox.extendTimeout(turnBudget)`; moves `lease_expires_at` to the new deadline plus grace. Marks the harness input message deliverable for this generation, if the API has not already, and publishes a harness input [change signal](./15-realtime-transport.md#redis-change-signals). | Safe to repeat. |
| `waitForTurnSaved` | Workflow wait. Mirrors `waitForTurnEnd`: creates hook `turn:<id>:saved`, registers it with `getConflict()`, then reads the stored save state before waiting and after every wake or timeout. The [turn state machines](./07-data-model.md#turns-and-the-timeline) define saving and when to skip the wait (Decided, D25). If no bundle arrives in time, reads the save state once more before conditionally marking it `failed`. The [next-turn gate](./07-data-model.md#turns-and-the-timeline) permits continuing without saving (Proposed, P11). | Uses one hook promise per wait, raced repeatedly. State writes are keyed by turn id. |
| `readTurnEnd` | Reads the stored turn outcome before waiting and after every wake or health check. | Read-only; safe to repeat. |
| `checkRunnerHealth` | Checks the last heartbeat and `sandbox.status` while waiting for a turn to end. | Read-only; safe to repeat. |
| `recordLostTurn` | If the turn has no outcome, records loss under the [turn state machines](./07-data-model.md#turns-and-the-timeline) (Decided, D25). | Conditional under the session-row lock; cannot overwrite an existing outcome. |
| `beginStop` | Under the session-row lock. If any turn is `queued`, `starting`, `running` or `waiting_for_input`, returns `busy` and the loop goes on. Otherwise moves the activation `ready` → `stopping` and returns `stop`. From then on the API's direct start is off, so new messages stay `queued`. | Conditional update on activation status. |
| `stopSandbox` | Looks up the activation's recorded sandbox, so cleanup also runs after provisioning fails. Confirms the latest saved bundle; then `sandbox.stop()`; stores CPU and network usage. A no-op if the activation has no sandbox. | `stop()` is safe to call again. |
| `releaseLease` | Clears `lease_run_id` if it still matches and closes the activation row (`stopped`, `stopped_at`, `stop_reason`) and appends `activation.stopped` in the same transaction (Decided, D23). Reports whether any turn is `queued`. If the run cannot release it, `sessionRecovery` closes the expired activation as `lost`. | Conditional. |
| `startNextActivation` | Starts a new `sessionActivation` for turns that arrived while this one was stopping. | A second start loses `acquireLease` and returns. |

Steps that append events (such as `activation.ready`) or make a harness input row
deliverable use the same `packages/db` helper as the API, so they publish a
[change signal](./15-realtime-transport.md#redis-change-signals) too
(Decided, D20). The control plane reaches the harness only through the runner
(Proposed, P5).

**Decided (D24):** restore opens the harness for the activation under the
[harness lifetime rules](./05-harness-adapters.md#the-runner).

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
    await Promise.race([ended, sleep("2m")]);           // wake only; always read Postgres again
    const afterWake = await readTurnEnd(turn);
    if (afterWake) return afterWake;
    const health = await checkRunnerHealth(box, turn); // step: last heartbeat, sandbox.status
    if (health === "dead") return await recordLostTurn(turn); // step: store lost + system turn.ended, unless already ended
  }
}
```

- The API resumes `turn:<id>:end` when it stores `turn.ended`, under the
  [turn milestones](./07-data-model.md#turns-and-the-timeline) (Decided, D25).
- **Hooks only wake the workflow.** A hook is registered only when the
  workflow suspends, so each wait first awaits `getConflict()` (which
  registers it), then reads the stored turn state, and reads it again after
  every wake-up or check. With direct start, a short turn can end before the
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

1. Record the lost outcome under the
   [turn state machines](./07-data-model.md#turns-and-the-timeline) (Decided, D25).
   In the same transaction, mark the turn's `pending` requests `expired` and
   append `request.expired` for each (Decided, D45).
2. Finish this activation (`stopSandbox` is a no-op on a dead box).
3. The user sees "The sandbox stopped during this turn. Changes after the last
   saved turn were lost." with a **Retry** button.
4. **Decided (D22):** `POST /api/turns/:id/retry` inserts a new input message
   and queued turn, with `retry_of` pointing to the lost or failed turn. The
   author is the session editor or session owner who pressed Retry. The old
   turn is unchanged. Like T3 Code's restart continuation, the new prompt repeats the original
   message and adds: "Your previous turn was cut off. Check what was already
   done before repeating actions." The command returns the new turn id and
   is idempotent by `clientId` (Proposed, P28;
   [commands](./08-api-and-streaming.md#commands)). The retry starts a new
   activation from the latest saved bundle (Proposed, P7).

We **do not** auto-retry a lost turn in phase 1: the agent may have pushed a
branch or called an API. A person decides. (T3 Code retires process-bound
effects rather than replaying them, for the same reason.) **Proposed (P7).**

**Decided (D22):** only a [steer restart](./05-harness-adapters.md#the-runner)
adds an attempt to the same turn.

## Waking a session

```mermaid
sequenceDiagram
  participant A as API route
  participant P as Postgres
  participant W as Workflow
  A->>P: BEGIN, insert command receipt + message + turn(queued) + events + outbox(wake), COMMIT
  A->>W: resumeHook("ses:<id>:wake:<generation>")
  alt hook exists (activation is live)
    W-->>A: ok
  else HookNotFoundError
    A->>W: start(sessionActivation, [sessionId])
  end
  A->>P: delete outbox(wake)
  Note over A,P: if anything above fails, the recovery job<br/>retries outbox rows every minute
```

**Direct start for a ready sandbox (Proposed, P25).** The message
transaction locks the session row (`SELECT … FOR UPDATE`). `claimNextTurn`,
`beginStop` and the runner's event batches take the same lock, each for one
short transaction. The API uses direct start only if **all** of these hold:

- the session's activation is `ready`, its generation is the current lease
  generation, and the lease has not expired;
- no turn is `queued`, `starting`, `running` or `waiting_for_input`;
- the [next-turn save gate](./07-data-model.md#turns-and-the-timeline)
  permits starting (Proposed, P11);
- the sandbox has at least 5 minutes before its timeout
  (`session_activations.sandbox_deadline`), so it cannot expire before the
  workflow extends it.

Then, in the same transaction, the turn goes straight to `starting` (with its
`initial` attempt row) and the harness input row is deliverable at once. The command
receipt is committed in that transaction too (Proposed, P28;
[commands](./08-api-and-streaming.md#commands)). After the
commit the API publishes a harness input change signal, and the runner's waiting
long-poll returns the message at once, usually before the workflow wakes. The API
still resumes the wake hook. The workflow then **adopts** the turn in
`claimNextTurn`, whatever its status by then, extends the sandbox timeout, and
waits for the [turn milestones](./07-data-model.md#turns-and-the-timeline) (Decided, D25; Proposed, P11). This keeps the workflow off the path a
message takes (about 0.1–0.4 s instead of 0.5–2.5 s; estimates, to be measured in
risk test R9). In every other case the message takes the normal path above.

A steer sent when no turn is running becomes a normal message.

Races, and why they are safe:

- **Two starts at once:** both runs call `acquireLease`; one wins, the other
  returns at once. The winner drains all queued turns.
- **A message lands while the activation is stopping:** `beginStop` and the
  message transaction take the same session-row lock. Either the message commits
  first (`beginStop` sees the turn and returns `busy`), or `beginStop` commits
  first (the activation is `stopping`, so the message stays `queued`). While
  the run stops, `resumeHook` may succeed before the hook is disposed but
  changes nothing. After disposal the API starts another run, which loses
  the still-held lease. That is why `releaseLease` checks for queued turns
  and the run starts the next activation itself. After the run ends,
  `resumeHook` fails and the API starts one. A start that loses
  `acquireLease` returns at once; the recovery job is the last safety net. The new
  run's wake hook carries the new generation, so it cannot collide with the
  old run's hook while that run is still stopping.
- **The runner beats the workflow:** with direct start the turn may already be
  `running`, or even ended, when the workflow wakes. `claimNextTurn` adopts it
  in any status, and `waitForTurnEnd` reads the stored state before it waits.
- **Decided (D33): the sandbox dies while a turn is `starting`.** Only once
  the old activation's lease has ended or expired does the recovery job put
  the turn back to `queued` if its message is not `consumed`. Otherwise it
  marks the turn `lost`. A re-queued turn keeps its `initial` attempt, which
  the next claim points at the new activation; the runner follows the
  [consumed-ack rule](./05-harness-adapters.md#the-runner).
- **The wake hook fires twice:** the loop just checks for turns again.

**Proposed (P11):** the next turn normally waits for saving under the
[turn state machines](./07-data-model.md#turns-and-the-timeline).

**Decided (D33):** interrupts follow the [API route](./08-api-and-streaming.md#commands)
and [runner handling](./05-harness-adapters.md#the-runner).

## What the workflow never does

- **Stream tokens.** Runner events go runner → API → Postgres → SSE.
- **Handle approvals.** Requests and answers go through events and harness input.
  The workflow only expires pending requests when it records a lost turn (D45).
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
- Our own `session_activations` table records sandbox name, region, harness
  snapshot, start, stop, stop reason, CPU and network usage per activation.
  Sandbox name, region and snapshot are empty if it stopped before creating
  a sandbox (Decided, D23).
- Runner logs: the runner writes its own log to `/vercel/sandbox/runner/log`
  and ships the tail with each heartbeat batch.

## Alternatives considered

- **Vercel's `durable-harness`** (beta; Claude Code and Codex experimental; npm
  `0.0.x`). Claude Code and Codex run in a Vercel Sandbox, and a Function drives
  them through the Claude Agent SDK or `codex app-server`. Durability comes
  from a Workflow SDK World plus Vercel Queues, and each session is one
  workflow run. In our terms the harness is sandbox-hosted, but its harness
  adapter runs in a Function instead of in a runner. It is the closest
  existing product to Hatchery. Reasons we do not build on it in phase 1:
  Claude Code and Codex support is experimental and pinned to specific
  versions; it assumes model calls through AI Gateway; and its conversation
  history is its own log, not the harness session files that we want to own.
  **Open (O7):** re-check it before building, and borrow from it freely (queue
  handover, `restart` stream event, session ownership checks).
- **T3 Code's own engine** (outbox + effect worker on SQLite). Replaced by
  Workflow, except for the one wake outbox above.
- **A long-lived worker service** (a VM or container polling a queue). Breaks
  the "serverless control plane" decision.
