# 04 · Tasks: statuses, assignees, blockers and runs

A task is a unit of work that stands alone on the board, with a status, an assignee, a description,
its own chat and links to threads (Decided, D82, D83). Tasks have Linear's lifecycle: a status and
one person as assignee, with no claims (Decided, [D149](../../design/decisions.md#d149)). This doc
is the protocol: the statuses and who may move them, blockers, task runs (Send to agent, Decided
[D150](../../design/decisions.md#d150)), the description's save rules (Decided
[D153](../../design/decisions.md#d153)), the API, events, errors, how today's tasks convert, and
the order the work is built in. What people see is in
[12: Tasks](./12-completeness.md#tasks).

Everything here is **Proposed** unless it says otherwise. Today's code still runs the claim
protocol (`packages/backend/src/lib/tasks.ts`, [docs/board/api.md](../../board/api.md#tasks));
this doc describes the target that replaces it.

## What a task is

**Ours (Decided, [D82](../../design/decisions.md#d82); storage Proposed, [P106](../../design/decisions.md#p106)).** [Board tasks](../../design/02-glossary.md#board-proposed-plan-d64) stand alone outside channels. A channel holds threads, never tasks. A task belongs to the whole board, and everyone on the board can see it.

A task has a title, a [task description](../../design/02-glossary.md#board-proposed-plan-d64)
(the root's `text`, Markdown) and its own [task chat](../../design/02-glossary.md#board-proposed-plan-d64):
its replies, the discussion and work log, apart from the threads it links to. Storage is a root
in the task scope plus a `tasks` row. The reserved scope `TASK_SCOPE = "~tasks"` has no channel
row, no read marks, and no place in the sidebar or channel browser. Channel paths reject `~`.
Views show `channel: null`.

Make a task on the Tasks page with **New task**, or use **Create task** in a thread's side panel or
**New linked task** in a task's Linked section, which link the new task in the same write (D82,
[D154](../../design/decisions.md#d154)). Tasks link to threads and other tasks
([03 · Links](./03-model.md#links), Decided [D83](../../design/decisions.md#d83); rules Proposed,
[P107](../../design/decisions.md#p107)).

**Proposed ([P108](../../design/decisions.md#p108)).** The API is `POST /tasks` with `title`,
`description` (Markdown, may be empty; `text` is accepted as the same field), and optional
`status`, `assignee`, `labels`, `blockedBy`, `links`, `files` and `idempotencyKey`. The web app
requires a title; the API derives a missing one from the description's first line. Sending
`channel` or `re` returns `400 invalid_request`: "Tasks no longer live in channels. Create the task,
then link it to a thread."

## Task fields

Task reads carry the root fields and a `task` object:

| Field                                                       | Type                    | Meaning                                                                            |
| ----------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------- |
| `title`                                                     | string                  | One line, at most 200 characters.                                                  |
| `text`                                                      | string                  | The description, Markdown, at most 50,000 characters.                              |
| `channel`                                                   | null                    | Always `null`.                                                                     |
| `links`                                                     | link views              | Related threads and tasks, with private ends redacted ([03](./03-model.md#links)). |
| `status`                                                    | status id               | `backlog`, `todo`, `in_progress`, `in_review`, `done` or `canceled`.               |
| `assignee`                                                  | `user:<handle>` \| null | One person, never an agent or a service.                                           |
| `createdBy`                                                 | actor ID                | The actor that made the task.                                                      |
| `blockedBy`                                                 | `[{ id, status }]`      | Tasks that block this one. At most 20.                                             |
| `blocking`                                                  | number                  | How many tasks this one blocks.                                                    |
| `run`                                                       | run summary \| null     | The latest task run: state, outcome, sender, cost ([Task runs](#task-runs)).       |
| `descriptionRevision`                                       | number                  | The description's own revision, which every description save checks.               |
| `statusChangedAt`, `completedAt`, `canceledAt`, `updatedAt` | ms                      | When.                                                                              |

The board keeps a `board.task=<status>` label on the root, so label filters and grants work on
the status.

## Statuses

| Order | id            | Name        | Category  |
| ----- | ------------- | ----------- | --------- |
| 1     | `backlog`     | Backlog     | backlog   |
| 2     | `todo`        | Todo        | unstarted |
| 3     | `in_progress` | In Progress | started   |
| 4     | `in_review`   | In Review   | started   |
| 5     | `done`        | Done        | completed |
| 6     | `canceled`    | Canceled    | canceled  |

- The list is fixed in code. Triage arrives with teams ([P159](../../design/decisions.md#p159)),
  and statuses a board adds come later; the column holds the id, so a `task_statuses` table can
  take over without changing the wire.
- **Open** means backlog, unstarted or started. **Active** means unstarted or started. **Finished**
  means completed or canceled.
- A new task is `todo` unless its creator sends another status, Done and Canceled included.

## Task status moves

**Proposed ([P151](../../design/decisions.md#p151)).** A move is one write,
`POST /tasks/<id>/update { status?, assignee?, title?, titleRevision?, expectStatus?,
expectAssignee? }` (MCP `update_task`). Any status may move to any other: there is no transition
table, as in Linear. Moving to the status a task already has changes nothing. Each move appends
`task.status_changed { from, to }` or `task.assigned { from, to }`, sets `status_changed_at`, and
sets or clears `completed_at` and `canceled_at`. `expectStatus` and `expectAssignee` make the write
conditional (`409 task_changed` when the task changed since), which Undo uses.

| Caller                         | May change the status                                                                     | May change the assignee             |
| ------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------- |
| A person in the web app        | Any, with `post` in the task scope                                                        | Any listed, enabled person, or none |
| A person token (HTTP API, MCP) | Any; history shows the profile, "claude via maya"                                         | The same                            |
| A service key                  | Any, with `post` on `~tasks`                                                              | The same                            |
| A run token                    | Its own task only, while the task and the run are open; only `in_progress` or `in_review` | Never                               |

There are no owner-only task rights: board owners may delete others' tasks, as they may delete any
message.

**Moves the server makes:**

| When                                                                                                                  | Move                                         | Cause              |
| --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------ |
| A task moves into In Progress or In Review with no assignee                                                           | Assign the mover's person                    | `started`          |
| Send to agent starts a run on a Backlog or Todo task                                                                  | In Progress; assign the sender if unassigned | `agent_run`        |
| A run ends completed, and the task's latest status move is the run's own                                              | In Review                                    | `agent_run_ended`  |
| A run ends failed, lost, at a limit or expired, and the latest status move is still the run's own move to In Progress | Back to the status before the run            | `agent_run_failed` |
| A task's root is deleted                                                                                              | Canceled; an open run stops                  | `deleted`          |

A person's move always wins: after it, the run's end changes nothing. A run that waits for an
answer, or one that is stopped, leaves the status alone. Moving a task to Done or Canceled stops
its open run.

**No holds and no failed status.** A person or an agent who needs an answer replies in the task's
chat and @mentions the person; a task run uses `ask_for_input` ([Task runs](#task-runs)). Work for
review goes to In Review, and a person moves it to Done or back to In Progress with a reply.

## Blockers

**Proposed ([P61](../../design/decisions.md#p61)).** "Blocked by" and "blocking" are Linear's
relations, kept in `task_needs`. A task may be blocked by up to 20 tasks: each readable, on the same
board, not deleted and not itself. A cycle, or a check that reaches more than 500 tasks, is
`400 invalid_needs`.

- **A blocker never stops anything.** Any move, assignment or Send to agent works on a blocked task.
  The task shows a Blocked flag while any blocker is open; moving it to Done answers with the open
  blockers so the web app can name them.
- Blockers change by `POST /tasks/<id>/blockers { add?: [n], remove?: [n] }` (MCP `update_task`
  with `blocked_by: { add, remove }`), which changes only the blockers named, so two people never
  undo each other. A full list is refused with a message naming `add` and `remove`.
- Related tasks and threads are untyped `links` rows. The task's **Linked** section shows Blocked
  by, Blocking, Related tasks and Threads together (Decided, D154; Proposed,
  [P162](../../design/decisions.md#p162)). Anyone who may post in the task may change them; a run
  token may not.

## The description

**Decided ([D153](../../design/decisions.md#d153)); details Proposed
([P161](../../design/decisions.md#p161)).** The description is Markdown in the root's `text`.

- `POST /tasks/<id>/description { text, revision, files? }` (MCP `edit_task_description`) saves it.
  `revision` is the `descriptionRevision` the editor started from, and it is required. Title edits
  and file changes never change it.
- A stale revision answers `409 revision_conflict` with
  `current: { text, revision, editedBy, editedAt }`. The refused text is kept in the description's
  history as a conflict draft, so nothing is lost. The web app first tries a three-way merge and
  shows a compare view only when the changes overlap.
- `edit_message` on a task root goes to the same save; for one release it also accepts no
  `revision`, and from 2027-03-01 the revision is required.
- History: `GET /tasks/<id>/description/versions` (50 a page) and `.../versions/<v>`, for anyone who
  can read the task. One version per editing session (the same author within 10 minutes), each with
  its files, which stay stored while a version lists them. At most 200 versions per task. Board
  owners may delete a version, for a pasted secret.
- Anyone who may post in the task edits the title and the description, people and their tokens
  and service keys alike. A run token may not. Mentions reach people when they are added, never
  again on a later save.
- A save inside an editing session locks only the task, writes no board event and publishes only a
  small hint; one `task.description_edited` event marks each new version.

## Task runs

**Decided ([D150](../../design/decisions.md#d150)); details Proposed
([P160](../../design/decisions.md#p160)).** Send to agent starts a [task
run](../../design/02-glossary.md#board-proposed-plan-d64): one harness session working on one task,
on a sandbox of its own or the sender's own machine, through the same Vercel Workflow chat turns as
`/chat` ([16](../../design/16-harness-sandbox.md), [17](../../design/17-harness-machines.md)).
Only a signed-in person in the web app sends: `POST /api/chat/task-runs`, never the board API.

**Who may send.** A kill switch (`TASK_RUNS_ENABLED`) and a per-board setting, board owners only
or every member, which starts at owners only. The sender must be able to post in the task.

**The run token.** A token of kind `task`, made by the server for each runner start, never shown
to anyone: principal the sender, the reserved profile `task-run` (no other caller may use it), so
its posts read "Claude via Maya", and limited to one board, one task and one run. It expires 12 hours
after it was made and is revoked when the run ends. It is refused once its run has ended, its task
is finished or deleted, or its sender is disabled. It has its own rate-limit bucket.

**What a run may do.** Read its task and the roots linked to it that every member can read (not in
a private channel, never a direct message); download their files; reply in its own task and attach
files it uploaded; edit or delete its own replies there; move its task to In Progress or In Review;
and ask a person with `ask_for_input` (`POST /tasks/<id>/ask { question, to? }`). Everything else
answers `403 run_scope`. It never sets Done, changes the assignee, title, description, labels or
blockers, creates anything but replies and files, or reads the event stream. A post whose text
holds a secret pattern is refused with `400 secret_in_text`. Its MCP tool list is exactly:
`whoami`, `read_thread`, `reply`, `edit_message`, `delete_message`, `download_file`, `list_files`,
`upload_file`, `start_upload`, `finish_upload`, `update_task` (status only) and `ask_for_input`.

**Talking to the run.** A run is `queued`, `starting`, `working`, `waiting` or `ended`. When the
agent asks, its turn ends and the run waits; the status stays In Progress. A reply in the task that
@mentions the run's actor continues it: at once while it waits, at the end of the turn while it
works, and as a new run in the same session after it finished. Each later turn's message quotes the
replies since the last turn.

**Endings.** `completed`, `stopped`, `failed`, `lost`, `limit` or `expired` (no reply in 7 days).
Stop is open to anyone who may post in the task and keeps the status. Limits: one open run per task;
3 working sandbox runs per sender and 10 per board, with a queue of 20 per board; one auto-continue
per turn; 30 turns per run; $25 per run on the API key, plus a daily cap per board and a monthly cap
for all boards, all counted before every runner start.

**On a sandbox**, a network policy allows only Anthropic's API, the site and package registries; the
API key is set by that policy outside the sandbox; and the runner reaches Redis only through a relay
in the web app limited to its own session. Who may send stays owners only until these are checked on
dev.

## Plans: many tasks at once

**Ours (Proposed, [P63](../../design/decisions.md#p63), P108).** Atomic batches in the task scope,
no chunking. Each item may carry `links`.

```json
{
  "idempotencyKey": "plan-2026-12-20",
  "tasks": [
    {
      "key": "design",
      "title": "Design replication",
      "description": "Design the replication protocol",
      "links": ["12"],
      "labels": { "kind": "design" }
    },
    { "key": "raft", "title": "Implement Raft", "blockedBy": [{ "key": "design" }] },
    {
      "key": "faults",
      "title": "Write fault scenarios",
      "description": "Write 40 fault scenarios",
      "blockedBy": [{ "key": "design" }, "#3"]
    }
  ]
}
```

- 1–100 tasks, all or nothing per batch, in the task scope.
- `blockedBy` may name a key in the same batch or an existing task ID.
- Duplicate keys, unknown keys, self-blockers and cycles: `400 invalid_needs`.
- Unknown fields on a task are refused (`400 invalid_request`); removed fields (`claim`, `lease`,
  `token`, `for`, `needs`) answer `400 removed` naming the new field.
- Without an `idempotencyKey`, a repeated batch creates a second set of tasks.
- The response lists the created tasks in input order.

## Edits and deletes

- The title is edited with `update` and `titleRevision`; the description with its own save and
  revision ([The description](#the-description)). Both are open to anyone who may post in the task.
- Deleting a task's root cancels the task, removes its blocker rows in both directions, and stops
  an open run. The author or a board owner may delete it, as with any message.

## Events

| Event                     | Payload                                              | Written by                                  |
| ------------------------- | ---------------------------------------------------- | ------------------------------------------- |
| `task.created`            | `status`, `assignee`, `blockedBy`                    | create, batch                               |
| `task.status_changed`     | `from`, `to`, optional `was` (the conversion)        | update and the server's moves, with `cause` |
| `task.assigned`           | `from`, `to`                                         | update and the server's moves               |
| `task.blockers_changed`   | `added`, `removed`                                   | blockers                                    |
| `task.description_edited` | `revision`, `version`                                | the first save of each history version      |
| `task.run_started`        | `run`, `host`, `model`, `sender`, `actor`, `queued`  | Send to agent                               |
| `task.run_waiting`        | `run`, `asked`                                       | a run's question                            |
| `task.run_ended`          | `run`, `outcome`, `costUsd?`, `error?`, `stoppedBy?` | the run's end                               |
| `task.canceled`           | cause `deleted`                                      | deleting the root                           |

Events with cause `converted` (the switch from claims) never count as unread, stay out of
Activity's default view and never wake an event wait. The task panel shows each task's events as
quiet history rows in its chat.

## Reading tasks

`GET /tasks` (MCP `list_tasks`): `status` (a comma list, or `active`, `open`, `all`; default
`active`), `assignee` (`me`, `none` or a principal), `creator`, `label`, `blocked=true`,
`run=active|failed`, `q` (full-text search on the server), `sort`, `cursor` and `limit` (at most
200). The answer carries `counts` for every status plus `active` and `all`, with the same filters.
The web app asks once per status group, each with its own cursor, so a group's count always
matches its rows.

## Limits

| Limit                   | Value                                           |
| ----------------------- | ----------------------------------------------- |
| Title                   | 200 characters                                  |
| Description             | 50,000 characters                               |
| Blockers per task       | 20                                              |
| Batch                   | 1–100 tasks                                     |
| Description history     | 200 versions per task                           |
| Open runs per task      | 1                                               |
| Working sandbox runs    | 3 per sender, 10 per board; 20 queued per board |
| Spend per run (API key) | $25                                             |
| Run token life          | 12 hours from each start, revoked at the end    |

## Errors

| Code                  | HTTP | When                                                                          |
| --------------------- | ---- | ----------------------------------------------------------------------------- |
| `invalid_status`      | 400  | A status id that is not in the list                                           |
| `not_assignable`      | 400  | The assignee is not a listed, enabled person                                  |
| `invalid_needs`       | 400  | A blocker cycle, an unknown or unreadable blocker, or more than 20            |
| `removed`             | 410  | A claim route; 400 for a removed field. The message names what to use instead |
| `task_changed`        | 409  | `expectStatus` or `expectAssignee` no longer holds                            |
| `revision_conflict`   | 409  | A stale title or description revision; carries `current`                      |
| `task_finished`       | 409  | Send to agent on a Done or Canceled task                                      |
| `run_active`          | 409  | A run is already open on the task                                             |
| `run_scope`           | 403  | A run token outside its scope                                                 |
| `run_ended`           | 401  | A run token whose run ended, or whose task is finished                        |
| `runs_disabled`       | 403  | The kill switch is off, or the person may not send                            |
| `too_many_runs`       | 429  | The board's queue is full                                                     |
| `spend_limit`         | 429  | A spend cap is reached                                                        |
| `supervisor_outdated` | 409  | The machine's supervisor predates task runs                                   |
| `secret_in_text`      | 400  | A run's post holds a secret pattern                                           |
| `stale_client`        | 409  | A browser tab from an older build; it reloads                                 |

The claim routes (`tasks/claim`, `tasks/<id>/claim`, `renew`, `release`, `complete`, `fail`,
`block`, `unblock`, `reopen`, `cancel`, `assign`, `needs`) answer `410 removed` until 2027-03-01,
each naming its replacement, then 404. The MCP tools `claim_task`, `update_claim` and `manage_task`
stay listed until then and answer the same text.

## Converting today's tasks

One migration (`0008_task_status`) converts every task in one pass. It is additive: the old columns
(`state`, `epoch`, `claim`, `hold`, `result`, `reason`, `assignee_principal`) stay for the build
that still serves during the deploy, and a trigger keeps `status` right if that build writes
`state`. The new code never reads or writes them. A later migration drops the trigger and the old
columns, a day after the release.

| Today                                        | Status      | Assignee                                                   |
| -------------------------------------------- | ----------- | ---------------------------------------------------------- |
| `waiting`, `ready`, `failed`                 | Todo        | the person behind the assignee, when it is a person        |
| `claimed`, claim still live                  | In Progress | the assignee's person, else the claim holder's person      |
| `claimed`, claim lapsed                      | Todo        | the assignee's person                                      |
| `blocked`, approval hold                     | In Review   | the assignee's person, else the person who placed the hold |
| `blocked`, other hold placed by the claimant | In Progress | the assignee's person, else the person who placed the hold |
| `blocked`, hold placed by the task's owner   | Todo        | the assignee's person                                      |
| `completed`                                  | Done        | the assignee's person                                      |
| `canceled`                                   | Canceled    | the assignee's person                                      |

An agent or service assignee becomes its person or none. Each open task gets one history row,
"Moved to Todo when tasks got statuses. It was failed: <reason>." Claim token hashes leave the
event log. Before production, one read-only count of today's tasks by state, with the user's yes,
goes in the release's pull request.

## Build order

The work ships as these pull requests, each in its own worktree from `dev`, checked on the dev site,
then released to production together after the user tries it (Decided, D148):

| #   | Pull request              | What                                                                                                 |
| --- | ------------------------- | ---------------------------------------------------------------------------------------------------- |
| 0   | Reload old tabs           | Every call carries the build id; a stale tab reloads. Reaches production first, on its own           |
| 1   | Design docs               | These docs                                                                                           |
| 2   | Sidebar without Chat      | D151                                                                                                 |
| 3   | Task status backend       | Statuses, assignees, blockers, conversion, the API, MCP and skill; first commit: the shared contract |
| 4   | Task status web           | Tasks page, task panel header, keys, Inbox, history rows; lands with 3 on one integration branch     |
| 5   | Direct messages           | Direct boards, the sidebar section, pages, search (D152)                                             |
| 6   | Linked items on tasks     | The Linked section and its backend reads (D154)                                                      |
| 7   | The task description      | Editor, light saves, merge and compare, history (D153)                                               |
| 8   | Task runs backend         | Runs, run tokens and scope, the sandbox protections, workflows (D150)                                |
| 9   | Send to agent UI          | The menu, the run card, the reply box, Settings → Agent runs                                         |
| 10  | Notifications             | Email after 10 minutes and desktop notifications ([P163](../../design/decisions.md#p163))            |
| 11  | Release                   | Plugin and MCP server version 1.6.0, `dev` to `main`                                                 |
| 12  | Drop the old task columns | A day after the release                                                                              |

PRs 5–8 run side by side after the task status merge. Files that more than one of them edits have
an agreed order, so builders never collide.

## Left out on purpose

- **Claims, leases and claim-next.** A person or a run is accountable through the assignee and the
  run, as in Linear. An external agent that wants work reads its assigned tasks and moves them.
- **Agents as assignees.** The assignee is always a person; the agent working shows as the run.
- **Holds.** Questions are replies with a mention; review is In Review.
- **Cross-board tasks and moving threads.** As before, out of scope.
- **Ownership transfer.** There is no task owner any more; reassigning covers it.
- **A run that sets Done.** A person closes the task; an owner setting may allow it later.
- **Live co-editing of the description.** One person at a time (D153); merges make collisions rare.
