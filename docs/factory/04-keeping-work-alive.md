# 04 · Keeping work alive

How does agent work survive crashes, restarts, replaced sessions and full
context windows, without hiding what was lost? The rules cover one session in
phase 1, and the seats of a team (OpenRig: rig) from
[step 3f](./10-hatchery-plan.md#step-3f).

_OpenRig as read at commit `448a0f3` on 2026-12-06. Hatchery parts are
Proposed unless marked._

## The short version

- Record one restore result (OpenRig: restore status) per activation, proven
  by the harness itself. Never start fresh on your own.
- Give each question its own status field with an honest `unknown`. A missing
  reading is null, never 0.
- Bound automatic recovery. When its budget runs out, raise one entry on the
  attention list (OpenRig: For You).
- Measure the context window from the harness, and act with margin.
- Keep a seat apart from the session that holds it, and refuse stale seat
  commands.

## 1 · How to report a restore honestly

A restore that "worked" can hide a lost conversation. In OpenRig, a crashed
seat with no saved resume token started fresh and looked healthy.

1. Each activation that opens the harness records exactly one restore result.
   It also records the harness, version and model it opened.
2. Proof is the harness's own report. A started sandbox or a ready runner is
   not a resumed conversation.
3. Never choose a fresh start on your own when an earlier harness session
   exists. A failure is not a result: stop with a reason.
4. On an exact resume, send nothing already sent, such as the briefing or the
   team guidelines (OpenRig: culture).
5. Restore from the latest good save. A lost turn or a failed save never
   replaces it.
6. The read-only restore preview (OpenRig: restore-check) calls the same check
   function as the restore, so the two cannot disagree.

**In OpenRig:** per-seat statuses such as `resumed`, `fresh-primed` and
`awaiting-decision` are checked before any launch:
`packages/daemon/src/domain/restore-orchestrator.ts:1713-1744`.

**For Hatchery:** every launch says what it opened, from phase 1 (Proposed,
[P40](../design/decisions.md#p40)). `session.ready` carries a launch id, the
restore result and the effective model. A failed restore stops the activation
with a `stop_reason` and never sends `session.ready`.

![Flowchart: after an activation wins the lease, failed preconditions or an unproven resume stop the activation; otherwise the restore records fresh, resumed, resumed_older_bundle or context_handoff with a reason](./images/restore-results.png)

_How one activation reaches its restore result (Proposed)._

| Restore result                            | Means                                                                                                                                                                        |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fresh`                                   | No saved bundle, so no earlier conversation. Lost files are never `fresh`                                                                                                    |
| `resumed`                                 | The harness reported the requested harness session from the latest `ready` bundle                                                                                            |
| `resumed_older_bundle`                    | The same from an earlier bundle, after a failed hash check                                                                                                                   |
| `context_handoff`, reason `incompatible`  | A new harness session given the old transcript, because the adapter cannot resume that version or format. Decided (design [05](../design/05-harness-adapters.md#the-runner)) |
| `context_handoff`, reason `files_missing` | The same, because saved bundles exist but their harness session files are lost. Open ([O19](../design/decisions.md#o19))                                                     |
| `context_handoff`, reason `context_full`  | The same, because the context window is full and cannot be compacted. Open ([O20](../design/decisions.md#o20))                                                               |

In phase 1 the bundle pointer moves only to a `ready` bundle. One check
function runs first in `provisionSandbox`. In phase 2 that function also
serves the restore preview. A context handoff built from the timeline then
works even when harness session files are lost (Proposed,
[P45](../design/decisions.md#p45)).

## 2 · How to show state without guessing

One status field tends to mix questions: is anything running, can it come
back, is it waiting on a person? Then a quiet agent reads as idle. OpenRig's
rule: "Unknown beats a confident wrong answer" (doc).

1. Give each question its own field, with an explicit `unknown`.
2. Store a missing measurement as null, never 0.
3. Compute labels such as "stuck" when you read. Never store them as states.
4. An empty list of problems does not mean healthy. Say which sources could
   not be read.

**In OpenRig:** seat status (OpenRig: agent state taxonomy) has separate axes
for session presence, activity, resumability and needs-input:
`packages/daemon/src/domain/activity-taxonomy.ts:7-64`.

**For Hatchery:** Proposed (phase 1). Add no values to the session status.
Show five axes beside it in the session header: sandbox, activity, can it come
back, waiting on people and last restore. A health check runs every 2
minutes. When it finds no heartbeat for 45 s, and the sandbox is not known to
have stopped, it appends one `runner.silent` (Proposed,
[P41](../design/decisions.md#p41)). The header then says "no word from the
sandbox since …", not "working".

## 3 · How to recover on its own, within limits

Automatic recovery can make things worse. OpenRig learned that a restart of
the recoverer must not reset the retry count. It also learned that repeated
timeouts never prove that something is down.

1. Record stop intent before you stop. Recovery never starts what a person
   stopped.
2. Act only on proven absence. A timeout means `unknown` until a bounded
   deadline.
3. Keep a durable budget per incident. Count each attempt in the transaction
   that starts it, wait longer each time, and reset only after a stable period.
4. Count a recovery only when the harness reports ready. A fresh start never
   counts.
5. When the budget runs out, raise one entry on the attention list and stop.

**In OpenRig:** auto-restart (OpenRig: `keep_alive`) counts each attempt in
`node_keep_alive_budget` before launch, "so the restart never resets the
budget": `packages/daemon/src/domain/keep-alive-supervisor.ts:12-81`.

**For Hatchery:** automatic recovery gets limits in phase 1 (Proposed,
[P41](../design/decisions.md#p41)). Three activations that never reach
`ready` (waits of 1, 2 and 4 minutes) make a session `failed`. Automatic
re-wakes skip a `failed` session. This stops a restore that crashes every time
from looping. A stop cancels queued turns in its own transaction. Only the
sandbox provider's evidence makes a runner `dead`.

## 4 · How to deal with a full context window

A long piece of work fills the context window. In OpenRig, a `/compact` typed
into a draft merged with other text while state said "sent" (doc).

1. Measure from the harness, and stamp each reading with its harness session
   id. A missing reading stays null.
2. Act with margin, because readings often arrive only at turn ends.
3. Pick the fix from capabilities. If the harness compacts itself, record it.
   If it can be asked, ask between turns. Otherwise, do a context handoff.
4. Give each context compaction (OpenRig: compaction) you request its own id,
   and never re-send an `uncertain` one.
5. Put standing guidance where the harness reloads it. Send a re-briefing
   (OpenRig: refocus) only for what changed.

**In OpenRig:** Pi's compaction carries an attempt id and keeps manual and
automatic runs apart:
`packages/daemon/src/domain/pi-compaction-service.ts:10-35`.

**For Hatchery:** Proposed (phase 1). Add `harnessSessionId` and `sampledAt`
to `usage.updated`. Show "context unknown", not 0%. A `compact` harness input
is Open ([O20](../design/decisions.md#o20)).

From [step 3a](./10-hatchery-plan.md#step-3a), the runner places the agent
template (OpenRig: AgentSpec) at every activation (Proposed,
[P43](../design/decisions.md#p43)). With teams, it places the team guidelines
too. Both go in the harness home or an open option, never in the workspace or
in bundles. Risk test [R11](./10-hatchery-plan.md#r11) checks whether each
harness keeps them after its own compaction.

## 5 · How to change who holds a seat without mixing them up

When a seat's name doubles as its holder's identity, old work leaks into the
new holder. In OpenRig, a successor read its predecessor's context reading
(the "frozen 88%" incident).

1. Keep four identities apart: the seat, the seat's current session (OpenRig:
   occupant), the activation and the harness session.
2. Store who holds the seat in one column, changed under the seat's row lock.
3. Stamp every record that can act, such as claims and holds (OpenRig: park),
   with the narrowest identity that made it.
4. Change hands only at a clean point: the last turn was saved, and the work
   is pushed or in a PR. Release claims by session id, never by seat name.
5. Before the successor works, check that it is `fresh`, with the expected
   harness and model.
6. Each seat command names the session the person saw. Refuse it if stale.

**In OpenRig:** an append-only `occupant_tenures` ledger gives each holder a
`generation_uuid`, because "a `sessions` row is a REGISTRATION, not a tenure":
`packages/daemon/src/db/migrations/060_occupant_tenures.ts:3-31`.

**For Hatchery:** a session lives for one task (OpenRig: slice), from
[step 3b](./10-hatchery-plan.md#step-3b) (Proposed,
[P35](../design/decisions.md#p35)). A task's build and fix work share one
build session; each review gets a new one. A session keeps one branch and a
fixed base commit (Decided, [D46](../design/decisions.md#d46)). So a seat
changeover (OpenRig: seat handover) is the everyday path.

From [step 3f](./10-hatchery-plan.md#step-3f), seat commands take
`expectedSessionId`, and a mismatch returns `409 seat_changed`. The leaning
for changeover is API transactions that react to the successor's
`session.ready`, with no new Workflow run type.

## What we leave behind

- tmux, screen reading and context size from transcript bytes: harnesses run
  headless (Decided, [D36](../design/decisions.md#d36)) and report usage.
- Team restore points (OpenRig: rig snapshot): Postgres is current (Decided,
  [D10](../design/decisions.md#d10)), and every turn that ran is saved.
- The daemon lifecycle and its 30 s auto-restart timer: the server runs on
  Vercel Functions and Workflow (Decided, [D3](../design/decisions.md#d3)).
  The recovery job and webhooks do this work.
- The idle reaper and seat pools: the idle timeout and a free `stopped`
  session cover them.
- Recovery policy fields (OpenRig: `continuity_policy`) that nothing acts on:
  never declare what nothing enforces.
- A supervised changeover (OpenRig: apprentice handover) run from prose: API
  transactions with recorded results replace it.

## Decisions needed

- Should `session.ready` mean "open and able to take harness input", and may
  lost files lead to a context handoff ([O19](../design/decisions.md#o19))?
  Both widen [D24](../design/decisions.md#d24). Leaning: yes to both, always
  shown in the timeline.
- Add a `compact` harness input, and a context handoff for a full window
  ([O20](../design/decisions.md#o20))? Both extend Decided rules. Leaning:
  not needed for [steps 3a to 3c](./10-hatchery-plan.md#the-plan-in-order),
  because a session holds one task.
- May a session start from a commit other than the default-branch tip
  ([O18](../design/decisions.md#o18))? Leaning: keep
  [D46](../design/decisions.md#d46) and change seats at a clean point.
- Who authors input the factory sends, such as a successor's briefing
  ([O16](../design/decisions.md#o16))? Leaning: the member it acts for.
- Which credential runs turns no member sent
  ([O17](../design/decisions.md#o17))? Leaning: API keys only.
- Who holds session roles on sessions the factory creates
  ([O21](../design/decisions.md#o21))? Leaning: copy the task's roles.
- May an agent read another session ([O22](../design/decisions.md#o22))?
  Leaning: tasks, evidence links and summaries only, never transcripts.
