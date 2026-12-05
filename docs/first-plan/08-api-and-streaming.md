# 08 · API and streaming

How clients and the runner talk to the control plane. It is **Proposed**
unless marked otherwise.

The decided facts that shape it:

- The work runs on its own. A client can leave and come back at any time.
- Postgres is the record. Any member, on any device, sees the same session.
- Live updates use Redis doorbells on Upstash (D17, D18, D20).

So the API is: **commands in, a snapshot to open, an event stream to follow.**
No client ever holds anything the server needs.

T3 Code does all of this over one WebSocket. We use plain `POST`s plus SSE
instead, even though Vercel Functions now accept WebSockets. Why, and when we
would add a WebSocket: [realtime transport](./15-realtime-transport.md).

## Routes for clients

All under `apps/server`, as Next.js route handlers. All need a signed-in user
and a membership check.

### Reads

| Route | Returns |
| --- | --- |
| `GET /api/projects` | Projects the user can see. |
| `GET /api/sessions?project=…&status=…&cursor=…` | Session summaries for the sidebar: title, status, harness, last activity, unread, members. No transcripts. Phase 1 keeps the sidebar live by polling this every ~10 s with an `ETag`. Later: one stream of summary changes per workspace, with its own counter (T3 Code's `subscribeShell`). |
| `GET /api/sessions/:id` | **Snapshot**: session, members, turns, items (latest page), open requests, `lastSeq`. |
| `GET /api/sessions/:id/items?before=…` | Older history pages. A history cursor is not an event seq. |
| `GET /api/sessions/:id/events?after=<seq>` | **Live stream** (SSE). See below. |
| `GET /api/items/:id/output` | Full command output (from Blob), on demand. |
| `GET /api/turns/:id/diff` | Diff for one turn, from its checkpoint (computed by the runner at settlement and stored). |
| `GET /api/sessions/:id/diff` | Diff of the whole session against its base commit. |

### Commands

Every command carries a client-made id (`clientId`). Sending the same id twice
returns the first result. (T3 Code: command receipts.) Commands return `202`
with the ids they created and the **`seq` of the last event they committed**.
The client keeps its optimistic state until the stream reaches that `seq`, then
drops it (T3 Code's dispatch returns `{ sequence }` for the same reason). If a
request fails with no answer, the client resends it with the **same**
`clientId`, a bounded number of times.

After it commits, a command that adds events or a deliverable inbox row rings
the session's [doorbell](./15-realtime-transport.md#redis-doorbells), so open
streams and the runner see it at once.

| Route | Does |
| --- | --- |
| `POST /api/sessions` | Create a session (project, harness, model, permission mode, credential). |
| `POST /api/sessions/:id/messages` | Send a message. Queues a turn, or **steers** the running one if `mode: "steer"` and the harness can. A steer with no running turn becomes a normal message. |
| `POST /api/sessions/:id/interrupt` | Stop the turn. `queued`: cancelled in the database; the runner is never involved. `starting`, `running` or `waiting_for_input`: an `interrupt` inbox row that names the turn and attempt, delivered first, with no workflow step in between. The runner handles it in order with the prompt: if the prompt has not reached the harness, it is dropped; if it has, the harness is interrupted. Open requests of that turn are cancelled. The runner ignores an interrupt for a turn or attempt that is no longer current. |
| `POST /api/requests/:id/answer` | Approve, deny, or answer a question. First valid answer wins; later ones get `409`. |
| `POST /api/turns/:id/retry` | Retry a lost or failed turn. |
| `POST /api/sessions/:id/members` | Share the session. |
| `POST /api/sessions/:id/archive` / `unarchive` | Every way in has a way out (a T3 Code rule). |
| `POST /api/sessions/:id/sleep` | Stop the sandbox now (state is already saved). |
| `POST /api/attachments` | Get an upload URL; the file goes straight to Blob. |
| `POST /api/credentials` … | Add, test, rename, revoke provider credentials. Values are write-only. |

## The event stream

![Several members and devices (owner on laptop and phone, an editor, a viewer) reading one session through the API: snapshot, then SSE after lastSeq](images/collaboration.png)
*Figure: every member, on any device, opens the same session: a snapshot first,
then live events after their last `seq`. Editors' commands carry their author;
viewers only watch. The sandbox keeps working with nobody connected.*

### Opening a session (and reopening it later)

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant P as Postgres
  C->>A: GET /api/sessions/:id
  A->>P: one REPEATABLE READ transaction: session, items, open requests, last_seq
  A-->>C: snapshot { …, lastSeq: 812 }
  C->>A: GET /api/sessions/:id/events?after=812 (SSE)
  loop while connected (up to ~5 min per request)
    Note over A: wait for the Redis doorbell (or 2 s)
    A->>P: SELECT … WHERE session_id = $1 AND seq > $cursor ORDER BY seq LIMIT 500
    A-->>C: id: 813  event: item.text_appended  data: {…}
  end
  Note over C,A: The route ends before the Function limit.<br/>The client reconnects with Last-Event-ID = last seq it applied.
```

- **Snapshot first, then events after its `lastSeq`.** The snapshot route
  reads session, items, open requests and `last_seq` in **one read-only
  `REPEATABLE READ` transaction**, so every read sees the same commit. (Under
  Postgres's default, each statement sees a newer commit: items could be read
  at seq 812 and `last_seq` at 813, and event 813 would be skipped for good.)
  Writers put items and events in one transaction too, so the snapshot's items
  match its `lastSeq` exactly.
- **SSE `id:` is the event `seq`.** On reconnect the client sends
  `Last-Event-ID` (or `?after=`) with the last `seq` it applied.
- **The route ends on purpose** a little before the Function's max duration
  and the client reconnects. That is normal, not an error.
- **If the cursor is too old** (events compacted away), the stream sends
  `snapshot-required` and the client reloads the snapshot.
- **Many viewers:** each viewer is an independent reader of the same rows.
  Two people watching one session see the same `seq` order.

### Stream frames and housekeeping

Each SSE message is one `StreamFrame` from `packages/contracts`
([15](./15-realtime-transport.md#keep-the-door-open)). Only `event` frames
carry an SSE `id:` and move the cursor.

| Frame | When |
| --- | --- |
| `event` | One stored `SessionEvent`. `id:` is its `seq`. |
| `synchronized` | Replay has reached the newest `seq`. The UI switches from "catching up" to "live". |
| `tail` | Live output of a running command: its newest ~4 KiB, which **replaces** the previous tail (`rev` counts up per item). A lossy preview: not stored as an event, no `seq`; the full output goes to Blob. After `synchronized`, the stream sends the current tail of every running command, then each change. |
| `reconnect` | Sent just before the route ends on purpose, so the client does not count the close as a failure. |
| `snapshot-required` | The client is too far behind: more than 500 events or about 1 MiB to replay, or the events were compacted. It reloads the snapshot. |
| `access-revoked` | The user lost access. The client stops. |

Housekeeping (from T3 Code's stream, `apps/server/src/socketHeartbeat.ts`,
`orchestration-v2/ThreadStream.ts`):

- A `: ping` comment every 15 s. The client treats about 35 s of silence as a
  dead connection.
- Membership is re-checked about every 10 s while the stream is open.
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

**Only the API.** The runner creates most events, but the API creates some too
(`turn.queued`, `request.answered`, `turn.settled`, …), and a new activation's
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
  the fast path, `claimNextTurn` and `beginStop`
  ([06](./06-orchestration.md#waking-a-session)). Each holds it for one short
  transaction, and a session gets at most a few batches a second; spike S9
  checks the contention.
- Never use a database-wide serial for a stream that clients tail: two
  transactions can commit out of order, and the reader would skip one for
  good.

### Why tail Postgres, and not a Workflow stream?

Workflow has resumable streams (`getWritable()` in steps,
`getRun(id).getReadable({ startIndex })`). We do not use them for the
timeline in phase 1:

- Most events come from the runner through the API. The few that workflow
  steps write (`activation.*`) also go to Postgres and ring the doorbell; none
  go to a Workflow stream.
- A session spans many workflow runs (one per activation). A per-run stream
  would make clients hop between runs.
- A Workflow chunk index is not our event `seq`. Keeping two numbering
  systems in step is a bug farm.

Postgres is already the record. Each open stream waits for a **Redis
doorbell** (`ses:<id>:events`, rung by whichever writer committed: an API route
or a workflow step), then reads `events` by primary key and any changed tails.
A slow check every 2 s covers a missed bell.
The data always comes from Postgres; Redis only says "new events" (D17, D20,
[doorbells](./15-realtime-transport.md#redis-doorbells)).

### Event envelope

```ts
interface SessionEvent<T extends string = string, P = unknown> {
  v: 1;              // protocol version
  sessionId: string;
  seq: number;       // per session, gap-free, starts at 1
  type: T;           // e.g. "item.upserted"
  turnId?: string;
  at: string;        // ISO time the API stored it
  actor?: { kind: "agent" | "user" | "system"; userId?: string };
  payload: P;
}
```

Event types are the runner's (see [harness adapters](./05-harness-adapters.md#hatchery-events-proposed))
plus ones the API itself creates:

| Type | From |
| --- | --- |
| `session.updated` (status, title, members, credential label) | API / workflow |
| `turn.queued`, `turn.cancelled` | API |
| `activation.started`, `activation.ready`, `activation.stopped` | Workflow |
| `request.answered` (who answered) | API |
| `bundle.captured` | Runner via API |
| `turn.settled` | API, in the transaction that stores the bundle |

## Routes for the runner

Called only from inside a sandbox. Authenticated by the **runner token** the
firewall adds to requests for our domain (see [security](./10-security.md#the-runners-channel-to-our-api)).
Every call carries the activation `generation`; old generations get `409`.

| Route | Does |
| --- | --- |
| `POST /api/runner/events` | A batch of events, each with its `runnerSeq`. In one transaction: drop events already stored, assign session `seq`s, append events, upsert items/requests/turn rows, raise `acked_runner_seq` ([who assigns `seq`](#who-assigns-seq)). Then rings the Redis doorbell and, on `turn.ended`, resumes the `turn:<id>:end` hook. |
| `POST /api/runner/tail` | Newest output of a running command (about 4 KiB, at most once a second). Replaces the `item_live_tail` row and bumps its `rev`, only while the item is still running in the current generation. Rings the session's events doorbell; streams then send `tail` frames. Never stored as an event. |
| `GET /api/runner/inbox` | Long-poll (up to ~25 s) for inbox items for this generation. The handler wakes on the Redis doorbell `ses:<id>:inbox` (plus a 2 s Postgres check as a safety net) and returns **every row that is deliverable and not yet acked**, interrupts first, then in the order they became deliverable. It selects by state, not by an id cursor, because a message can become deliverable after newer rows. A row returned twice is deduped by id in the runner. An item becomes `delivered` only when the runner acks it. |
| `POST /api/runner/inbox/:id/ack` | Mark delivered / consumed. |
| `POST /api/runner/heartbeat` | Turn id, the newest `runnerSeq` the runner has made (so the API can see a send backlog), a log tail. Not stored as an event. |
| `POST /api/runner/bundles` | Get a scoped upload token for the next bundle; then report it uploaded. |
| `GET /api/runner/restore` | Signed download URLs for the latest bundle and attachments. |
| `POST /api/runner/token` | (Codex token broker) a fresh short-lived access token for the session's credential. |

Runner → API is one-way traffic out of the sandbox. The sandbox exposes no
ports in phase 1.

## Contracts package

`packages/contracts` is the single source of wire types for the API, the
runner, the web app, and later mobile and desktop.

| Contains | Does not contain |
| --- | --- |
| Branded ids (`SessionId`, `TurnId`, `ItemId`, `RequestId`, …) | Database code |
| Command payloads and results | Harness-native types |
| `SessionEvent` envelope and every event payload | React code |
| Item union (`user_message`, `assistant_message`, `reasoning`, `tool_call`, `command`, `file_change`, `web_search`, `plan`, `todo_list`, `subagent`, `request`, `notice`) | Credentials, bundle manifests |
| Harness capabilities, permission modes | |
| Typed errors (`usage_limit` with reset time, `not_found`, `conflict`, …) | |

**Proposed:** TypeScript + Zod, versioned with `v` in each envelope. Clients
must ignore unknown event types and unknown fields, so old clients survive new
servers (T3 Code decodes unknown events as `unknown-event` for the same
reason). **Open:** Effect Schema instead, which would make vendoring T3 Code's
contract shapes easier but commits the whole stack to Effect.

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
