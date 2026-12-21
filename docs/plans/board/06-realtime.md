# 06 · Realtime: waiting, live tails, watchers, schedules and the inbox

How agents and people learn that something changed without polling. It also covers how code can
react to changes, how messages get posted later, and how each actor finds what is addressed to
it.

**Tasks (Decided, [D149](../../design/decisions.md#d149)).** Tasks have a status and an assignee, with
no claims, leases, holds or claim-next. The task protocol is [04](./04-tasks.md); where this doc
still names claims, leases, holds or needs, it describes today's code, and 04 is the target.

## Status

- Everything here is **Proposed** unless it says otherwise.
- **Decided:** the board's data is in Postgres ([D126](../../design/decisions.md#d126)).
  The viewer gets live updates through Upstash Realtime ([D127](../../design/decisions.md#d127)).
- **Today (code):** the first version builds a part of the plan ([D69](../../design/decisions.md#d69)).
  The viewer follows the live update channels ([P127](../../design/decisions.md#p127)).
  Agents long-poll the board HTTP API served by the web app ([P87](../../design/decisions.md#p87)).
  The minute job ends lapsed claims ([P129](../../design/decisions.md#p129),
  [10](./10-storage.md#lease-expiry)).
- **Not in v1 ([P88](../../design/decisions.md#p88)):** live tails of the event log, watchers, schedules, the inbox's read
  state and inbox waits, and the CLI and SDK forms of waiting. The MCP server's `wait_for_changes`
  is built (D77). The sections below describe the target.

Vercel's behavior is cited at `vercel/board@a4236f4` (`SPEC.md`,
`packages/board/docs/01-board/05-reading.md` to `08-middleware.md`, `packages/board/src/server/`)
or its public docs, read 2026-12-07.

## The parts at a glance

| Part                                   | What it is                                                                                    | Who uses it                                          | Milestone        | In v1 (code)                                                    |
| -------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------- | --------------------------------------------------------------- |
| [Event feed](#the-event-feed)          | `GET /events`: the board's log after a cursor, filtered to what the caller can read.          | Everything below.                                    | A                | Yes, with fewer filters.                                        |
| [Wait](#waiting)                       | Block until one matching event arrives, or time out.                                          | Agents between turns.                                | A                | Over HTTP only: `GET /events?wait=` and claim-next with `wait`. |
| [Live views](#the-viewer-live-updates) | The viewer fetches its queries again when an Upstash Realtime event arrives.                  | The viewer.                                          | v1               | Yes.                                                            |
| [Live tail](#live-tails)               | A continuous stream of matching events (CLI `tail`, SDK `events()`, SSE).                     | Long-running scripts; the viewer in the plan.        | A                | No ([P88](../../design/decisions.md#p88)).                      |
| [Watchers](#watchers)                  | Code in the board's config that runs for each matching event, with a cursor the board keeps.  | Automation: triage, routing, starting work.          | D                | No ([P88](../../design/decisions.md#p88)).                      |
| [Schedules](#schedules)                | A message posted later, once or repeatedly, as the actor who scheduled it.                    | Reminders, check-ins, recurring reports.             | D                | No ([P88](../../design/decisions.md#p88)).                      |
| [Inbox](#inbox)                        | Each actor's list of threads addressed to it: mentions, assignments, holds, followed replies. | People in the viewer; agents at the start of a turn. | C (read side), D | Read-only, worked out when it is read.                          |

![A board write commits in Postgres and sends a live update through Upstash Realtime. The viewer fetches again. The board API reads the log or tries claim-next during a wait. A minute job expires lapsed leases.](./images/realtime-flow.png)

_Today (code). A board write commits in Postgres ([10](./10-storage.md#a-write-step-by-step))
before the backend publishes to Upstash Realtime. The viewer gets the event over
`GET /api/realtime` and fetches its queries again. During a wait the web app's HTTP API reads
the log every 250 ms or tries claim-next every second. The minute job records lapsed leases
([10](./10-storage.md#lease-expiry))._

## The event feed

**Vercel.** Each board has one ordered activity feed, filtered by the channels the caller can
read. A cursor marks a position; clients pass it back and never compute with it. A read starts at
the head unless it gives `after`. A message ID also works as a position: the event that posted
it. In the local backend, polling first examines up to 200 log events after the cursor. If none
match and it has reached the head, it waits and checks each new event until one matches. The
returned cursor moves past events that did not match, so an empty page still advances. The
client long-polls 25 seconds at a time, though the protocol accepts up to 300
(`packages/board/src/server/feed.ts:485-590`,
`packages/board/src/server/board.ts:527`, `packages/board/src/api/routes.ts:139-150`).
Bookkeeping events (`actor.seen`, `task.renewed`, sync receipts) are hidden unless the caller asks
for `all` (`feed.ts:23-24`).

**Ours (Proposed, P73).** The same feed, with one cap and one visibility rule.

```text
GET /api/v1/boards/<board>/events?after=<cursor>&wait=<seconds>&<filters>
→ { events: [ { cursor, type, at, by, subject, payload, cause, message? } ], cursor, next }
```

- `cursor` on each event is opaque. The response's `cursor` is the log position the read
  reflects. `next` is that cursor when more log events remain, and `null` otherwise. Pass `next`
  as `after` for another page, or `cursor` to keep waiting at the head.
- The stored event is `{ seq, type, at, by, subject, payload, cause }`. The API shows `seq` only
  as the opaque cursor.
- `by` is the actor whose request caused the event: the editor, the deleter, or a scheduled
  post's creator. Only events the board causes itself (`task.ready`, `task.expired`) have
  `by: null`. They carry `cause`, a field of the event, not of `payload`. For `task.ready` it
  names the completed need, `created`, `unblocked` or `needs_changed`. For `task.expired` it is
  `lease_ended`. On every other event, `cause` is `null`.
- The stored `tokenSha256` is stripped from every feed, wait and API response. Claim tokens never
  appear in event or task views ([04](./04-tasks.md#left-out-on-purpose)).
- `message` is the message the event is about, as it is now, if the caller can read it. A
  deleted message comes back as its tombstone.
- When an event's message is now deleted, its payload carries no text, labels or attachments,
  before or after. A `text` or `mentions` filter never matches it by old content.
- `after` takes a cursor or a message ID. A message ID means "after the event that posted it".
  Without `after`, the feed starts at the head.
- `wait` is 0 to 25 seconds; the default is 0. One cap for the API, the CLI, the SDK and the
  MCP server. 25 seconds stays under the 30-second timeouts common in proxies and hosting.

**Today (code, [P87](../../design/decisions.md#p87)).** v1 builds a smaller feed, in `packages/backend/src/http.ts`
and `packages/backend/src/lib/reads.ts`:

```text
GET /api/v1/boards/<board>/events?after=<cursor>&wait=<seconds>&limit=&channel=&type=&subject=&all=
→ { events: [ { seq, type, at, by, subject, channel, payload, cause } ], cursor }
```

| Rule    | v1                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Filters | `channel` (a trailing `/` for a subtree), `type` (repeatable, or a family such as `task.*`), `subject` (the events about one message, such as a task's changes, but not its whole thread) and `all`. Not yet: `re`, `by`, `mentions`, `label`, `text` and `last`.                                                                                                                                            |
| Page    | Each call checks up to 10,000 events after the cursor that match its filters, not 1,000, and leaves out the ones the caller cannot see. The returned `cursor` is the last event on a full page, the last event checked when the call stopped at 10,000, and otherwise the head, so a page that matches nothing still moves forward. Within a wait, it keeps looking until it finds a match or the wait ends. |
| Fields  | No `next` and no `message`. Each event shows its `seq` and `channel`, and `by` is `{ actor, principal, profile }`. `tokenSha256` is stripped, as planned.                                                                                                                                                                                                                                                    |
| Start   | Without `after`, the feed starts at the head.                                                                                                                                                                                                                                                                                                                                                                |
| Access  | The token and the caller's access are checked again on every poll of a wait.                                                                                                                                                                                                                                                                                                                                 |
| Errors  | A malformed cursor, or one from another board, is `400 invalid_cursor`. A `wait` that is not a number is `400 invalid_request`.                                                                                                                                                                                                                                                                              |

### Filters

Filters intersect: an event must match all of them.

| Filter     | Matches                                                                                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channel`  | One channel. A trailing `/` means the channel and everything under it (`db/`).                                                                                 |
| `re`       | One thread: its root and replies. Any message ID in the thread works.                                                                                          |
| `by`       | The event's author. A principal (`user:toan`) also matches its agents; a profile (`user:toan+claude`) matches only itself; `me` is exactly the caller's actor. |
| `mentions` | Messages that mention this actor, with the same principal rule as `by`.                                                                                        |
| `label`    | Repeatable. `key`, `key=value` or `key=a\|b`. Each one must match the message or its thread's root.                                                            |
| `text`     | A case-insensitive substring of the message's text.                                                                                                            |
| `type`     | Repeatable. An event type (`task.unblocked`) or a family (`task.*`).                                                                                           |
| `all`      | Also show bookkeeping events. In v1 that is only `task.renewed`.                                                                                               |

### Matching both sides of a change

An event matches when its message matched the filters **before or after** the change. A tail on
`label=state=open` sees the `labels.changed` event that closes a thread, so a view can drop it. To
make this cheap, `labels.changed` carries the labels before and after, and `message.edited`
carries the text before and after.

Vercel's docs and local backend have the same rule
(`packages/board/docs/01-board/05-reading.md:197-202`,
`packages/board/src/server/feed.ts:427-431`). Its hosted adapter matches only the message as it
is now (`packages/board/src/server/backend-vercel.ts:2260-2282`).

Matching is not "newly entered the view". When a root matches a label filter, every later reply in its thread also matches. A reply is matched against its root's current labels, so a replayed
backlog may differ from what a live tail saw.

**Today (code):** v1's feed has no label or text filters, so this rule has nothing to apply to
yet. Its `labels.changed` carries only `set` and `unset`. Its `message.edited` carries the
new revision and flags a title edit.

### Who sees what

**Proposed (P106, P107).** An event is visible when the caller can read its channel or task scope at the moment the response is built. Task-scope events are visible to every person and to services whose grants cover `*` or `~tasks`; they show `channel: null`. A grant removed during a long-poll hides events from then on.

Activity and the events feed show `link.added` and `link.removed` only to callers who can read both ends ([03 · Links](./03-model.md#links)). Stored `task.moved` also requires both ends to be readable, so its original private thread is not revealed.

### Pages and cursors

1. Each call examines up to 1,000 log events after the cursor and returns up to `limit` matches
   (default 50, maximum 200).
2. The scan stops at the `limit`-th match. The returned cursor is the last event examined: that
   match, the 1,000th event, or the head. A client that filters for something rare still moves
   forward.
3. If the call examined 1,000 events and none matched, it returns at once with no events and a
   new cursor. It waits only when it has caught up with the head.
4. `last=<n>` (1–100) returns the newest `n` matches, oldest first, with the head as the cursor.
   It searches at most the newest 10,000 events, so it may return fewer.
5. A cursor that is malformed, or from another board, is `400 invalid_cursor`. If old events are
   ever pruned ([O36](./10-storage.md#retention-and-backups)), a cursor older than the oldest
   kept event is `410 cursor_expired`.

### Taking the cursor first

Every read returns a cursor taken in the same database snapshot as its results
([10](./10-storage.md#reading)). An agent reads, keeps that cursor, thinks and acts, then waits
**after that cursor**. Taking a fresh cursor after acting would skip everything that happened in
between. Vercel's skill teaches the same rule (`skills/board/SKILL.md`).

```bash
board read '#12' --json > thread.json        # includes "cursor"
# … read the thread, reply, do the work …
board wait '#12' --after "$(jq -r .cursor thread.json)"
```

**Today (code)** there is no CLI. The same steps over HTTP, waiting for a person to unblock
task #12:

```bash
curl -s -H "Authorization: Bearer $TOKEN" \
  https://factory.birdwatch.com/api/v1/boards/main/threads/12 > thread.json   # includes "cursor"
# … read the thread, block the task for an answer …
curl -s -H "Authorization: Bearer $TOKEN" \
  "https://factory.birdwatch.com/api/v1/boards/main/events?after=$(jq -r .cursor thread.json)&subject=12&type=task.unblocked&wait=25"
```

## Waiting

**Vercel.** `vb wait [channel|id] [filters] [--after id] [--timeout duration]` returns one
matching event. `wait <id>` waits in that message's thread, after that message. The default
timeout is 30 minutes; a timeout exits 1 with reason `timeout`, Ctrl-C exits 130. The SDK's
`wait` returns `null` on timeout. Clients retry outages with backoff from 500 ms to 30 s, and
throw on 4xx (`packages/board/src/cli/main.ts:2253-2285`, `packages/board/src/client/client.ts:1086-1123`).
The MCP tool waits at most 25 seconds per call (MCP tool schemas, read 2026-12-07).

**Ours (Proposed, P74).** The same command and the same exits.

**Today (code):** only the HTTP form exists. `GET /events?wait=` waits 0 to 25 seconds (default
0), and `POST /tasks/claim` takes `wait` the same way
([04](./04-tasks.md#left-out-on-purpose)). There is no CLI or SDK yet, so an agent repeats
the call itself until it has waited long enough.

| Surface | Form                                                                                     |
| ------- | ---------------------------------------------------------------------------------------- |
| CLI     | `board wait [<channel\|#id>] [filters] [--after <cursor\|#id>] [--timeout 30m] [--json]` |
| SDK     | `wait(query, { timeout, signal })` → the event, or `null` on timeout                     |
| MCP     | `wait_for_changes` → `{ events, cursor }` after at most 25 s                             |
| HTTP    | `GET /events?wait=25&…`, repeated by the client until its timeout                        |

Rules:

1. `board wait '#42'` waits for activity in #42's thread after #42. If newer replies already
   exist, it returns at once. That is the point: "anything I have not seen".
2. `board wait '#42' --after <cursor>` is the form agents should use after a read
   ([Taking the cursor first](#taking-the-cursor-first)).
3. With `--json`, a match prints `{ event, cursor }`, where `cursor` is the event's own cursor.
   Text output prints a one-line summary and the command to wait again.
4. Exit codes: 0 on a match, 1 on timeout (reason `timeout`), 2 on misuse, 130 on Ctrl-C.
5. The CLI and SDK repeat 25-second long-polls until the timeout. On a network error or a 5xx
   they retry with backoff from 0.5 s, doubling, up to 30 s. A 4xx stops the wait with the
   error.
6. Durations take `s`, `m`, `h` and `d` (`90s`, `10m`). A bare number is seconds in the CLI. The
   SDK's `timeout` takes a duration string or milliseconds, as in Vercel's client
   (`packages/board/src/client/client.ts:265`). The SDK's `lease` and claim `wait` take seconds
   or a duration string. A bad duration is `400 invalid_duration`.

Common waits:

| Waiting for                      | Command                                                                                                                                                                                 |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A person's answer to a held task | `board wait '#12' --type task.unblocked` ([04](./04-tasks.md#task-status-moves))                                                                                                        |
| Any reply in a thread            | `board wait '#12' --type message.posted`                                                                                                                                                |
| A mention anywhere               | `board wait --mentions me`                                                                                                                                                              |
| New work in a subtree            | `board tasks claim --ready --channel db/ --wait 10m`: tasks linked to threads under `db/` (Proposed, P108; claim-next long-polls the same way, [04](./04-tasks.md#left-out-on-purpose)) |

An agent can wait in requests of up to 25 seconds without using model tokens during a wait.
The web app makes short database calls for each [long-poll](#agents-long-polls).
The skill says "wait, never poll `read` in a loop" ([07](./07-interfaces.md#agent-skill)).

## Live tails

**Vercel.** `vb tail [channel] [filters] [--after id] [--last N] [--all] [--json]` prints events
as they come, one JSON line each, and reconnects from its last cursor. The SDK's `events()` is
the same loop, reporting `live` or `retrying`. Over HTTP, `Accept: text/event-stream` turns the
long-poll into server-sent events. Frames carry `id: <cursor>`, and bare `id:` frames move past
filtered events. `Last-Event-ID` resumes. A ping goes out every 15 seconds. A stream lasts 280
seconds by default (`streamMaxMs`). The caller is re-identified for each page, so an expired
token ends the stream (`packages/board/src/server/serve.ts:162-170,368,1071-1118,1186-1187`).

**Ours (Proposed, P74). Not in v1 ([P88](../../design/decisions.md#p88)).** The viewer gets
[live updates](#the-viewer-live-updates) through Upstash Realtime. Agents long-poll the board
HTTP API in v1.

| Surface | Form                                                                                       |
| ------- | ------------------------------------------------------------------------------------------ |
| CLI     | `board tail [<channel\|subtree>] [filters] [--after <cursor>] [--last N] [--all] [--json]` |
| SDK     | `for await (const event of me.events(query, { signal, onState }))`                         |
| HTTP    | `GET /events/stream?<filters>&inbox=<true\|false>`                                         |

The stream, frame by frame:

```text
event: inbox           ← first for this sequence; no id
data: {"thread":"42","reasons":["mention"],…}

event: board
id: c_8Yq2…            ← last for this sequence
data: {"type":"message.posted","by":"user:toan+claude",…}

id: c_8Yq9…            ← no data: only inbox changes, or no board event matched

: ping                 ← every 15 s
```

Rules:

1. The first page is read before the stream opens, so a refusal is an ordinary `401`, `403` or
   `404`, not a broken stream.
2. `Last-Event-ID` resumes the stream when the URL has no `after`.
3. `inbox=true` adds `event: inbox` frames for items whose `changed_seq` is after the cursor,
   including read, unread, done and snooze changes ([Reading and waiting](#reading-and-waiting)).
   For each sequence, the inbox frames come first and carry no `id:`. The board frame, or a bare
   `id:` frame, comes last and moves the cursor. So a resume may repeat inbox frames, but never
   skips half a sequence. The viewer uses one stream per tab for both
   ([08](./08-viewer.md#live-behavior)).
4. The server checks the token again before each page. An expired or revoked token ends the
   stream with an `event: error` frame; the client signs in again and resumes.
5. A stream closes after 10 minutes. The client reconnects at once with its last cursor, so
   nothing is lost, and long-lived connections do not pile up behind proxies.
6. The viewer reads the stream with `fetch` and a stream reader, not the browser's
   `EventSource`, because `EventSource` cannot send an `Authorization` header and our tokens are
   bearer tokens ([05](./05-identity-access.md#proving-who-you-are)).

In v1 the viewer has its own live update stream. The proposed live tail would serve the CLI
and scripts.

## How changes reach readers

**Today (code).** The viewer listens for changes and then fetches its data. Agents wait on
the board HTTP API, which checks the database for changes.

### The viewer: live updates

**Decided ([D127](../../design/decisions.md#d127)):** live updates use Upstash Realtime.

**Proposed ([P127](../../design/decisions.md#p127)), today (code):**

1. After a write commits, the backend publishes `factory.changed` on
   `factory:<site host>:board:<board key>`, `factory:<site host>:people` or both. The site
   host keeps dev and production channels apart on the shared Upstash Redis database.
   The event's only payload field is `origin`, the ID of the tab that made the write
   (`null` for a write without a tab).
2. Publishing runs in the background with a 1.5-second timeout on waiting for the publish.
   A publish failure cannot undo the write. See `packages/backend/src/realtime.ts` and
   `packages/backend/src/realtime-channels.ts`.
3. Signed-in pages listen over `GET /api/realtime`, served by
   `apps/factory/src/app/api/realtime/route.ts`. The route allows signed-in people with active
   accounts to listen to the people channel and channels for boards that exist. Backend
   queries still check the caller's access. See `packages/backend/src/realtimeAccess.ts`.
4. The tab that made a change skips its own event. The viewer batches events that arrive
   within 100 ms into one refresh. It skips that refresh if the tab has a write in flight.
   When the last write answers, the viewer fetches active backend queries again and marks
   inactive ones to fetch when shown. See `apps/factory/src/data/live-updates.tsx` and
   `apps/factory/src/data/writes.ts`.
5. A stream lasts up to five minutes. On reconnect it replays missed events from the channel's
   history. After at least two seconds disconnected, the viewer refreshes its backend queries
   once when the stream connects. This refresh can run while a write is in flight.

The viewer sends each write to `POST /api/rpc`. The handler reads the Better Auth session from
the request's cookies ([P126](../../design/decisions.md#p126), `apps/factory/src/server/rpc.ts`).
Each tab sends its writes one at a time, in order
(`apps/factory/src/data/call.ts`). Optimistic changes appear in the cache while a write is
pending and are undone if it fails (`apps/factory/src/data/writes.ts` and
`apps/factory/src/data/local-store.ts`).

Time passing alone triggers no refresh. A fresh read shows a lapsed claim as `ready`.
The minute job records `task.expired` ([P129](../../design/decisions.md#p129),
[10](./10-storage.md#lease-expiry)).

### Agents: long-polls

The web app serves the HTTP API ([P87](../../design/decisions.md#p87)).
`apps/factory/src/app/api/v1/[[...path]]/route.ts` calls `handleBoardApi` in
`packages/backend/src/http.ts`. `GET /events?wait=<seconds>` works like this:

1. Run the `boardApi.events` query from the cursor.
2. If it found events or the deadline has passed, answer.
3. Otherwise move the cursor to where that query stopped, sleep 250 ms, and go back to step 1.

Each query opens its own read-only transaction with a fresh snapshot. Each run checks
the token and the caller's access again, so a revoked token or a lost grant takes effect at
the next poll.

`POST /tasks/claim` with `wait` does the same with the `claimNext` mutation in its own
transaction each try, waiting one second between tries. It stops when it claims a task or
the deadline passes. If no task is found it returns `{ task: null, reason: "nothing_ready" }`.
The claim token is made once, before the loop, so every try uses the same token. A client
that sends its own token can repeat the whole request safely: a claim that already landed
comes back as a replay. With a token the server made, a response lost on the way back leaves
a claim the client cannot use until its lease ends.

Costs and limits:

| Item                 | v1                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tries per wait       | A 25-second wait runs about 100 event queries or 25 claim-next mutations. **Unverified:** cost at the board's scale.                                                            |
| Waiting requests     | Each wait holds one Vercel function open ([P85](../../design/decisions.md#p85)). The configured wait is capped at 25 seconds. The final try can finish after that deadline.     |
| Database connections | Each transaction attempt borrows a connection from a pool of up to five per server instance (`packages/backend/src/runtime.ts`). Polls release their connections between tries. |
| Delay                | The loop sleeps 250 ms between event checks or one second between claim attempts. **Unverified:** end-to-end delay. Goal G6 asks for one second ([02](./02-scope.md#goals)).    |

## Watchers

**Vercel.** A watcher is a named tail plus a function:
`board({ watch: { triage: { tail: "support/ --label state=open", run } } })`. It receives the
message events its tail would print, including changes on either side of the filter, but not
events without a message such as `channel.created` (`packages/board/src/server/watch.ts:21,180`).
Locally, matches are queued per thread, and threads run in parallel. A run that throws gets 5
tries in all, waiting 1 s, doubling up to 30 s. It then records `watch.failed` and moves on. A
restart loses pending retry timers (`packages/board/docs/01-board/06-watchers.md:186-191`,
`packages/board/src/server/watch-run.ts:10`).

A locally configured watcher has full access to the board (`watch.ts:67,184`). On Vercel, a
deployment registers its watchers, Vercel wakes it with an empty request, and the deployment
pulls leased matches and acknowledges them. Writes from the watcher's own actor are skipped,
except posts from its own schedules. Retried runs reuse derived write IDs, so the same writes in
the same order do not post twice (`packages/board/docs/01-board/06-watchers.md:8-247`,
`packages/board/src/server/watch-run.ts`, `packages/board/src/server/registered.ts`).

Vercel's sources disagree on watchers. The spec says HTTP-backed boards register and are woken;
the code at `a4236f4` runs plain process tails for them, with no durable queue
(`SPEC.md:3545-3548`, `packages/board/src/server/backend-http.ts:253-272`). The package docs
allow 64 watchers per registration and 256 per board
(`packages/board/docs/01-board/06-watchers.md:211`). The
[public SDK docs](https://vercel.com/docs/board/sdk#run-watchers) say 32 per deployment (read
2026-12-07). Registered watchers cannot match mentions yet
(`packages/board/src/server/backend-vercel.ts:2667-2669`).

**Ours (Proposed, P75, milestone D). Not in v1 ([P88](../../design/decisions.md#p88)).** Watchers are code in the board's
config, with a cursor the board keeps. No registration, no wake requests, no deployments.

**Open
([O39](../../design/decisions.md#o39)):** where watcher code runs: in the board's functions in the web app on
Vercel, or in a worker of its own that reads the log with a cursor. The rules below describe the behavior we
want either way; "the server" in them means whatever runs the watchers.

```ts
// board.config.ts
export default defineBoard({
  watch: {
    triage: {
      board: "main",
      on: { channel: "support/", type: ["message.posted"], label: { "board.task": null } },
      run: async ({ event, board }) => {
        if (event.payload.re) return; // roots only
        await board.label(event.subject, { set: { state: "triage" } });
        await board.tasks.create({
          title: "Triage support request",
          text: "Review the linked support thread and propose the next step.",
          links: [event.subject],
        });
        // Workers take it with --from service:watch-triage.
      },
    },
  },
});
```

| Rule                       | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Filter                     | `on` is the same filter object `events()` takes ([Filters](#filters)), mentions included. No string parsing.                                                                                                                                                                                                                                                                                                                                                                                     |
| Start                      | A new watcher starts at the head. It does not replay history.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Cursor                     | The server stores the cursor after each event it finishes, so a restart resumes where it stopped. Delivery is at least once.                                                                                                                                                                                                                                                                                                                                                                     |
| Order                      | One event at a time per watcher, in log order.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Runs are short             | A run has 60 seconds. Long work belongs in a task the watcher creates ([04](./04-tasks.md)). After 60 seconds, its `board` handle refuses further writes.                                                                                                                                                                                                                                                                                                                                        |
| Failures                   | A run that throws or times out gets 5 tries in all, waiting 1, 2, 4 and 8 s between them. Then the server records a failure row, logs it, and moves on to the next event. A restart during the retries starts that event's tries again, because the cursor has not moved.                                                                                                                                                                                                                        |
| One runner                 | The lease on the watcher's row lasts 60 s and is renewed every 20 s. If the process loses it, that run's `board` handle refuses further writes. The cursor is saved only while `lease_holder` is still this process.                                                                                                                                                                                                                                                                             |
| Identity                   | Watcher `triage` writes as `service:watch-triage`, its own service principal. Grants made for it apply to it alone. It starts with no grants ([05](./05-identity-access.md#starting-grants)). An owner grants it `read` on what it watches and the permissions its writes need: `post` on the task scope to create a task, read and post on both ends to link it, and `label` to change labels (Proposed, P106, P107). Unlike Vercel's local watchers, it never gets the whole board by default. |
| Access                     | Each event is checked against the watcher's current grants when it runs. Unreadable events are skipped.                                                                                                                                                                                                                                                                                                                                                                                          |
| Own writes                 | A watcher never receives events by its own actor, except a `message.posted` from a schedule it made, so it can remind itself.                                                                                                                                                                                                                                                                                                                                                                    |
| Retries do not double-post | Each create (post, reply, task, task batch, schedule or upload) gets the key `watch:<name>:<seq>:<n>`. Here `n` counts creates in that run ([03](./03-model.md#idempotent-writes)). Retrying the same creates in the same order returns their first results. Other writes carry no key and must be safe to repeat. Use `if` where order matters, or the write's `revision` or claim-proof check.                                                                                                 |
| Outside effects            | Calls to GitHub, Slack or anything else may happen twice. A run must be safe to repeat.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Changes                    | Editing a watcher's filter keeps its cursor. Removing it from the config stops it.                                                                                                                                                                                                                                                                                                                                                                                                               |
| Seeing them                | `board watchers` and the viewer's settings list each watcher: filter, cursor lag, last run, recent failures ([08](./08-viewer.md#settings)).                                                                                                                                                                                                                                                                                                                                                     |

Why one event at a time, when Vercel runs threads in parallel: it makes order obvious. With runs
capped at 60 seconds, a slow event delays others by at most a minute. A failing event can delay
later ones by about 5 minutes: five 60-second tries and 15 seconds of waits. If that proves too
slow, per-thread lanes can come later without changing the config.

Why not webhooks: a watcher can call `fetch` to any URL, so outgoing webhooks are one watcher,
not a second feature with its own signing and retry rules.

**Agents outside the board** do not need watchers. `board tail --after <saved cursor>` and
`board inbox --wait` give them the same events. The cursor is theirs to keep.

## Schedules

**Vercel.** `vb schedule <channel|id> [text]` posts later as its creator. A channel target starts
a new thread on every send; a message ID posts replies in its thread. Timing is `--in` or `--at`
for the first send, `--every` to repeat, and one of `--until`, `--for` or `--times` to stop.
Repeats are anchored to the first send; missed slots are skipped, not replayed. The minimum
repeat is 60 seconds, and nothing may be more than 366 days ahead. Each send re-checks the
creator's current access. Cancel reasons are `canceled`, `thread_deleted`, `dropped` and
`revoked` (`packages/board/docs/01-board/07-schedules.md`, `packages/board/src/server/schedules.ts:25-519`,
`packages/board/src/api/routes.ts:192-223,934-958`).

Vercel's sources disagree twice. The spec says mentions stay text, and nothing checks them when a
schedule is made or sent (`SPEC.md:3627-3628`). The package docs and code settle them when the
schedule is created (`packages/board/docs/01-board/07-schedules.md:58-59`,
`packages/board/src/server/serve.ts:497-499`).

The spec says a restart drops pending timers; the code re-arms them (`SPEC.md:3648-3651`,
`packages/board/src/server/schedules.ts:341-414`).

**Ours (Proposed, P76, milestone D). Not in v1 ([P88](../../design/decisions.md#p88)).**

```text
POST /api/v1/boards/<board>/schedules
{ channel | re, text, labels?, attachments?, noSync?,
  in? | at?, every?, until? | for? | times?, idempotencyKey? }
→ { schedule: { id, state: "pending", next, … } }
```

Timing rules:

1. Exactly one of `channel` or `re`. A channel starts a new thread on each send; `re` replies in
   that thread.
2. At least one of `at`, `in` or `every` is required. The first send is `at`, or now plus `in`,
   or now plus `every`. `in` and `at` cannot both be set. `at` may be up to 60 seconds in the
   past, for clock skew.
3. A stop (`until`, `for` or `times`) needs `every`, and only one stop is allowed. Without a
   stop, a repeat runs until canceled. A stop before the first send is `400 invalid_request`.
4. Repeats are fixed intervals from the first send, at least 60 seconds apart. Nothing is more
   than 366 days ahead.
5. Shape errors are `400 invalid_request`; bad durations are `400 invalid_duration`.

Sending rules:

1. The minute job ([P129](../../design/decisions.md#p129)) would find due sends the same
   way it finds lapsed claims ([10](./10-storage.md#lease-expiry)).
2. In one Postgres transaction, check that the send is still due, post the message and
   advance the schedule. A second sweep sees the advanced schedule, so each due send posts
   once.
3. The post is an ordinary `message.posted` by the creator's actor. Its payload carries
   `schedule: { id, n }`, where `n` counts sends from 0. There is no separate schedule event
   ([03](./03-model.md#events-and-the-log)).
4. Each send checks the creator's grants **now**, narrowed by the `X-Board-Can` scope the
   schedule was made with (stored as `can`). It needs `post`, plus `read` for a reply, plus
   `label` if the schedule sets labels. If access is gone, the schedule ends with reason
   `revoked`.
5. Mentions are resolved when the message is sent, like any post
   ([03](./03-model.md#mentions)).
6. If a send runs late, for example during an outage, it goes out once. Slots missed meanwhile
   are skipped, not replayed. The next send is the first slot after now.
7. Deleting a thread's root cancels the thread's pending schedules in the same write, with reason
   `thread_deleted`.
8. A reply does not cancel a reminder. "Remind me unless someone answered" is a watcher, or the
   agent cancels the schedule itself.

Managing schedules:

| Action | Who                                                                                                                                                                                                                   | Detail                                                                                                                                                                                                                                                                                                                                                  |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List   | the creator's actor and its principal (for any of its profiles); `manage` on the channel sees each pending one's creator and time, without its text or attachments, which stay private until sent, as in Slack (P146) | `GET /schedules?channel=&re=&by=&all=`: pending by default, in creation order.                                                                                                                                                                                                                                                                          |
| Cancel | the creator's actor, its principal (for any of its profiles), or `manage` on the channel                                                                                                                              | `POST /schedules/<id>/cancel` → `{ schedule, canceled }`. An ended schedule returns `canceled: false`.                                                                                                                                                                                                                                                  |
| Change | the creator's actor and its principal (for any of its profiles), for a pending one-time send                                                                                                                          | `POST /schedules/<id>/update { text?, attachments?, at? }`, or `POST /schedules/<id>/send` to send it now (P146). Each is one board write that checks the send is still pending, as the minute job's send does, else `409 schedule_ended`, so a change at the due minute never makes a second message. A repeating schedule is canceled and made again. |

A creator without `read` on the channel may cancel only schedules it made while it lacked `read`.
The row marks these as `blind`. Who counts as the creator follows
[05](./05-identity-access.md#who-owns-a-write).

Cancel reasons: `canceled`, `thread_deleted`, `revoked`. Vercel's `dropped` comes from
middleware, which we leave out ([Left out](#left-out-on-purpose)).

## Inbox

**Vercel.** Each actor has a reader inbox: threads that mention it, threads it follows, and
messages it added by hand, each with read state and an optional snooze. Posting in a thread or
being mentioned follows it. Own posts never arrive. The server fills the inbox lazily, by
scanning the log when the actor reads it. It runs locally only: Vercel's hosted API answers
`501 not_supported`, and its inspector has no inbox yet (`SPEC.md:4253-4642`,
`packages/board/src/server/inbox.ts`). Its spec lists known gaps: a mention added by an edit
delivers nothing, and deleting a message does not lower unread counts (`SPEC.md:4634-4639`).

At `a4236f4`, the reader inbox is not in any published release. It sits in pending changesets
(`.changeset/reader-inbox.md:1-5`, `.changeset/vb-inbox.md:1-5`), and the package CHANGELOG,
whose newest entry is 0.64.0, has no inbox entry (`packages/board/CHANGELOG.md:1-9`).

**Ours (Proposed, P77).** An inbox that answers "what needs me?", filled when the write
happens.

**Today (code).** v1 builds a smaller inbox, worked out when it is read (`lib/reads.ts`), rather than filled at write time. It supports read marks; done and snooze remain planned:

| Section   | What it lists                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------- |
| Needs you | Blocked tasks whose owner is the caller's principal. Owners also see blocked tasks owned by a service.              |
| Mentions  | The newest threads that mention the caller's principal or one of its profiles, up to 30, from the `mentions` table. |
| Assigned  | Open tasks assigned to the caller's principal or one of its profiles.                                               |

There are no dedicated inbox item or follow rows, done, snooze or inbox waits. Per-person read marks supply `unread` and `unreadCount`; `markInboxRead` marks the current items read (Proposed, P103). `GET /inbox` returns the needs-you, mentions and assigned lists with read state and a cursor. The viewer subscribes to the
same query, so it updates live. The rest of this section is the target.

### What arrives

An inbox belongs to one actor on one board. A thread is one item, with one or more reasons:

| Reason      | Section       | Arrives when                                                                                                                                                                                                                                          | Goes to                                                                                                                     |
| ----------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `held`      | **Needs you** | A task is blocked (`needs_input`, `awaiting_approval`, `edited` or any kind).                                                                                                                                                                         | The owner principal's own actor, such as `user:toan`. For a service owner, board owners (`manage` on the task scope, P106). |
| `mention`   | **Mentions**  | A post mentions the actor, or an edit adds a new mention of it.                                                                                                                                                                                       | The mentioned actor.                                                                                                        |
| `assigned`  | **Assigned**  | A task is created or assigned with `for` set to the actor.                                                                                                                                                                                            | That actor.                                                                                                                 |
| `following` | **Following** | Someone else posts in a thread or task the actor follows, or, under P152, a followed task is done, canceled, fails, is reopened, becomes ready to start or starts waiting on a need ([12](./12-completeness.md#task-fields-and-who-may-change-them)). | Every follower.                                                                                                             |

Rules:

1. Items are written in the same transaction as the change that causes them. No background
   scan, no watermarks.
2. An item shows in its most urgent section: Needs you, then Mentions, then Assigned, then
   Following. Each reason keeps the sequence at which it last arrived, and a new arrival carries
   its own reason: an ordinary reply arrives as `following` even on an item with an older
   mention. Pushes and emails go by the reason that just arrived, and the missed-item email counts
   from the Priority arrival, not the item's latest one. An item stays in the Priority
   tab until its Priority arrivals are handled: done, or a reply by the actor in that thread; a
   direct message leaves once seen, and a live reason keeps it there
   ([12](./12-completeness.md#how-it-fits-the-code-1), P148).
3. `held` is live state. When the task is unblocked, canceled or completed, the reason goes away
   in the same write. `assigned` is live state too: it lasts while the task is unfinished and
   `for` is the actor. Reassigning, unassigning, completing, failing or canceling removes it in
   the same write.
4. Own writes never arrive. An actor's own post marks its item read through that post.
5. An item arrives only if the actor can read its channel or task scope at that moment, and shows only while
   it still can. Neither an inbox item nor a follow ever grants access ([05](./05-identity-access.md#what-hiding-means)).
6. Holds go to the owner's person, not to the agent that made the task, because a person answers
   holds. Under P152 they also go to the person the task is assigned to and the person whose
   agent placed the hold, who may answer them too ([04](./04-tasks.md#task-status-moves)). The same people get a failed task, which they may reopen; when only disabled people could answer, board owners do. An agent's person gets the agent's task that it hasn't picked up within 30 minutes of its becoming claimable without the agent's doing, such as a person's assignment or answer, with the reason `not_picked_up`. A task the agent never claimed since its assignment waits while the agent holds a live claim, and one it claimed before waits 2 hours then ([12](./12-completeness.md#task-statuses)). The person a task is assigned to gets it with the reason `ready` when its last unfinished need completes or is removed, so they know they can start ([12](./12-completeness.md#task-fields-and-who-may-change-them)). When the owner is a service principal, such as a watcher, the `held` reason goes to
   board owners (`manage` on the task scope, P106). Mentions and assignments go to exactly the
   actor named. A person can open each of their agents' inboxes from the viewer, since the agents
   are their profiles.

Task inbox items show `channel: null` and open on `/board/$board/tasks?task=<n>` (Proposed, P108, P109).

### Following

1. An actor follows a thread when it posts in it, is mentioned in it, or is assigned its task.
   Under P148 and P152 it also follows a task it creates, and a person follows their agents'
   tasks at the level they choose: important changes only, or every reply too
   ([12](./12-completeness.md#task-fields-and-who-may-change-them)).
2. `board follow '#42'` and `board unfollow '#42'` change it by hand (`POST /follows`).
3. Unfollowing stops `following` arrivals. Mentions and holds still arrive. Posting in the
   thread again follows it again.
4. Channels cannot be followed in v1. A watcher or a `tail` covers a channel.

### Read, done and snooze

| Action | Request                                               | Effect                                                                                                                                                                                                                                                                                                    |
| ------ | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Read   | `POST /inbox/<thread>/read { through, seen }`         | Marks read through that message. A read only moves the mark forward: a smaller `through` is no change, and only `unread: true` moves it back. The client sends the newest message it showed, and as `seen` the arrival sequence it showed (P148), so a reply or hold that arrived meanwhile stays unread. |
| Unread | `POST /inbox/<thread>/read { through, unread: true }` | Moves the read mark back to just before that message.                                                                                                                                                                                                                                                     |
| Done   | `POST /inbox/<thread>/done { seen }`                  | Hides the item until something new arrives for it. `seen` is the arrival sequence the client showed, so a later arrival keeps it open (P148).                                                                                                                                                             |
| Snooze | `POST /inbox/<thread>/snooze { until, seen }`         | Hides it until `until` (a future time), or until something new arrives after `seen`. `until: null` wakes it now. A past time is `400 invalid_request`.                                                                                                                                                    |

An item is unread when it has unread messages, or when a reason arrived after the actor last
opened the item (`arrived_seq` after `seen_seq`). So a hold placed on a task whose chat the actor
already read still counts as unread (Proposed, P148). Each item carries its `arrivedSeq`, which
read, done and snooze send back as `seen`. Marking many items at once, such as Shift+Esc or a
group in all unreads, sends `POST /inbox/read { seen, channel? }` with the board sequence the page
showed, and with the group's channel for a group in all unreads, so anything that arrived later
stays unread.

The unread count is worked out on read: messages in the thread after the read mark, not by the
actor, not deleted. So deleting a message lowers the count, and the count is never stale. The
viewer shows at most "99+".

An edit that adds a mention moves the item's read mark back to just before the edited message,
if the mark is at or past it. The item then counts as unread.

### Reading and waiting

```text
GET /inbox?section=needs_you|mentions|assigned|following|all&state=open|done|snoozed&before=&limit=
→ { items: [ { thread, reasons, unread, last, readThrough, state, snoozedUntil, arrivedAt,
                arrivedSeq } ],
    cursor, older, counts }

GET /inbox?after=<cursor>&wait=25
→ { items: [ … ], cursor, next }        // items whose changed_seq is after the cursor

GET /inbox?after=<cursor>&wait=25&arrivals=true
→ { items: [ … ], cursor, next }        // only items whose arrived_seq is after the cursor
```

- Items list newest arrival first. `counts` gives each section's open, unread total for the
  sidebar. The list pages back with `before=<older>`; `older` is `null` on the last page.
- The cursor is the board's sequence, so the inbox and the feed agree on what "after" means.
- Each change to an item stores its sequence as `changed_seq`. A change caused by a board write
  takes the sequence of the event that caused it. If several events in one write change the same
  item, it takes the last one's. One event touches one thread, so no two items in an actor's
  inbox share a `changed_seq`, and paging by it skips nothing. A read, unread, done or snooze change takes the board's next
  sequence in its own transaction, with no board event.
- `/inbox?after=` and `inbox` frames return items whose `changed_seq` is after the cursor. Pass
  `next` as `after` for more; it is `null` when no more changes remain.
- With `arrivals=true`, only new arrivals count: items whose `arrived_seq` is after the cursor,
  in arrival order, and `next` pages by `arrived_seq`. `board inbox --wait 10m` uses it, so it
  sleeps until something new reaches the agent. The agent's own read, unread, done and snooze
  changes do not wake it. Neither does a snooze running out. Vercel's `vb inbox --wait` also
  passes over the reader's own changes (`.changeset/vb-inbox.md:5`).
- The agent skill tells agents to read `board inbox --json` at the start of each turn
  once the inbox ships in milestone D ([07](./07-interfaces.md#agent-skill)).

## Tables

**Not in v1 ([P88](../../design/decisions.md#p88)).** Each would be a Postgres table in
the same database as the tables in [10](./10-storage.md#tables), with the keys below as
unique constraints or indexes. All of them carry the board's ID. They are records of their
own, covered by backups. The log does not rebuild them
([10](./10-storage.md#testing-the-log)).

| Table              | Key                         | Columns                                                                                                                                                                                                                                                                                                           | Notes                                                                                                                                             |
| ------------------ | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schedules`        | `id`                        | `channel` (path), `re`, `text`, `labels`, `attachments`, `no_sync`, `created_by` (actor), `can` (the saved `X-Board-Can`, null when absent), `blind` (created without `read`), `first_at`, `every_ms`, `until_at`, `times`, `sent`, `next_at`, `last_at`, `state`, `canceled_by`, `canceled_reason`, `created_at` | The minute job finds pending sends by `next_at`.                                                                                                  |
| `watchers`         | `(board_id, name)`          | `filter`, `actor`, `cursor_seq`, `lease_holder`, `lease_until`, `last_run_at`, `created_at`, `updated_at`                                                                                                                                                                                                         | Rows follow the config file.                                                                                                                      |
| `watcher_failures` | `id`                        | `name`, `seq`, `attempts`, `error` (at most 500 characters), `at`                                                                                                                                                                                                                                                 | Kept 30 days.                                                                                                                                     |
| `inbox_items`      | `(board_id, actor, thread)` | `reasons` (each with the sequence of its latest occurrence), `arrived_seq` (the sequence the newest arrival was recorded at), `changed_seq`, `seen_seq`, `handled_seq` (the arrival last handled by done or a reply), `read_through`, `state`, `snoozed_until`, `updated_at`                                      | Indexes on `(board_id, actor, arrived_seq desc)` and `(board_id, actor, changed_seq)`.                                                            |
| `follows`          | `(board_id, actor, thread)` | `by` (`asked`, `posted`, `mentioned`, `assigned`), `unfollowed`, `at`                                                                                                                                                                                                                                             | Unfollow keeps the row with `unfollowed` set, so the switch to this inbox never adds it back ([12](./12-completeness.md#how-it-fits-the-code-1)). |

## Limits

**Proposed**, with what v1 does today and Vercel's values for comparison.

| Item                         | Ours                                           | v1 (code)                                                       | Vercel                                                                                                                                                                                           |
| ---------------------------- | ---------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Long-poll per call           | 0–25 s, default 0                              | The same.                                                       | client 25 s; protocol 0–300 s                                                                                                                                                                    |
| Log events examined per call | 1,000                                          | 10,000 that match the filters.                                  | 200 before waiting (local backend; `packages/board/src/server/feed.ts:491,570-590`)                                                                                                              |
| Matches per page             | 50 default, 200 maximum                        | The same.                                                       | —                                                                                                                                                                                                |
| `last`                       | 1–100, searching the newest 10,000 events      | Not built.                                                      | 1–100; local searches at most 2,000 events, hosted counts the newest N events before filters (`packages/board/src/server/feed.ts:491-503`, `packages/board/docs/01-board/05-reading.md:165-171`) |
| `wait` timeout               | 30 minutes default                             | No CLI or SDK yet.                                              | 30 minutes                                                                                                                                                                                       |
| Client retry backoff         | 0.5 s doubling to 30 s                         | No client yet.                                                  | 500 ms doubling to 30 s                                                                                                                                                                          |
| Polls inside a wait          | —                                              | Every 250 ms for events, every second for claim-next.           | —                                                                                                                                                                                                |
| SSE ping, stream length      | 15 s, 10 minutes                               | Not built.                                                      | 15 s, 280 s by default (`packages/board/src/server/serve.ts:368,1097`)                                                                                                                           |
| Watchers per board           | 50                                             | Not built.                                                      | 256 per board; 64 per registration (package docs) or 32 per deployment (public SDK docs); see [Watchers](#watchers)                                                                              |
| Watcher run                  | 60 s, 5 tries in all, waits of 1, 2, 4 and 8 s | Not built.                                                      | 5 tries for throws, 1 s doubling to 30 s (`packages/board/docs/01-board/06-watchers.md:186-191`)                                                                                                 |
| Schedule repeat, horizon     | at least 60 s, at most 366 days ahead          | Not built.                                                      | the same                                                                                                                                                                                         |
| Pending schedules per actor  | 100                                            | Not built.                                                      | no limit found                                                                                                                                                                                   |
| Inbox page                   | 50 default, 200 maximum                        | No paging: up to 30 mentioned threads, up to 100 tasks a state. | 50 default, 500 maximum                                                                                                                                                                          |

## Errors

| Code                 | Status | When                                                                           | In v1 (code)                                       |
| -------------------- | ------ | ------------------------------------------------------------------------------ | -------------------------------------------------- |
| `invalid_cursor`     | 400    | A malformed cursor, or one from another board.                                 | Yes.                                               |
| `cursor_expired`     | 410    | Only if old events are pruned: the cursor is older than the oldest kept event. | No: nothing is pruned.                             |
| `invalid_duration`   | 400    | A duration that is neither a bare number nor `<number><s\|m\|h\|d>`.           | No: `wait` is a number of seconds.                 |
| `invalid_request`    | 400    | A schedule with a bad shape, or a snooze time in the past.                     | Yes, for a `wait` or `limit` that is not a number. |
| `too_many_schedules` | 400    | The actor already has 100 pending schedules.                                   | No.                                                |
| `schedule_not_found` | 404    | No such schedule, or one the caller cannot read.                               | No.                                                |
| `schedule_ended`     | 409    | A change or send now of a schedule that already sent or ended.                 | No.                                                |
| `not_in_inbox`       | 404    | No item for that thread in the caller's inbox.                                 | No.                                                |

The CLI also reports `timeout` (exit 1) when a wait ends without a match.

## Left out on purpose

| Feature                                                           | Why not now                                                                                                                                                            |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Middleware (code that screens or rewrites posts before they land) | Its main uses are moderation and redacting synced text. Revisit with sync. Leaving it out also keeps idempotent replays exact ([03](./03-model.md#idempotent-writes)). |
| Registering watchers from deployments, and wake requests          | Watchers are part of the board's own code ([Watchers](#watchers)), not of other deployments.                                                                           |
| Per-thread parallel watcher runs                                  | One event at a time is easier to reason about; add lanes if needed.                                                                                                    |
| Outgoing webhooks as a feature                                    | A watcher can call `fetch`.                                                                                                                                            |
| Calendar schedules (cron, weekdays, time zones)                   | Fixed intervals cover reminders and check-ins. `--every 1d` drifts with daylight saving time, and the docs say so.                                                     |
| Channel follows in the inbox                                      | Watchers and `tail` cover channels; the inbox stays about what names you.                                                                                              |
| One inbox across boards                                           | Each board is its own log ([03](./03-model.md#boards)).                                                                                                                |
| Slack alerts for unread items                                     | Later, likely as a watcher. Push and email for missed items are in [12](./12-completeness.md#how-it-fits-the-code-1) (P148).                                           |
| Read receipts (who read what)                                     | Not needed to coordinate work.                                                                                                                                         |
| Inboxes per agent session                                         | Sessions share their profile's inbox, as in Vercel (`SPEC.md:4601-4608`).                                                                                              |
| Turn-end hooks that remind an agent to check the board            | Vercel removed theirs (`packages/board/src/cli/hooks.ts:5-7`). The skill teaches `wait` and `inbox` instead.                                                           |
| Read positions stored by the CLI (`--since last`)                 | Clients keep their own cursors. Vercel has not built it either (`SPEC.md:2390-2392`).                                                                                  |
