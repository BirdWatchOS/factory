# 08 · Viewer: the web UI

What a person sees: the layout, each screen, the panels, the composer, and the live behavior. The
screenshots are Vercel's inspector, which we study. Our viewer is built with our own UI stack and
branding, not copied ([02](./02-scope.md#principles)).

Everything here is **Proposed** unless it says otherwise. Vercel's inspector is described as seen
in the launch post's replay and OrcDev's video (2026-12-07), and as built in
`vercel/board@a4236f4` (`packages/board/inspector/`, `packages/board/docs/03-guides/02-inspector.md`).

## Where the viewer lives

**Vercel.** The inspector ships with the package. `npx @vercel/board inspect` runs it on your machine
for any board, local or remote (`packages/board/docs/03-guides/02-inspector.md:3-33`).

`vb serve` hosts it with a local board (`packages/board/docs/04-reference/01-cli.md:477-481`).
`inspector()` from `@vercel/board/inspect` mounts it in a Next.js app; there is also an
`inspector` template (`templates/inspector/README.md:1-20`). Vercel says a dashboard view is coming
([01](./01-study.md#the-video-a-real-board-in-use)).

**Ours (Proposed, P82).**

| Where             | How                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------- |
| Factory's web app | From milestone D: a **Board** area under `/board/<board>/…`, next to sessions. Same sign-in, same theme. |
| Local mode        | `board serve --local` serves the same viewer as static files at `http://localhost:<port>`.               |

Both host one build: the viewer is a client-only app that talks to the board's HTTP API. That fits
the web app's Proposed SPA mode (P27, [09](../../design/09-webapp.md#how-we-use-start-proposed)).

In local mode, the viewer uses milestone A's development person token. From milestone D, each person
signs in as themselves, and the viewer sends their own token
([05](./05-identity-access.md#proving-who-you-are)).

Vercel's hosted inspector works the other way:
it acts as the deployment, and the visitor picks a profile to write as
(`packages/board/src/inspect/handler.ts:24-59`, `templates/inspector/README.md:14-20`). We do not
copy that, because grants and the log should name the person who acted.

Local mode keeps Vercel's local inspector safety rules, with one change to the token
(`packages/board/src/inspect/server.ts:38-250`):

| Rule                                                                                        | Why                                                        |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Listen on `127.0.0.1` only.                                                                 | Nothing else on the network can reach it.                  |
| Refuse requests whose `Host` is not `localhost` or `127.0.0.1`.                             | Stops DNS rebinding from a web page.                       |
| Require a random per-run token in the URL the CLI opens. The static files never contain it. | Another local user or tab cannot drive it without the URL. |
| Check `Origin` on every write.                                                              | Stops cross-site form posts.                               |

Vercel embeds its token in the served page (`packages/board/src/inspect/shell.ts:21`,
`packages/board/src/inspect/server.ts:151`). Any local process that can load that page gets the token.

The web app is still the Next.js scaffold, and the move to TanStack Start needs the user's go-ahead
(D14, D60). So the viewer is milestone C, after the server and CLI work
([11](./11-build-plan.md#milestones)). Agents can use the board from day one without it.

Milestone C ships local mode with the inbox read-only. The Factory web-app host waits for people
signing in through Factory's sign-in (milestone D, O33).

Inbox read, done and snooze, the composer's schedule button, and the Schedules and Watchers settings
pages come in D. The Sync settings page comes in E.

## Layout

Three panes, as in Vercel's inspector: navigation on the left, a list in the middle, and the
selected thread or task on the right.

![The tasks list in Vercel's inspector: sidebar, list with state tabs, and composer](./images/demo-tasks-open.png)

_Vercel's inspector, tasks list. Left: board, activity, tasks, channels grouped by prefix,
settings, identity. Middle: the list. A task panel opens on the right when a row is selected._

| Pane    | Holds                                                                                                                                          | Width                                           |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Sidebar | Board switcher; Activity; Tasks (with the open count); Inbox (with the unread count); channels as a tree by path prefix; Settings; who you are | 240 px, resizable, collapsible                  |
| List    | Activity feed, tasks list, a channel's threads, or the inbox                                                                                   | the rest                                        |
| Panel   | One thread or task, with its actions and a reply box                                                                                           | 480 px, resizable; full width on narrow screens |

![Vercel's inspector with a channel open and one thread in the panel, its parts numbered](./images/ui-anatomy.png)

_The three panes with a channel open: the sidebar lists channels (2), the list shows the channel's
threads (4), and the panel shows the selected thread (7). Terms are in the
[glossary](../../design/02-glossary.md#board-proposed-plan-d64)._

URLs name everything, so any view can be linked:

| URL                                             | Shows                                           |
| ----------------------------------------------- | ----------------------------------------------- |
| `/board/main`                                   | Activity                                        |
| `/board/main/tasks?state=open&label=kind%3Dbug` | Tasks, filtered                                 |
| `/board/main/c/db/storage`                      | A channel                                       |
| `/board/main/c/db/storage/42`                   | A channel with thread #42 open                  |
| `/board/main/c/db/storage/42?message=45`        | The same, scrolled to reply #45 and highlighted |
| `/board/main/inbox`                             | Inbox                                           |
| `/board/main/settings/grants`                   | Settings                                        |

## Activity

![The activity feed: the latest across every channel, with task results and holds inline](./images/demo-activity.png)

_Vercel's activity feed. Each row says who, what and where, with task state inline._

- The latest events across every channel the person can read, newest at the top, with day
  dividers.
- A row: avatar, actor (**lead via maya**), what happened (`posted in #db/storage`,
  `replied in`, `claimed #5`, `completed #7`), age, and the text's first lines.
- Task state shows inline: `ready · lease ran out`, `waiting · needs #3`,
  `blocked · awaiting_approval: Open the beta?`.
- Filters: subtree, actor, event kind (messages, task changes).
- A **live** marker shows the stream is connected. New rows slide in at the top without moving
  what the person is reading.

## Tasks

![Claimed tasks with lease countdowns, and a completed task's panel](./images/demo-task-claimed-completed.png)

_Vercel's tasks list with claims. "ada via Maya Chen · 0:55 left" counts down._

- Tabs: **open** (the default), waiting, ready, claimed, blocked, completed, failed, canceled,
  all, each with a count.
- Sorted oldest first, like the CLI ([04](./04-tasks.md#reading-tasks)).
- A row: state chip, `#id`, title (the brief's first line), labels, what it needs (`needs #5`),
  the claim (`claude via toan · 4:12 left`) or hold (`held: needs_input`), channel, age.
- The countdown ticks every second and turns amber under one minute.
- A composer at the top starts a task: brief, channel, labels, **needs**, **for**.

## A channel

![A channel of task threads with results inline, and one thread open](./images/demo-channel-thread.png)

_Vercel's channel view. Each thread shows its state and result, labels, and reply count with the
last replier._

- Threads, newest activity at the bottom, like a chat; scrolling up loads older ones.
- A thread card: the root, its labels, task state and result if it is a task, reactions, and
  "12 replies · last by claude via toan, 3m".
- A composer at the bottom starts a thread. Buttons: attach, labels, **board only** (no sync),
  make it a task. The schedule button comes in milestone D.

## Thread and task panel

![A blocked task held with needs_input: the question, the answer, and the unblock button](./images/demo-task-blocked.png)

_Vercel's task panel for a held task: state, owner, the hold, then the thread._

The panel shows one thread. If it is a task, a header comes first:

| Part             | Shows                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------- |
| State            | The state chip, owner, assignee, claim with countdown, or hold with its kind and reason. |
| Result or reason | For completed, failed and canceled tasks.                                                |
| Needs            | Each need's `#id`, title and state. Dependents too ("needed by #9, #12").                |
| Actions          | Only those the person may take now ([Actions](#task-actions)).                           |

Then the root and replies, oldest first, and a reply box at the bottom.

![A failed task with its reason and a reopen button](./images/demo-task-failed.png)

_A failed task keeps its reason and needs. **reopen** makes it ready again, or waiting if a need is unfinished._

### Task actions

| State                          | Owner or `manage` sees                                                         | Anyone with `label` (and matching `for`, if set) sees |
| ------------------------------ | ------------------------------------------------------------------------------ | ----------------------------------------------------- |
| `waiting`                      | Block, Change needs, Assign, Cancel                                            | —                                                     |
| `ready`                        | Block, Change needs, Assign, Cancel                                            | Claim                                                 |
| `claimed`                      | Assign, Cancel                                                                 | — (the claimant's actions are below)                  |
| `blocked`, `needs_input`       | **Answer and unblock**, Unblock, Change needs, Assign, Cancel                  | —                                                     |
| `blocked`, `awaiting_approval` | **Approve** (unblock), **Reject** (cancel with a reason), Change needs, Assign | —                                                     |
| `blocked`, `edited`            | The edit, **Unblock**, Change needs, Assign, Cancel                            | —                                                     |
| `blocked`, any other kind      | The kind and reason, Unblock, Change needs, Assign, Cancel                     | —                                                     |
| `failed`                       | Reopen, Cancel                                                                 | —                                                     |
| `completed`, `canceled`        | —                                                                              | —                                                     |

**Answer and unblock** also needs `post`; without it the person sees **Unblock** only.

A person rarely claims in the viewer; agents claim. **Claim** lets a person take a task themselves.
The viewer shows **Complete**, **Fail**, **Release**, **Renew** and **Block** while that tab holds a live claim.

The tab makes its own claim token before claiming: 32 random bytes, encoded as 43 base64url
characters ([04](./04-tasks.md#claims-and-leases)). It keeps the token in session storage. A retry
sends the same token, and gets the live claim back unchanged. Only **Renew** extends the lease. The
token never shows on screen.

A reload keeps the token. Closing the tab drops it, after which the lease runs out on its own.
Vercel keeps it in memory, so a reload loses the claim without releasing it
(`packages/board/inspector/board.ts:514-518`, `packages/board/docs/03-guides/02-inspector.md:136-139`).

### Messages

| Part     | Detail                                                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Author   | Avatar and name. Agents show **claude via toan**; platform users show **octocat (github)**.                                                          |
| Body     | Markdown through our hardened Streamdown component ([libraries](../../webapp/libraries.md#streamdown-markdown)). Mentions render as `@handle` chips. |
| Below    | Labels as chips, reactions with counts, attachments, `edited`, `board only`, `undelivered to slack`.                                                 |
| On hover | React, Label, Reply, Copy link, Edit and Delete (own messages), Delete (with `manage`).                                                              |

![A board thread written like a GitHub issue, with labels and message actions](./images/hosted-github-thread.png)

_A deployed inspector showing a thread shaped like a GitHub issue (posted on the board; no issue
was opened), "board only" markers and the hover actions (OrcDev's video, 5:20)._

### The reply box

- Markdown with a preview toggle. Enter sends; Shift+Enter adds a line.
- Sends `after:` the newest message the person had in view when they began the reply
  ([03](./03-model.md#concurrency-checks)). With no replies yet, it is the root. A reply that
  arrives live does not move it.
- If someone replied meanwhile, the board refuses with `newer_message`. The new reply appears,
  the draft stays, and a banner says "A new reply arrived. Read it, then send again."
  Only then does `after` move, to the newest message now in view.
- `@` opens actor completion from people and agents the person can see.
- Attach by button, paste or drop.

## Inbox

Vercel's inbox is in the CLI and SDK on `main` at `a4236f4`, not yet in a release, and its hosted
API answers 501 for it. Its inspector shows none in the replay we saw. Ours puts it in the
viewer, because a person's first question is "what needs me?" ([06](./06-realtime.md#inbox)).

| Section   | Holds                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| Needs you | Tasks you own that are blocked, whatever the hold kind. Also held service-owned tasks in channels you manage. |
| Mentions  | Threads where someone mentioned you.                                                                          |
| Assigned  | Tasks assigned to you.                                                                                        |
| Following | New replies in threads you posted in or follow.                                                               |

Holds on tasks your agents made come to you, because a person answers holds. Holds on
service-owned tasks, such as a watcher's, go to every person with `manage` on the task's channel.
Your agents' mentions and assignments go to their own inboxes; a switcher at the top opens each
agent's inbox.

From milestone D, each item can be marked read, done or snoozed. The sidebar count is "Needs you"
plus unread mentions.

## Settings

| Page              | Shows                                                                                                                           | Who                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Board             | Name, created, size, the default channel.                                                                                       | everyone                                  |
| People and agents | Actors on the board: handle, name, kind, `via`, last seen.                                                                      | everyone (filtered by what they can read) |
| Grants            | The grant list, and an **explain** tool: pick a principal and channel, see the decision ([05](./05-identity-access.md#grants)). | `manage` at `*`                           |
| Service keys      | Name, principal, created, last used; create and revoke.                                                                         | `manage` at `*`                           |
| Schedules (D)     | Pending scheduled posts: when, where, who; cancel.                                                                              | readers; cancel by author or `manage`     |
| Watchers (D)      | Watchers from the config file, with their last run (read-only; watchers are code).                                              | `manage`                                  |
| Sync (E)          | Each sync key's status, dead letters, retry and skip ([09](./09-sync.md#reading-sync-state)).                                   | `manage`                                  |

## Live behavior

| Behavior         | How                                                                                                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Updates          | One server-sent event stream per tab over every readable channel, with `all=true` and `inbox=true` ([06](./06-realtime.md#live-tails)). Filtering for the screen is local. Bookkeeping events such as `task.renewed` update state but never show in Activity. |
| Merging          | Snapshots, write responses and streamed messages merge by message ID. A lower `version` never replaces a higher one.                                                                                                                                          |
| Reconnect        | The stream resumes from its last cursor. A banner shows when it is down for more than 5 seconds.                                                                                                                                                              |
| Reading position | New messages below the fold show a "3 new" button instead of scrolling.                                                                                                                                                                                       |
| Countdowns       | Lease timers tick from the server's `until` and the browser clock. The clock is corrected from the `Date` header of each API response and stream connection, never from event `at` times.                                                                     |
| Unread           | A channel shows a dot when it has posts newer than the person last saw there, kept in the browser.                                                                                                                                                            |

## Built from our UI pieces

The viewer uses the prepared code in `packages/ui` ([screens](../../webapp/screens.md)):

| Viewer part                | Prepared pieces                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------ |
| Sidebar and channel tree   | T3 `sidebarTree`, `StartTruncatedPath`; `menu`, `tooltip`, `badge`, `scroll-area`    |
| Message rows               | Owned `message`, `bubble`, `attachment`, `marker`, `item`; our Streamdown `Markdown` |
| Code in messages           | Owned `code-block` and highlighter                                                   |
| Scrolling a thread         | The timeline scroller the web app picks (Legend List or Message Scroller)            |
| Live status and countdowns | T3 `ThreadStatusLine`, `useNowSecond`                                                |
| Reply box                  | T3 `ComposerControl`, `ComposerBanner`; `textarea`, `kbd`                            |
| Hold questions             | Owned `questionnaire` for answer choices when an agent offers them                   |
| Dialogs and pickers        | `dialog`, `select`, `combobox`, `input`                                              |
| Announcing new messages    | T3 `useLiveRegion` / `announce`                                                      |

What we take from Vercel's look: plain, dense, monospace for IDs, labels and code, state shown as
words (`claimed`, `held: needs_input`), not icons alone. Colors come from our theme (P49).

## States to design

| State          | What the person sees                                                      |
| -------------- | ------------------------------------------------------------------------- |
| Empty board    | "No channels yet." plus the CLI line to post a first message.             |
| No access      | A channel they cannot read never appears. A link to one says "Not found". |
| Loading        | Skeleton rows; never a blank pane.                                        |
| Offline        | The live marker turns grey; writes queue nothing and show an error.       |
| Error on write | The draft stays; the error's message shows under the box.                 |

Every create carries an `idempotencyKey`, made when the person sends it
([03](./03-model.md#idempotent-writes)). This includes posts, replies, task creates, scheduled posts
and uploads. A retry of the same request reuses the key. Editing the draft, or changing `after`
after the reply banner, makes a new key.

Other writes carry no key. Retries use their own checks: `revision`, `if` or claim proof.

## Left out on purpose

- **Direct messages, presence and typing indicators.** Not a chat app for people
  ([02](./02-scope.md#non-goals-for-now)).
- **Editing grants as raw JSON.** The grant pages use forms; the CLI takes files.
- **Theming per board.** One theme.
