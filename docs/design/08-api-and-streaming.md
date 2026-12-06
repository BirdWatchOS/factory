# 08 · API and streaming

How clients and the runner talk to the control plane. It is **Proposed**
unless marked otherwise.

The decided facts that shape it:

- The work runs on its own. A client can leave and come back at any time.
- Postgres is the record (D10). Any member with access, on any device, sees
  the same session (D27).
- Live updates use Redis change signals on Upstash (D17, D18, D20).
- The web app uses this API under the [client boundary](./09-webapp.md#decided)
  (D21).

So the API is: **commands in, session state to open, an event stream to follow.**
No client ever holds anything the server needs.

T3 Code does all of this over one WebSocket. We use plain `POST`s plus SSE
instead, even though Vercel Functions now accept WebSockets. Why, and when we
would add a WebSocket: [realtime transport](./15-realtime-transport.md).

## Routes for clients

All under `apps/server`, as Next.js route handlers (Proposed). All need a
signed-in user. Access follows [security](./10-security.md#user-sign-in-and-access)
(Decided, D27; Proposed project access).

### Reads

| Route                                           | Returns                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/projects`                             | Projects the user can see.                                                                                                                                                                                                                                                                      |
| `GET /api/sessions?project=…&status=…&cursor=…` | Session summaries for the sidebar: title, status, harness, last activity, unread, members. No transcripts. Phase 1 keeps the sidebar live by polling this every ~10 s with an `ETag`. Later: one stream of summary changes per organization, with its own counter (T3 Code's `subscribeShell`). |
| `GET /api/sessions/:id`                         | **Session state**: session, members, turns, items (latest page), pending requests, `lastSeq`.                                                                                                                                                                                                   |
| `GET /api/sessions/:id/items?before=…`          | Older history pages. A history cursor is not an event seq.                                                                                                                                                                                                                                      |
| `GET /api/sessions/:id/events?after=<seq>`      | **Live stream** (SSE). See below.                                                                                                                                                                                                                                                               |
| `GET /api/items/:id/output`                     | Full command output (from Blob), on demand.                                                                                                                                                                                                                                                     |
| `GET /api/turns/:id/diff`                       | Diff for one turn, from its checkpoint (computed by the runner while saving and stored).                                                                                                                                                                                                        |
| `GET /api/sessions/:id/diff`                    | Diff of the whole session against its base commit.                                                                                                                                                                                                                                              |

### Commands

**Proposed (P28):** every command carries a client-made id (`clientId`),
scoped to the signed-in user. The command writes a `command_receipts` row in
the same transaction as its rows, events and outbox entries. This applies to
messages too; `harness_inputs.client_id` remains a correlation id.

The receipt stores `user_id`, `client_id`, `route`, `request_hash`,
`status_code`, `result` (jsonb) and `created_at`, with primary key
(`user_id`, `client_id`). A repeat with the same route and request hash
returns the stored status and result. A different route or body gets `409`.
A command that fails before commit leaves no receipt. The request hash skips
secret fields. Receipts hold only ids and the committed `seq` when the
command wrote events, never secrets, bodies or upload tokens. `bundleCleanup`
deletes receipts after 7 days. A retried `POST /api/attachments` returns the
same attachment id with a fresh upload token. For approvals and questions,
the first valid answer wins: a retry of that command with the same `clientId`
returns its receipt; a different answer gets `409`.

Commands return `202` with the ids they created. Commands that write session
events also return the **`seq` of the last event they committed**. The client
keeps its optimistic state until the stream reaches that `seq`, then drops
it (T3 Code's dispatch returns `{ sequence }` for the same reason). If the
HTTP request fails with no answer, the client resends it with the **same**
`clientId`, a bounded number of times.

After it commits, a command that adds events or a deliverable harness input row
publishes the session's [change signal](./15-realtime-transport.md#redis-change-signals),
so open streams and the runner see it at once (Decided, D20).

**Decided (D27):** command authorization follows the
[session access rules](./10-security.md#user-sign-in-and-access).

| Route                                          | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/sessions`                           | Create a session (project, harness (default `pi`, Decided, D40), model, offered permission mode, provider credential `credentialId`). Status `new`; no turn and no sandbox until the first message (Decided, D30).                                                                                                                                                                                                                                                                                          |
| `POST /api/sessions/:id/messages`              | Send a message, or **steer** with `mode: "steer"` under the [runner mechanics](./05-harness-adapters.md#the-runner), falling back to a normal message with no running turn (Decided, D22).                                                                                                                                                                                                                                                                                                                  |
| `POST /api/sessions/:id/interrupt`             | Stop the turn. `queued`: cancelled in the database with system `turn.ended`, outcome `cancelled`, and `save_status = skipped`; the runner is never involved. `starting`, `running` or `waiting_for_input`: an `interrupt` harness input row that names the turn and attempt, delivered first, with no workflow step in between. The [runner drops or interrupts](./05-harness-adapters.md#the-runner) according to whether the prompt was sent (Decided, D33). Pending requests of that turn are cancelled. |
| `POST /api/requests/:id/answer`                | Approve, deny, or answer a question. First valid answer wins. A retry of the winning command with the same `clientId` returns its receipt; a different answer gets `409` (Proposed, P28).                                                                                                                                                                                                                                                                                                                   |
| `POST /api/turns/:id/retry`                    | Queue a new turn under the [retry rules](./06-orchestration.md#lost-turns), returning its id idempotently by `clientId` (Decided, D22; Proposed, P28).                                                                                                                                                                                                                                                                                                                                                      |
| `POST /api/sessions/:id/members`               | Share the session under the [session-role rules](./10-security.md#user-sign-in-and-access) (Decided, D27).                                                                                                                                                                                                                                                                                                                                                                                                  |
| `POST /api/sessions/:id/credential`            | Switch provider credential (`credentialId`) for the next activation, as a session owner, under the [switching rules](./13-provider-credentials.md#choosing-a-credential-for-a-session) (Decided, D29).                                                                                                                                                                                                                                                                                                      |
| `POST /api/sessions/:id/archive` / `unarchive` | Every way in has a way out (a T3 Code rule).                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `POST /api/sessions/:id/stop`                  | Stop the sandbox now (state is already saved). The session becomes `stopped`.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `POST /api/attachments`                        | Get a short-lived upload URL; file bytes go straight to private Blob (the D21 exception). A retry returns the same attachment id with a fresh upload token; receipts never store tokens (Proposed, P28).                                                                                                                                                                                                                                                                                                    |
| `POST /api/credentials` …                      | Add, test, rename, revoke provider credentials. Values are write-only. Receipts never hold the submitted secret (Proposed, P28).                                                                                                                                                                                                                                                                                                                                                                            |

## The event stream

![Several members and devices (session owner on laptop and phone, an editor, a viewer) reading one session through the API: session state, then SSE after lastSeq](images/collaboration.png)
_Figure: every member with access, on any device, opens the same session:
session state first, then live events after their last `seq`. The sandbox
keeps working with nobody connected; roles follow
[security](./10-security.md#user-sign-in-and-access) (Decided, D27)._

### Opening a session (and reopening it later)

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant P as Postgres
  C->>A: GET /api/sessions/:id
  A->>P: one REPEATABLE READ transaction: session, items, pending requests, last_seq
  A-->>C: session state { …, lastSeq: 812 }
  C->>A: GET /api/sessions/:id/events?after=812 (SSE)
  loop while connected (up to ~5 min per request)
    Note over A: wait for the Redis change signal (or 2 s)
    A->>P: SELECT … WHERE session_id = $1 AND seq > $cursor ORDER BY seq LIMIT 500
    A-->>C: id: 813  event: item.text_appended  data: {…}
  end
  Note over C,A: The route ends before the Function limit.<br/>The client reconnects with Last-Event-ID = last seq it applied.
```

- **Session state first, then events after its `lastSeq`.** The route reads
  session, items, pending requests and `last_seq` in **one read-only
  `REPEATABLE READ` transaction**, so every read sees the same commit. (Under
  Postgres's default, each statement sees a newer commit: items could be read
  at seq 812 and `last_seq` at 813, and event 813 would be skipped for good.)
  Writers put items and events in one transaction too, so the items match
  the session state's `lastSeq` exactly.
- **SSE `id:` is the event `seq`.** On reconnect the client sends
  `Last-Event-ID` (or `?after=`) with the last `seq` it applied.
- **The route ends on purpose** a little before the Function's max duration
  and the client reconnects. That is normal, not an error.
- **If the cursor is too old** (events compacted away), the stream sends
  `session-state-required` and the client reloads the session state.
- **Many viewers:** each viewer is an independent reader of the same rows.
  Two people watching one session see the same `seq` order.

### Stream frames and housekeeping

Each SSE message is one `StreamFrame` from the planned `packages/contracts`
([15](./15-realtime-transport.md#keep-the-door-open)). Only `event` frames
carry an SSE `id:` and move the cursor.

| Frame                    | When                                                                                                                                                                                                                                                                                                       |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event`                  | One stored `SessionEvent`. `id:` is its `seq`.                                                                                                                                                                                                                                                             |
| `synchronized`           | Replay has reached the newest `seq`. The UI switches from "catching up" to "live".                                                                                                                                                                                                                         |
| `tail`                   | Live output of a running command: its newest ~4 KiB, which **replaces** the previous tail (`rev` counts up per item). A lossy preview: not stored as an event, no `seq`; the full output goes to Blob. After `synchronized`, the stream sends the current tail of every running command, then each change. |
| `reconnect`              | Sent just before the route ends on purpose, so the client does not count the close as a failure.                                                                                                                                                                                                           |
| `session-state-required` | The client is too far behind: more than 500 events or about 1 MiB to replay, or the events were compacted. It reloads the session state.                                                                                                                                                                   |
| `access-revoked`         | The user lost access. The client stops.                                                                                                                                                                                                                                                                    |

Housekeeping (from T3 Code's stream, `apps/server/src/socketHeartbeat.ts`,
`orchestration-v2/ThreadStream.ts`):

- A `: ping` comment every 15 s. The client treats about 35 s of silence as a
  dead connection.
- The session role is re-checked about every 10 s while the stream is open;
  losing it sends `access-revoked` under the [access rules](./10-security.md#user-sign-in-and-access)
  (Decided: D27; Proposed: interval).
- The route takes `?v=`; a client older than the server supports gets HTTP 426
  with the minimum version.
- A stream that is already open keeps running on the **old deployment** until
  it ends (up to the route's max duration). So event and schema changes stay
  backward compatible for at least that long (expand, then contract). Before a
  breaking change, we publish a drain signal on Redis: open streams send
  `reconnect` and close, and clients reconnect to the new deployment.
- One event's payload is capped (64 KiB proposed). Anything bigger becomes a
  pointer that the client fetches on demand.
- The handler `await`s each write, so a slow client slows only its own
  stream.
- Headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache,
  no-transform`.
- Clients read the stream with **fetch**, not `EventSource`: the cursor moves
  only after an event is applied, there is one retry owner, and mobile and
  desktop can send a bearer header.

### Who assigns `seq`

**Proposed (P24): only the API.** The runner creates most events, but the API
creates some too (`turn.queued`, `request.answered`, `turn.saved`, …), and a new activation's
runner starts fresh. So the runner cannot number events in the session's
`seq` space.

- The runner numbers **every event** with a **`runnerSeq`**: per activation,
  starting at 1, never reused, and the same on every retry even if the runner
  regroups events into different batches. It keeps one batch in flight at a
  time.
- In one transaction, under the session-row lock, the API drops the events at
  or below the activation's `acked_runner_seq` (already stored), takes `seq`
  numbers only for the rest
  (`UPDATE sessions SET last_seq = last_seq + $n WHERE id = $1 RETURNING last_seq`),
  stores and projects them, and raises `acked_runner_seq`. The reply returns
  it, and the runner forgets everything up to it. A batch that starts above
  `acked_runner_seq + 1` gets `409`, and the runner resends from there. So
  `seq` stays gap-free and a retry never applies an event twice.
- The row lock means transactions commit in `seq` order, so a reader reading
  `seq > cursor` never skips a row that commits late. The same lock serializes
  direct start (P25), `claimNextTurn` and `beginStop`
  ([06](./06-orchestration.md#waking-a-session)). Each holds it for one short
  transaction, and a session gets at most a few batches a second; risk test R9
  checks the contention.
- Never use a database-wide serial for a stream that clients tail: two
  transactions can commit out of order, and the reader would skip one for
  good.

### Why tail Postgres, and not a Workflow stream?

Workflow has resumable streams (`getWritable()` in steps,
`getRun(id).getReadable({ startIndex })`). We do not use them for the
timeline in phase 1:

- Most events come from the runner through the API. The few that workflow
  steps write (`activation.*`) also go to Postgres and publish a change
  signal; none go to a Workflow stream.
- A session spans many workflow runs (one per activation). A per-run stream
  would make clients hop between runs.
- A Workflow chunk index is not our event `seq`. Keeping two numbering
  systems in step is a bug farm.

Postgres is already the record. Each open stream waits for a **Redis
change signal** (`ses:<id>:events`, published by whichever writer committed:
an API route or a workflow step), then reads `events` by primary key and any
changed command-output tails. A check every 2 s covers a missed change signal.
The data always comes from Postgres; Redis only says "new events" (D17, D20,
[change signals](./15-realtime-transport.md#redis-change-signals)).

### Event envelope

```ts
interface SessionEvent<T extends string = string, P = unknown> {
  v: 1; // protocol version
  sessionId: string;
  seq: number; // per session, gap-free, starts at 1
  type: T; // e.g. "item.upserted"
  turnId?: string;
  at: string; // ISO time the API stored it
  actor?: { kind: "agent" | "user" | "system"; userId?: string };
  payload: P;
}
```

Event types are the shared Hatchery events every harness host emits (D38;
see [harness adapters](./05-harness-adapters.md#hatchery-events-proposed)),
plus ones the API and workflows create:

| Type                                                                                             | From                                                                                         |
| ------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `session.updated` (status, title, members, credential label)                                     | API / workflow                                                                               |
| `turn.queued`                                                                                    | API                                                                                          |
| `activation.started`, `activation.ready`, `activation.stopped`                                   | Workflow, under the [lease lifecycle](./06-orchestration.md#steps-and-waits) (Decided, D23). |
| `turn.ended` (queued cancellation or `lost`)                                                     | API / workflow, as system events (Decided, D25).                                             |
| `request.answered` (who answered, the answer; status stays `pending` until the harness takes it) | API                                                                                          |
| `request.expired` (the sandbox or runner was lost), `request.cancelled` (stop or archive)        | API / workflow, for every `pending` request (D45)                                            |
| `bundle.captured`                                                                                | Runner via API                                                                               |
| `turn.saved`                                                                                     | API, under the [saved milestone](./07-data-model.md#turns-and-the-timeline) (Decided, D25).  |

**Decided (D25), Proposed (P11):** turn end and saving are separate, and
the next turn normally waits for saving under the
[turn state machines](./07-data-model.md#turns-and-the-timeline).

**Decided (D33):** recovery of an unconsumed start follows the
[re-queue condition](./06-orchestration.md#waking-a-session).

## Routes for the runner

These routes are how a sandbox-hosted harness talks to our API (D37). The
Hatchery harness, function-hosted (D39), would write the same events and read
the same harness input directly, under the same contract (D38).

Called only from inside a sandbox. Authenticated by the **runner token** the
firewall adds to requests for our domain (see [security](./10-security.md#the-runners-channel-to-our-api)).
Every call carries the activation `generation`; old generations get `409`.

| Route                                    | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/runner/events`                | A batch of events, each with its `runnerSeq`. In one transaction: drop events already stored, assign session `seq`s, append events, upsert items/requests/turn rows, raise `acked_runner_seq` ([who assigns `seq`](#who-assigns-seq)). Then publishes the Redis change signal and, on `turn.ended`, resumes the `turn:<id>:end` hook. A late event cannot change a turn that already has an outcome (Decided, D33).                                                                                                              |
| `POST /api/runner/tail`                  | Newest output of a running command (about 4 KiB, at most once a second). Replaces the `command_output_tails` row and bumps its `rev`, only while the item is still running in the current generation. Publishes the session's events change signal; streams then send `tail` frames. Never stored as an event.                                                                                                                                                                                                                   |
| `GET /api/runner/harness-input`          | Long-poll (up to ~25 s) for harness input for this generation. The handler wakes on the Redis change signal `ses:<id>:harness-input` (plus a 2 s Postgres check as a safety net) and returns **every row that is deliverable and not yet acked**, interrupts first, then in the order they became deliverable. It selects by state, not by an id cursor, because a message can become deliverable after newer rows. A row returned twice is deduped by id in the runner. A row becomes `delivered` only when the runner acks it. |
| `POST /api/runner/harness-input/:id/ack` | Mark delivered / consumed. Old generations or turns that already have an outcome get `409`; a terminal turn's message cannot become consumed, and the [runner waits for success before sending](./05-harness-adapters.md#the-runner) (Decided, D33).                                                                                                                                                                                                                                                                             |
| `POST /api/runner/heartbeat`             | Turn id, the newest `runnerSeq` the runner has made (so the API can see a send backlog), a log tail. Not stored as an event.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `POST /api/runner/bundles`               | Get a scoped upload token for the next bundle; then report it uploaded. The API saves it under the [turn milestones](./07-data-model.md#turns-and-the-timeline) (Decided, D25).                                                                                                                                                                                                                                                                                                                                                  |
| `GET /api/runner/restore`                | Signed download URLs for the latest bundle and attachments.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `POST /api/runner/token`                 | (Codex token broker) a fresh short-lived access token for the provider credential pinned to this activation.                                                                                                                                                                                                                                                                                                                                                                                                                     |

Runner → API is one-way traffic out of the sandbox. The sandbox exposes no
ports in phase 1.

## Contracts package

**Proposed:** `packages/contracts` (planned; not created yet) will be the
single source of wire types for the API, the runner, the web app, and later
mobile and desktop.

**Decided (D56):** adapters use each harness's official protocol types.
They map those types to Hatchery's wire types; harness-native types never
leak into contracts (rules 11 and 12). See the [prepared runner guide](../server/runner.md).

| Contains                                                                                                                                                                 | Does not contain              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| Branded ids (`SessionId`, `TurnId`, `ItemId`, `RequestId`, …)                                                                                                            | Database code                 |
| Command payloads and results                                                                                                                                             | Harness-native types          |
| `SessionEvent` envelope and every event payload                                                                                                                          | React code                    |
| Item union (`user_message`, `assistant_message`, `reasoning`, `tool_call`, `command`, `file_change`, `web_search`, `plan`, `todo_list`, `subagent`, `request`, `notice`) | Credentials, bundle manifests |
| Harness capabilities, permission modes                                                                                                                                   |                               |
| Typed errors (`usage_limit` with reset time, `not_found`, `conflict`, …)                                                                                                 |                               |

**Proposed (P54):** request items and request event payloads preserve the
harness's option ids and labels unchanged (Decided, D45). Options may carry
`kind` (`allow_once`, `allow_always`, `reject_once`, `reject_always`) only
when the harness states it. The UI draws approvals from this data, never
from harness names (rule 8).

**Open (O2), recommendation:** Zod; no Effect anywhere since D56. **Proposed:** version envelopes
with `v`. Clients must ignore unknown event types and unknown fields, so old
clients survive new servers (T3 Code decodes unknown events as
`unknown-event` for the same reason).

## Client state rules (taken from T3 Code)

From `docs/internals/09_connection-runtime.md` in T3 Code, which we follow in
`packages/client-core`:

1. **One retry owner** per session stream. Backoff with jitter; reset only
   after the stream has stayed up.
2. **Apply, then advance.** Commit applied items and the cursor together.
   Never move the cursor past data not yet applied.
3. **Transport health is not data freshness.** "Connected" and "up to date"
   are separate states in the UI.
4. **Reconnect never replays commands.** Retrying a command is the command's
   own job, with its `clientId`.
5. **Cached state is readable offline** but must never look live, and never
   overwrite newer data on reconnect.
6. **A missing row in a summary list does not mean deleted.** Lists are
   partial.
