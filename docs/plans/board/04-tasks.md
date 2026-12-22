# 04 · Tasks: statuses, assignees, blockers and runs

A task is a unit of work that stands alone on the board, with a status, an assignee, a description,
its own chat and links to threads (Decided, D82, D83). Tasks have Linear's lifecycle: a status and
one person as assignee, with no claims (Decided, [D149](../../design/decisions.md#d149)). This doc
is the protocol: the statuses and who may move them, priority (Decided
[D157](../../design/decisions.md#d157)), blockers, task runs (Send to agent, Decided
[D150](../../design/decisions.md#d150), [D155](../../design/decisions.md#d155),
[D156](../../design/decisions.md#d156)), changing many tasks at once (Decided
[D158](../../design/decisions.md#d158)), the description's save rules (Decided
[D153](../../design/decisions.md#d153)), the API, events, errors, how today's tasks convert, and
the order the work is built in. What people see is in
[12: Tasks](./12-completeness.md#tasks).

Everything here is **Proposed** unless it says otherwise. The code has the statuses, priority,
assignees, blockers and the conversion (`packages/backend/src/lib/tasks.ts`,
[docs/board/api.md](../../board/api.md#tasks)); task runs, the description's save and history,
the Linked section and changing many tasks at once are still to build.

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

The New task dialog keeps its draft when it closes without creating, as in Linear: Escape, a
click outside or the close button keep the title and description, and the next New task (C)
with the same links shows them again. A title the dialog opened with (New linked task fills in
the thread's title) is not a draft on its own. Once the title or description differs from what
the dialog opened with, its **Discard** button takes the place of **Cancel** and throws the
draft away. However it closes, focus goes back to what opened it: the **New task** button, a
group's **+**, or the list row you were on. Opened from a menu or the quick switcher, which
close as the dialog opens, it goes back to the menu's button (the Linked section's **+**) or to
what had focus before the quick switcher. Opened from an upload notice that has closed since,
focus goes where Base UI (the dialog library) puts it.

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
| `priority`                                                  | priority id             | `none`, `urgent`, `high`, `medium` or `low` ([Priority](#priority)).               |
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

## Priority

**Decided ([D157](../../design/decisions.md#d157)); details Proposed
([P152](../../design/decisions.md#p152)).** Linear's priority, built with the task statuses.

| Stored (`tasks.priority`) | id       | Name        | Icon                                |
| ------------------------- | -------- | ----------- | ----------------------------------- |
| 0                         | `none`   | No priority | three short dashes                  |
| 1                         | `urgent` | Urgent      | a filled square with an exclamation |
| 2                         | `high`   | High        | three bars, all filled              |
| 3                         | `medium` | Medium      | three bars, two filled              |
| 4                         | `low`    | Low         | three bars, one filled              |

- The stored numbers are Linear's; the wire uses the ids. A new task has No priority unless its
  creator sends one.
- Menus list No priority, Urgent, High, Medium, Low, with keys `0`–`4`. Sorting and grouping by
  priority put Urgent first and No priority last, as Linear's lists do.
- Anyone who may move the status sets the priority, with `update` (`priority`, and
  `expectPriority` for Undo); a run token may not. Each change appends
  `task.priority_changed { from, to }`, shown as a history row.
- A label named `priority` stays a label; nothing converts it.

## Task status moves

**Proposed ([P151](../../design/decisions.md#p151)).** A move is one write,
`POST /tasks/<id>/update { status?, assignee?, priority?, title?, titleRevision?, expectStatus?,
expectAssignee?, expectPriority? }` (MCP `update_task`). Any status may move to any other: there is no transition
table, as in Linear. Moving to the status a task already has changes nothing. Each move appends
`task.status_changed { from, to }`, `task.assigned { from, to }` or `task.priority_changed
{ from, to }`, sets `status_changed_at`, and sets or clears `completed_at` and `canceled_at`.
`expectStatus`, `expectAssignee` and `expectPriority` make the write conditional
(`409 task_changed` when the task changed since), which Undo uses.

| Caller                         | May change the status                                                                     | May change the assignee             |
| ------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------- |
| A person in the web app        | Any, with `post` in the task scope                                                        | Any listed, enabled person, or none |
| A person token (HTTP API, MCP) | Any; history shows the profile, "claude via maya"                                         | The same                            |
| A service key                  | Any, with `post` on `~tasks`                                                              | The same                            |
| A run token                    | Its own task only, while the task and the run are open; only `in_progress` or `in_review` | Never; never the priority either    |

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

- `POST /tasks/<id>/description { text, revision, attachments? }` (MCP `edit_task_description`) saves it.
  `revision` is the `descriptionRevision` the editor started from, and it is required. Title edits
  and file changes never change it.
- A stale revision answers `409 revision_conflict` with
  `current: { text, revision, editedBy, editedAt }`. The refused text is kept in the description's
  history as a conflict draft, so nothing is lost. The web app first tries a three-way merge and
  shows a compare view only when the changes overlap.
- `edit_message` on a task root goes to the same save; for one release it also accepts no
  `revision`, and from 2027-03-01 the revision is required.
- History: `GET /tasks/<id>/description/versions` (50 a page) and `.../versions/<v>`, for anyone who
  can read the task. One version per editing session (the same author and session within 10 minutes, with no refused save of that session since; each opening of the editor is a new session), each with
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
on one of the sender's own machines, through the same Vercel Workflow chat turns as `/chat`
([16](../../design/16-harness-sandbox.md), [17](../../design/17-harness-machines.md)). Only a
signed-in person in the web app sends: `POST /api/chat/task-runs`, never the board API.

**Who may send (Decided, [D155](../../design/decisions.md#d155)).** Every board member who may post
in the task and has at least one machine of their own (Settings → Machines). The rest is Proposed
([P160](../../design/decisions.md#p160)): a member without one sees Send to agent disabled, with "Set up a machine in Settings → Machines to send tasks to an
agent."; the route answers `403 no_machine`. Token callers never send. A kill switch
(`TASK_RUNS_ENABLED`) turns the feature on.

**Where it runs (Proposed, [P160](../../design/decisions.md#p160), the default behind O80).** The
menu offers the sender's own machines, with their Claude subscription. One
switch, `TASK_RUN_SANDBOX`, adds a sandbox of its own and the API key auth method, both on the
company's API key. Whether the sandbox stays is Open
([O80](../../design/decisions.md#o80)); it is built only if the user keeps it.

**The run token.** A token of kind `task`, made by the server for each runner start, never shown
to anyone: principal the sender, the reserved profile `task-run` (no other caller may use it), so
its posts read "Claude via Maya", and limited to one board, one task and one run. It expires 12 hours
after it was made and is revoked when its chat turn ends. It is made only for the run's current
chat turn, and refused once its run has ended, its task is finished or deleted, or its sender is
disabled. It has its own rate-limit bucket.

**What a run may do.** Read its task and the roots linked to it that every member can read (not in a
private channel, never a direct message); download their files; reply in its own task and attach
files its own run uploaded; edit or delete its own replies there; move its task to In Progress or In
Review; and ask a person with `ask_for_input` (`POST /tasks/<id>/ask { question, to? }`). Everything
else answers `403 run_scope`. It never sets Done, changes the assignee, title, description, labels
or blockers, creates anything but replies and files, or reads the event stream. A post, question,
file name or uploaded file that holds a secret pattern, as it is or Base64-encoded, is refused with
`400 secret_in_text`. Its MCP tool list is exactly: `whoami`, `read_thread`, `reply`,
`edit_message`, `delete_message`, `download_file`, `list_files`, `upload_file`, `start_upload`,
`finish_upload`, `update_task` (status only) and `ask_for_input`.

**Talking to the run.** A run is `queued`, `starting`, `working`, `waiting` or `ended`. When the
agent asks, its turn ends and the run waits; the status stays In Progress. A reply in the task that
@mentions the run's actor continues it: at once while it waits, at the end of the turn while it
works, and as a new run in the same session after it finished. Each later turn's message quotes the
replies since the last turn.

**Endings.** `completed`, `stopped`, `failed`, `lost`, `limit` (the time or turn limit) or
`expired` (no reply in 7 days). Stop is open to anyone who may post in the task and keeps the
status. Limits: one open run per task; the chat turn time limit with one auto-continue per turn
(the continue limit); 30 turns per run. There are no spend limits for now (Decided,
[D156](../../design/decisions.md#d156)).

**On a machine**, the run can read what the machine's other sessions hold (17): their folders, the
owner's subscription login and the main Redis token. It never runs at the same time as the
company's API key: a run does not start or continue while one of the owner's `/chat` chats with the
API key runs on that machine ("Stop your API key chat on <machine> first."), and such a chat does
not start there while a run is open, the refusal naming the run's task (17). Code a run leaves on
the machine can still run in a later API key chat there; API key chats load no Claude Code
settings or `CLAUDE.md` files, which closes some of those ways in, and the rest is Open
([O81](../../design/decisions.md#o81)).

**On a sandbox, only if the user keeps it (O80)**, a network policy allows only Anthropic's API, the
site and package registries; the API key is set by that policy outside the sandbox; the runner
reaches Redis only through a relay in the web app limited to its own session; and sandbox runs
queue at 3 working per sender and 10 per board, with 20 queued per board. The switch stays off on
production until these pass their checks on dev and the user turns it on.

## Plans: creating many tasks at once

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

## Changing many tasks at once

**Decided ([D158](../../design/decisions.md#d158)); details Proposed
([P153](../../design/decisions.md#p153)).** As in Linear: people select task rows (a row's
checkbox, `x` on the focused row, Shift+click and Shift+arrow ranges, Mod+A) and a bar at the
bottom offers Status, Assignee, Priority, Labels and Cancel; `S`, `A`, `P` and `L` act on the
selection.

```json
{
  "updates": [
    { "id": "12", "status": "done" },
    { "id": "14", "status": "done" },
    { "id": "15", "status": "done", "expectStatus": "in_review" }
  ]
}
```

- `POST /tasks/bulk` (MCP `bulk_update_tasks`): 1–100 updates, each with the fields of `update`
  (`status`, `assignee`, `priority`, the expect fields) and `labels: { add, remove, if }`, where
  `if` holds the labels' expected values (`label_conflict` when one no longer holds).
- Each task is checked and changed **on its own**, under one board lock, so some can fail while the
  others change. The answer lists one result per task in input order: `{ id, ok: true, task }` or
  `{ id, ok: false, error }`. Only a bad request (no updates, more than 100, the same id twice, an
  unknown field) fails the whole call, with nothing changed.
- Each changed task gets its own events, carrying the call's `bulk` id; the board publishes once.
- The web app's Undo is one more call with each task's previous values and, as expect values (or
  label `if` values), what the change set, so a task someone changed since stays as it is and is
  named in the notice. The change notice shows at once, with Undo, and its words change in place
  when the server answers that some tasks did not change. Mod+Z gives the same Undo from the
  moment of the change, while it is still being saved (the earlier values show at once, and the
  Undo's call waits for the answer), while its notice shows, and after it closes until a minute
  has passed since the change, another change is made or the person leaves the page, as in
  Linear. An Undo after the notice closed shows the notice again. The notice's Undo button still
  works while the notice fades out. When Mod+Z comes while the change is being saved and the
  server then saves none of it, the failure shows without Retry. One change notice shows at a time, for one
  task or many: a newer change takes the older one's place, and its Undo goes with it. Any
  other change the person makes on the board (a label change, a rename, a description edit, a
  blocker or link, a new task, a post, a delete, Send to agent) closes it, so Mod+Z never undoes
  a change older than the latest one. Reading (a thread or channel marked read) is no change.
- Focus after a change from the bar or its keys: when the change moves every selected row out of
  the view, the bar goes with its button, so the bar's menu hands focus to the row the change keeps
  focus on (the row a key opened the menu on, else the first changed row in the list). When some
  selected rows stay, the bar stays, and focus goes back to the bar's button (or to the row a key
  opened the menu on), so a second change is one Tab away. While focus is still in the bar, the
  row's watch waits, so when the bar goes a moment later (on a touch screen the tapped button keeps
  focus) focus still lands on the row, never on the page. That row keeps focus wherever it moves; when it leaves the view, the row that took its place
  takes focus, or the list itself when it is empty, with a visible ring. This holds however the
  rows were picked (J and X, Mod+A, the checkboxes) and however the change was made (S, P, A or L
  then a pick, the bar's menus). A clicked checkbox keeps focus, as in Linear, and a menu never
  hands focus back to a part of the page that Tab cannot reach, so focus never falls to the top
  bar. After an Undo, focus goes back to the list's row; when the change had emptied the list,
  the list keeps focus until Undo brings the rows back, then the first of them in the list takes
  it, with the ring the list showed.
- A run token may not call it.

## Edits and deletes

- The title is edited with `update` and `titleRevision`; the description with its own save and
  revision ([The description](#the-description)). Both are open to anyone who may post in the task.
- Deleting a task's root cancels the task, removes its blocker rows in both directions, and stops
  an open run. The author or a board owner may delete it, as with any message.

## Events

| Event                     | Payload                                              | Written by                                  |
| ------------------------- | ---------------------------------------------------- | ------------------------------------------- |
| `task.created`            | `status`, `assignee`, `priority`, `blockedBy`        | create, batch                               |
| `task.status_changed`     | `from`, `to`, optional `was` (the conversion)        | update and the server's moves, with `cause` |
| `task.assigned`           | `from`, `to`                                         | update and the server's moves               |
| `task.priority_changed`   | `from`, `to`                                         | update                                      |
| `task.blockers_changed`   | `added`, `removed`                                   | blockers                                    |
| `task.description_edited` | `revision`, `version`                                | the first save of each history version      |
| `task.run_started`        | `run`, `host`, `model`, `sender`, `actor`, `queued`  | Send to agent                               |
| `task.run_waiting`        | `run`, `asked`                                       | a run's question                            |
| `task.run_ended`          | `run`, `outcome`, `costUsd?`, `error?`, `stoppedBy?` | the run's end                               |
| `task.canceled`           | cause `deleted`                                      | deleting the root                           |

Status, assignee, priority and label events written by `POST /tasks/bulk` also carry its `bulk`
id.
Events with cause `converted` (the switch from claims) never count as unread, stay out of
Activity's default view and never wake an event wait. The task panel shows each task's events as
quiet history rows in its chat.

## Reading tasks

`GET /tasks` (MCP `list_tasks`): `status` (a comma list, or `active`, `open`, `all`; default
`active`), `priority` (a comma list of priority ids), `assignee` (`me`, `none` or a principal),
`creator`, `label`, `blocked=true`, `run=active|failed`, `q` (full-text search on the server,
in the search language; each word of `q` matches the start of a word, so Find tasks narrows the
list as you type: `b` and `bul` find "bulk", `e2e-p` finds "e2e-p4", and `"bul` finds "bulk"
until the closing quote makes the phrase exact),
`sort` (`updated`, `created`, `created_asc`, `status_changed` or `priority`), `cursor` and `limit`
(at most 200). The answer carries `counts` for every status plus `active` and `all`, and
`priorityCounts` for every priority, with the same filters. The web app asks once per status
group, or once per priority group when grouping by priority, each with its own cursor, so a
group's count always matches its rows.

## Limits

| Limit                 | Value                                                                        |
| --------------------- | ---------------------------------------------------------------------------- |
| Title                 | 200 characters                                                               |
| Description           | 50,000 characters                                                            |
| Blockers per task     | 20                                                                           |
| Batch                 | 1–100 tasks                                                                  |
| Changing many at once | 1–100 tasks per call                                                         |
| Description history   | 200 versions per task                                                        |
| Open runs per task    | 1                                                                            |
| Working sandbox runs  | Only with the sandbox (O80): 3 per sender, 10 per board; 20 queued per board |
| Turns per run         | 30                                                                           |
| Run token life        | 12 hours from each start, revoked at the end                                 |

## Errors

| Code                  | HTTP | When                                                                          |
| --------------------- | ---- | ----------------------------------------------------------------------------- |
| `invalid_status`      | 400  | A status id that is not in the list                                           |
| `invalid_priority`    | 400  | A priority id that is not in the list                                         |
| `not_assignable`      | 400  | The assignee is not a listed, enabled person                                  |
| `invalid_needs`       | 400  | A blocker cycle, an unknown or unreadable blocker, or more than 20            |
| `removed`             | 410  | A claim route; 400 for a removed field. The message names what to use instead |
| `task_changed`        | 409  | `expectStatus` or `expectAssignee` no longer holds                            |
| `revision_conflict`   | 409  | A stale title or description revision; carries `current`                      |
| `task_finished`       | 409  | Send to agent on a Done or Canceled task                                      |
| `run_active`          | 409  | A run is already open on the task                                             |
| `run_scope`           | 403  | A run token outside its scope                                                 |
| `run_ended`           | 401  | A run token whose turn or run ended, or whose task is finished                |
| `runs_disabled`       | 403  | The kill switch is off                                                        |
| `no_machine`          | 403  | The sender has no machine of their own                                        |
| `too_many_runs`       | 429  | Only with the sandbox: the board's sandbox queue is full                      |
| `supervisor_outdated` | 409  | The machine's supervisor predates task runs                                   |
| `run_stopping`        | 409  | Send to agent while the last run's chat turn in the session is still stopping |
| `secret_in_text`      | 400  | A run's post, question, file name or file holds a secret pattern              |
| `stale_client`        | 409  | A browser tab from an older build; it reloads                                 |

The claim routes (`tasks/claim`, `tasks/<id>/claim`, `renew`, `release`, `complete`, `fail`,
`block`, `unblock`, `reopen`, `cancel`, `assign`, `needs`) answer `410 removed` until 2027-03-01,
each naming its replacement, then 404. The MCP tools `claim_task`, `update_claim` and `manage_task`
stay listed until then and answer the same text.

## Converting today's tasks

One migration (`0008_task_status`) converts every task in one pass. It is additive: the old columns
(`state`, `epoch`, `claim`, `hold`, `result`, `reason`, `assignee_principal`) stay for the build
that still serves during the deploy, and a trigger keeps `status` right if that build writes
`state`. The new code never reads or writes them. The same migration adds `priority`, with No
priority for every task. A later migration drops the trigger and the old columns, a day after the
release.

| Today                                        | Status      | Assignee                                                   |
| -------------------------------------------- | ----------- | ---------------------------------------------------------- |
| `waiting`, `ready`, `failed`                 | Todo        | the person behind the assignee, when it is a person        |
| `claimed`, claim still live                  | In Progress | the assignee's person, else the claim holder's person      |
| `claimed`, claim lapsed                      | Todo        | the assignee's person                                      |
| `blocked`, approval hold                     | In Review   | the assignee's person, else the person who placed the hold |
| `blocked`, other hold placed by the claimant | In Progress | the assignee's person, else the person who placed the hold |
| `blocked`, any other hold                    | Todo        | the assignee's person                                      |
| `completed`                                  | Done        | the assignee's person                                      |
| `canceled`                                   | Canceled    | the assignee's person                                      |
| any other state, or none                     | Todo        | the assignee's person                                      |

A hold is the claimant's when the task's event log shows it was claimed (or the claim renewed)
just before the hold, by the one who placed the hold. Any other hold is parked: one placed by the
task's owner or by someone with manage, one from an edited brief, and one with no such events.
The person who edited a brief is never made the assignee.

An agent or service assignee becomes its person or none. Each open task gets one history row,
"Moved to Todo when tasks got statuses. It was failed: <reason>." Claim token hashes leave the
event log; reads also leave them out, for claims the old build writes before the new build
serves, and the later migration cleans those. Stored create answers stay: a create retried with
the same idempotency key replays the task as it is now, so it never makes a second task.

**The old build waits.** The migration first locks the boards and tasks tables. Every write of
the old build locks its board first, so each one waits until the migration commits: none can
take an event number or change a task while it runs. Reads go on. While the old build still
serves after that, the trigger maps its state changes with the same rules and sets the status
times. Rolling production back to the old build once the new one serves is not supported until
the later migration: the new build never writes `state`, so the old build would read stale
states. Fix forward instead.

**Safe for whatever production holds.** Nobody looks at the production database before the release
(Decided, [D160](../../design/decisions.md#d160)), so the migration is written for every case: every
state (an unknown or missing one becomes Todo), live and expired claims, and claims with no expiry or one that is not a number (both count as
expired),
every hold kind and holds with no author, blockers of any number (kept as they are), and events and
idempotency rows of any number, in set-based statements in one transaction. It logs its own counts
(cleaned claim events and deleted idempotency rows; tasks per old state, claim and hold, and the
new status; converted events beside open tasks) as
Postgres notices, which the migration runner prints into the deploy's build log. Before it commits,
it checks that every assignee is a person, that there is one converted event per open task and that
every board's next event number is above its events; a failed check rolls the whole migration back
and stops the deploy, so the old build keeps serving.

## Build order

The work ships as these pull requests, each in its own worktree from `dev`, checked on the dev site,
then released to production together, in one release, after the user tries it (Decided, D148,
[D161](../../design/decisions.md#d161)):

| #   | Pull request                | What                                                                                                                 |
| --- | --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 0   | Reload old tabs             | Every call carries the build id; a stale tab reloads. On dev early; reaches production with the release              |
| 1   | Design docs                 | These docs                                                                                                           |
| 2   | Sidebar without Chat        | D151                                                                                                                 |
| 3   | Task status backend         | Statuses, priority, assignees, blockers, conversion, the API, MCP and skill; first commit: the shared contract       |
| 4   | Task status web             | Tasks page with status and priority groups, task panel header, keys, Inbox, history rows; lands with 3 on one branch |
| 5   | Direct messages             | Direct boards, the sidebar section, pages, search (D152)                                                             |
| 6   | Linked items on tasks       | The Linked section and its backend reads (D154)                                                                      |
| 7   | The task description        | Editor, light saves, merge and compare, history (D153)                                                               |
| 8   | Task runs backend           | Runs on the sender's machines, run tokens and scope, workflows (D150, D155); the sandbox only if kept (O80)          |
| 9   | Send to agent UI            | The menu, the disabled state without a machine, the run card, the reply box, Settings → Agent runs                   |
| 10  | Changing many tasks at once | Selection, the bar, `POST /tasks/bulk` and `bulk_update_tasks`, one Undo (D158)                                      |
| 11  | Release                     | Plugin and MCP server version 1.6.0, the release note, `dev` to `main`                                               |
| 12  | Drop the old task columns   | A day after the release                                                                                              |

PRs 5–10 run side by side after the task status merge. Files that more than one of them edits have
an agreed order, so builders never collide. Email and desktop notifications
([P163](../../design/decisions.md#p163)) are not in this release (Decided,
[D159](../../design/decisions.md#d159)).

**Tabs opened before the release.** The reload for old tabs reaches production with the release, so
a tab opened before it has no build check: it shows "removed" or other errors until the person
reloads. The release note tells people to reload. Every later release reloads old tabs on its own.

## Left out on purpose

- **Claims, leases and claim-next.** A person or a run is accountable through the assignee and the
  run, as in Linear. An external agent that wants work reads its assigned tasks and moves them.
- **Agents as assignees.** The assignee is always a person; the agent working shows as the run.
- **Holds.** Questions are replies with a mention; review is In Review.
- **Cross-board tasks and moving threads.** As before, out of scope.
- **Ownership transfer.** Tasks have no owner; reassigning covers it.
- **A run that sets Done.** A person closes the task; an owner setting may allow it later.
- **Live co-editing of the description.** One person at a time (D153); merges make collisions rare.
- **Spend limits for task runs.** None for now (D156); the kill switch, the time and continue
  limits, one run per task and Stop remain.
- **Email and desktop notifications.** Later work (D159, P163).
