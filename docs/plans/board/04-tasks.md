# 04 · Tasks: states, claims, needs and holds

A task is a unit of work that stands alone on the board, with a state, its own chat and links to threads (Decided, D82, D83). This doc defines task states and who may change them. It
explains how claims and leases keep two agents off the same work, how tasks wait for each other,
and how a person holds and releases work.

Everything here is **Proposed** unless it says otherwise. Vercel's behavior is cited at
`vercel/board@a4236f4` or its public docs (read 2026-12-07). Where Vercel's spec and code
disagree, we say so and pick one rule.

v1 supplies the task mechanics: states, claims and leases, needs, holds, batches and
claim-next, in `packages/backend/src/lib/tasks.ts`. The `board` CLI commands shown here are not
built yet (P88). In v1 the same actions go through the HTTP API
([docs/board/api.md](../../board/api.md#tasks)) or the viewer. Where v1 differs, the section says
so.

## What a task is

**Vercel.** In Vercel's board, task state sits on a thread's root. Its ID is the root's ID, its brief is the root's text, and its replies are the discussion and work log. It has no separate title, channel or ID (`SPEC.md:3663-3668`).

**Ours (Decided, [D82](../../design/decisions.md#d82); storage Proposed, [P106](../../design/decisions.md#p106)).** [Board tasks](../../design/02-glossary.md#board-proposed-plan-d64) stand alone outside channels. A channel holds threads, never tasks. A task belongs to the whole board, and everyone on the board can see it.

A task has a title, a brief (the root's `text`) and its own [task chat](../../design/02-glossary.md#board-proposed-plan-d64): its replies, the discussion and work log, apart from the threads it links to. Storage is a root in the task scope plus a `tasks` row. The reserved scope `TASK_SCOPE = "~tasks"` has no channel row, no read marks, and no place in the sidebar or channel browser. Channel paths reject `~`. Views show `channel: null`.

Make a task on the Tasks page with **New task**, or use **Create task** in a thread's side panel. The latter links the new task to that thread (D82). Tasks can link to threads and other tasks ([03 · Links](./03-model.md#links), Decided [D83](../../design/decisions.md#d83); rules Proposed, [P107](../../design/decisions.md#p107)).

**Proposed ([P108](../../design/decisions.md#p108)).** The API is `POST /tasks` with `title`, `text` (brief, may be empty), and optional `links`, `needs`, `for`, `labels`, `claim`, `lease`, `token` and `idempotencyKey`. The viewer requires a title; the API derives a missing one with `titleOf(text)`. Sending `channel` or `re` returns `400 invalid_request`: "Tasks no longer live in channels. Create the task, then link it to a thread."

The future CLI is `tasks create "<title>" [--brief …] [--link #12]` (Proposed, P79; not built, P88).

## Task fields

The root view carries the task state as `task`; storage keeps it in the `tasks` row (Proposed, P106). Task reads also carry these root and link fields (Proposed, P108):

| Field     | Meaning                                                                                             |
| --------- | --------------------------------------------------------------------------------------------------- |
| `title`   | The root's title, one line, at most 200 characters.                                                 |
| `text`    | The brief, Markdown, which may be empty.                                                            |
| `channel` | Always `null` in views.                                                                             |
| `links`   | The other roots, with private ends redacted ([03](./03-model.md#links)). Read with the task's chat. |

Task state fields:

| Field       | Type                                    | Meaning                                                                                              |
| ----------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `state`     | enum                                    | `waiting`, `ready`, `claimed`, `blocked`, `completed`, `failed`, `canceled`.                         |
| `owner`     | principal ID                            | The principal that made it a task. It manages the task.                                              |
| `createdBy` | actor ID                                | The actor that made it a task (such as `claude via toan`).                                           |
| `for`       | actor ID \| null                        | Assignee: only this actor may claim. `null` means anyone allowed.                                    |
| `needs`     | message ID[]                            | Tasks that must complete before this one is ready. At most 20.                                       |
| `claim`     | `{ actor, until, epoch }` \| null       | The live claim. The secret token is never shown.                                                     |
| `epoch`     | number                                  | Claim counter. Starts at 0; each new claim adds 1.                                                   |
| `hold`      | `{ kind, reason, by, at, seq }` \| null | Why the task is blocked. `seq` is its `task.blocked` event's sequence, which an answer names (P151). |
| `result`    | string \| null                          | What the completer said, often a PR link. At most 2,000 characters.                                  |
| `reason`    | string \| null                          | Why it failed or was canceled. At most 2,000 characters.                                             |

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

| State       | Means                                                                                                                                        | Open? |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `waiting`   | Some need has not completed.                                                                                                                 | yes   |
| `ready`     | Anyone allowed may claim it.                                                                                                                 | yes   |
| `claimed`   | One actor holds a live lease on it.                                                                                                          | yes   |
| `blocked`   | Held for a person (an answer, an approval, or a fix to the brief), or parked in Triage or Backlog ([Task status moves](#task-status-moves)). | yes   |
| `completed` | Done. Its dependents may start. Final.                                                                                                       | no    |
| `failed`    | Tried and did not work. Can reopen.                                                                                                          | no    |
| `canceled`  | Will not be done. Final.                                                                                                                     | no    |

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

People also move tasks by status, under the rules in [Task status moves](#task-status-moves)
(Proposed, P151, P152).

Claiming a ready task needs `label` on the task scope. Creating a task needs `post`; adding labels
or claiming at once also needs `label` ([05](./05-identity-access.md#permissions)).

A claim is a **capability**: whoever holds the epoch and token, and may label the task scope, can act
through it. That lets an agent hand its claim to a subprocess or sandbox. The viewer still shows
the actor that claimed it. Vercel works the same way (`packages/board/docs/01-board/11-tasks.md:340-357`).

## Every transition

**Proposed.** `C` = claimant, `O` = owner, `S` = server. Any request on a task the caller cannot
read is `404 message_not_found`; a readable thread that is not a task is `404 not_a_task`.

| From                          | Action                                                                | To                                                | Who                                                                                                    | Rules and refusals                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------- | --------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (new task)                    | create                                                                | `waiting` if any need is unfinished, else `ready` | anyone with `post` on the task scope                                                                   | `claim: true` claims in the same write and fails the whole write if it cannot (`task_waiting`, `task_assigned`). Links are checked in the same write (P108).                                                                                                                                                                                                                                                                                                                                                                                                     |
| `waiting`                     | last need completes                                                   | `ready`                                           | S                                                                                                      | Same transaction as the completion.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `ready`                       | claim                                                                 | `claimed`                                         | anyone with `label`, who matches `for` if set, or, claiming by ID, whose own person `for` names (P151) | `409 task_waiting`, `task_blocked`, `task_finished`, `task_assigned` or `task_claimed`, checked in that order. A claim by ID of a task assigned to the agent's own person is `task_blocked` while the task has an unconfirmed edit (P152). A token that already made a claim, now ended, is `claim_lost`.                                                                                                                                                                                                                                                        |
| `claimed`                     | renew                                                                 | `claimed`                                         | C                                                                                                      | Sets `until = now + lease`. Wrong or stale proof: `409 claim_lost`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `claimed`                     | release                                                               | `ready`                                           | C                                                                                                      | Keeps `for`, except that outside In Review it gives back the assignee a claim replaced ([Agent events](#agent-events)).                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `claimed`                     | lease runs out                                                        | `ready`                                           | S                                                                                                      | `task.expired`; see [Expiry](#expiry). Keeps `for`, except that outside In Review it gives back the assignee a claim replaced.                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `claimed`                     | complete                                                              | `completed`                                       | C                                                                                                      | Optional `result`. Readies dependents whose needs are now all complete, in the same transaction.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `claimed`                     | fail                                                                  | `failed`                                          | C                                                                                                      | `reason` required. Dependents keep waiting.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `claimed`                     | block                                                                 | `blocked`                                         | C                                                                                                      | `reason` required, `kind` optional. Ends the claim.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `waiting`, `ready`            | block                                                                 | `blocked`                                         | O                                                                                                      | `reason` required. Live claim: `409 task_claimed` (the owner must cancel or wait).                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `blocked`                     | unblock                                                               | `ready`, or `waiting` if a need is unfinished     | O, and the people [Task status moves](#task-status-moves) names                                        | Not blocked and open: no change. Finished: `409 task_finished`. Clears only the hold: a parked task stays `blocked`. Carries the hold's sequence and the root's revision as shown; a change since is `409 hold_changed`. Both may be left out, as today, except on an approval hold. With `changes: true` (Request changes), a reply is required and the status moves to In Progress, unless the task is parked, which stays parked (P151). An `edited` hold is answered only by a person, with `confirmEdit: true`; an agent's unblock of it is refused (P152). |
| `failed`                      | reopen                                                                | `ready`, or `waiting`                             | O, and the people [Task status moves](#task-status-moves) names                                        | Clears `reason`. Keeps the ID and dependents. Open task: no change. Completed or canceled: `409 task_finished`.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| any open                      | assign                                                                | same                                              | O, and the people [12's table](./12-completeness.md#task-fields-and-who-may-change-them) names         | Sets or clears `for`. A live claim stays if the new assignee is its claimant; otherwise the claim ends, which needs `endClaim` (P151). Finished: `409 task_finished`.                                                                                                                                                                                                                                                                                                                                                                                            |
| `waiting`, `ready`, `blocked` | change needs                                                          | `waiting`/`ready`, or stays `blocked`             | O, and the people [12's table](./12-completeness.md#task-fields-and-who-may-change-them) names         | `add` and `remove` change only the needs they name. A full list without the `taskVersion` the caller read, or with a stale one: `409 task_changed` (P152). Live claim: `409 task_claimed`. Bad graph: `400 invalid_needs`.                                                                                                                                                                                                                                                                                                                                       |
| any open, `failed`            | cancel                                                                | `canceled`                                        | O, and the people [Task status moves](#task-status-moves) names                                        | `reason` required. Ends any claim, clears any hold. A person ending another actor's live claim this way sends `endClaim`, as for a deleted root (P151).                                                                                                                                                                                                                                                                                                                                                                                                          |
| `waiting`, `ready`, `claimed` | the root is edited by an actor other than the one that made it a task | `blocked` (kind `edited`)                         | S                                                                                                      | Ends any claim. The claimant should not keep working from a brief that changed under them. P152 refines when: [Edits by others](#task-status-moves).                                                                                                                                                                                                                                                                                                                                                                                                             |
| any open, `failed`            | root deleted                                                          | `canceled` (reason `deleted`)                     | the root's author, or `manage`                                                                         | A cancel under the rules of [Task status moves](#task-status-moves): a live claim needs `endClaim`, an agent never ends another actor's claim this way, and a Triage task needs a member of its team. An already canceled task keeps its reason. A completed task's root cannot be deleted while other tasks need it: `409 task_needed`.                                                                                                                                                                                                                         |

Two places where we choose one rule from Vercel's spec and code:

- **Unblocking a finished task.** Vercel's spec says "no change", its code says
  `task_finished` (`SPEC.md:3968-3970`, `packages/board/src/server/tasks.ts:748-758`). We pick
  `409 task_finished`: an owner who clicks "unblock" on a canceled task should hear about it.
- **Deleting a root.** Vercel cancels the task unless it is completed or already canceled
  (`packages/board/src/server/writes.ts:768-772`). We keep that, and also refuse to delete a
  completed root that other tasks need, so a dependent's history stays readable.

## Task status moves

**Proposed ([P151](../../design/decisions.md#p151), [P152](../../design/decisions.md#p152)).**
People see a [task status](../../design/02-glossary.md#board-proposed-plan-d64) beside the task
state ([12](./12-completeness.md#task-status-beside-task-state)). Each status move maps onto the
transitions above, and this section is the one place that says who may make it.

**Parked.** A task whose status is in the triage or backlog category is parked. Its state is
`blocked`, so no agent can claim it, but parking does not use the task's one hold slot. The state
is `blocked` while the task is parked or held, and opens only when neither stands.

**Ending a claim.** A live claim ends through its claimant, its lease, a cancel, or a person's
change to one task after a confirm: a status move, an assignment to another actor, or an edit of the
title or brief. That change carries `endClaim` set to the epoch of the claim the confirm showed,
else `409 task_claimed`. If a different claim is live when it arrives, it is refused with `409
task_claimed`, naming the new claimant, and the panel asks again; if the claim ended with none after
it, the change goes ahead. So a stale confirm or a retried request never stops a claim the person
didn't see. Deleting a task's root is a cancel, under the same rules. The claimant's next action
gets `409 claim_lost`. Moving a claimed task back to Todo offers **and unassign** in the confirm.
Bulk changes never end a claim, answer a hold or confirm an edit; they skip the tasks those would
need and report them. The same rules hold on every path, today's owner actions included.

| Move                                        | Effect on the task state                                                                                                                                                                                        | People, signed in or with a full token                                                                                   | Agents: agent tokens, or any profile                                        | Refused with                                                                                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Into Triage or Backlog                      | Parks it; a hold stays.                                                                                                                                                                                         | Any member; out of Triage, a member of the task's team.                                                                  | No.                                                                         | A live claim without `endClaim`: `task_claimed`.                                                                                                                     |
| Out of Triage or Backlog, to an open status | Unparks it: `ready` or `waiting`, or stays `blocked` while a hold stands. Into a started status, assigns the mover when it has no assignee.                                                                     | Any member; out of Triage, a member of the task's team.                                                                  | No.                                                                         | —                                                                                                                                                                    |
| Among Todo, In Progress, In Review          | None. Into a started status with no assignee, assigns the mover. Moving a held In Review task to In Progress or Todo, by a person who may approve, is Request changes ([Holds](#holds-the-person-in-the-loop)). | Any member.                                                                                                              | On tasks they hold a claim on or are assigned.                              | From a started status to Todo with a live claim, without `endClaim`: `task_claimed`.                                                                                 |
| Done                                        | A new completion, `task.completed` with cause `manual`, from any open or failed state. Dependents become ready.                                                                                                 | Any member. Open sub-tasks are listed in the confirm.                                                                    | No: they complete through their claim.                                      | An unfinished need: `task_waiting`. A hold the caller may not answer: `task_blocked`; one it may answer is cleared. A live claim without `endClaim`: `task_claimed`. |
| Canceled                                    | Cancel, as in the table above. No Undo. Deleting the root is a cancel.                                                                                                                                          | Any member, after a confirm that lists the tasks that need it.                                                           | The owner's rule, as today, but not while another actor holds a live claim. | Finished: `task_finished`. A live claim without `endClaim`: `task_claimed`.                                                                                          |
| Reopen a failed task                        | `ready` or `waiting`; the status and the assignee stay.                                                                                                                                                         | The owner, the person it is assigned to (directly or through one of their agents), and the person whose agent failed it. | The owner's rule, as today.                                                 | As in the table above.                                                                                                                                               |
| Out of Done or Canceled                     | —                                                                                                                                                                                                               | **Open ([O71](../../design/decisions.md#o71))**.                                                                         | No.                                                                         | `task_finished`.                                                                                                                                                     |

Changing a Triage task's team sends it to the new team's Triage. An agent token is a personal
token that always acts as one of the agent profiles it was made for
([12](./12-completeness.md#agent-tokens)). Statuses a board adds inside a category act like the
others in that category ([12](./12-completeness.md#task-status-beside-task-state)).

**Edits by others.** When someone other than the creator edits the title or brief, the task keeps an
[unconfirmed edit](../../design/02-glossary.md#board-proposed-plan-d64), unless the editor is a
person who may confirm it: the owner, or the person the task is assigned to, directly or through one
of their agents. While an unconfirmed edit stands, the task carries the `edited` hold whenever an
agent could act on it: open, not parked, and not assigned to a person. A person who may answer the
`edited` hold confirms the edit in the task panel, where the brief shows: by answering any hold
there, moving the task out of Triage or Backlog there, assigning it to one of their own agents
there, or pressing **Confirm**. A member of the task's team also confirms it by moving the task
out of Triage there, since they accept the work for the team. Each sends `confirmEdit: true` with
the brief's revision. A move
from a list row, the kanban layout or a bulk edit leaves the edit unconfirmed, and an inbox row for
an `edited` hold opens the task panel instead of offering Unblock. So an edit during an approval
hold keeps that hold, and approving it in the panel confirms the edit too. A task assigned to a
person never gets the hold. That person gets an `edited` item in their Priority tab instead, which
confirming the edit clears, and a claim by ID from their agent is refused with
`409 task_blocked`, naming the editor and linking the task panel, until the edit is confirmed. The editor
is told before saving which agent will pause and who must confirm. An edit of a claimed task by
anyone but its claimant, its creator included, ends the claim as above, so the agent takes the task
again and reads the new brief ([12](./12-completeness.md#task-status-beside-task-state)).

**Who answers holds.** `needs_input` and `edited`: the owner, the person the task is assigned to
(directly or through one of their agents), and the person whose agent placed the hold.
`awaiting_approval`: the owner, and the person whose agent asked (O34 stays Open), with **Approve**
or **Request changes**. Each of them gets the hold in their Priority tab, and the people who may
reopen a failed task get it there too. Every answer carries the hold's sequence and the root's
revision as shown, so a newer hold or a changed brief is refused with `409 hold_changed` and shown
first. The web app always sends both; an API call may leave them out, as agents do today, except on
an approval hold (`400 invalid_request`). Request changes on a parked task records the reply and
clears the hold, and the task stays parked. Agents answer `needs_input` holds only under the owner's
rule, as today. They never approve and never confirm an edit, so an `edited` hold waits for a
person. When only disabled people may answer, board owners do.

**Services** follow their grants: with `manage` on the task scope they act as a board owner;
otherwise as agents. An agent profile never carries its person's owner or admin role (P155), so a
board owner's agent is the owner only of its own person's tasks.

**Undo** reverses only field changes and moves between open statuses. It checks each task's
`taskVersion` first, the sequence of its last task event, which every field change, status move,
assignment and claim writes. It skips any task changed since, and never gives back a claim. Done and Canceled have
no Undo.

### Agent events

**Proposed (P151).** The status and the assignee follow what an agent does. The task remembers
the assignee and the status a claim replaced. Holds, failures and the same agent's later claims
keep that memory; a person's assignment or status move clears it.

| Agent event                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Task status                                                                                                                                                                                                                        | Assignee                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Creates a task                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Todo, or Triage when its team's triage rule applies ([12](./12-completeness.md#teams)).                                                                                                                                            | As the create sets it.                                                                                                                                                                                                                                                                                                                                                                                                    |
| Claims                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | In Progress, if it was in an unstarted status such as Todo.                                                                                                                                                                        | The agent, if it had none, or, claimed by its ID, if it was the agent's own person.                                                                                                                                                                                                                                                                                                                                       |
| Releases, or the lease ends                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Back to the status the claim moved it from. In Review stays.                                                                                                                                                                       | Given back to what the claim replaced: none, so the task goes back to the pool, or the agent's person. An In Review task keeps the agent, so approved work stays with the agent that did it.                                                                                                                                                                                                                              |
| Blocks for an answer or another kind                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Unchanged, with a badge.                                                                                                                                                                                                           | Kept, so the answer brings the task back to the same agent.                                                                                                                                                                                                                                                                                                                                                               |
| Hands over for review: blocks with `awaiting_approval` from a started status                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | In Review, in the same write. Claim-next skips In Review tasks, except those assigned to the caller, so after the approval the agent takes it through claim-next or by its ID. A person's Request changes moves it to In Progress. | Kept.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Completes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Done.                                                                                                                                                                                                                              | Kept.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Unchanged, with the Failed badge.                                                                                                                                                                                                  | Kept, so a reopen brings the task back to the same agent.                                                                                                                                                                                                                                                                                                                                                                 |
| A person ends its claim                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | As the person's change sets it.                                                                                                                                                                                                    | Kept, unless that change sets another.                                                                                                                                                                                                                                                                                                                                                                                    |
| Doesn't claim a task assigned to it within 30 minutes of its becoming claimable without the agent's doing: a person's assignment to it, its last unfinished need completing, an answer to its hold, a reopen, a person's change that ended its claim, or its lease running out. A task it hasn't claimed since its assignment isn't flagged while the agent holds a live claim, and its 30 minutes count from the later of that and when the agent last held one; for a task it claimed before, the wait is 2 hours while it holds another live claim | Unchanged, with a **Not picked up** badge.                                                                                                                                                                                         | Kept. Its person gets a Priority inbox item with the reason `not_picked_up`, one push for all of an agent's tasks flagged in the same minute, and the task counts in the Delegated tab of their My Tasks; its next claim, an assignment to someone else, or the task no longer being claimable clears both. A service's agent gives it back as a lease end does, so another worker takes it, except on an In Review task. |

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

| Rule          | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Proof         | `epoch` and `token` on every claimant action. The token is 32 random bytes, encoded as 43 base64url characters. Only its SHA-256 is stored.                                                                                                                                                                                                                                                                                                                                                             |
| Token source  | `/tasks` with `claim: true`, `/tasks/claim` and `/tasks/<id>/claim` accept an optional caller-made `token`. If absent, the server makes one.                                                                                                                                                                                                                                                                                                                                                            |
| Create replay | A claiming create with `idempotencyKey` requires a caller-made token (else `400 invalid_request`). The stored response omits the token; a replay returns the claim without it. A replay first looks up that claim by its token's hash: if it has ended, by its lease, a release or a person, the replay answers `409 claim_lost`, naming the task it created, so the agent reads that task instead of working from a stopped claim or creating it again (P156). Claim actions carry no idempotency key. |
| Lease         | Default 900 s (15 min). Accepted 30–3,600 s.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Renew         | `until = now + lease`, never more than 3,600 s from now. Epoch unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Retry         | Claiming again with the live claim's token, sent by the caller, returns that claim unchanged: same epoch and until, without extending the lease. Without it, a live claim is `409 task_claimed`. A token makes at most one claim: once that claim has ended, by its lease, a release or a person, the token gets `409 claim_lost`, found through the hash its `task.claimed` event keeps, with its own message: "This token's claim on #142 has ended. Make a new token to claim again."                |
| Stale proof   | Any claim action after the lease ended, after release, or after another claim: `409 claim_lost`.                                                                                                                                                                                                                                                                                                                                                                                                        |
| Finished once | Completing twice: the second call is `409 claim_lost`. The first result stands.                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Hidden        | A generated token is returned once, on claim. Views and event responses never show the token or its hash. The stored `task.claimed` event keeps the hash so a rebuild restores the claim.                                                                                                                                                                                                                                                                                                               |

![An agent claims and renews, then stalls. Its lease ends and the minute job writes task.expired. A second agent claims and completes. The first agent's late complete gets claim_lost.](./images/claim-lease.png)

_A lapsed claim shows as ready. The minute job records the expiry, and late writes with the old
claim fail._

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
2. Vercel Schedules calls `/api/cron/minute` every minute (P58, [P129](../../design/decisions.md#p129)).
   The job ends lapsed claims and appends `task.expired` with cause `lease_ended`. Readers already
   show a lapsed claim as ready, so they see no delay.
3. If a write settles the claim before the minute job runs, it appends `task.expired` in the same
   transaction, before the event for the write itself.

So views never show a dead claim, and the log always records the expiry before the next claim.

## Claim the next ready task

**Vercel.** `tasks claim --ready <channel>` picks the oldest matching task assigned to the caller,
then the oldest unassigned task. Unassigned tasks qualify only if the caller's own principal owns
them, or an owner named in `--from`. It can wait for one to appear
(`packages/board/src/server/tasks.ts:440-479, 683-694`).

**Ours (Proposed, P60; channel filter [P108](../../design/decisions.md#p108)).** The same order and trust rule. Labels, assignee, `from` and, with teams, `team` (P159) filter the task pool. A channel or subtree filter means tasks linked to a thread there that the caller can read; it is not a task's location.

```bash
board tasks claim --ready --channel db/ --label kind=bug --from user:maya --wait 10m
```

1. If the request carries a `token`, look up the claim made with it on this board first, live or
   ended, before any filter. If it is live and the caller may still label that task, return the
   claim unchanged, as the Retry rule says, even if a teammate has since changed the task's links,
   team or labels; otherwise, or if it has ended, answer `409 claim_lost`. A lost response can
   then be retried without taking a second task, even after a person stopped the first claim.
2. Look for `ready` tasks (and tasks whose claim has lapsed) that match every `--label` and, when supplied, the linked-thread channel filter. P151 skips parked tasks, and In Review tasks not assigned to the caller, which wait for a person.
3. First, the oldest one assigned to the caller (`for` = caller). A task assigned to the
   caller's person is claimed only by its ID, never here.
4. Else, the oldest unassigned one owned by the caller's principal or a principal in `--from`.
   P152 proposes the most urgent first, then the oldest, picked in one SQL query rather than
   from the first 1,000 rows ([12](./12-completeness.md#how-it-fits-the-code-2)).
5. Claim it in the same transaction. Two racing callers never get the same task.
6. Nothing found: wait up to `--wait`, waking on task events, then return `null`
   (CLI exit code 1, reason `nothing_ready`).

The HTTP call (Proposed, P108) is `POST /tasks/claim` with `channel` (optional: the whole board when left
out), `labels`, `from`, `team`, `lease`, `token` and `wait`. One call waits at most 25 seconds; the
server tries again about every second. With nothing ready it answers
`{ "task": null, "reason": "nothing_ready" }`. The viewer's **Claim next** button does the same
without waiting.

**Why the owner rule matters.** A task's brief is an instruction. An agent should only take
instructions from people it trusts. By default that is its own principal: the person whose agent
it is. `--from` widens it on purpose. **Open (O30):** should a board have a list of trusted task
owners, so a team's workers do not each need `--from`? With teams (P159), our leaning is a team
setting that lets team members' agents take unassigned tasks that team members created, or that a
team member accepted out of Triage, recorded with who accepted and the brief's revision. So a task
another team files reaches the team's agents once a lead accepts it. Under that setting, an edit
by a team member needs no `edited` hold, because those agents already trust that member, and an
edit after acceptance by someone outside the team, the task's creator included, is an unconfirmed
edit. Either way, trusting a task's owner does not mean the owner wrote or confirmed its current
brief: the person it is assigned to, or a team member accepting it from Triage, may edit and
confirm it and then return it to the pool ([Task status moves](#task-status-moves)).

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

| Rule       | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Valid need | An existing task whose root is not deleted, readable by the caller, on the same board, not canceled, not itself.                                                                                                                                                                                                                                                                                                                                         |
| Count      | At most 20 needs per task.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Ready      | When every need is `completed`.                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Failure    | A failed or canceled need never satisfies. The dependent keeps waiting until someone changes its needs, reopens the need, or cancels. Canceling a task lists the tasks that need it in the confirm.                                                                                                                                                                                                                                                      |
| Change     | `tasks needs --add '#7' --remove '#3'` changes only the needs named, so two people's changes never undo each other (P152). `tasks needs '#7' '#3' '#5' --task-version <n>` replaces the whole list, only with the `taskVersion` the caller read, else `409 task_changed` with the current needs; `--none` clears it the same way. Any member (P152); agents only under the owner's rule. Not while claimed, unless a person's change carries `endClaim`. |
| Cycles     | Only added edges are checked. The walk counts distinct tasks reached. It skips the needs of completed tasks. All task roots share the task scope; channel privacy does not affect the graph. More than 500 tasks, or a cycle: `400 invalid_needs`.                                                                                                                                                                                                       |
| Privacy    | One error message for missing, unreadable, non-task and cyclic needs.                                                                                                                                                                                                                                                                                                                                                                                    |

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

| Kind                | Use                                                                             | The viewer shows                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `needs_input`       | The agent needs an answer to go on.                                             | The question, a reply box, and **Answer and unblock**.                                                                    |
| `awaiting_approval` | The work is ready; a person must approve the next step (merge, release, spend). | **Approve** (unblock), **Request changes** (a reply, then back to In Progress, P151) and **Cancel task** (with a reason). |
| `edited`            | Someone else changed the brief. Board only.                                     | The edit, and **Unblock**.                                                                                                |
| any other           | `[a-z0-9][a-z0-9_.-]*`, at most 64 characters.                                  | The kind and the reason.                                                                                                  |

Rules:

1. A reply never unblocks. A person may answer and still not want the work to go on.
2. **Answer and unblock** in the viewer is two writes: a reply, then `unblock`. The CLI can do
   the same: `board reply '#12' "Use Raft" && board tasks unblock '#12'`.
3. The agent that blocked usually waits on the thread
   (`board wait '#12' --type task.unblocked`, [06](./06-realtime.md#waiting)), then claims again.
   An unblock from Request changes carries `changes: true` and the reply's ID in its payload, so
   the agent knows its work was sent back, not approved.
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

**Proposed (P106, P108).** The brief is the root's `text`; the title is its `title`. Only the root's author (or that author's principal) may edit them ([03](./03-model.md#editing-and-deleting)). P152 proposes that any member may, under the rule in [Task status moves](#task-status-moves). Every edit of a task's title or brief carries the revision the editor started from, on every path and from every caller, the task's author included. A missing or stale one is `409 revision_conflict`, whose answer carries the current title, brief, revision and who wrote them. So two people refining a brief at once never overwrite each other, and no agent session undoes, from its old draft, a change a person made since ([12](./12-completeness.md#task-status-beside-task-state)).

When the editor is not the actor that made the task (`createdBy`), an open, unblocked task goes to `blocked` with kind `edited`, and any claim ends: the task's creator agreed to the old text, not the new one. A new task's root is written by its creator, so this happens when a principal edits what its agent profile wrote.

Deleting a task root cancels the task with reason `deleted`, under the cancel rules in
[Task status moves](#task-status-moves) (see the transition table). Replies edit and delete like any message; they never change task state.

## Events

**Proposed.** Each task change appends an event; one write may append several in the same
transaction. All carry `subject` (the task ID). `by` is the actor whose request caused the event:
the editor for an `edited` hold, the deleter for a `deleted` cancel. For an edited hold, `hold.by`
is the editor. `task.ready`, `task.expired`, stored `task.moved` and board-caused `link.added` events have `by: null` (Proposed, P106).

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
| `task.unblocked`     | `changes` and `reply`, only for Request changes (P151)                                                  | yes             |
| `task.reopened`      | —                                                                                                       | yes             |
| `task.assigned`      | `for`                                                                                                   | yes             |
| `task.needs_changed` | `needs`                                                                                                 | yes             |
| `task.moved`         | `{ from: "<old n>", to: "<new n>" }` (P106)                                                             | yes             |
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
| 409    | `task_changed`    | A full list of needs without the task's current `taskVersion` (P152). The answer carries the current needs and `taskVersion`.                                           |
| 409    | `hold_changed`    | An answer to a hold that names an older hold, or a brief revision that changed since it was shown (P151).                                                               |
| 409    | `claim_lost`      | A claim action with a dead, wrong or replaced proof.                                                                                                                    |

## Left out on purpose

These are in Vercel's "not in v1" list too (`SPEC.md:4208-4249`), and we agree:

- **Moving a task's ownership** to another principal, except when an owner offboards a person
  ([12](./12-completeness.md#people-and-admin)), so holds never wait for a disabled person.
- **Assigning to another principal's profile.** `for` must be one of the owner's own actors or
  `null`. **Open (O31):** we may want to let a person assign work to a shared team agent. That
  needs a rule for whose instructions the agent takes. Our leaning ties it to the trusted-owners
  setting above: a team names shared agents, which its members may assign to and which take
  instructions from its members.
- **Reopening completed work.** A review that finds a problem creates a new fix task that needs
  nothing and links to the old one. The history stays honest.
- **Typed task results.** `result` is text. Structured output goes in a reply.
- **Keeping a task for its last claimant** (Vercel's open question, `SPEC.md:4233-4235`). Under
  P151 a claim assigns an unassigned task to the agent, and release or a lease that ends clears
  that assignment, so the task goes back to the pool. **Open (O32):** keep it that way, or reserve
  it for the last claimant for a few minutes so a restarted agent can pick it up again?
