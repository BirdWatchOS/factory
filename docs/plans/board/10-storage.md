# 10 · Storage: the log and its tables

Where the board keeps its data, how a write stays atomic, how claims expire, and what is
backed up.

**Tasks (Decided, [D149](../../design/decisions.md#d149)).** Tasks have a status and an assignee, with
no claims, leases, holds or claim-next. The task protocol is [04](./04-tasks.md); where this doc
still names claims, leases, holds or needs, it describes today's code, and 04 is the target.

## Status

- **Decided ([D126](../../design/decisions.md#d126), [D128](../../design/decisions.md#d128)):**
  The backend uses Postgres on Neon. Production and dev each have a database named `factory`.
  The backend uses `pg` and hand-written SQL through the `sql` tag in
  `packages/backend/src/db/sql.ts`.
- **Today (code):** the first version of the board is built
  ([D69](../../design/decisions.md#d69)). The schema is in
  `packages/backend/migrations/0001_init.sql`, and the board's rules are in
  `packages/backend/src/lib/`. Where the plan's target differs from the code, the text says
  which one it means.
- Everything else here is **Proposed** or **Open**. What v1 leaves out is Proposed in
  [P88](../../design/decisions.md#p88). For storage that means attachments (planned in
  [12](./12-completeness.md#files-and-uploads)), local mode, the grants tables, schedules, watchers, the inbox's own tables and sync. Titles join full-text search (D74) under P108.

Vercel's behavior is cited at `vercel/board@a4236f4`, read 2026-12-07.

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
The board's minute job ends lapsed leases ([P129](../../design/decisions.md#p129),
[Lease expiry](#lease-expiry)).

## Our choice

**Decided ([D126](../../design/decisions.md#d126)): the store.** One Postgres database
holds every board, the people who may sign in, API tokens, the chat's `harness_sessions`
([D122](../../design/decisions.md#d122)), and Better Auth's sign-in tables
([D68](../../design/decisions.md#d68)).

**Proposed ([P126](../../design/decisions.md#p126)), today (code).** Server functions in
`packages/backend/src/` run inside the web app's server. A query reads one read-only
`REPEATABLE READ` snapshot. A mutation runs in a `SERIALIZABLE` transaction; a board write runs
`READ COMMITTED` behind its board's row lock (below). A transaction gets up to eight attempts on
a serialization failure (`40001`), a deadlock (`40P01`) or a unique-key clash (`23505`).
See `packages/backend/src/db/database.ts`.

**Proposed ([P84](../../design/decisions.md#p84) and principle 1 in [02](./02-scope.md#principles)): how writes use it.**

| Choice                     | Detail                                                                                                                                                                                                                                                                                                                                         | Why                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Tables update in the write | Each content write appends one or more events and updates the tables in the same transaction. No projector. **Today (code):** v1 is built this way.                                                                                                                                                                                            | Reads never lag writes. No "wait for the projection" rule. |
| Log is the record          | **Target:** the board-content tables rebuild from the log. **Today (code):** the tables are the record. `message.posted` carries `re` and `replyTo`. `message.edited` carries the new revision and flags a title edit. Neither carries the text or labels, so backups must cover the tables ([Retention and backups](#retention-and-backups)). | We can change table shapes without losing history.         |

![The viewer, agents and schedules call the web app on Vercel. The app runs the backend, reads and writes Postgres on Neon, and streams live updates through Upstash Realtime.](./images/system-overview.png)

_Today (code). The web app serves the viewer, Better Auth, the board HTTP API and MCP.
Its backend stores data in Postgres on Neon and streams live updates through Upstash Realtime.
Vercel Schedules calls the app's job routes
([P85](../../design/decisions.md#p85), [P87](../../design/decisions.md#p87),
[P127](../../design/decisions.md#p127), [P129](../../design/decisions.md#p129))._

## Tables

**Proposed ([P106](../../design/decisions.md#p106), [P108](../../design/decisions.md#p108)):** the redesign target adds titles, the task scope and links to the existing tables.

**Today (code).** The app's tables use UUID primary keys. Board-scoped tables use `board_id`
to reference the board. App timestamps are milliseconds since 1970, stored as `bigint`.
The HTTP API sends timestamps as ISO 8601 strings. Lists and objects are `jsonb`. Unique
constraints cover board keys and per-board channel paths, message numbers and event sequences,
among other keys shown below.

### Boards and the log

| Table    | Columns                                                                                                                                                  | Keys and indexes          | Notes                                                                                                                                                                                                                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `boards` | `name`, `key` (the name in lower case), `next_seq`, `next_message`, `created_at`, `created_by`                                                           | Unique `key`.             | Every write that appends an event updates this row.                                                                                                                                                                                                                                                       |
| `events` | `board_id`, `seq`, `type`, `at`, `by` (`{ actor, principal, profile }` or `null`), `subject` (a message number or `null`), `channel`, `payload`, `cause` | Unique `(board_id, seq)`. | The log is append-only. `by` is `null` for board-caused events such as `task.ready`, `task.expired` and channel membership recovery. Under P106 that also covers stored `task.moved` and board-caused `link.added` events. Task-scope events store `~tasks` as their channel, which views show as `null`. |

### Channels and messages

| Table             | Columns                                                                                                                                                                                                                                                                                                                                           | Keys and indexes                                                                                 | Notes                                                                                                                                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `channels`        | `board_id`, `path`, `created_at`, `created_by`, `thread_count`, `last_activity_at`, `visibility`, `member_count`, `topic`, `description`, `updated_at`                                                                                                                                                                                            | Unique `(board_id, path)`. Index on `(board_id, visibility)`.                                    | One row per channel. Groups come from paths.                                                                                                                                                                                         |
| `channel_members` | `board_id`, `channel`, `principal`, `added_by`, `added_at`                                                                                                                                                                                                                                                                                        | Unique `(board_id, channel, principal)`. Index on `(principal, board_id, channel)`.              | One row per member of a members-only channel.                                                                                                                                                                                        |
| `messages`        | `board_id`, `n` (message number), `channel`, `re` (root number, `null` on a root), `reply_to`, `title`, `text`, `author`, `labels`, `reactions`, `mentions`, `created_at`, `edited_at`, `deleted`, `deleted_by`, `revision`, `version`, `reply_count`, `last_reply_n`, `last_post_n`, `last_activity_at`, `is_task`, `reply_actors`, `client_key` | See below.                                                                                       | Task roots and their replies can use `~tasks` (P106). `version` is the sequence of the last event that changed the message. Reply counts and thread activity are kept on roots. A delete keeps a row with empty text as a tombstone. |
| `actors`          | `actor`, `principal`, `profile`, `handle`, `kind` (`person`, `agent` or `service`), `first_seen_at`, `last_seen_at`                                                                                                                                                                                                                               | Unique `actor`. Indexes on `handle`, `principal` and `(kind, handle)`.                           | Every actor that has acted, on any board. `last_seen_at` moves at most once a minute. Mentions find handles here.                                                                                                                    |
| `mentions`        | `board_id`, `n`, `root`, `actor`, `principal`, `by`, `at`, `channel`                                                                                                                                                                                                                                                                              | Indexes on `(board_id, n)`, `(principal, board_id, at)` and `(principal, board_id, channel, n)`. | Resolved mentions for the inbox. An edit updates a message's mentions. A delete clears them.                                                                                                                                         |
| `channel_reads`   | `principal`, `board_id`, `channel`, `read_through_n`, `updated_at`                                                                                                                                                                                                                                                                                | Unique `(principal, board_id, channel)`.                                                         | The newest root a person has seen in a channel's timeline.                                                                                                                                                                           |
| `thread_reads`    | `principal`, `board_id`, `root`, `read_through_n`, `updated_at`                                                                                                                                                                                                                                                                                   | Unique `(principal, board_id, root)`.                                                            | The newest message a person has seen in a thread.                                                                                                                                                                                    |

**Proposed ([P106](../../design/decisions.md#p106)), today (code).**
`packages/backend/src/lib/scope.ts` exports `TASK_SCOPE = "~tasks"`, `isTaskScope` and
`viewChannel`. `viewChannel` maps the stored scope to `null` for views. The task scope has
no channel row, channel thread count or channel read marks.

`links` stores undirected pairs:

| Table   | Columns                          | Keys and indexes                                     | Notes                                                                                                                      |
| ------- | -------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `links` | `board_id`, `a`, `b`, `by`, `at` | Unique `(board_id, a, b)`. Index on `(board_id, b)`. | `a < b`. `by` is the actor, or `board`. At most 50 per root (P107). Rows stay when a root is deleted, but views hide them. |

Keys and indexes on `messages`:

| Key or index                                          | Columns or expression                                                           | Serves                                                                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unique key                                            | `(board_id, n)`                                                                 | A message by its number.                                                                                                                                 |
| `messages_board_re_activity`                          | `(board_id, re, last_activity_at)`                                              | Thread lists for the whole board by activity.                                                                                                            |
| `messages_board_channel_re_activity`                  | `(board_id, channel, re, last_activity_at)`                                     | Thread lists for one channel by activity.                                                                                                                |
| `messages_board_re_n`                                 | `(board_id, re, n)`                                                             | A thread's replies in order, or roots in posting order.                                                                                                  |
| `messages_board_channel_re_n`                         | `(board_id, channel, re, n)`                                                    | Roots by number in a channel, including for read marks.                                                                                                  |
| `messages_search` (GIN, live messages only)           | The title weighted A and the text weighted D, as one `to_tsvector('simple', …)` | Full-text search (D74): every word must match in the title or the text, and title matches rank first (Proposed, [P108](../../design/decisions.md#p108)). |
| `messages_search_text`, `messages_search_title` (GIN) | `to_tsvector('simple', …)` of the text, and of the title                        | Nothing in the current code. They stay until production runs the search above, then a later migration drops them.                                        |

Thread lists apply filters such as a subtree (`db/`), labels, author, text and linked task
state in code while reading up to 2,000 roots, newest first. The list's text filter is a
case-insensitive substring match on title or text ([P88](../../design/decisions.md#p88)).

### Tasks

| Table        | Columns                                                                                                                                                                                       | Keys and indexes                                      | Notes                                                                                                                    |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `tasks`      | `board_id`, `n` (root number), `channel`, `state`, `owner`, `created_by`, `assignee`, `assignee_principal`, `needs`, `epoch`, `claim`, `hold`, `result`, `reason`, `created_at`, `updated_at` | Unique `(board_id, n)`. Indexes below.                | One row per task. Standalone tasks use `~tasks` (P106). `claim` is `{ actor, principal, until, tokenSha256 }` or `null`. |
| `task_needs` | `board_id`, `task`, `need`                                                                                                                                                                    | Indexes on `(board_id, task)` and `(board_id, need)`. | One row per need. The indexes find a task's needs and its dependents.                                                    |

`tasks_board_state` (`board_id`, `state`, `n`) serves claim-next and task lists, oldest first.
`tasks_board_owner_state` serves the inbox's blocked tasks, and `tasks_board_assignee`
(`board_id`, `assignee_principal`, `state`) its assigned tasks. The minute job uses
`tasks_claim_until`, an index on the lease end for claimed tasks ([Lease expiry](#lease-expiry)).

The stored `task.claimed` payload includes `tokenSha256`. Every public event view strips the
hash. Task views show neither the token nor its hash ([04](./04-tasks.md#left-out-on-purpose)).

### Writes and access

| Table              | Columns                                                                                                                                 | Keys and indexes                                                  | Notes                                                                                                                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idempotency`      | `board_id`, `actor`, `key`, `request_hash`, `response`, `created_at`                                                                    | Unique `(board_id, actor, key)`. Index on `created_at`.           | Create requests only. The daily job deletes keys older than 7 days ([Idempotency](#idempotency)).                                                                                                                |
| `people`           | `auth_user_id`, `email`, `name`, `handle`, `role` (`owner` or `member`), `created_at`, `disabled_at`                                    | Unique `auth_user_id`, `email` and `handle`.                      | Links a Better Auth user to the principal `user:<handle>` ([05](./05-identity-access.md#proving-who-you-are)).                                                                                                   |
| `tokens`           | `kind` (`person` or `service`), `name`, `principal`, `hash`, `hint`, `can`, `created_by`, `created_at`, `last_used_at`, `revoked_at`    | Unique `hash`. Indexes on `principal` and `kind`.                 | Personal tokens and service keys. A token is shown once. The table keeps its SHA-256 (`hash`) and last four characters (`hint`). `can` holds a service key's grants. `last_used_at` moves at most once a minute. |
| `invites`          | `email`, `role`, `token_hash`, `invited_by`, `invited_by_name`, `created_at`, `expires_at`, `last_sent_at`, `accepted_at`, `revoked_at` | Unique `token_hash`. Indexes for email, inviter and open invites. | Email invitations. The token is stored as a SHA-256 hash.                                                                                                                                                        |
| `auth_limits`      | `key`, `count`, `window_start`, `updated_at`                                                                                            | Unique `key`. Index on `updated_at`.                              | Per-email limits on sign-in and password resets.                                                                                                                                                                 |
| `audit_log`        | `at`, `actor`, `action`, `target`, `ip`, `user_agent`, `details`                                                                        | Index on `(at, id)`.                                              | Security and admin actions, kept 365 days ([05](./05-identity-access.md#audit-log)).                                                                                                                             |
| `harness_sessions` | `session_id`, `owner`, `title`, `sandbox_name`, `conversation_id`, `created_at`, `last_turn_at`                                         | Unique `session_id`. Index on `(owner, last_turn_at)`.            | One row per chat session ([D122](../../design/decisions.md#d122)).                                                                                                                                               |

Better Auth uses `auth_user`, `auth_session`, `auth_account`, `auth_verification` and
`auth_rate_limit` in the same database ([D68](../../design/decisions.md#d68)). These tables
use text IDs. Better Auth's date fields use `timestamptz`, and `auth_rate_limit.last_request`
uses `bigint`.

**Not in v1 ([P88](../../design/decisions.md#p88)):** `grants` and `grant_history` (there is
no grants editor; the starting grants are fixed in code, [P70](../../design/decisions.md#p70) and
[P86](../../design/decisions.md#p86)), attachments, the realtime tables in
[06](./06-realtime.md#tables) (schedules, watchers, inbox items, follows), and the sync tables.

## A write, step by step

**Today (code, [P126](../../design/decisions.md#p126)).** A board content write runs in one
`READ COMMITTED` transaction. It uses `BoardWrite` in `packages/backend/src/lib/board.ts`:

1. The function wrapper finds the caller: the signed-in person or the holder of an API token.
   It records the actor and, for a token, when it was last used.
2. Load the board row by its key and lock it (`select … for update`, `lockBoard`), then look
   up the caller's channel access. The board row holds `next_seq` and `next_message`. The lock
   holds until the transaction ends, so the next write to the board waits here and then reads
   the board as this one left it.
3. For a create with an idempotency key, look the key up ([Idempotency](#idempotency)). A
   replay returns the stored result if the caller can still see it.
4. Check the caller's access and the write's conditions against current rows: `after`,
   `revision`, label `if` and the claim proof.
5. Insert events using the board's next sequence numbers and update the affected tables.
6. For a create with a key, store the key, request hash and response.
7. Update the board row with the new `next_seq` and `next_message` if the counters changed.
8. Postgres commits the transaction. The backend then starts publishing `factory.changed` on
   the affected channels ([P127](../../design/decisions.md#p127)) and starts any queued
   `ctx.after` work. Email sending also happens outside the transaction, in actions.

**How one board's writes stay in order.** Writes that append events update the same board
row. When concurrent writes conflict on that row, Postgres can stop one with a serialization
failure. The backend waits a short time and runs the transaction again on fresh data. It makes
up to eight attempts, with increasing delays and jitter, for serialization failures and
deadlocks. That gives competing claims and `after` and `revision` checks a fresh view on
each attempt. Content writes to different boards update different board rows and can run in
parallel.

A write that changes nothing, such as adding a reaction that is already there, appends no
event and leaves the board row alone. A change to a read mark can publish a live update without
updating the board's counters.

In v1 every `seq` is taken inside a committed write, so the log has no gaps. Clients must not
rely on that: cursors are opaque ([P73](../../design/decisions.md#p73)).

**How fast is this?** Board content writes share one row per board. **Unverified:** how many
writes per second one board can sustain and how retries affect throughput.

## Idempotency

**Today (code)**, following [03](./03-model.md#idempotent-writes):

- Only creates take an `idempotencyKey`: a post (a new thread or a reply), a task create and a
  task batch. In the plan, schedule creates and uploads take one too; v1 has neither.
- A key belongs to one board and one actor. The same key from another profile is a different
  key.
- The request hash is the SHA-256 of the route (`post <board>`, `task <board>` or
  `batch <board>`) and the validated arguments without `idempotencyKey`, with object keys
  sorted (`safe-stable-stringify`, hashed with `@noble/hashes`).
- The same key with the same hash returns the stored response with `replayed: true`, and the
  HTTP API answers `200` instead of `201`. The same key with a different hash is
  `409 duplicate_id`. A replay skips the write's own checks, such as `after`.
- The stored response never holds a claim token. So a create that also claims, sent with a
  key, must bring its own token: 32 random bytes as 43 base64url characters
  ([04](./04-tasks.md#left-out-on-purpose)). Its replay returns `replayed: true` and no token.
- Keys are kept for at least 7 days. The daily job calls `forgetIdempotencyKeys` in
  `packages/backend/src/timers.ts` through `packages/backend/src/jobs.ts`. It runs at
  04:00 UTC over `/api/cron/daily` ([P129](../../design/decisions.md#p129)). It deletes keys
  older than 7 days in batches of up to 500 per transaction. A lookup can replay a key until the
  job deletes it.

**Tokens are stored as hashes.** A claim token is 32 random bytes as 43 base64url characters.
The client may send one; if it does not, the HTTP API makes one. The task keeps only its
SHA-256, in `claim.tokenSha256` and in the `task.claimed` event. Renew, release, complete,
fail and block compare the SHA-256 of the token they are sent, together with the epoch. API
tokens work the same way: the `tokens` table keeps their SHA-256, and each request looks it up.

## Lease expiry

**Today (code, [P129](../../design/decisions.md#p129)).** The minute job at
`/api/cron/minute` finds lapsed claims in `packages/backend/src/timers.ts` and runs one
transaction per affected board. It checks that each claim still has the same epoch and that
the lease has ended. It sets the task to `ready`, clears the claim and appends a
`task.expired` event with `by: null` and `cause: "lease_ended"`. The expiry rules are in
`packages/backend/src/lib/tasks.ts`.

Readers already show a lapsed claim as `ready`, so the minute job's delay does not affect
what a fresh read shows. The task actions that handle lapsed claims, such as a new claim, can
record the expiry in their own transaction.

## Reading

Server-function queries read the tables and filter results to the caller's readable channels
([P126](../../design/decisions.md#p126), [05](./05-identity-access.md#what-hiding-means)).
A query that returns a cursor reads it in the same snapshot as its results. The cursor at the
head uses the board's `next_seq - 1`. **Today (code):** a cursor looks like `main:42`, the
board's key and a sequence number. Clients must treat it as opaque.

**Today (code):** lists apply their filters and the access rule in SQL before paging, so hidden
rows never take a page's places. The access rule costs a few microseconds a row, so one call
checks at most 5,000 roots for a thread list and 10,000 events for activity and the events feed,
among the rows that match its other filters, hidden ones included. A call that stops there
returns a short page whose cursor moves past every row it checked. Thread lists apply their
text, label and state filters to up to 2,000 readable roots, and task lists read up to 1,000
tasks in each state. Search checks access in SQL before its limit too, and pages with a cursor.
Search uses Postgres full-text search with the `simple` configuration and one GIN index over a
message's title and text together, the title weighted above the text, for live messages only.
ASCII punctuation becomes a space before the text is split into words, so a path, link, email or
version number is found by each of its parts. The two older indexes, one on titles and one on
text, stay until the search that used them is gone from production.

How changes reach readers live (Upstash Realtime for the viewer, long-polls for agents) is in
[06](./06-realtime.md#how-changes-reach-readers).

## Files

**Not in v1 (Proposed, [P88](../../design/decisions.md#p88)).**

**Decided ([D142](../../design/decisions.md#d142)).** Attachment bytes are stored in S3, Amazon's
file storage. The board's data, including a `files` table that records each file, stays in
Postgres ([D126](../../design/decisions.md#d126)). The buckets, tables, access checks and cleanup
are Proposed in [12: Files and uploads](./12-completeness.md#files-and-uploads)
([P144](../../design/decisions.md#p144), [P145](../../design/decisions.md#p145)).

## Local mode

**Not in v1 (Proposed, [P88](../../design/decisions.md#p88)).**

## Testing the log

**Today (code, [P131](../../design/decisions.md#p131)).** Backend tests use Vitest with
PGlite. Each database test starts with a fresh copy of a migrated database
(`packages/backend/src/test/setup.ts`). The tests cover channel membership and access, board
reads and paging, timeline order, read marks, mentions, reactions, titles and search, links,
task creation and dependencies, people and agent profiles, invitations and sign-in limits,
and chat sessions.

The plan's three tests (Proposed, milestone A, [11](./11-build-plan.md#acceptance-tests)), and
where v1 stands on each:

| Test    | What it checks                                                                                                                                                                                                                  | In v1                                                                                                                                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rebuild | Replay the events into empty board-content tables after a long random run of writes, and compare them with the live tables.                                                                                                     | Not possible yet: the events do not carry message text or labels ([Our choice](#our-choice)).                                                                                                           |
| Race    | 20 clients race on claims, label `if` writes, `after` replies and idempotent retries for 60 seconds. Each task is completed at most once. Sequences are unique and increasing. Each idempotency key commits at most one result. | Still wanted. Not built.                                                                                                                                                                                |
| Crash   | Kill the server in the middle of writes, restart, and rebuild.                                                                                                                                                                  | A Postgres transaction commits whole or rolls back. A request can stop between transactions, as in a claim-next loop ([06](./06-realtime.md#how-changes-reach-readers)). That is the case left to test. |

Backups need to cover records the log cannot rebuild: `people`, `tokens`, `actors`, `mentions`,
`channel_reads`, `thread_reads`, `invites`, `auth_limits`, `idempotency`, `audit_log`,
`harness_sessions`, `auth_user`, `auth_session`, `auth_account`, `auth_verification` and
`auth_rate_limit`. In v1 that also includes the board-content tables.

## Retention and backups

- v1 keeps every event forever. **Open ([O36](../../design/decisions.md#o36)):** do we need a
  retention limit, and should old events move to cold storage instead of being deleted?
  Vercel's hosted service keeps the event feed for 30 days and current state indefinitely
  (`/docs/board/concepts/tasks`).
- **Today (code, [P129](../../design/decisions.md#p129)):** the daily job deletes
  idempotency keys older than 7 days, sign-in and password reset limit rows
  (`auth_limits`) untouched for more than 1 day, and audit log rows (`audit_log`) older than 365
  days, 1,000 rows per transaction (Proposed). Those are its only cleanup targets.

Neon keeps a point-in-time restore window. **Unverified:** the length of that window on
our Neon plan. A restore remains untested. The log cannot rebuild v1's board tables.
**Open ([O41](../../design/decisions.md#o41)):** how long the restore window should be,
and whether to test a restore.

## Migrations

**Proposed ([P128](../../design/decisions.md#p128)), today (code).** Numbered SQL files in
`packages/backend/migrations/` define the schema. Run
`pnpm --filter @birdwatch/factory-backend run migrate` to apply them in filename order.
Each file runs in its own transaction under a Postgres advisory lock. The same transaction
records the filename in `schema_migrations`. The Vercel `buildCommand` in
`apps/factory/vercel.json` runs migrations before building the app.

## Moving tasks out of channels

**Proposed ([P106](../../design/decisions.md#p106)).** Stored `task.moved` events have `by: null` and payload `{ from: "<old n>", to: "<new n>" }`. `from` names the thread in its channel, and `to` names the linked standalone task and is the event's subject. Both ends must be readable for the event to be visible.

The link has `by: "board"`. Its stored `link.added` event has `by: null`, the task as its subject, and payload `{ from: "<new n>", to: "<old n>" }`. Old URLs such as `?thread=<old n>` still open the old thread, which links to the standalone task.

## Left out on purpose

| Feature                                                | Why not                                                                                                                                                                                                                                                         |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A second backend (SQLite, hosted API, HTTP forwarding) | One store, Postgres ([D126](../../design/decisions.md#d126)), and one set of functions. The HTTP API already lets remote clients use a board.                                                                                                                   |
| An event engine with consumers, lanes and snapshots    | Updating tables in the write is enough for our scale. Agents read the log with a cursor ([06](./06-realtime.md)).                                                                                                                                               |
| Historical message versions (`board_versions`)         | Not kept. v1's log records that a message was edited, not its text before or after. In the planned feed, replies match their root's current labels, so a replayed backlog may differ from a live tail ([06](./06-realtime.md#matching-both-sides-of-a-change)). |
| Server-stored read cursors                             | Clients keep their own cursors, as Vercel's do (`SPEC.md:1851-1858`). The planned inbox keeps its own read state ([06](./06-realtime.md#inbox)).                                                                                                                |
