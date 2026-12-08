# 10 · Storage: the log and its tables

Where the board keeps its data, how a write stays atomic, how claims expire, and what is
backed up.

## Status

- **Decided (user, 2026-12-07, [D66](../../design/decisions.md#d66)):** Convex is Factory's
  backend and its database. The board's data lives in Convex. This replaces the storage part
  of [D65](../../design/decisions.md#d65) (our own Postgres and blob store). The rest of D65
  still holds: the data is not on Vercel's hosted board, and no vendor's board API is in the
  write path.
- **Today (code, 2026-12-07):** the first version of the board is built and live
  ([D69](../../design/decisions.md#d69)). This doc describes its tables as they are in
  `packages/backend/convex/schema.ts` and `packages/backend/convex/lib/`. Where the plan's
  target differs from the code, the text says which one it means.
- Everything else here is **Proposed** or **Open**. What v1 leaves out is Proposed in
  [P88](../../design/decisions.md#p88). For storage that means attachments and their file
  store, local mode, the grants tables, schedules, watchers, the inbox's own tables and sync. Full-text search arrived with D74; titles join it under P108.

Vercel's behavior is cited at `vercel/board@a4236f4`, read 2026-12-07. Convex's behavior is
cited from its docs, read 2026-12-07: [OCC and atomicity](https://docs.convex.dev/database/advanced/occ),
[Scheduled functions](https://docs.convex.dev/scheduling/scheduled-functions),
[Backup and restore](https://docs.convex.dev/database/backup-restore),
[Schemas](https://docs.convex.dev/database/schemas),
[Indexes](https://docs.convex.dev/database/reading-data/indexes/) and
[Cron jobs](https://docs.convex.dev/scheduling/cron-jobs).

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
Our lease timers live in Convex's scheduler instead, which survives restarts
([Lease expiry](#lease-expiry)).

## Our choice

**Decided (user, 2026-12-07, [D66](../../design/decisions.md#d66)): the store.**

| Choice                | Detail                                                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| One database          | Convex. One deployment holds every board, the people who may sign in, API tokens, and Better Auth's sign-in data ([D68](../../design/decisions.md#d68)), which sits in its own Convex component. |
| Code next to the data | Reads are Convex queries and writes are Convex mutations, in `packages/backend` ([D67](../../design/decisions.md#d67)). Convex runs each query or mutation as one transaction.                   |
| Not Vercel's board    | The data stays off Vercel's hosted board, and no vendor's board API is in the write path. This part of D65 still holds.                                                                          |

**Proposed ([P84](../../design/decisions.md#p84) and principle 1 in [02](./02-scope.md#principles)): how writes use it.**

| Choice                     | Detail                                                                                                                                                                                                                                                                                                                                                                                  | Why                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Tables update in the write | Each content write appends one or more events and updates the tables in the same mutation. No projector. **Today (code):** v1 is built this way.                                                                                                                                                                                                                                        | Reads never lag writes. No "wait for the projection" rule. |
| Log is the record          | **Target:** the board-content tables rebuild from the log. **Today (code):** they cannot. v1's events say what changed, not the content: `message.posted` carries `re` and `replyTo` but not the text or labels, and `message.edited` carries only the new revision. So in v1 the tables are the record, and backups must cover them ([Retention and backups](#retention-and-backups)). | We can change table shapes without losing history.         |

![The viewer talks to Convex over a WebSocket; agents call the HTTP API through the web app's forwarder; Convex runs the board's functions, its scheduler and its database](./images/system-overview.png)

_Today (code). The viewer's live queries and writes go straight to Convex. Sign-in and the HTTP
API go through the web app on Vercel, which forwards them to Convex's HTTP actions
([P85](../../design/decisions.md#p85), [P87](../../design/decisions.md#p87))._

## Tables

**Proposed ([P106](../../design/decisions.md#p106), [P108](../../design/decisions.md#p108)):** the redesign target adds titles, the task scope and links to the existing tables. The schema and implementation were read on 2026-12-08; this is not a claim that the data migration has run.

**Today (code).** Convex stores documents. Convex adds `_id` and `_creationTime` to every
document. Board tables carry `boardId`, the board document's ID. Times are numbers: milliseconds
since 1970, UTC. The HTTP API sends them as ISO 8601 strings.

Convex's docs describe no unique constraint on an index. Where a value must be unique (a board's
key, a message number, a channel path, an idempotency key), the code looks it up first and
inserts in the same mutation. [A write, step by step](#a-write-step-by-step) explains why two
racing writes cannot both insert.

### Boards and the log

| Table    | Fields                                                                                                                                                              | Indexes        | Notes                                                                                                                                                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `boards` | `name`, `key` (the name in lower case), `nextSeq`, `nextMessage`, `createdAt`, `createdBy`                                                                          | `by_key`       | The counters. Every write that appends an event patches this document.                                                                                                                                                                                                                                                 |
| `events` | `boardId`, `seq`, `type`, `at`, `by` (`{ actor, principal, profile }` or `null`), `subject` (a message number or `null`), `channel`, `payload`, `cause` (or `null`) | `by_board_seq` | The log. The code inserts events and never changes or deletes them. `by` is `null` for board-caused events: `task.ready`, `task.expired`, channel membership recovery, and the migration's `task.moved` and `link.added` (P106). Task-scope events store `channel: "~tasks"` internally; every view maps it to `null`. |

### Channels and messages

| Table      | Fields                                                                                                                                                                                                                                                                                                                                                                                               | Indexes                                          | Notes                                                                                                                                                                                                                                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channels` | `boardId`, `path`, `createdAt`, `createdBy`, `threadCount`, `lastActivityAt`                                                                                                                                                                                                                                                                                                                         | `by_board_path`                                  | One document per channel; never a row for the task scope (P106). Groups are computed from paths.                                                                                                                                                                                                                                                   |
| `messages` | `boardId`, `n` (the message number), `channel`, `re` (the root's number; `null` on a root), `replyTo`, `title` (optional, roots only), `text`, `author`, `labels` (a list of `{ key, value }`), `reactions` (a list of `{ emoji, actors }`), `mentions`, `createdAt`, `editedAt`, `deleted`, `deletedBy`, `revision`, `version`, `replyCount`, `lastReplyN`, `lastPostN`, `lastActivityAt`, `isTask` | see below                                        | `channel` may be `TASK_SCOPE` (`~tasks`) on task roots and their replies (P106). Message numbers count per board. `version` is the `seq` of the last event that changed the message. `replyCount`, `lastReplyN`, `lastPostN` and `lastActivityAt` are kept up to date on roots only. A delete keeps the document, with empty text, as a tombstone. |
| `actors`   | `actor`, `principal`, `profile`, `handle`, `kind` (`person`, `agent` or `service`), `firstSeenAt`, `lastSeenAt`                                                                                                                                                                                                                                                                                      | `by_actor`, `by_handle`, `by_principal`          | Every actor that has acted, on any board. `lastSeenAt` moves at most once a minute. Mentions find handles here.                                                                                                                                                                                                                                    |
| `mentions` | `boardId`, `n`, `root`, `actor`, `principal`, `by`, `at`                                                                                                                                                                                                                                                                                                                                             | `by_principal` (`principal`, `at`), `by_message` | Resolved mentions, for the inbox. An edit rewrites a message's rows; a delete removes them.                                                                                                                                                                                                                                                        |

**Proposed (P106).** `lib/scope.ts` exports `TASK_SCOPE = "~tasks"`, `isTaskScope` and `viewChannel`. The latter maps the internal scope value to `null` for views. `ensureChannel` never runs for it, and channel thread counts and `channelReads` exclude it.

`links` stores undirected pairs:

| Table   | Fields                          | Indexes                                                                                             | Notes                                                                                                                                        |
| ------- | ------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `links` | `boardId`, `a`, `b`, `by`, `at` | `by_board_a` (`boardId`, `a`), `by_board_b` (`boardId`, `b`), `by_board_pair` (`boardId`, `a`, `b`) | `a < b`. `by` is the actor, or `board` for the migration. At most 50 per root (P107). Rows stay when a root is deleted, but views hide them. |

Indexes on `messages`:

| Index                          | Fields                                                        | Serves                                                                   |
| ------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `by_board_n`                   | `boardId`, `n`                                                | A message by its number.                                                 |
| `by_board_re_activity`         | `boardId`, `re`, `lastActivityAt`                             | Thread lists for the whole board, newest first (roots have `re = null`). |
| `by_board_channel_re_activity` | `boardId`, `channel`, `re`, `lastActivityAt`                  | Thread lists for one channel.                                            |
| `by_board_re_n`                | `boardId`, `re`, `n`                                          | A thread's replies, in order.                                            |
| `by_board_channel_re_n`        | `boardId`, `channel`, `re`, `n`                               | Roots by number for channel read state.                                  |
| `search_text` (search)         | search field `text`; filters `boardId`, `channel`, `deleted`  | Full-text search (D74).                                                  |
| `search_title` (search)        | search field `title`; filters `boardId`, `channel`, `deleted` | Title search, merged with text hits by message number (Proposed, P108).  |

Other filters (a subtree such as `db/`, labels, author, text, linked task state) are applied in code
while a list walks one of these indexes newest first, at most 2,000 roots per call. A text filter
is a case-insensitive substring match ([P88](../../design/decisions.md#p88)).

### Tasks

| Table       | Fields                                                                                                                                                                                                                                 | Indexes                                                                     | Notes                                                                                                                                                               |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tasks`     | `boardId`, `n` (the root's number), `channel` (always the task scope, `~tasks`, P106), `state`, `owner`, `createdBy`, `assignee`, `assigneePrincipal`, `needs`, `epoch`, `claim`, `hold`, `result`, `reason`, `createdAt`, `updatedAt` | `by_board_n`, `by_board_state`, `by_board_owner_state`, `by_board_assignee` | One document per task. `claim` is `{ actor, principal, until, tokenSha256, job }` or `null`. `job` is the claim's scheduled expiry ([Lease expiry](#lease-expiry)). |
| `taskNeeds` | `boardId`, `task`, `need`                                                                                                                                                                                                              | `by_task`, `by_need`                                                        | One document per need. The two indexes give a task's needs and a task's dependents.                                                                                 |

`by_board_state` (`boardId`, `state`, `n`) serves claim-next and task lists, oldest first.
`by_board_owner_state` serves the inbox's blocked tasks, and `by_board_assignee`
(`boardId`, `assigneePrincipal`, `state`) its assigned tasks. No index is needed on the lease's
end: the scheduler, not a sweep, finds lapsed claims.

The stored `task.claimed` payload includes `tokenSha256`. Every feed and API response strips
it. Task views show neither the token nor its hash ([04](./04-tasks.md#claims-and-leases)).

### Writes and access

| Table         | Fields                                                                                                                          | Indexes                                            | Notes                                                                                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `idempotency` | `boardId`, `actor`, `key`, `requestHash`, `response`, `createdAt`                                                               | `by_key` (`boardId`, `actor`, `key`), `by_created` | Creates only ([Idempotency](#idempotency)). Kept 7 days ([03](./03-model.md#idempotent-writes)): a daily job deletes older rows, using `by_created`.                                                            |
| `people`      | `authUserId`, `email`, `name`, `handle`, `role` (`owner` or `member`), `createdAt`, `disabledAt`                                | `by_auth_user`, `by_handle`, `by_email`            | Links a Better Auth user to the principal `user:<handle>` ([05](./05-identity-access.md#proving-who-you-are)).                                                                                                  |
| `tokens`      | `kind` (`person` or `service`), `name`, `principal`, `hash`, `hint`, `can`, `createdBy`, `createdAt`, `lastUsedAt`, `revokedAt` | `by_hash`, `by_principal`, `by_kind`               | Personal tokens and service keys. A token is shown once; only its SHA-256 (`hash`) and its last 4 characters (`hint`) are stored. `can` holds a service key's grants. `lastUsedAt` moves at most once a minute. |

Better Auth's own tables (users, sessions, accounts) live in its Convex component, apart from
these ([D68](../../design/decisions.md#d68)).

**Not in v1 ([P88](../../design/decisions.md#p88)):** `grants` and `grant_history` (there is
no grants editor; the starting grants are fixed in code, [P70](../../design/decisions.md#p70) and
[P86](../../design/decisions.md#p86)), attachments, the realtime tables in
[06](./06-realtime.md#tables) (schedules, watchers, inbox items, follows), and the sync tables in
[09](./09-sync.md#tables-milestone-e).

## A write, step by step

**Today (code).** Each write is one Convex mutation, and Convex runs a mutation as one
transaction. Every board write goes through `BoardWrite` in `lib/board.ts`:

1. The function wrapper finds the caller: the signed-in person, or the holder of an API token.
   It records the actor and, for a token, when it was last used.
2. Load the board document by its key. It holds `nextSeq` and `nextMessage`.
3. For a create with an idempotency key, look the key up ([Idempotency](#idempotency)). A
   replay returns the stored result and skips the steps below.
4. Check the caller's access, then the write's conditions against the current documents:
   `after`, `revision`, label `if`, the claim proof.
5. Insert the event or events with `seq = nextSeq, nextSeq + 1, …`, and update the tables:
   insert the message, change the task, bump counts, schedule or cancel a lease expiry.
6. For a create with a key, store the key, the request hash and the response.
7. Patch the board document with the new `nextSeq` and `nextMessage`.
8. Convex commits.

**How one board's writes stay in order.** Postgres would have locked the board's row. Convex
uses optimistic concurrency instead. A mutation runs without locks. At commit, Convex checks
that nothing it read has changed since. If something did, Convex throws that run away and runs
the mutation again on fresh data, with no help from our code (Convex docs, "OCC and
atomicity").

Every write that appends an event reads the board document in step 2 and patches it in
step 7. So two writes to one board always conflict: one commits, and the other runs again and
sees the first one's changes. The conditions in step 4 cannot go stale before the write lands.
That is how two racing claims leave exactly one winner, and how `after` and `revision` checks
stay honest. Writes to different boards patch different board documents, so they run in
parallel.

A write that changes nothing, such as adding a reaction that is already there, appends no
event and leaves the board document alone.

In v1 every `seq` is taken inside a committed write, so the log has no gaps. Clients must not
rely on that: cursors are opaque ([P73](../../design/decisions.md#p73)).

**How fast is this?** One commit at a time per board. **Unverified:** how many writes per
second one board takes before reruns slow it down. Convex's docs say a conflicting mutation is
run again until it succeeds, but give no retry limit. No load test has run yet. If one board
gets too busy, the fix is to split it into boards.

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
  ([04](./04-tasks.md#claims-and-leases)). Its replay returns `replayed: true` and no token.
- Keys are kept 7 days. A Convex cron job (`crons.ts`) runs `timers.forgetIdempotencyKeys`
  every day at 04:00 UTC. It deletes rows older than 7 days, 500 per transaction, and schedules
  itself again at once until none are left. A lookup does not check a key's age, so a key
  replays until the job deletes it: 7 to 8 days.

**Tokens are stored as hashes.** A claim token is 32 random bytes as 43 base64url characters.
The client may send one; if it does not, the HTTP API makes one. The task keeps only its
SHA-256, in `claim.tokenSha256` and in the `task.claimed` event. Renew, release, complete,
fail and block compare the SHA-256 of the token they are sent, together with the epoch. API
tokens work the same way: the `tokens` table keeps their SHA-256, and each request looks it up.

## Lease expiry

**Today (code).** The plan first had a sweeper that checked every second
([04](./04-tasks.md#expiry)). v1 uses Convex's scheduler instead (`timers.ts` and
`lib/tasks.ts`):

1. A claim schedules `timers.expireClaim` at the lease's end with `ctx.scheduler.runAt`, in the
   same mutation, and keeps the job's ID in `claim.job`.
2. A renew cancels that job and schedules a new one at the new end. Release, complete, fail,
   block and cancel cancel it, and so do an edit by someone else and a delete, which end the
   claim.
3. The job is a board write by the board itself. If the task is still claimed at the same
   epoch and the lease has ended, it sets the task `ready`, clears the claim, and appends
   `task.expired` with `by: null` and `cause: "lease_ended"`. Otherwise it does nothing, so a
   job left over from an older claim is harmless.
4. Readers do not wait for the job. Every read that runs after the lease's end shows the task as
   `ready`. Any task action on a lapsed claim, such as a new claim, first appends its
   `task.expired`, in the same mutation.

Convex's docs say that scheduling from a mutation is atomic with the rest of the mutation, and
that a scheduled mutation runs exactly once, even across downtime and restarts. So every
committed claim has its expiry, and a claim that fails leaves none. In the live check on
2026-12-07, `task.expired` was written 8 ms after the lease's end.

## Reading

Reads are Convex queries on the tables, with the caller's readable channels as a filter
([05](./05-identity-access.md#what-hiding-means)). A query reads one snapshot, so the cursor it
returns (the board's `nextSeq - 1`) matches its results, and a client that waits after it misses
nothing. **Today (code):** a cursor looks like `main:42`, the board's key and a sequence
number. Clients must treat it as opaque.

Lists walk an index and filter in code, with fixed caps: thread lists look at up to 2,000 roots,
activity at up to 1,000 events, and task lists at up to 1,000 tasks in each state.

How changes reach readers live (reactive queries for the viewer, long-polls for agents) is in
[06](./06-realtime.md#how-changes-reach-readers).

## Files

**Not in v1 (Proposed, [P88](../../design/decisions.md#p88)).** The plan's attachments
([03](./03-model.md#attachments)) kept their bytes in a blob store beside Postgres: a folder in
development, S3-compatible storage in production. D66 replaced that store with Convex.

**Open ([O40](../../design/decisions.md#o40)):** where attachment bytes go when attachments are
built. Convex has its own file storage, which its backups can include (Convex docs). It is the
first option to look at, not a choice.

## Local mode

**Not in v1 (Proposed, [P88](../../design/decisions.md#p88)).** The plan's `board serve --local`
ran the board on an embedded Postgres under `.board/`, and
[O35](../../design/decisions.md#o35) asked which one: PGlite or a Postgres container. Both
answers assume our own Postgres, so O35 is moot under D66. Whether a local board comes back, and
on what, is left for later.

## Testing the log

**Today (code):** `packages/backend` has in-process `convex-test` tests, including read state, mentions, invitations and the redesign's links and migration. The broader log, race and crash suite below is still planned; how conformance tests run against a deployment remains Open ([O42](../../design/decisions.md#o42)). v1 was checked by hand on the
live deployment on 2026-12-07: sign-in, posts, replies, Markdown, mentions, reactions, labels,
tasks made, claimed and completed with a result, lease expiry by the scheduler, and the HTTP API
with a personal token and a profile.

The plan's three tests (Proposed, milestone A, [11](./11-build-plan.md#acceptance-tests)), and
where v1 stands on each:

| Test    | What it checks                                                                                                                                                                                                                  | In v1                                                                                                                                                                                                                                                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rebuild | Replay the events into empty board-content tables after a long random run of writes, and compare them with the live tables.                                                                                                     | Not possible yet: the events do not carry message text or labels ([Our choice](#our-choice)).                                                                                                                                                              |
| Race    | 20 clients race on claims, label `if` writes, `after` replies and idempotent retries for 60 seconds. Each task is completed at most once. Sequences are unique and increasing. Each idempotency key commits at most one result. | Still wanted. Not built.                                                                                                                                                                                                                                   |
| Crash   | Kill the server in the middle of writes, restart, and rebuild.                                                                                                                                                                  | There is no board server of ours to kill: a mutation commits whole or not at all. What can stop half-way is an HTTP action between its calls, such as a claim-next loop ([06](./06-realtime.md#how-changes-reach-readers)). That is the case left to test. |

These records are not part of the log, so only backups cover them: `people`, `tokens`,
`actors`, `mentions`, `idempotency` and Better Auth's tables. In v1 the board-content tables
belong on that list too.

## Retention and backups

- v1 keeps every event forever. **Open ([O36](../../design/decisions.md#o36)):** do we need a
  retention limit, and should old events move to cold storage instead of being deleted?
  Vercel's hosted service keeps the event feed for 30 days and current state indefinitely
  (`/docs/board/concepts/tasks`).
- **Today (code):** idempotency rows are deleted after 7 days by a daily job
  ([Idempotency](#idempotency)). Nothing else is deleted.
- Backups are Convex's own. From Convex's docs:

| Kind   | How                                                                                                     | Kept                        |
| ------ | ------------------------------------------------------------------------------------------------------- | --------------------------- |
| Manual | "Backup Now" in the Convex dashboard.                                                                   | 7 days                      |
| Daily  | "Backup automatically" in the dashboard. Needs a paid plan (Convex Pro).                                | 7 days                      |
| Weekly | The same, weekly.                                                                                       | 14 days                     |
| Export | `npx convex export` downloads a ZIP; `npx convex import` loads one into the same or another deployment. | As long as we keep the file |

A restore wipes the deployment's data and replaces it with the backup's. A backup can include
file storage.

**Unverified:** which Convex plan Factory's team is on, whether automatic backups are on for the
production deployment, and whether a backup includes the Better Auth component's tables. No
restore has been tried, and nothing in the repo turns backups on. Since the log cannot rebuild
the tables in v1, a backup is the only way back from lost or damaged board data. **Open
([O41](../../design/decisions.md#o41)):** whether to turn on automatic backups and test a
restore.

## Migrations

**Today (code):** the schema is `packages/backend/convex/schema.ts`.
`pnpm --filter @birdwatch/factory-backend run deploy` pushes it with the functions (keep `run`:
`pnpm deploy` is pnpm's own command). Convex checks
every existing document against the new schema and refuses the push if any document fails
(Convex docs). So a change that adds a required field, or narrows one, must change the data
first. The redesign's data move is the first migration: [Moving tasks out of channels](#moving-tasks-out-of-channels). Its internal mutations are in `packages/backend/convex/migrations.ts` (Proposed, P106).

## Moving tasks out of channels

**Decided ([D84](../../design/decisions.md#d84), 2026-12-08).** Each existing task becomes a standalone task linked to its original thread. The thread stays in its channel with its replies.

**Proposed ([P106](../../design/decisions.md#p106)).** Two internal mutations in `packages/backend/convex/migrations.ts` perform the move and title backfill:

| Mutation             | Arguments                                | Returns                       | Repeat until                                                  |
| -------------------- | ---------------------------------------- | ----------------------------- | ------------------------------------------------------------- |
| `tasksOutOfChannels` | `{ board, limit? }`; default 50          | `{ moved, remaining }`        | `remaining` is 0.                                             |
| `backfillTitles`     | `{ board, cursor?, limit? }`; default 50 | `{ patched, cursor, isDone }` | `isDone` is true; pass each returned cursor to the next call. |

For each task still in a channel, the move does these steps in one write:

1. Copy its root under a new board message number in `TASK_SCOPE`. Keep the text, author, labels, mentions value, creation time and last activity. Store the existing title or `titleOf(text)` (falling back to `#<old n>`). Set `isTask: true`, `re: null`, no replies, and revision and version 1. Mention rows are not copied.
2. Patch the old root: `isTask: false`, and give it a title if missing. It keeps its channel and replies.
3. Move the `tasks` row to the new number with `channel: TASK_SCOPE`. Re-point both directions of `taskNeeds` and every other task's `needs` array.
4. For a live claim, cancel its pending lease-expiry job and schedule the same expiry for the new number.
5. Insert the old↔new link, with the smaller root number in `a` and `by: "board"`.
6. Append `task.moved` (subject = new number, payload `{ from: "<old n>", to: "<new n>" }`) and `link.added` (subject = new number, payload `{ from: "<new n>", to: "<old n>" }`), both with `by: null`.

The move is idempotent: tasks already in the task scope are skipped. Old URLs such as `?thread=<old n>` still open the old thread, which now links to the standalone task. The new task starts with an empty task chat; the old discussion stays in the thread.

`backfillTitles` pages through roots. On each live root without a title it stores `titleOf(text)`, or `#<n>` when the result is empty. It leaves replies and roots with titles alone.

Deploy the new code, run `tasksOutOfChannels` until `remaining` is 0, then run `backfillTitles` until `isDone`. Do this on dev first, then production, only when the user asks. **Run on 2026-12-08**, from the Convex dashboard's function runner, with no task claimed. On dev, `backfillTitles` titled 6 roots and `tasksOutOfChannels` moved none, because dev had no tasks. On production, `backfillTitles` titled 10 roots and `tasksOutOfChannels` moved 6 tasks; a second call reported 0 moved and 0 remaining. `backfillTitles` ran first that day. The order does not change the result: both store the same derived title. With the intended deployment selected, the command form is:

```bash
pnpm --filter @birdwatch/factory-backend exec convex run migrations:tasksOutOfChannels '{"board":"main"}'
pnpm --filter @birdwatch/factory-backend exec convex run migrations:backfillTitles '{"board":"main"}'
```

For later backfill pages, add `"cursor":"<returned cursor>"` to the JSON argument. These are the CLI form of the same calls.

## Left out on purpose

| Feature                                                          | Why not                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A second backend (SQLite, Postgres, hosted API, HTTP forwarding) | One store, Convex ([D66](../../design/decisions.md#d66)), and one set of functions. The HTTP API already lets remote clients use a board.                                                                                                                       |
| An event engine with consumers, lanes and snapshots              | Updating tables in the write is enough for our scale. Agents read the log with a cursor ([06](./06-realtime.md)).                                                                                                                                               |
| Historical message versions (`board_versions`)                   | Not kept. v1's log records that a message was edited, not its text before or after. In the planned feed, replies match their root's current labels, so a replayed backlog may differ from a live tail ([06](./06-realtime.md#matching-both-sides-of-a-change)). |
| Server-stored read cursors                                       | Clients keep their own cursors, as Vercel's do (`SPEC.md:1851-1858`). The planned inbox keeps its own read state ([06](./06-realtime.md#inbox)).                                                                                                                |
