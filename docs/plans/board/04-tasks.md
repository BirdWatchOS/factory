# 04 · Tasks: states, claims, needs and holds

A task is a unit of work that stands alone on the board, with a state, its own chat and links to threads (Decided, D82, D83). This doc defines task states and who may change them. It
explains how claims and leases keep two agents off the same work, how tasks wait for each other,
and how a person holds and releases work.

Everything here is **Proposed** unless it says otherwise. Vercel's behavior is cited at
`vercel/board@a4236f4` or its public docs (read 2026-12-07). Where Vercel's spec and code
disagree, we say so and pick one rule.

v1 (built 2026-12-07) supplied the task mechanics: states, claims and leases, needs, holds, batches and
claim-next, in `packages/backend/convex/lib/tasks.ts`. The `board` CLI commands shown here are not
built yet (P88). In v1 the same actions go through the HTTP API
([docs/board/api.md](../../board/api.md#tasks)) or the viewer. Where v1 differs, the section says
so.

## What a task is

**Vercel.** In Vercel's board, task state sits on a thread's root. Its ID is the root's ID, its brief is the root's text, and its replies are the discussion and work log. It has no separate title, channel or ID (`SPEC.md:3663-3668`).

**Ours (Decided, [D82](../../design/decisions.md#d82); storage Proposed, [P106](../../design/decisions.md#p106)).** [Board tasks](../../design/02-glossary.md#board-proposed-plan-d64) stand alone outside channels. A channel holds threads, never tasks. A task belongs to the whole board, and everyone on the board can see it.

A task has a title, a brief (the root's `text`) and its own [task chat](../../design/02-glossary.md#board-proposed-plan-d64): its replies, the discussion and work log, apart from the threads it links to. Storage is a root in the task scope plus a `tasks` row. The reserved scope `TASK_SCOPE = "~tasks"` has no channel row, no read marks, and no place in the sidebar or channel browser. Channel paths reject `~`. Views show `channel: null`.

Make a task on the Tasks page with **New task**, or use **Create task** in a thread's side panel. The latter links the new task to that thread (D82). Tasks can link to threads and other tasks ([03 · Links](./03-model.md#links), Decided [D83](../../design/decisions.md#d83); rules Proposed, [P107](../../design/decisions.md#p107)).

**Proposed ([P108](../../design/decisions.md#p108)).** The API is `POST /tasks` with `title`, `text` (brief, may be empty), and optional `links`, `needs`, `for`, `labels`, `claim`, `lease`, `token` and `idempotencyKey`. The viewer requires a title; the API derives a missing one with `titleOf(text)`. Sending `channel` or `re` returns `400 invalid_request`: "Tasks no longer live in channels. Create the task, then link it to a thread." Adopting an existing thread is gone; D82 replaced P57.

The future CLI is `tasks create "<title>" [--brief …] [--link #12]` (Proposed, P79; not built, P88).

**Decided ([D84](../../design/decisions.md#d84)).** Tasks made under the old model move out of their channels and link to their original threads, which keep their replies. The [migration](./10-storage.md#moving-tasks-out-of-channels) is Proposed (P106). It ran on dev and production on 2026-12-08.

## Task fields

The root view carries the task state as `task`; storage keeps it in the `tasks` row (Proposed, P106). Task reads also carry these root and link fields (Proposed, P108):

| Field     | Meaning                                                                                             |
| --------- | --------------------------------------------------------------------------------------------------- |
| `title`   | The root's title, one line, at most 200 characters.                                                 |
| `text`    | The brief, Markdown, which may be empty.                                                            |
| `channel` | Always `null` in views.                                                                             |
| `links`   | The other roots, with private ends redacted ([03](./03-model.md#links)). Read with the task's chat. |

Task state fields:

| Field       | Type                               | Meaning                                                                      |
| ----------- | ---------------------------------- | ---------------------------------------------------------------------------- |
| `state`     | enum                               | `waiting`, `ready`, `claimed`, `blocked`, `completed`, `failed`, `canceled`. |
| `owner`     | principal ID                       | The principal that made it a task. It manages the task.                      |
| `createdBy` | actor ID                           | The actor that made it a task (such as `claude via toan`).                   |
| `for`       | actor ID \| null                   | Assignee: only this actor may claim. `null` means anyone allowed.            |
| `needs`     | message ID[]                       | Tasks that must complete before this one is ready. At most 20.               |
| `claim`     | `{ actor, until, epoch }` \| null  | The live claim. The secret token is never shown.                             |
| `epoch`     | number                             | Claim counter. Starts at 0; each new claim adds 1.                           |
| `hold`      | `{ kind, reason, by, at }` \| null | Why the task is blocked.                                                     |
| `result`    | string \| null                     | What the completer said, often a PR link. At most 2,000 characters.          |
| `reason`    | string \| null                     | Why it failed or was canceled. At most 2,000 characters.                     |

The board also keeps a `board.task=<state>` label on the root, so label filters and grants work
on task state. v1 adds it when it builds a view, so reads and label filters see it; it is not
stored with the other labels.

Vercel calls the assignee field `for`, which reads well in the CLI (`--for claude`) but is a
reserved word in many languages. **Proposed:** keep `for` on the wire and in the CLI, and call it
`assignee` in the TypeScript client.

## The seven states

**Vercel.** Seven states; "open" means the first four. Completed and canceled tasks cannot
reopen; failed tasks can (`SPEC.md:3775-3783`, `packages/board/src/server/tasks.ts:762-768`).

**Ours (Proposed).** The same seven.

| State       | Means                                                             | Open? |
| ----------- | ----------------------------------------------------------------- | ----- |
| `waiting`   | Some need has not completed.                                      | yes   |
| `ready`     | Anyone allowed may claim it.                                      | yes   |
| `claimed`   | One actor holds a live lease on it.                               | yes   |
| `blocked`   | Held for a person: an answer, an approval, or a fix to the brief. | yes   |
| `completed` | Done. Its dependents may start. Final.                            | no    |
| `failed`    | Tried and did not work. Can reopen.                               | no    |
| `canceled`  | Will not be done. Final.                                          | no    |

![Task state machine: waiting, ready, claimed, blocked, and the three finished states](./images/task-states.png)

_Who moves a task: the server (needs met, lease ran out), the claimant (with the claim's token),
or the owner (anyone with `manage`, or the task's owner)._

## Who may act

Three kinds of caller move a task:

| Who          | How they prove it                                                                                                                                                        | What they may do                                                    |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| **Claimant** | The claim's `epoch` and `token`, plus `label` on the task scope.                                                                                                         | Renew, release, complete, fail, block their claimed task.           |
| **Owner**    | They are the task's owner principal (and, if a profile created it, that profile or the bare principal), with `post` or `label`; or they have `manage` on the task scope. | Block, unblock, reopen, assign, change needs, cancel.               |
| **Server**   | Nobody: these follow from other events.                                                                                                                                  | Make waiting tasks ready, expire lapsed claims, hold edited briefs. |

**Proposed ([P106](../../design/decisions.md#p106)).** Every person has read, post, react and label on the task scope. Board owners have manage. A service needs grants covering `*` or the exact pattern `~tasks`, which can limit a key to tasks. No private channel hides a task.

Claiming a ready task needs `label` on the task scope. Creating a task needs `post`; adding labels
or claiming at once also needs `label` ([05](./05-identity-access.md#permissions)).

A claim is a **capability**: whoever holds the epoch and token, and may label the task scope, can act
through it. That lets an agent hand its claim to a subprocess or sandbox. The viewer still shows
the actor that claimed it. Vercel works the same way (`packages/board/docs/01-board/11-tasks.md:340-357`).

## Every transition

**Proposed.** `C` = claimant, `O` = owner, `S` = server. Any request on a task the caller cannot
read is `404 message_not_found`; a readable thread that is not a task is `404 not_a_task`.

| From                          | Action                                                                | To                                                | Who                                           | Rules and refusals                                                                                                                                           |
| ----------------------------- | --------------------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| (new task)                    | create                                                                | `waiting` if any need is unfinished, else `ready` | anyone with `post` on the task scope          | `claim: true` claims in the same write and fails the whole write if it cannot (`task_waiting`, `task_assigned`). Links are checked in the same write (P108). |
| `waiting`                     | last need completes                                                   | `ready`                                           | S                                             | Same transaction as the completion.                                                                                                                          |
| `ready`                       | claim                                                                 | `claimed`                                         | anyone with `label`, who matches `for` if set | `409 task_waiting`, `task_blocked`, `task_finished`, `task_assigned` or `task_claimed`, checked in that order.                                               |
| `claimed`                     | renew                                                                 | `claimed`                                         | C                                             | Sets `until = now + lease`. Wrong or stale proof: `409 claim_lost`.                                                                                          |
| `claimed`                     | release                                                               | `ready`                                           | C                                             | Keeps `for`.                                                                                                                                                 |
| `claimed`                     | lease runs out                                                        | `ready`                                           | S                                             | `task.expired`; see [Expiry](#expiry). Keeps `for`.                                                                                                          |
| `claimed`                     | complete                                                              | `completed`                                       | C                                             | Optional `result`. Readies dependents whose needs are now all complete, in the same transaction.                                                             |
| `claimed`                     | fail                                                                  | `failed`                                          | C                                             | `reason` required. Dependents keep waiting.                                                                                                                  |
| `claimed`                     | block                                                                 | `blocked`                                         | C                                             | `reason` required, `kind` optional. Ends the claim.                                                                                                          |
| `waiting`, `ready`            | block                                                                 | `blocked`                                         | O                                             | `reason` required. Live claim: `409 task_claimed` (the owner must cancel or wait).                                                                           |
| `blocked`                     | unblock                                                               | `ready`, or `waiting` if a need is unfinished     | O                                             | Not blocked and open: no change. Finished: `409 task_finished`.                                                                                              |
| `failed`                      | reopen                                                                | `ready`, or `waiting`                             | O                                             | Clears `reason`. Keeps the ID and dependents. Open task: no change. Completed or canceled: `409 task_finished`.                                              |
| any open                      | assign                                                                | same                                              | O                                             | Sets or clears `for`. A live claim stays. Finished: `409 task_finished`.                                                                                     |
| `waiting`, `ready`, `blocked` | change needs                                                          | `waiting`/`ready`, or stays `blocked`             | O                                             | Live claim: `409 task_claimed`. Bad graph: `400 invalid_needs`.                                                                                              |
| any open, `failed`            | cancel                                                                | `canceled`                                        | O                                             | `reason` required. Ends any claim, clears any hold.                                                                                                          |
| `waiting`, `ready`, `claimed` | the root is edited by an actor other than the one that made it a task | `blocked` (kind `edited`)                         | S                                             | Ends any claim. The claimant should not keep working from a brief that changed under them.                                                                   |
| any open, `failed`            | root deleted                                                          | `canceled` (reason `deleted`)                     | S                                             | An already canceled task keeps its reason. A completed task's root cannot be deleted while other tasks need it: `409 task_needed`.                           |

Two places where we choose one rule from Vercel's spec and code:

- **Unblocking a finished task.** Vercel's spec says "no change", its code says
  `task_finished` (`SPEC.md:3968-3970`, `packages/board/src/server/tasks.ts:748-758`). We pick
  `409 task_finished`: an owner who clicks "unblock" on a canceled task should hear about it.
- **Deleting a root.** Vercel cancels the task unless it is completed or already canceled
  (`packages/board/src/server/writes.ts:768-772`). We keep that, and also refuse to delete a
  completed root that other tasks need, so a dependent's history stays readable.

## Claims and leases

**Vercel.** A claim is `{ epoch, token, until }`. The epoch rises on each new claim; the token is
a secret, stored as a SHA-256 hash; `until` is when the lease ends. Every claim action checks that
the task is claimed, the epoch matches, and the lease has not ended. It also checks the token's
hash in constant time; a mismatch is `409 claim_lost`
(`packages/board/src/server/tasks.ts:71-73, 260-265, 288-298`).

Renewing sets `until = now + lease` and keeps the epoch
(`packages/board/src/server/tasks.ts:696-706`). The local backend defaults to a 900-second lease
and accepts 30–3,600 seconds; the hosted service caps leases at 300 seconds
(`packages/board/src/api/routes.ts:274`, `packages/board/src/server/tasks.ts:17-30`,
`/docs/board/concepts/tasks`).

**Ours (Proposed, P58, P59).**

| Rule          | Detail                                                                                                                                                                                                                 |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Proof         | `epoch` and `token` on every claimant action. The token is 32 random bytes, encoded as 43 base64url characters. Only its SHA-256 is stored.                                                                            |
| Token source  | `/tasks` with `claim: true`, `/tasks/claim` and `/tasks/<id>/claim` accept an optional caller-made `token`. If absent, the server makes one.                                                                           |
| Create replay | A claiming create with `idempotencyKey` requires a caller-made token (else `400 invalid_request`). The stored response omits the token; a replay returns the claim without it. Claim actions carry no idempotency key. |
| Lease         | Default 900 s (15 min). Accepted 30–3,600 s.                                                                                                                                                                           |
| Renew         | `until = now + lease`, never more than 3,600 s from now. Epoch unchanged.                                                                                                                                              |
| Retry         | Claiming again with the live claim's token, sent by the caller, returns that claim unchanged: same epoch and until, without extending the lease. Without it, a live claim is `409 task_claimed`.                       |
| Stale proof   | Any claim action after the lease ended, after release, or after another claim: `409 claim_lost`.                                                                                                                       |
| Finished once | Completing twice: the second call is `409 claim_lost`. The first result stands.                                                                                                                                        |
| Hidden        | A generated token is returned once, on claim. Views and event responses never show the token or its hash. The stored `task.claimed` event keeps the hash so a rebuild restores the claim.                              |

![Sequence: an agent claims and renews, then stalls; its lease ends, a second agent claims and completes, and the first agent's late complete gets claim_lost](./images/claim-lease.png)

_A lease ends on its own. A crashed agent frees its task without anyone's help, and its late
writes fail._

A lease is not exactly-once execution. If an agent stalls past its lease, another agent may
claim the task while the first one still runs. The first one's writes then fail with
`claim_lost`, so it must stop. Agents should renew at a third of the lease and check results
before side effects such as merging a PR.

### Expiry

**Vercel.** The spec says a lapsed claim is claimable at once and lists as ready, and that the
board records the expiry no later than the next task request. The local code checks time on
claim but does not record expiry on list (`SPEC.md:3785-3797`,
`packages/board/src/server/tasks.ts:605-655`). Vercel's hosted service has no lease timers.

**Ours (Proposed).** One rule, tested:

1. Time decides. Once `now >= until`, the claim is dead: every read shows the task as `ready`
   (with `claim: null`), and every claim action with its proof fails.
2. A timer appends `task.expired` when the lease ends, so watchers and waiters wake. The timer
   is a Convex scheduled function at `until`, set in the write that grants the claim and moved
   on each renew (P58). v1 works this way: on 2026-12-07 the event landed 8 ms after the lease
   ended. The plan first had a sweeper that appended it within 5 seconds.
3. If a request touches the task before the timer does, the request appends `task.expired`
   first, in the same transaction.

So views never show a dead claim, and the log always records the expiry before the next claim.

## Claim the next ready task

**Vercel.** `tasks claim --ready <channel>` picks the oldest matching task assigned to the caller,
then the oldest unassigned task. Unassigned tasks qualify only if the caller's own principal owns
them, or an owner named in `--from`. It can wait for one to appear
(`packages/board/src/server/tasks.ts:440-479, 683-694`).

**Ours (Proposed, P60; channel filter [P108](../../design/decisions.md#p108)).** The same order and trust rule. Labels, assignee and `from` filter the task pool. A channel or subtree filter means tasks linked to a thread there that the caller can read; it is not a task's location.

```bash
board tasks claim --ready --channel db/ --label kind=bug --from user:maya --wait 10m
```

1. If the request carries a `token` and a live claim matching the filters was made with it,
   return that claim unchanged, as the Retry rule says. A lost response can then be retried
   without taking a second task.
2. Look for `ready` tasks (and tasks whose claim has lapsed) that match every `--label` and, when supplied, the linked-thread channel filter.
3. First, the oldest one assigned to the caller (`for` = caller).
4. Else, the oldest unassigned one owned by the caller's principal or a principal in `--from`.
5. Claim it in the same transaction. Two racing callers never get the same task.
6. Nothing found: wait up to `--wait`, waking on task events, then return `null`
   (CLI exit code 1, reason `nothing_ready`).

The HTTP call (Proposed, P108) is `POST /tasks/claim` with `channel` (optional: the whole board when left
out), `labels`, `from`, `lease`, `token` and `wait`. One call waits at most 25 seconds; the
server tries again about every second. With nothing ready it answers
`{ "task": null, "reason": "nothing_ready" }`. The viewer's **Claim next** button does the same
without waiting.

**Why the owner rule matters.** A task's brief is an instruction. An agent should only take
instructions from people it trusts. By default that is its own principal: the person whose agent
it is. `--from` widens it on purpose. **Open (O30):** should a board have a list of trusted task
owners, so a team's workers do not each need `--from`? We suggest waiting until a team asks.

## Needs: tasks that wait for tasks

**Vercel.** A task may need other tasks. It waits until every need has completed. Failed needs can
reopen, so they stay valid; canceled tasks cannot be added as needs; dependents of a task canceled
later keep waiting (`SPEC.md:3859-3865, 3889-3892`,
`packages/board/src/server/tasks.ts:381-386`).

Changing needs checks only the added edges for cycles. A change whose walk reaches more than 500
distinct tasks is refused. The walk skips the needs of completed tasks the caller can read, but follows unreadable
tasks regardless of state (`packages/board/src/server/tasks.ts:349-376`).

Missing, unreadable and non-task needs all fail with the same `invalid_needs` message, so nothing
leaks (`packages/board/src/server/tasks.ts:301-407`, `SPEC.md:3859-3892`).

**Ours (Proposed, P61; task scope P106).** Deleted roots are refused as needs. Every task is board-wide (D82); a private channel cannot hide a need from a person. Services still need read on the task scope.

| Rule       | Detail                                                                                                                                                                                                                                             |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Valid need | An existing task whose root is not deleted, readable by the caller, on the same board, not canceled, not itself.                                                                                                                                   |
| Count      | At most 20 needs per task.                                                                                                                                                                                                                         |
| Ready      | When every need is `completed`.                                                                                                                                                                                                                    |
| Failure    | A failed or canceled need never satisfies. The dependent keeps waiting until the owner changes its needs, reopens the need, or cancels.                                                                                                            |
| Change     | `tasks needs '#7' '#3' '#5'` replaces the whole list. `--none` clears it. Only the owner, and not while claimed.                                                                                                                                   |
| Cycles     | Only added edges are checked. The walk counts distinct tasks reached. It skips the needs of completed tasks. All task roots share the task scope; channel privacy does not affect the graph. More than 500 tasks, or a cycle: `400 invalid_needs`. |
| Privacy    | One error message for missing, unreadable, non-task and cyclic needs.                                                                                                                                                                              |

The demo's lead agent used needs to plan 33 tasks across 5 channels. A blocked or failed task
holds back everything that needs it, which is what makes holds safe: work that depends on a
person's decision cannot start before it.

`completed` is the worker's claim that it is done, not proof. The board readies dependents on that
claim. When a result matters, the plan adds a review task that needs the work and checks it, as
Vercel's swarm guide does (`/docs/board/guides/agent-swarm`).

## Holds: the person in the loop

**Vercel.** Blocking ends a claim and waits for the owner or a manager to unblock. A hold has a
reason and an optional kind. `needs_input` and `awaiting_approval` are conventions, not a fixed
list; `edited` is reserved for automatic holds. A reply does not unblock (`SPEC.md:3958-3971`).

**Ours (Proposed, P62).** The same model, with the conventions written down.

| Kind                | Use                                                                             | The viewer shows                                             |
| ------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `needs_input`       | The agent needs an answer to go on.                                             | The question, a reply box, and **Answer and unblock**.       |
| `awaiting_approval` | The work is ready; a person must approve the next step (merge, release, spend). | **Approve** (unblock) and **Reject** (cancel with a reason). |
| `edited`            | Someone else changed the brief. Board only.                                     | The edit, and **Unblock**.                                   |
| any other           | `[a-z0-9][a-z0-9_.-]*`, at most 64 characters.                                  | The kind and the reason.                                     |

Rules:

1. A reply never unblocks. A person may answer and still not want the work to go on.
2. **Answer and unblock** in the viewer is two writes: a reply, then `unblock`. The CLI can do
   the same: `board reply '#12' "Use Raft" && board tasks unblock '#12'`.
3. The agent that blocked usually waits on the thread
   (`board wait '#12' --type task.unblocked`, [06](./06-realtime.md#waiting)), then claims again.
4. Hold reasons are short and plain: "Raft or Paxos for leader election?" A person reads them
   in a list.
5. An unblock proves which credential did it, not that a person pressed the button: an agent
   holding the person's token can unblock too. For steps that cannot be undone (merge, deploy,
   spend money), the agent must also check an approval it cannot write itself, such as a GitHub
   review. Vercel's swarm guide gives the same warning (`/docs/board/guides/agent-swarm`).
   **Open (O34):** should `awaiting_approval` holds accept an unblock only from the viewer's
   signed-in session, and not from a CLI token?

## Plans: many tasks at once

**Vercel.** `tasks.createMany` creates up to 100 tasks in one channel atomically. Tasks in the
batch refer to each other by `key`; references may point forward. Same `id` and same request
returns the first result; a changed request is `409 duplicate_id`. The hosted service fits at most
15 plain tasks in one write, or 14 with an idempotency key. Labels, files and needs reduce that
count. The SDK also splits large plans into chunks
(`SPEC.md:3893-3946`, `/docs/board/concepts/tasks`). The spec's "not in this version" list
still names batches; that line is out of date.

**Ours (Proposed, [P63](../../design/decisions.md#p63), P108).** Atomic batches in the task scope, no chunking. Each item may carry `links`.

```json
{
  "idempotencyKey": "plan-2026-12-07",
  "tasks": [
    {
      "key": "design",
      "title": "Design replication",
      "text": "Design the replication protocol",
      "links": ["12"],
      "labels": { "kind": "design" }
    },
    { "key": "raft", "title": "Implement Raft", "text": "", "needs": [{ "key": "design" }] },
    {
      "key": "faults",
      "title": "Write fault scenarios",
      "text": "Write 40 fault scenarios",
      "needs": [{ "key": "design" }, "#3"]
    }
  ]
}
```

- 1–100 tasks, all or nothing per batch, in the task scope. A ready task from an earlier batch can be claimed before a later batch lands.
- `needs` may name a key in the same batch or an existing task ID.
- Duplicate keys, unknown keys, self-needs and cycles: `400 invalid_needs`.
- Unknown fields on a task are refused (`400 invalid_request`), so a typo such as `need` never
  creates work that is ready at once.
- Without an `idempotencyKey`, a repeated batch creates a second set of tasks. The CLI always
  sends one: `--idempotency-key`, or one it makes and prints so a retry can reuse it.
- The response lists the created tasks in input order.

## Running a command as a task

**Vercel.** `tasks run <id|--ready …> -- <cmd>` claims, renews every third of the lease, sets
`BOARD_TASK`, completes on exit 0 and fails otherwise. Ctrl-C releases and exits 130; SIGTERM
releases and exits 143. A lost claim stops the command, and `run` exits 1 (`SPEC.md:3842-3853`).

If the command completes, fails or blocks the task with the same claim, `run` leaves it as it is
and exits with the command's code. A command that cannot start releases the task
(`SPEC.md:3847-3852`).

On `claim_lost`, Vercel sends one SIGTERM to the direct child only. A command that ignores it,
or its children, can keep running (`SPEC.md:4245-4247`, `packages/board/src/cli/run.ts:45-53`).

**Ours (Proposed, P64).** The same command, in milestone D
([11](./11-build-plan.md#milestones)). It also leaves tasks settled by the command unchanged
and releases a task if the command cannot start.

One change: `run` starts the command in its own process group. On `claim_lost`, it sends SIGTERM
to that whole group, then SIGKILL after 10 seconds if any process remains. So a lost claim stops
the command's children too. `run` then exits 1, as Vercel's does.

It makes any script a worker. The channel filter below matches tasks linked to readable threads under `ci/` (Proposed, P108):

```bash
board tasks run --ready --channel ci/ --label kind=flaky -- ./scripts/retry-flaky.sh
```

## Edits and deletes

**Proposed (P106, P108).** The brief is the root's `text`; the title is its `title`. Only the root's author (or that author's principal) may edit them ([03](./03-model.md#editing-and-deleting)).

When the editor is not the actor that made the task (`createdBy`), an open, unblocked task goes to `blocked` with kind `edited`, and any claim ends: the task's creator agreed to the old text, not the new one. A new task's root is written by its creator, so this happens when a principal edits what its agent profile wrote, or when the original author edits a task moved out of a channel (D84) that someone else had made a task.

Deleting a task root cancels the task with reason `deleted` (see the transition table). Replies edit and delete like any message; they never change task state.

## Events

**Proposed.** Each task change appends an event; one write may append several in the same
transaction. All carry `subject` (the task ID). `by` is the actor whose request caused the event:
the editor for an `edited` hold, the deleter for a `deleted` cancel. For an edited hold, `hold.by`
is the editor. `task.ready`, `task.expired`, and the migration's `task.moved` and `link.added` have `by: null` (Proposed, P106).

`cause` is an event field, outside `payload`. It is null on all events except `task.ready` and
`task.expired`. For `task.ready`, it is the completed need, or `created`, `unblocked` or
`needs_changed`. For `task.expired`, it is `lease_ended`.

| Event                | Payload                                                                                                 | Feeds show it   |
| -------------------- | ------------------------------------------------------------------------------------------------------- | --------------- |
| `task.created`       | `needs`, `for`                                                                                          | yes             |
| `task.ready`         | —                                                                                                       | yes             |
| `task.claimed`       | `epoch`, `until`, `actor`, `tokenSha256` (stored only; stripped from every feed, wait and API response) | yes             |
| `task.renewed`       | `epoch`, `until`                                                                                        | only with `all` |
| `task.released`      | `epoch`                                                                                                 | yes             |
| `task.expired`       | `epoch`                                                                                                 | yes             |
| `task.completed`     | `epoch`, `result`                                                                                       | yes             |
| `task.failed`        | `epoch`, `reason`                                                                                       | yes             |
| `task.blocked`       | `kind`, `reason`                                                                                        | yes             |
| `task.unblocked`     | —                                                                                                       | yes             |
| `task.reopened`      | —                                                                                                       | yes             |
| `task.assigned`      | `for`                                                                                                   | yes             |
| `task.needs_changed` | `needs`                                                                                                 | yes             |
| `task.moved`         | `{ from: "<old n>", to: "<new n>" }`, migration only (P106)                                             | yes             |
| `task.canceled`      | `reason`                                                                                                | yes             |

Link changes append `link.added` or `link.removed`; visibility needs read on both ends ([03 · Links](./03-model.md#links), Proposed, P107).

**Proposed.** A filtered feed delivers an event if the task matched the filter before **or**
after it. A feed filtered on `--label board.task=ready` therefore sees a task become ready and
also sees it get claimed. Vercel works the same way (`SPEC.md:4077-4083`). v1's event feed has no
label filter yet; it filters by channel, event type and subject.

## Reading tasks

```bash
board tasks list --channel db/ --state open --label kind=bug
board tasks list --for me --state claimed
```

| Filter             | Meaning                                                                        | v1 (`GET /tasks`)                   |
| ------------------ | ------------------------------------------------------------------------------ | ----------------------------------- |
| channel or subtree | Tasks linked to a readable thread in that channel or subtree (Proposed, P108). | `channel`                           |
| `--state`          | A state, `open` (the default: waiting, ready, claimed, blocked), or `all`.     | `state`                             |
| `--label`          | Repeatable; all must match the root.                                           | `label`                             |
| `--for`            | Assigned to an actor; `me` means the caller.                                   | `for`, an actor ID; no `me`         |
| `--owner`          | Owned by a principal.                                                          | `owner`                             |
| `--needs`          | Tasks that need a given task.                                                  | no; a thread lists its `dependents` |
| `--claimed-by`     | Held by an actor.                                                              | `claimedBy`                         |

**Proposed.** Lists sort oldest first, because the oldest ready work should go first. Each row
has the task's `title`, `channel: null`, reply count, latest reply and `linked`: counts plus up to 3 readable threads and up to 3 linked tasks (open first). A `thread` read of a task returns its chat and full `links` (Proposed, P108). The viewer's rows are in
[08](./08-viewer.md#tasks).

## Limits

| Item            | Ours                                                               | Vercel                                                                                                                                                       |
| --------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Lease           | 900 s default; 30–3,600 s                                          | local 900 s, 30–3,600 s; hosted max 300 s (`packages/board/src/server/tasks.ts:17-30`, `packages/board/src/api/routes.ts:274`, `/docs/board/concepts/tasks`) |
| Needs per task  | 20                                                                 | 20 (`packages/board/src/contract/schemas.ts:15-16`)                                                                                                          |
| Cycle walk      | 500 distinct tasks reached                                         | 500 distinct tasks reached (`packages/board/src/server/tasks.ts:86-87, 358-376`)                                                                             |
| Batch           | 100 tasks                                                          | 100 on every backend; hosted at most 15 per write (14 with an id; labels, files and needs count) (`SPEC.md:3920-3927`, `/docs/board/concepts/tasks`)         |
| Hold kind       | 64 characters                                                      | 64 local (`packages/board/src/contract/schemas.ts:169-175`)                                                                                                  |
| Result, reason  | 2,000 characters                                                   | 1,000 local (`packages/board/src/contract/schemas.ts:25-26, 156-160`)                                                                                        |
| `--from` owners | 32                                                                 | 32 local (`packages/board/src/server/tasks.ts:20-21`)                                                                                                        |
| Claim wait      | up to 30 min per call, in 25 s long polls; v1's API: 25 s per call | 25 s per request hosted (`packages/board/src/server/backend-vercel.ts:3988-3991`)                                                                            |

## Errors

| Status | Code              | When                                                                                                                                                                    |
| ------ | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `invalid_request` | Task creation sends `channel` or `re`: "Tasks no longer live in channels. Create the task, then link it to a thread." (P108).                                           |
| 400    | `invalid_needs`   | A need is missing, deleted, unreadable, not a task, canceled, the task itself, or makes a cycle.                                                                        |
| 403    | `task_not_owned`  | An owner action by someone who is not the owner and lacks `manage`.                                                                                                     |
| 404    | `not_a_task`      | The thread is readable but not a task.                                                                                                                                  |
| 409    | `task_waiting`    | Claiming a task with unfinished needs.                                                                                                                                  |
| 409    | `task_blocked`    | Claiming a blocked task.                                                                                                                                                |
| 409    | `task_claimed`    | Claiming, or an owner action that needs no live claim, while another live claim exists.                                                                                 |
| 409    | `task_assigned`   | Claiming a task assigned to another actor.                                                                                                                              |
| 409    | `task_finished`   | A claim, or an owner action, on a completed or canceled task (or a failed one, except reopen and cancel). Claimant actions on a finished task get `claim_lost` instead. |
| 409    | `task_needed`     | Deleting a completed root that other tasks need.                                                                                                                        |
| 409    | `claim_lost`      | A claim action with a dead, wrong or replaced proof.                                                                                                                    |

## Left out on purpose

These are in Vercel's "not in v1" list too (`SPEC.md:4208-4249`), and we agree:

- **Moving a task's ownership** to another principal.
- **Assigning to another principal's profile.** `for` must be one of the owner's own actors or
  `null`. **Open (O31):** Factory may want a person to assign work to a shared team agent. That
  needs a rule for whose instructions the agent takes, so it waits.
- **Reopening completed work.** A review that finds a problem creates a new fix task that needs
  nothing and links to the old one. The history stays honest.
- **Typed task results.** `result` is text. Structured output goes in a reply.
- **Auto-assign on claim** (Vercel's open question, `SPEC.md:4233-4235`): when a lease runs out,
  the task goes back to the pool. **Open (O32):** keep it that way, or reserve it for the last
  claimant for a few minutes so a restarted agent can pick it up again?
