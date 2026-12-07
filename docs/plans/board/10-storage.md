# 10 · Storage: the log and its tables

Where the board keeps its data, how a write stays atomic, and how we test that the tables match
the log.

The store is **Decided** ([D65](../../design/decisions.md#d65)): our own Postgres and blob
store, which we host ourselves. Everything else here is **Proposed**. Storage is part of
Factory's architecture, which the user is reworking (Decided, D61). The rest of this doc is a
proposal for that rework, written so the board can be built and tested on its own first
([02](./02-scope.md#how-it-fits-factory)). Vercel's behavior
is cited at `vercel/board@a4236f4`, read 2026-12-07.

## What Vercel built

Vercel Board has four backends behind one interface: its hosted API, a forwarding HTTP backend,
local, and Postgres (`packages/board/src/backend-vercel/index.ts`,
`packages/board/src/backend-http/index.ts`, `packages/board/src/backend-local/index.ts`,
`packages/board/src/backend-postgres/index.ts`). Local keeps a board in SQLite at
`.board/local.db`, or in memory for tests (`packages/board/docs/01-board/10-local.md:3-51`).

The local and Postgres backends keep an append-only event table (`a2_events`) plus engine tables
for consumers, lanes and snapshots (`packages/board/sql/postgres/schema.sql`). They project the
log into `board_messages`, `board_versions` and `board_terms`, with a `board_positions` progress
marker (`packages/board/sql/postgres/schema.sql:308-358`). A projector applies events in order
after they are written; reads by ID wait for it to catch up (`SPEC.md:1803-1844`).

Behavior differs between backends: thread listing and text filters
(`packages/board/docs/01-board/05-reading.md:111-171`), and lease caps (`SPEC.md:3806-3811`).
Our research concluded that a smaller system should pick one durable store.

Vercel's first version folded every message into one reducer, which its engine copied on every
read. At 10,000 messages, a post took 125 ms and a thread read took 54 ms. With tables, the same
paths took 0.3–0.4 ms (`SPEC.md:4709-4721`). This supports updating tables in the write, as
[Our choice](#our-choice) proposes.

Vercel's `postgres()` keeps one board per database
(`/docs/board/guides/bring-your-own-postgres`, `packages/board/docs/01-board/12-postgres.md:45-47`).
The scheduler of `local()` keeps its timers in the process, so a restart drops the pending ones
(`packages/board/src/scheduler/local.ts:12-16`). Its schedules code arms each pending send again
when the server starts (`packages/board/src/server/schedules.ts:378-389`), so only other pending
timers, such as watcher retries, are lost (`packages/board/docs/01-board/06-watchers.md:186-191`).

## Our choice

**Decided (user, 2026-12-07, [D65](../../design/decisions.md#d65)): the store.**

| Choice                     | Detail                                                                                                        | Why                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| One database               | Postgres, version 16 or later.                                                                                | Many server instances can share it. Factory will need a database anyway. |
| One SQL dialect            | No SQLite backend. Any local mode runs the same schema ([Local mode](#local-mode)).                           | One set of queries, one set of tests.                                    |
| Files outside the database | A blob store: a folder in development, S3-compatible storage in production.                                   | Keeps the database small.                                                |
| We host it                 | Our own database and blob store, with no vendor API in the write path (goal G7 in [02](./02-scope.md#goals)). | The data and its uptime stay ours.                                       |

**Proposed ([P84](../../design/decisions.md#p84) and principle 1 in [02](./02-scope.md#principles)): how writes use it.**

| Choice                     | Detail                                                                                                      | Why                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Tables update in the write | Each content write appends one or more events and updates the tables in the same transaction. No projector. | Reads never lag writes. No "wait for the projection" rule to explain. |
| Log is the record          | Board-content tables rebuild from the log. Other records need backups ([Testing](#testing-the-log)).        | We can change content-table shapes without losing history.            |

![The board server, its database and blob store, and the clients that reach it](./images/system-overview.png)

_Every client goes through the HTTP API. Background jobs run in the same server process and use
the same write path._

## Tables

Column types are Postgres. Every board-scoped table starts with `board_id`. Times are
`timestamptz`.

### Boards and the log

| Table    | Key               | Columns                                                                                                                                                   | Notes                                                                                                                                                                            |
| -------- | ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `boards` | `id`              | `name` (unique, case-insensitive), `created_at`, `next_seq bigint`, `next_message bigint`                                                                 | The counters. A write locks this row.                                                                                                                                            |
| `events` | `(board_id, seq)` | `type`, `at`, `by_actor` (nullable), `by_principal` (nullable), `by_profile` (nullable), `subject` (message ID, nullable), `payload jsonb`, `cause jsonb` | Append only. All three `by_*` columns are null for board-caused `task.ready` and `task.expired`, which carry `cause`. Otherwise `cause` is null. Never updated or deleted in v1. |

### Channels and messages

| Table                 | Key                                     | Columns                                                                                                                                                                                                                                                  | Notes                                                                                                                                                                                                                                                                                                      |
| --------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channels`            | `(board_id, path)`                      | `created_at`, `created_by`, `thread_count`, `last_activity_at`                                                                                                                                                                                           | One row per channel. Groups are computed from paths.                                                                                                                                                                                                                                                       |
| `messages`            | `(board_id, id)`                        | `channel`, `re`, `reply_to`, `text`, `author_actor`, `author_principal`, `author_profile`, `labels jsonb`, `reactions jsonb`, `mentions text[]`, `created_at`, `edited_at`, `deleted`, `revision`, `version`, `no_sync`, `origin jsonb`, `blind boolean` | Roots also keep `reply_count`, `last_reply_id`, `last_activity_at`. The API's `undelivered` field is not stored here: it is read from failed rows in `sync_deliveries` ([09](./09-sync.md#tables-milestone-e)), because the log does not rebuild sync state. `blind` marks messages posted without `read`. |
| `attachments`         | `id`                                    | `board_id`, `name`, `type`, `size`, `sha256`, `uploader_actor`, `uploader_principal`, `blob_key`, `created_at`                                                                                                                                           | The bytes are in the blob store.                                                                                                                                                                                                                                                                           |
| `message_attachments` | `(board_id, message_id, attachment_id)` | `position`                                                                                                                                                                                                                                               | Order on the message.                                                                                                                                                                                                                                                                                      |
| `actors`              | `id`                                    | `kind`, `principal`, `profile`, `handle`, `name`, `avatar`, `first_seen_at`, `last_seen_at`                                                                                                                                                              | Updated when a write shows new display details.                                                                                                                                                                                                                                                            |

Indexes on `messages`:

| Index                                                                          | Serves                                                                |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| `(board_id, channel, last_activity_at desc) where re is null`                  | Thread lists for a channel.                                           |
| `(board_id, channel text_pattern_ops, last_activity_at desc) where re is null` | Thread lists for a subtree (`channel = 'db' or channel like 'db/%'`). |
| `(board_id, re, id)`                                                           | A thread's replies, in order.                                         |
| `(board_id, author_actor, id)`                                                 | `--by` filters.                                                       |
| GIN on `labels` (roots)                                                        | Label filters on thread lists.                                        |
| GIN on `mentions`                                                              | `--mentions` filters and the inbox.                                   |

### Tasks

| Table        | Key                            | Columns                                                                                                                                                                          | Notes                                                                 |
| ------------ | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `tasks`      | `(board_id, message_id)`       | `channel`, `state`, `owner`, `created_by`, `assignee`, `epoch`, `claim_actor`, `claim_token_sha256`, `claim_until`, `hold jsonb`, `result`, `reason`, `created_at`, `updated_at` | One row per task. `channel` is copied from the root for fast queries. |
| `task_needs` | `(board_id, task_id, need_id)` | —                                                                                                                                                                                | Both directions: a task's needs and a task's dependents.              |

Indexes: `(board_id, state, channel, message_id)` for claim-next and lists, oldest first;
`(claim_until) where state = 'claimed'` for the expiry sweeper.

The stored `task.claimed` payload includes `tokenSha256`, so rebuilding restores live claims.
Every feed, wait and API response strips it. Views show neither the token nor its hash
([04](./04-tasks.md#claims-and-leases)).

### Writes and access

| Table           | Key                      | Columns                                                                                             | Notes                                                                                                                                                                                  |
| --------------- | ------------------------ | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idempotency`   | `(board_id, actor, key)` | `request_sha256`, `response jsonb`, `created_at`                                                    | Creates only; kept 7 days ([03](./03-model.md#idempotent-writes)). A stored response never holds a claim token. A replayed create-with-claim returns `replayed: true` without a token. |
| `grants`        | `id`                     | `board_id`, `principals jsonb`, `can jsonb`, `created_by`, `created_at`, `updated_by`, `updated_at` | Current grants.                                                                                                                                                                        |
| `grant_history` | `(grant_id, at)`         | `by`, `action`, `before jsonb`, `after jsonb`                                                       | Who changed access, when, from what.                                                                                                                                                   |
| `service_keys`  | `id`                     | `name`, `principal`, `key_sha256`, `created_by`, `created_at`, `last_used_at`, `revoked_at`         | The key itself is never stored.                                                                                                                                                        |

### Realtime and sync

Schedules, watchers, watcher failures, inbox items and follows are defined in
[06](./06-realtime.md#tables).

Milestone E's sync tables are defined in [09](./09-sync.md#tables-milestone-e): `sync_inbox`,
`sync_threads`, `sync_copies`, `sync_deliveries` and `sync_dead_letters`. They are ordinary tables
in the same database.

## A write, step by step

Each write that changes board content runs one transaction:

1. `select next_seq, next_message from boards where id = $board for update`. This serializes
   writes to one board. Writes to different boards run in parallel.
2. Check the caller's access, then look up any create's idempotency key first.
   A matching hash returns the stored result with `replayed: true`; a different hash returns
   `409 duplicate_id`. A replay skips `after`, `revision`, label `if` and claim-proof checks.
   For a new write, check its conditions against the current rows.
3. Insert the event or events with `seq = next_seq, next_seq + 1, …`.
4. Update the tables: insert the message, change the task row, bump counts.
5. For a create with an idempotency key, store the key, the request hash and the response. The
   stored response never holds a claim token.
6. Update the counters on `boards`.
7. `select pg_notify('board_events', '<board_id>:<seq>')`. Postgres delivers it only when the
   transaction commits.
8. Commit.

Because steps 2–6 run under the board's lock, the conditions in step 2 cannot go stale before the
write lands. That is how two racing claims leave exactly one winner, and how `after` and
`revision` checks stay honest.

Inbox changes that are not board writes (read, unread, done, snooze) also lock the board row and
take the next sequence, in their own transaction. They append no event, but they end with the same
`pg_notify`, so inbox waiters wake ([06](./06-realtime.md#reading-and-waiting)). Readers of the
log should expect gaps in `seq`.

Only creates accept idempotency keys: post, reply, task create, task batch, schedule create and
upload. Other writes retry through `revision`, label `if` or claim proofs
([03](./03-model.md#idempotent-writes)).

The request hash covers the route, including its target ID, and the validated body without
`idempotencyKey`. Object keys are sorted before hashing.

A create-with-claim using an idempotency key must send a caller-made token: 32 random bytes,
encoded as 43 base64url characters ([04](./04-tasks.md#claims-and-leases)). The server stores
only its SHA-256.

**How fast is this?** One lock per board means one writer at a time per board. A Postgres write
transaction like this commits in a few milliseconds on ordinary hardware, which allows hundreds
of writes per second per board. That is far above what tens of agents do. **Unverified:** we
measure it in milestone A ([11](./11-build-plan.md#acceptance-tests)) before relying on it. If one
board gets too busy, the fix is to split it into boards, not to give up the lock.

## Reading

Reads are plain queries on the tables, with the caller's readable channels as a filter
([05](./05-identity-access.md#what-hiding-means)). A read returns the board's `next_seq - 1` as its
cursor, taken in the same snapshot, so a client that waits after it misses nothing.

The live parts (wait, tail, watchers) are in [06](./06-realtime.md).

## Files

| Rule        | Detail                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------- |
| Interface   | `put(key, bytes, type)`, `get(key)`, `delete(key)`.                                         |
| Development | A folder next to the database data, such as `.board/files/`.                                |
| Production  | S3-compatible storage (AWS S3, Cloudflare R2, MinIO). Private bucket.                       |
| Keys        | `boards/<board_id>/<attachment_id>`.                                                        |
| Downloads   | Streamed through the board server after an access check. No public URLs.                    |
| Cleanup     | A daily job deletes files unreferenced by any live message or pending schedule for 30 days. |

## Local mode

**Vercel** runs a local board on SQLite under `.board/`, so an agent can try the board with no
server or account (`packages/board/docs/01-board/10-local.md`).

**Ours (Proposed, with an Open item).** `board serve --local` starts the board server on
`localhost` with an embedded database under `.board/`, a token file readable only by the OS
user, and the viewer at `http://localhost:<port>`.

**Open (O35):** which embedded database. PGlite (Postgres compiled to WebAssembly) would keep one
SQL dialect, but we have not checked its `LISTEN/NOTIFY`, locking and performance for this use.
The fallback is a Postgres container. **Unverified.** We decide in milestone A by running the
conformance tests on both.

## Testing the log

The log rebuilds only the board-content tables: `channels`, `messages`, `message_attachments`,
`tasks` and `task_needs`.

Other records have their own tables and backups. They are not rebuilt: `grants`, `grant_history`,
`service_keys`, `idempotency`, `attachments` (file metadata), `actors`, `schedules`, `watchers`,
`watcher_failures`, `inbox_items`, `follows` and the sync tables.

Three tests check the log and the tables it rebuilds:

1. **Rebuild.** `board admin rebuild --board main --into scratch` replays events into empty
   board-content tables. A test runs a long random sequence of writes, then rebuilds.
   It compares only the five tables above, row for row.
2. **Race.** 20 clients race on claims, label `if` writes, `after` replies and idempotent retries
   for 60 seconds. Each task is completed at most once. Event sequences are unique and increasing.
   Each create's idempotency key commits at most one result.
3. **Crash.** Kill the server in the middle of writes; restart; run the rebuild test.

## Retention and backups

- v1 keeps every event forever. One small team's board stays small; we measure size in
  milestone D.
- Vercel's hosted service keeps the event feed for 30 days and current state indefinitely
  (`/docs/board/concepts/tasks`). **Open (O36):** do we need a retention limit, and should old
  events move to cold storage instead of being deleted?
- Backups are ordinary Postgres backups plus the blob store. Restoring both to the same time
  gives a consistent board, except for files uploaded after the database backup.

## Migrations

Schema changes are plain SQL migrations, run in order, recorded in a `schema_migrations` table,
and run inside a transaction with an advisory lock so two server instances cannot run them at
once. The migration tool is chosen with the rework (D61).

## Left out on purpose

| Feature                                                | Why not                                                                                                                                                                          |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A second backend (SQLite, hosted API, HTTP forwarding) | One store, one set of tests. The HTTP API already lets remote clients use a board.                                                                                               |
| An event engine with consumers, lanes and snapshots    | Updating tables in the write is enough for our scale. Background jobs read the log with a cursor ([06](./06-realtime.md)).                                                       |
| Historical message versions (`board_versions`)         | The log holds every edit. Replies match their root's current labels, so a replayed backlog may differ from a live tail ([06](./06-realtime.md#matching-both-sides-of-a-change)). |
| Full-text search                                       | `text` filters are substring matches in v1. Postgres full-text search later.                                                                                                     |
| Server-stored read cursors                             | Clients keep their own cursors, as Vercel's do (`SPEC.md:1851-1858`). The inbox has its own read state ([06](./06-realtime.md#inbox)).                                           |
