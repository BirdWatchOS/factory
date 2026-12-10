# 01 · Durability

How T3 Code's server keeps work safe, what it does not promise, what it needs from the machine
it runs on, and how we prove a host gives it that. Facts about T3 Code were read in
`_references/t3code` at `cba2f06`; paths are relative to that folder. Recommendations are
labelled.

## How the server keeps work safe

```text
command → per-conversation lock → ONE SQLite transaction:
            receipt + events + projections + outbox rows
        → reply to the client ("intent stored", not "work done")
        → the effect worker claims an outbox row → harness
        → harness events → batched back through the same transaction path
```

**One server per data folder.** At start the server takes an exclusive SQLite transaction on
`userdata/server-owner.sqlite` and holds it for its whole life
(`apps/server/src/serverOwnership.ts:172-208`). The operating system releases it when the
process dies, so a crash never leaves a stale lock. It is a local file lock only: two machines
that share a disk, or a restored copy of a disk, are not protected.

**The commit path.** Commands run one at a time per conversation (T3 Code calls one a thread;
it is not a board thread); different conversations run in parallel. One writer connection commits the command receipt, the events, the projections (the
saved current state, which is the source of truth) and the outbox rows in one transaction
(`apps/server/src/orchestration-v2/EventSink.ts:807-893`). A repeated command ID returns the
first result. Readers and the effect worker hear about a change only after commit.

**SQLite settings** (`apps/server/src/persistence/Sqlite.ts:70-89`): WAL,
`synchronous = NORMAL`, `busy_timeout` 5 s, `checkpoint_fullfsync` on. The code's own comment:
an app crash loses nothing, but an OS crash or power loss can roll back the latest commits. So
"intent stored" survives a process crash, not a machine crash.

**The outbox.** Each conversation has two lanes, one for title generation and one for
everything else. Within a lane a later effect never passes an earlier one, except that a
rewind of the conversation alone can pass a checkpoint capture. Four worker loops claim rows
with one `UPDATE … RETURNING`, try each effect up to 5 times by default (an effect that owns a
starting run can retry longer), and back off up to 30 s (`apps/server/src/orchestration-v2/EffectOutbox.ts`,
`EffectWorker.ts`). Delivery is at least once, so each effect guards itself: a turn start does
nothing unless its run is still starting, and a checkpoint capture does nothing if the
checkpoint exists. After a process dies, effects split in two (`EffectOutbox.ts:150-172`):

| Cancelled after the process dies                                                | Run again after the process dies                                                           |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Turn start, interrupt, steer and restart; approval answers; model and title set | Continue a turn, checkpoint capture, rollback, session detach, clean-ups, title generation |

**Recovery at start.** Recovery runs before the effect worker starts, and commands are accepted
only after it (`apps/server/src/serverRuntimeStartup.ts:425-490`). It:

- cancels runs that were in progress, except one whose checkpoint capture is still pending;
- checks whether each prompt reached the harness. Only a recorded harness turn proves it did
  (`apps/server/src/orchestration-v2/ProviderRuntimeRecoveryService.ts:199-250`). An
  unproven prompt from a person goes back to the queue, held for them; an unattended one is
  sent again, at most 3 times;
- expires pending approvals; questions can still be answered by message;
- cancels or requeues outbox rows by the table above;
- queues one [continuation run](../../design/02-glossary.md#agent-machines-proposed-plan-p110)
  whose prompt tells the agent to check before it repeats anything that changes state. This is
  on by default (`continueThreadsAfterServerUpdate`, `packages/contracts/src/settings.ts:1461`).
  It stops once more than 3 process losses happen in a row, and a clean stop resets that count
  (`apps/server/src/orchestration-v2/RestartContinuation.ts:305-309`,
  `ProviderRuntimeRecoveryService.ts:1015-1035`).

**When a harness dies but the server stays up.** The turn fails, open tool calls close and
approvals expire. The server queues a continuation only when the crash cut off running tool
calls, subagents or background tasks
(`apps/server/src/orchestration-v2/ProviderSessionManager.ts:1399-1469`). A crash during plain
text output is not continued; the person retries.

**Supervision on a systemd host** (`apps/server/src/cloud/bootService.ts:105-145`). The unit
restarts the server 5 s after it exits, at most 5 times in 300 s, and gives it more CPU and
memory priority than the agents. Agents run in systemd scopes with memory caps and an OOM
score of 300, so the kernel kills them before the server. At start the server kills harness
processes left by an earlier run. On a stop, T3 Code's service launcher kills the server 5 s
after its stop signal (`apps/server/src/serviceLauncher.ts:57`). In Docker most of this is
replaced; see [03](./03-gcp-plan.md#the-agent-server-in-docker).

## What it does not promise

- **Effects can run twice.** The continuation prompt exists because of this. Every effect that
  reaches outside the machine (a push, a pull request, a webhook) must be safe to repeat.
- **A prompt can be sent twice.** A crash between the harness accepting a prompt and the server
  saving that fact looks like an unsent prompt.
- **A hung effect blocks its conversation.** A lease-expiry column exists, but nothing reads it.
- **The last commits before a machine crash can be lost** (`synchronous = NORMAL`, above).
- **Stops are cut short.** One session release can wait 30 s
  (`ProviderSessionManager.ts`, `RELEASE_SCOPE_CLOSE_TIMEOUT_MS`), but the launcher kills the
  server after 5 s. A cut-short stop is recovered like a crash.
- **Live command output is not saved.**
- **There are no scheduled backups.** The service launcher copies the database only during its
  own updates.
- **Resuming a harness conversation needs the harness's own files** (`~/.claude/projects/<project>/*.jsonl`,
  `~/.claude.json`, `~/.codex`). Restoring the database alone is not enough.
- **An older build starts on a newer database** with only a warning
  (`apps/server/src/persistence/Migrations.ts:420-433`). Only T3 Code's own update path refuses.

## Host requirements

**Proposed ([P112](../../design/decisions.md#p112)).** Any host for an agent machine must give
the agent server these eight things:

| #   | Requirement                                                                                                      | Why                                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| H1  | A local POSIX filesystem where file locks and shared memory maps work (not NFS, not a Docker Desktop bind mount) | SQLite WAL and the ownership lock depend on them.                                |
| H2  | `fsync` is honoured: data is durable once it returns                                                             | Otherwise "intent stored" is false.                                              |
| H3  | Never two live copies of one machine's disk                                                                      | The ownership lock only works inside one machine.                                |
| H4  | Something restarts the server when it exits and starts it at boot (systemd, or Docker's restart policy)          | Recovery runs only when the server starts.                                       |
| H5  | A planned stop sends a stop signal and waits at least 30 s before a hard kill                                    | A clean stop is cheaper to recover and loses less.                               |
| H6  | The platform never sleeps, pauses or kills the machine during a turn, or does so only when we ask                | An agent turn makes only outbound calls, which idle detectors often miss.        |
| H7  | The disk survives restarts and stop/start, and ideally the failure of the physical host                          | The database, the worktrees and the harness files all live on it.                |
| H8  | Crash-consistent snapshots of the whole disk at one moment                                                       | The database, worktrees and harness files must be restored from the same moment. |

T3 Code itself needs no systemd: H4 can be Docker's restart policy (see
[03](./03-gcp-plan.md#the-agent-server-in-docker)). The code servers built on 2026-12-10
run under systemd instead (Proposed, [P121](../../design/decisions.md#p121),
[infra/code-server](../../../infra/code-server/README.md)); for them it replaces P114.

## Failure drills

**Proposed ([P113](../../design/decisions.md#p113)).** Before we rely on a provider, run these
drills on it with the same image we will ship. Later the same script becomes the regression
suite for every image upgrade.

| #   | Drill                                                                                                                           | Pass when                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Filesystem check: SQLite WAL, a lock held across two processes, `fio --fsync=1` timings, rename plus directory fsync            | All work. Record the median and the slowest fsync.                                                                                        |
| 2   | `kill -9` a harness during a long tool call                                                                                     | The turn settles within 10 s, exactly one continuation runs, nothing is left "running".                                                   |
| 3   | `kill -9` a harness during plain text output                                                                                    | The turn fails cleanly, with no continuation.                                                                                             |
| 4   | `kill -9` the server mid-turn                                                                                                   | It is back within 10 s, process-bound effects are cancelled, one continuation runs, the old harness is gone.                              |
| 5   | A planned stop mid-turn (`docker stop`, then the provider's own VM stop)                                                        | Shutdown logs appear before the kill. Measure the real grace period.                                                                      |
| 6   | A harness that crashes on every start                                                                                           | Continuations stop after 3. The restart policy does not loop.                                                                             |
| 7   | Hard crash mid-write (`echo b > /proc/sysrq-trigger`, or a forced VM stop) while a client records every acknowledged command ID | `PRAGMA integrity_check` is ok. Count acknowledged commands that are missing (expected with NORMAL; zero with FULL).                      |
| 8   | VM stop and start, and suspend and resume, while idle and during a turn                                                         | Database and worktree hashes are unchanged; the turn kept going or was recovered.                                                         |
| 9   | Fill the disk (`fallocate`)                                                                                                     | No corruption, clear errors, and recovery once space is freed.                                                                            |
| 10  | A second server on the same folder; a restored backup on a second machine                                                       | The first is refused with exit code 78. The second is stopped by the machine generation ([03](./03-gcp-plan.md#one-live-copy-of-a-disk)). |
| 11  | Destroy the machine and restore from a snapshot                                                                                 | Data loss is within the snapshot interval; conversations resume, or fall back to portable history with a visible note.                    |
| 12  | 24 hours with several sessions                                                                                                  | WAL size and memory stay bounded; no effect is stuck.                                                                                     |

## What we would change in our own build

T3 Code's server runs as it is, with our patches (Decided,
[D96](../../design/decisions.md#d96)). These further changes remain **Open**, except
machine generation (**Proposed**, P116).

1. **`synchronous = FULL`** ([O52](../../design/decisions.md#o52)). Cloud machines fail at the
   machine level. T3 Code already batches harness events into shared transactions, so FULL
   costs about one fsync per batch. Decide with drill 1's timings and drill 7's losses.
2. **A time limit on every effect**, so a hung one cannot block its conversation.
3. **Matching stop timers:** server stop budget at least 30 s, and the container and VM grace
   longer than that.
4. **Refuse a newer database at start**, not only in the update path.
5. **Check the machine generation at start** before accepting commands
   ([P116](../../design/decisions.md#p116)).
