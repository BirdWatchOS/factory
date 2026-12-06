# 15 · Realtime transport: T3 Code's WebSocket, and what we do instead

T3 Code talks to its clients over one WebSocket. Hatchery does not, in
phase 1. This doc explains what T3 Code's socket does, how Hatchery covers each
of its jobs, why that still holds now that Vercel supports WebSockets, and when
we would add one.

Everything here is **Proposed** unless marked otherwise. Facts about Vercel
were read on 2026-12-05 and checked by a second agent against Vercel's docs
and changelog ([references](./references.md#realtime-transport-read-2026-12-05)).
T3 Code paths are under `_references/t3code/` at `cba2f06`.

![T3 Code: client and server share one WebSocket, and the server runs the harness as a child process. Hatchery: the web app POSTs commands and reads SSE from apps/server, which reads Postgres; the runner in the sandbox POSTs events and long-polls for harness input](images/transport-compare.png)
_Figure: T3 Code puts everything on one socket to one long-running process.
Hatchery splits the socket's jobs across plain HTTP calls, because API
requests are short-lived and the harness runs on another machine._

## What T3 Code's WebSocket does

| Part                     | What T3 Code does                                                                                                                                                                                                                                                         | Where                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **One socket**           | `GET /ws`, one socket per client per environment. All calls and streams share it.                                                                                                                                                                                         | `apps/server/src/ws.ts:4022`, `packages/client-runtime/src/rpc/session.ts:250`                                      |
| **Protocol**             | Effect RPC with JSON messages. About 234 request/response methods and 34 server-push streams. Nothing streams from client to server (terminal keystrokes are many small calls).                                                                                           | `packages/contracts/src/rpc.ts`, `orchestrationV2.ts:4294`                                                          |
| **Live session updates** | `subscribeThread`: a snapshot, **or** a replay of the events after the client's sequence number; then a `synchronized` marker (the client asks for it); then live events. A client too far behind (over 128 events or 1 MiB) gets a fresh snapshot instead of the replay. | `orchestrationV2.ts:4600-4670`, `ws.ts:1033-1183`, `orchestration-v2/ThreadStream.ts:18-23`                         |
| **Sidebar**              | `subscribeShell`: one stream with every project and thread summary.                                                                                                                                                                                                       | `orchestrationV2.ts:2713-2752`                                                                                      |
| **Live command output**  | `subscribeCommandOutput`: never stored, `replace` / `append` frames.                                                                                                                                                                                                      | `orchestration-v2/CommandOutputHub.ts`                                                                              |
| **Keep-alive**           | The server sends a JSON `Pong` every 20 s. The client drops the socket after 15 s of silence.                                                                                                                                                                             | `apps/server/src/socketHeartbeat.ts`, `client-runtime/src/rpc/protocol.ts:12`                                       |
| **Flow control**         | Ack windows per stream (terminal: 8 chunks or 64 KiB).                                                                                                                                                                                                                    | `apps/server/src/terminal/OutputProtocol.ts`                                                                        |
| **Auth**                 | Checked once at the upgrade, with a 5-minute ticket. Each call is checked against scopes. Revoking the session closes the socket.                                                                                                                                         | `ws.ts:4041,4067,4161-4175`                                                                                         |
| **Version check**        | A client on an old protocol gets HTTP 426 before the upgrade.                                                                                                                                                                                                             | `ws.ts:4028-4037`                                                                                                   |
| **More sockets**         | Browser preview (binary JPEG frames), a TCP tunnel, voice, device mirroring.                                                                                                                                                                                              | `apps/server/src/preview/`, `speech/stream.ts`                                                                      |
| **Server to harness**    | **Not a WebSocket.** The harness is a child process: JSON-RPC over stdio (Codex app-server), Pi's own JSONL RPC over stdio, the Agent SDK (Claude), ACP (Antigravity).                                                                                                    | `apps/server/src/orchestration-v2/Adapters/`, `packages/provider-pi/src/server/rpc.ts`, `apps/server/src/provider/` |

This works because T3 Code's server is **one long-running process** on your
machine. It holds every socket and every harness in memory, so pushing an event
to a client is a function call.

## What Hatchery does instead

Hatchery has no long-running server process. Each request lands on some Vercel
Function instance, which may stop after the request. The harness runs on
another machine, the sandbox. So we split the socket's jobs:

| Job                      | T3 Code                        | Hatchery                                                                                                                                         | Doc                                              |
| ------------------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------ |
| Commands                 | RPC call on the socket         | `POST` with a `clientId`; returns ids, plus the committed `seq` when it wrote session events; a repeat returns the stored result (Proposed, P28) | [08](./08-api-and-streaming.md#commands)         |
| Reads                    | RPC call                       | `GET`                                                                                                                                            | [08](./08-api-and-streaming.md#reads)            |
| Live updates             | server-push stream             | **SSE** that tails the `events` table by `seq`                                                                                                   | [08](./08-api-and-streaming.md#the-event-stream) |
| Reconnect                | replay after a sequence number | `Last-Event-ID` = last `seq` applied                                                                                                             | [08](./08-api-and-streaming.md#the-event-stream) |
| Many viewers             | in-process pub/sub             | each viewer reads Postgres when a Redis change signal arrives (Decided, D20)                                                                     | [change signals](#redis-change-signals)          |
| Server ↔ harness         | child-process stdio            | the runner in the sandbox: events out by `POST`, harness input by long-poll. Outgoing HTTPS only.                                                | [05](./05-harness-adapters.md#the-runner)        |
| Terminal, preview, voice | extra sockets                  | not in phase 1 ([00](./00-vision.md#non-goals-for-now))                                                                                          | —                                                |

**Decided (D21):** the web app uses `apps/server` under the
[API boundary](./09-webapp.md#decided).

Inside the sandbox, the runner talks to the harness exactly like T3 Code's
server does: child process, stdio, SDK or ACP. The difference is only between
the sandbox and the control plane, and between the control plane and clients.

**Decided (D24):** the runner keeps the harness open across turns during
the activation under the [harness lifetime rules](./05-harness-adapters.md#the-runner).

## Vercel supports WebSockets now. Why still SSE?

**Vercel Functions accept WebSocket connections** (public beta 2026-06-22,
generally available 2026-10-20). They need Fluid compute. In a Next.js route
handler you call `upgradeWebSocket()` from `@vercel/functions` (3.10.0 or later)
with the `ws` package.

That removes the old reason ("Vercel can't do WebSockets"), but not the reasons
that matter here:

1. **Same lifetime as SSE.** A WebSocket closes when the Function reaches its
   maximum duration: 300 s by default, at most 800 s on Pro, 1,800 s in beta.
   Clients reconnect every few minutes either way, so either way we need
   cursor-based resume.
2. **Fan-out is the same either way.** Each connection, SSE or WebSocket, is
   pinned to one Function instance, and the instance that stores a new event
   is usually not the one holding a viewer's connection. Either transport
   reads Postgres when a Redis change signal arrives ([change signals](#redis-change-signals)). So
   fan-out explains why we need Redis, not which transport to pick.
3. **Same billing for an open connection.** Memory is billed while it is open,
   CPU only while working, for SSE and WebSockets alike. (Our design adds a
   `POST` per command; people send a few a minute.)
4. **Our traffic is one-way.** People send a few commands a minute. Everything
   heavy flows from server to client. SSE is made for that. Commands as plain
   `POST`s get HTTP auth, logging, rate limits and retries for free.
5. **Simpler to build and test.** `upgradeWebSocket()` works only on Vercel, and
   local development needs `vc dev` instead of `next dev`. SSE is a normal
   streamed response everywhere. Two things to watch, both checked in risk test
   R9: over HTTP/1.1 (local dev, some proxies) a browser allows only about 6
   connections per host across all tabs, so many open tabs could hold up
   commands; and a proxy that buffers or compresses the stream can delay small
   frames and pings. Vercel serves HTTP/2, where one connection carries many
   streams.
6. **Works for later clients.** A fetch-based SSE reader works in browsers,
   Electron, and React Native with `expo/fetch`. (React Native has WebSocket
   built in but no `EventSource`.)

Points 1–3 make the two transports equal. Points 4–6 tip the choice to SSE.

What a WebSocket would buy us: one connection instead of `POST` + SSE, lower
latency for interrupts and approvals, and client-to-server streams. Phase 1
needs none of these. **(Proposed: P23.)**

Two Vercel features we looked at and do not use for this:

- **Workflow streams** (`getReadable({ startIndex })`) can be read by many
  clients and resumed. But a session spans many workflow runs, the cursor is a
  chunk index rather than our `seq`, and stream data expires 1–30 days after a
  run ends. See [08](./08-api-and-streaming.md#why-tail-postgres-and-not-a-workflow-stream).
- **Sandbox public ports** (up to 15). Anyone with the URL can reach them, and
  Vercel warns that WebSocket connections to them can close while the sandbox
  keeps running. Not a viewer transport.

## Keep the door open

The wire contract does not depend on the transport. T3 Code itself sends the
same thread items over a WebSocket and over SSE (guest view,
`apps/server/src/guest/http.ts`). In `packages/contracts`:

1. **`SessionEvent` stays the only domain envelope.** Nothing SSE-specific in
   it. On SSE, the `id:` line is the `seq`.
2. **A `StreamFrame` union wraps it:**
   - `{ kind: "event", event }`: the only frame that moves the cursor.
   - `{ kind: "synchronized", throughSeq }`: replay has caught up; the UI can
     show "live".
   - `{ kind: "session-state-required", reason }`
   - `{ kind: "tail", itemId, rev, text }`: the newest output of a running
     command, replacing the last one; a lossy preview from
     `command_output_tails`, kept out of the event log, with no `seq`.
   - `{ kind: "reconnect" }`: a planned close before the Function's time
     limit.
   - `{ kind: "access-revoked" }`
3. **One `Command` union** with `clientId` and typed results (`ids`, optional `seq`) and
   typed errors, plus a separate table that maps each command to its HTTP route.
   A later WebSocket would send `{ type: "command", id, command }` and get the
   same results.
4. **`client-core` has one interface:** `subscribe(input): AsyncIterable<StreamFrame>`.
   Phase 1 implements it with a **fetch-based SSE reader**, not the browser's
   `EventSource`:
   - the cursor moves only after an event is applied (`EventSource` resends
     the last event it _received_);
   - one client loop controls retries (`EventSource` retries on its own);
   - mobile and desktop can send a bearer header (`EventSource` cannot);
   - it works in React Native.

   A WebSocket implementation can be added behind the same interface later.

**Proposed (P28):** repeated commands return their stored result under the
[receipt rules](./08-api-and-streaming.md#commands).

## Redis change signals

**Decided:** we can use Redis whenever we need it (D17). Postgres stays the
record (D10), so Redis only carries **signals** and short-lived state. If Redis
loses a message, nothing is lost: the data is still in Postgres.

**Decided (D20): Redis change signals from phase 1.** Readers use
[change signals](./02-glossary.md#events-and-live-updates) to know when to read
Postgres. Redis carries no session content.

![A writer commits to Postgres, then publishes a hint on Upstash Redis; a reader on any Function instance wakes and reads the new rows from Postgres; a missed change signal is caught by a 2 s check](images/change-signal.png)
_Figure: commit first, then publish a change signal. The reader always reads
Postgres, so a missed change signal costs at most 2 s and loses nothing._

1. **Every write path publishes a change signal.** After any transaction
   that appends events (runner batches, member commands, workflow steps such
   as `activation.ready`)
   or replaces a command-output tail, the writer publishes on
   `ses:<id>:events` with the new `lastSeq` (the value of `sessions.last_seq`).
   After any transaction that makes a harness input row deliverable (direct start,
   interrupts, answers, and `prepareTurn` on the normal path), it publishes
   on `ses:<id>:harness-input`. One
   helper in `packages/db` commits and then publishes, so no write path can
   forget. **The runner never publishes:** it posts to the API, and the API
   route publishes a change signal after it commits.
2. **What a reader reads.** Each open SSE stream listens on its session's
   `events` channel; the runner's harness input long-poll listens on `harness-input`. On every
   wake-up, from a change signal or the 2 s check:
   - an SSE stream reads `events WHERE seq > cursor`, plus the session's running
     command-output tails whose `rev` is newer than the one it last sent;
   - the harness input long-poll reads every deliverable row not yet acked (by state,
     not by a cursor, see [08](./08-api-and-streaming.md#routes-for-the-runner)).

   A reader never skips a read because a change signal's `lastSeq` looks old:
   a command-output tail update carries no new `seq`.

3. **Subscribe, then read.** Every reader subscribes before its first read, so
   a change signal published between the two is not missed. Proposed: it
   waits at most about 500 ms for Redis to confirm the subscription; if Redis is slow or
   down, it reads at once and relies on the 2 s check. When the subscription
   is confirmed, at start or after a reconnect, it reads once more.
4. **Safety net.** A slow Postgres check (every 2 s) stays, because Redis
   pub/sub does not store messages: a change signal published while a reader was
   reconnecting is simply missed.
5. **Read at most every ~250 ms (Proposed).** During a busy turn, change signals
   come faster than that (a runner batch every 100–250 ms, plus command-output
   tails). A change signal that
   lands within 250 ms of the last read only marks the stream "dirty", and one
   read follows when the window ends. On each Function instance, the streams
   of one session share **one** read and fan the rows out locally, so 100
   viewers spread over 5 instances cost about 5 reads per window, not 100.
6. **Publishing never fails a write (Decided, D20).** Publish after the commit. If
   Upstash is slow or down, the publish is logged and dropped: the request
   still succeeds, and readers fall back to the 2 s check. If a reader's
   subscriber connection drops, it reconnects and keeps checking meanwhile.
7. **A change signal carries no content and no secret:** the session id in the channel
   name and at most a number (`lastSeq`). Only `apps/server` (API and
   workflow) holds the Upstash credentials. Sandboxes and browsers never talk
   to Redis.
8. **One subscriber connection per instance, closed when idle (Proposed).** A
   Function instance opens one subscriber connection when its first reader
   starts, shares it among all its readers, and closes it when the last one
   ends. Fluid compute can suspend or recycle an idle instance without
   warning, so a connection left open would leak on Upstash's side.

**On Upstash (D18):**

- **Publish** works over Upstash's REST API, so any route can publish a change
  signal with `@upstash/redis` (`redis.publish(channel, message)`, which returns how many
  subscribers got it).
- **Subscribe** needs a real Redis TCP connection (`ioredis` or `node-redis`
  with `REDIS_URL`); Upstash's REST endpoint cannot hold one. Hence rule 8:
  one shared subscriber connection per Function instance, subscribing to a
  session's channels only while a reader on that instance needs them.
- Pub/sub keeps no history: "messages published while the connection is not
  subscribed are not delivered later". That is why the 2 s Postgres check
  stays.
- **Not checked yet:** Upstash's connection limit per plan, its idle-connection
  timeout, and how pub/sub is billed (each publish is a command; whether each
  delivery to a subscriber also counts is unverified). Risk test R9 measures
  connections, change signals and reads before launch.
- Upstash also sells **Upstash Realtime** (Redis Streams with replay, made for
  Fluid compute). We do not need it: our log with replay is already in
  Postgres, and we only need the change signal.

This is also Vercel's own pattern for sharing state between Function
instances (its guides use Upstash Redis from the Marketplace with pub/sub). It
fixes two things without a WebSocket:

- **Latency.** An interrupt or an approval answer reaches the runner as soon as
  it is committed, instead of on the next poll.
- **Cost.** A quiet session costs one 2 s check per stream instead of a query
  every ~300 ms. A busy session is capped by the 250 ms read window and the
  shared read per instance (rules 5 and 8).

Other good uses, when we need them:

- **Presence:** who is viewing a session (`ses:<id>:viewers`, a short TTL per
  viewer). The runner's heartbeat reply can say "someone is watching", so it
  batches faster then.
- **Rate limits** per user and per runner.
- **A WebSocket later:** if we ever terminate WebSockets on `apps/server`,
  Redis pub/sub is how an event reaches the instance holding the socket.

Never in Redis: anything we must not lose (events, harness input rows, turns), and any
secret.

## When we would add a WebSocket (Open: O14)

| Need                                           | Why HTTP + SSE is not enough                                                                                                                                             | Options                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Interactive terminal** (also preview, voice) | Each keystroke needs a round trip well under 100 ms, in both directions, as a byte stream. A change signal plus HTTP is not built for that.                              | **(a)** A WebSocket on `apps/server` for the browser **and** an outgoing WebSocket from the runner, joined by Redis pub/sub (D17 makes this first-party; both sockets reconnect at the Function's time limit). **(b)** A relay that both sides dial out to (Cloudflare Durable Objects, Ably, Rivet); a browser-to-relay socket would need an exception to D21. **(c)** A public sandbox port: ruled out for the browser by D21 (open URL, sockets may drop, a prompt-injected agent shares the VM). Compare (a) and (b) in a risk test when the feature comes. Terminal bytes never go into the `events` table. |
| **Faster interrupts and approvals**            | Solved without a WebSocket by the [Redis change signal](#redis-change-signals) on the harness input long-poll.                                                           | Only if R9 still shows a problem: the runner holds an outgoing WebSocket to `apps/server`, and Redis signals new harness input rows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Many viewers per session**                   | Handled by the [Redis change signal](#redis-change-signals) (D20) with a 250 ms read window and one shared read per session on each instance (Proposed); R9 measures it. | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Measure first (risk test R9 in the [roadmap](./12-roadmap.md)). Add a WebSocket
when a number says we need one; the Redis change signal should make that rare.

## Latency we expect (estimates, not measured)

| Path                           | Hatchery (ready sandbox)                                                                                                                                                      | T3 Code (local)                                                                     |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Message to harness             | about 0.1–0.2 s with the Redis change signal: `POST`, one transaction, publish, long-poll wakes, runner (about 0.2–0.4 s polling every ~300 ms without it, the R9 comparison) | a few ms                                                                            |
| Interrupt reaches the harness  | about 0.1–0.2 s with the change signal (0.2–0.4 s polling every ~300 ms without it, the R9 comparison)                                                                        | tens of ms                                                                          |
| Text on screen                 | adds about 0.2–0.4 s (runner batch + `POST` + change signal); about 0.3–0.6 s with a 300 ms SSE poll                                                                          | T3 already releases text on a ~400 ms rhythm on purpose, so the difference is small |
| Stopped session, first message | adds 10–15 s for the sandbox, plus clone and install ([04](./04-sandbox-lifecycle.md#restore))                                                                                | —                                                                                   |

The message figure assumes the harness input row is deliverable as soon as it is
stored, through Proposed direct start (P25). The exact guard is in
[orchestration](./06-orchestration.md#waking-a-session); a `ready` sandbox alone
does not satisfy it. The comparison uses ~300 ms polling; production keeps
the 2 s safety check.

## What T3 Code's stream taught us (now in 08)

These came out of this comparison and are written into
[API and streaming](./08-api-and-streaming.md):

- **Only the API assigns `seq` (Proposed, P24).** The runner numbers its own
  events with `runnerSeq` per activation; the API drops repeats and assigns
  the session event numbers.
- **SSE housekeeping:** a heartbeat comment every 15 s, a `synchronized` frame,
  a planned `reconnect` frame, a size-based `session-state-required`, a session-role
  re-check, a version check with HTTP 426, and a cap on event size.
- **Commands that write session events return the `seq`** they committed,
  so the client knows when to
  drop its optimistic state.
- **A sidebar stream** across sessions (phase 1: poll the list).
- **Live command output** as `tail` frames read from `command_output_tails`,
  kept out of the event log. Full output goes to Blob.
