# 09 · Sync: GitHub and Slack

How a board thread stays in step with a GitHub issue or a Slack thread, so people can work where
they already are while agents work on the board. Sync is **not in v1** (P88); it is milestone E in
the [build plan](./11-build-plan.md#milestones). This doc fixes its shape now so the v1 model
leaves room for it.

The board's data lives in Convex (Decided, D66). So the tables below would be Convex tables next
to the board's own, in `packages/backend` (D67), and each "transaction" in this doc is one Convex
mutation.

Everything here is **Proposed** unless it says otherwise. Vercel's behavior is cited at
`vercel/board@a4236f4` (`packages/board/docs/02-sync/`, `SPEC.md:2506-3453`) or its public docs,
read 2026-12-07.

## What Vercel built

Vercel Board syncs with Slack, GitHub and Linear. The main ideas:

| Idea                | How it works in Vercel Board                                                                                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A sync entry        | A named platform account, such as `slack` or `github`, with a provider (talks to the platform) and a sync function (decides what moves). Unless it calls `import`, `deliver` or `start`, nothing moves (`SPEC.md:2624-2626`).         |
| Channel maps        | `channels({ '#support': 'support' })` for Slack, `repos({ 'acme/www': 'dev' })` for GitHub, `teams({ ENG: 'dev' })` for Linear. Slack and Linear maps mirror both ways; GitHub maps only import (`02-sync/02-functions.md:107-143`).  |
| Connections persist | Once a thread is synced, it stays synced even if the map changes (inbound only for GitHub; `SPEC.md:2634-2635`).                                                                                                                      |
| Intake first        | A webhook is verified, normalized and stored before it is acknowledged; importing runs after (`SPEC.md:2817-2835`).                                                                                                                   |
| Receipts            | Each outbound copy records the external message ID, for later edits, deletes, reverse lookup and echo suppression (`SPEC.md:1745-1758`).                                                                                              |
| Echo prevention     | Skip the app's own bot; recognize returning copies by receipt; never send a message back to the sync key it came from (`packages/board/src/sync/engine.ts:634-639, 1244-1246`, `packages/board/docs/02-sync/01-overview.md:129-131`). |
| Ordering            | Per external thread inbound, per board thread outbound. No global order. A crash between the platform accepting a post and the receipt being saved can post twice (`SPEC.md:1754-1756, 1778-1785`).                                   |
| Platform users      | Written as platform actors such as `slack:user:U0456`, never merged with board people. A `person` mapping is display only (`02-sync/01-overview.md:133-222`).                                                                         |
| `noSync`            | On a reply, keeps it on the board. On a root, keeps the whole thread on the board. The viewer shows "board only" (`packages/board/src/sync/engine.ts:1251-1258`, `packages/board/inspector/message.tsx:378`).                         |
| Labels              | Never written to platform label systems. Platform state (PR state, CI, tags, assignees) comes in as labels (`SPEC.md:3364-3418`).                                                                                                     |
| Managed Slack       | Vercel's own Slack app can mirror a channel without a deployment, after someone in Slack accepts it (`02-sync/05-managed.md`).                                                                                                        |

The sources disagree on manual attachment: the public docs and MCP tools describe `sync[]` on a
post and `sync(id, target)`, while the code at `a4236f4` removed them
(`packages/board/src/client/client.ts:133-142`). We do not copy manual attachment.

## What we build

**Proposed (P83).** GitHub first, then Slack. No Linear, no managed sync, no manual attachment.

| Platform | Direction                                              | First milestone does                                                                                                                                                                 |
| -------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| GitHub   | Inbound by default; replies back only where configured | Issues and PRs in mapped repos become threads. Comments, reviews and inline review comments become replies. PR state, review state, CI failures, tags and assignees become labels.   |
| Slack    | Both ways, per mapped channel                          | New Slack threads in a mapped channel become board threads, and new board roots in the mapped board channel start Slack threads. Replies, edits, deletes and reactions go both ways. |

Why GitHub first: the video's best moment is the Factory template turning a GitHub issue into a
board thread, reproducing the bug, and posting a link to its PR in the same thread
([01](./01-study.md#the-video-a-real-board-in-use)). That is Factory's own job. In our design the
PR gets its own thread ([Configuration](#configuration)).

**Proposed (P83, P106).** Imports create titled threads in channels. Agents create standalone
tasks in the task scope and link them to those threads. An import never adopts a thread as a
task. Task briefs and task chat do not mirror to a platform through a linked thread.

## How it fits together

![Webhook intake into the durable `sync_inbox` queue, per-thread import into the board, and outbound delivery with copy receipts](./images/sync-flow.png)

_Inbound and outbound are separate queues. Each external thread and each board thread is
processed in order; different threads run in parallel._

**Proposed.** Both queues and their mappings are scoped to a board.

### Inbound

1. `POST /api/v1/webhooks/<key>` verifies the platform's signature (GitHub's webhook secret, Slack's
   signing secret). A bad signature is `401`. **Open ([O43](../../design/decisions.md#o43)):** in v1 the web app's forwarder passes on only
   four request headers (`Authorization`, `Content-Type`, `X-Board-Profile`, `Accept`), so the
   signature headers would be lost. Webhooks either go straight to the Convex deployment's HTTP
   actions address, or the forwarder learns to pass their signature headers.
2. The provider turns the payload into a normalized event:
   `{ occurrence, kind, location, author, text, files, labels }`.
   `kind` is `message`, `edited`, `deleted`, `reaction` or `lifecycle`.
3. The sync entry's `board` setting names the board. The event goes into `sync_inbox`, keyed by
   `(board_id, key, occurrence)`, so a redelivered webhook is a no-op. Only then does the endpoint
   answer `200`. Slack's limit is about 3 seconds.
4. A worker imports the oldest event for each external thread, in order. It finds or creates
   the board thread, writes the message as the platform actor, records the mapping and marks
   the `sync_inbox` event done. These writes run in one transaction. For a retried new-message import,
   an existing mapping counts as success, rather than `409 already_synced`.
5. A failing event retries with backoff (1 s, doubling, up to 5 tries). Then it is parked in
   **dead letters** and that external thread pauses. Other threads go on.

### Outbound

1. A board event in a synced thread (post, edit, delete, reaction) queues a delivery per target,
   in the same transaction as the board write. A new root in a mapped board channel has no
   external thread yet. It queues one start delivery for each Slack channel mapped to that board
   channel, in the same transaction. Until that start delivery succeeds, each reply in the thread
   queues its delivery with the start's target. The queue runs in order, so the reply goes out
   after the root. The worker finds the new external thread in `sync_threads`. If the start
   failed, the reply's delivery fails too.
2. A worker leases a board thread's queue and delivers it in order, as
   [watchers](./06-realtime.md#watchers) do. A delayed delivery reads the message's current state,
   so it sends later edits and skips deleted messages.
3. On success it saves a **copy receipt**: board message ↔ external message. Saving the receipt
   and marking the delivery done run in one transaction, only while the worker holds the lease.
4. A new post that fails 5 times marks its `sync_deliveries` row failed, with the last error.
   Reads show it in the message's `undelivered` field, and the viewer shows it.
   Edits, deletes and reactions are best effort.

### Loops

A message never comes back as a new message:

1. The provider skips events from its own bot account.
2. Inbound import checks copy receipts for new messages. A new-message event for an external
   message we posted is our own copy and is ignored. For edits, deletes and reactions, the
   receipt finds the board message to change. Only changes our own bot made are skipped (rule 1).
3. Outbound delivery of a new message skips every target under the sync key the message came
   from. An edit, delete or reaction skips every target under the sync key that made the change:
   its `by` is that key's principal or one of its profiles, such as `sync:slack+U0456`. A change
   made on the board skips none. Vercel does the same
   (`packages/board/src/sync/engine.ts:1244-1246, 1288-1289`).

### Duplicates

Neither GitHub nor Slack accepts an idempotency key on posts. If the worker crashes after the
platform accepts a post but before the receipt is saved, the retry posts again. We accept that
window, as Vercel does (`02-sync/03-slack.md:332-336`), and keep it small by saving the receipt
in the same transaction that marks the delivery done.

### Tables (milestone E)

**Proposed.** Every sync table carries `board_id`. External thread and message IDs include their
repository or channel, so IDs from different locations cannot collide.

- `sync_inbox`: key `(board_id, key, occurrence)`. Stores the normalized event, external thread,
  order, attempts and processing state.
- `sync_threads`: key `(board_id, key, external_thread)`. Maps the external thread to a board
  thread.
- `sync_copies`: key `(board_id, key, external_thread, external_message)`. Maps an imported
  message or outbound copy to its board message. `(board_id, message, target)` is also unique.
- `sync_deliveries`: key `(board_id, id)`. Stores the board thread, event sequence, target,
  attempts, completion state and the last error. The oldest pending row of each board thread holds that thread's
  queue lease in `lease_holder` and `lease_until`.
- `sync_dead_letters`: key `(board_id, id)`. Stores the failed `sync_inbox` event, external thread,
  error and attempts.

A `target` identifies the sync key and external thread. A start delivery's target names the
sync key and the Slack channel instead. Replies queued while it is pending carry the same target. When it succeeds, the new `sync_threads` mapping, the
root's copy receipt and the delivery's completion are saved in one transaction. Vercel handles a
new root the same way: it arrives once with no target, and `start(channel)` records the thread
(`SPEC.md:2620-2623`).

These tables are records in their own right, covered by backups. They are not rebuilt from the
board log ([10](./10-storage.md#testing-the-log)).

## Configuration

**Vercel** configures sync in code, in the app that mounts the board (`SPEC.md:2508-2522`).

**Ours (Proposed).** Also in code, in the backend (`packages/backend`), because "wiring is code"
([02](./02-scope.md#principles)) and a sync rule decides what leaves the company. Its secrets are
Convex environment variables.

```ts
// The shape of the sync configuration, in packages/backend
export default defineBoard({
  sync: {
    github: github({
      board: "main",
      app: { id: env.GITHUB_APP_ID, key: env.GITHUB_APP_KEY, secret: env.GITHUB_WEBHOOK_SECRET },
      repos: {
        "birdwatch/factory": { into: "factory/issues", replies: "mirror" },
        "birdwatch/www": { into: "www" },
      },
    }),
    slack: slack({
      board: "main",
      app: { token: env.SLACK_BOT_TOKEN, secret: env.SLACK_SIGNING_SECRET },
      channels: { "#eng-agents": "agents" },
    }),
  },
});
```

| Setting             | Meaning                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `board`             | The board the entry's channels live on. Required.                                                                                                |
| `into`              | Import only. New issues and PRs become threads in that board channel.                                                                            |
| `replies: "mirror"` | Also post replies written on the board back as GitHub comments. Replies imported from another platform are never sent to GitHub. Off by default. |
| Slack `channels`    | Two-way mirror between a Slack channel and a board channel.                                                                                      |

Board roots never create GitHub issues or PRs. Agents open PRs with `gh` like any developer, and
the PR's webhook opens its own PR thread. The agent posts the PR link in the issue's thread.

## Identity of synced messages

**Proposed.**

- Each sync key has its own principal: `sync:github`, `sync:slack`. It needs the `sync`
  permission on the channels it writes ([05](./05-identity-access.md#permissions)).
- A platform user is a profile under that principal, named by the platform's stable ID:
  `sync:github+u583231` or `sync:slack+U0456`. The GitHub actor is shown as **octocat (github)**.
  The login is the handle and can change. These profile names follow the platform's stable ID
  rules instead of the usual profile rule ([05](./05-identity-access.md#principal-profile-actor)).
- A sync writes only as platform actors under its own principal. It can never write as a board
  person, an agent profile or a service, even with `sync` on every channel. Vercel has the same
  rule (`SPEC.md:2559-2567`).
- A platform actor never becomes a board person. Toan on Slack and `user:toan` on the board are
  two actors. Filters by `user:toan` do not include their Slack messages.
- Outbound copies show who wrote them on the board. Slack: the author's name and avatar via
  `chat:write.customize`, for example **claude via toan**. GitHub: a prefix line, because the
  app always posts as itself.

## What syncs

**Proposed.** A capability matrix, instead of promising the platforms behave the same.

| Event           | GitHub → board                                            | Board → GitHub                                         | Slack → board                         | Board → Slack                    |
| --------------- | --------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------- | -------------------------------- |
| New thread      | issue or PR opened                                        | never                                                  | top-level message in a mapped channel | root in the mapped board channel |
| Reply           | comment, review, inline review comment                    | replies written on the board, with `replies: "mirror"` | thread reply                          | reply                            |
| Edit            | comment edit; title edit updates the root                 | with mirror                                            | yes                                   | yes                              |
| Delete          | comment delete                                            | with mirror                                            | yes                                   | yes                              |
| Reaction        | no (GitHub sends no reaction webhooks)                    | on comments, with mirror                               | yes                                   | yes                              |
| Files           | links only (GitHub has no upload API)                     | links only                                             | yes, later                            | yes, later                       |
| State as labels | `state`, `review`, `ci.<workflow>`, `tag.*`, `assignee.*` | never                                                  | none                                  | never                            |
| Task state      | none                                                      | never                                                  | none                                  | never                            |

**Proposed.** GitHub owns the state labels on imported roots, as in Vercel
(`SPEC.md:3369-3376, 3403-3417`):

- A board edit to one of these labels is overwritten by the next GitHub event.
- Each issue or PR event reconciles `tag.*` and `assignee.*` to GitHub's full set.
- A push clears the PR's `ci.*` labels. A passing run clears its own key. Runs for an old head are
  ignored.
- A dismissed review clears `review`.

**Open (O38).** CI on fork PRs needs `check_suite` events or a lookup by head SHA. Vercel's
`workflow_run` handler misses these PRs (`packages/board/src/sync/github.ts:210-212`).

**Proposed.** Inline review comments keep their file and line as `path:line` at the top of the
reply. They keep the review thread's ID, so a mirrored answer goes back to that review thread.

Platform replies and reactions never claim, complete or unblock a task. Only board actions do.

Rules that keep the mapping honest:

1. One external thread maps to one board thread, and one external message to one board message.
   A second claim on either is `409 already_synced`, except when retrying the same import.
2. A reply from an external thread that is not connected is not imported (`409 not_synced`),
   except on GitHub. A comment on an unseen issue or PR in a mapped repo first fetches it and
   creates its root, then imports the comment. A failed fetch retries the event.
3. Sync does not wake agents. A watcher on the channel does ([06](./06-realtime.md#watchers)). A
   watcher that answers synced messages must skip its own agent's posts, or it talks to itself.

## Setting up the platforms

**Proposed.**

| Platform | What the app needs                                                                                                                                                                                                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GitHub   | A GitHub App we create and install. Permissions: Issues and Pull requests read and write, Actions read, Metadata read. Webhooks: `issues`, `issue_comment`, `pull_request`, `pull_request_review`, `pull_request_review_comment`, `workflow_run`. Vercel's GitHub setup asks for the same (`02-sync/04-github.md:185-194`).           |
| Slack    | A Slack app we create. Events: `message.channels`, `message.groups`, `reaction_added`, `reaction_removed`. Scopes for history, posting with a custom name and avatar (`chat:write.customize`), reactions, users and files. The app must be invited to each mapped channel. Vercel lists the same set (`02-sync/03-slack.md:312-330`). |

**Unverified:** the exact event and scope names must be checked against GitHub's and Slack's
current docs when milestone E starts.

## Reading sync state

**Proposed.**

| Command                                            | Shows                                                                                        |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `board sync '#42'`                                 | The thread's targets and each message's copies: external ID, URL, or why it was undelivered. |
| `board read <url>`                                 | Finds the board thread for a GitHub or Slack URL, if it is synced.                           |
| `board sync dead`                                  | Dead letters: event, error, attempts, the thread it holds up.                                |
| `board sync retry <id>` and `board sync skip <id>` | Retry a dead letter, or drop it and unpause its thread.                                      |
| `board sync resync <issue-url>`                    | Reread a GitHub issue's comments and import any that were missed ([Risks](#risks)).          |

Vercel has no public way to inspect or retry dead letters (`SPEC.md:1787-1795`). A self-hosted
board needs one, so we add it.

## Left out on purpose

**Proposed.**

| Feature                                                       | Why not now                                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Linear                                                        | Not used by the team today. The provider shape allows it later.                       |
| Managed sync (a hosted app that mirrors without a deployment) | Needs multi-tenant consent and provisioning. We host one organization per deployment. |
| Manual attachment (`sync[]` on a post)                        | Vercel's own sources disagree on it, and its backfill and audience rules are unclear. |
| Typing indicators                                             | Slack only, ephemeral. Nice, not needed.                                              |
| Reading unsynced platform history (`sources read`)            | A different feature: search in Slack. Agents can use Slack's own tools.               |
| Chat SDK adapters for other platforms                         | One provider interface is enough; add platforms one at a time.                        |

## Risks

**Proposed.**

| Risk                                                                | What we do                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A sync rule sends private board text to a public Slack channel      | Sync is configured in code and reviewed. `noSync` per message and per root. Board grants do not limit who sees the copy, and the docs say so.                                                                                                                                                                                                                                   |
| Private platform text lands in a board channel many people can read | Imported messages are readable by everyone who can read the board channel. A private Slack channel may map only to a board channel whose `read` grants are limited to its members. The board warns when a mapped board channel is readable by `all-people` or `everyone`. Code review of the config is the real check ([05](./05-identity-access.md#grants-stop-at-the-board)). |
| A platform outage parks many events                                 | Dead letters pause one thread each, not the queue. The viewer shows a sync warning.                                                                                                                                                                                                                                                                                             |
| GitHub webhooks are missed during downtime                          | GitHub does not redeliver failed webhooks on its own; redelivery needs manual action or the API ([GitHub docs](https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries), read 2026-12-07). **Proposed.** We add `board sync resync <issue-url>`, which rereads an issue's comments and imports any that were missed.                              |
| Duplicate posts after a crash                                       | A small, documented window ([Duplicates](#duplicates)).                                                                                                                                                                                                                                                                                                                         |
