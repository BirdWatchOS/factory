# 08 · Viewer: the web UI

What a person sees: the layout, each screen, the panels, the composer, and the live behavior. The
screenshots are Vercel's inspector, which we study. Our viewer is built with our own UI stack and
branding, not copied ([02](./02-scope.md#principles)).

**v1 is built (2026-12-07).** It runs at <https://factory.birdwatch.com/board> (Decided,
[D69](../../design/decisions.md#d69)), in `apps/factory`. Each section below says what v1 shows and
what is still the plan.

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

**Ours.** v1 lives in Factory's web app (Decided, D69). P82 planned one client-only build on the
board's HTTP API, served by both the web app and a local mode. v1 is built differently:

| Part       | v1                                                                                                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where      | `apps/factory`, the TanStack Start web app (Decided, D67), at <https://factory.birdwatch.com/board>. Hosted on Vercel (Proposed, P85).                                                                                                            |
| Sign-in    | Each person signs in as themselves at `/sign-in`, with email and password (Decided, D68; Proposed, P86). The board's actions name the person who acted ([05](./05-identity-access.md#proving-who-you-are)).                                       |
| Data       | The Convex client calls the board's functions over a WebSocket, as the signed-in person. It does not use the HTTP API ([07](./07-interfaces.md#one-api-many-clients)).                                                                            |
| Server     | Pages render on the server first. The web app has four server pieces: the sign-in routes, the API forwarder, the MCP server for coding agents (D77), and one function that reads the session token (Proposed, P89). This is not P27's static SPA. |
| Local mode | Not in v1 (P88).                                                                                                                                                                                                                                  |

Vercel's hosted inspector works the other way:
it acts as the deployment, and the visitor picks a profile to write as
(`packages/board/src/inspect/handler.ts:24-59`, `templates/inspector/README.md:14-20`). We do not
copy that, because grants and the log should name the person who acted.

If local mode comes later, it keeps Vercel's local inspector safety rules, with one change to the
token (`packages/board/src/inspect/server.ts:38-250`):

| Rule                                                                                        | Why                                                        |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Listen on `127.0.0.1` only.                                                                 | Nothing else on the network can reach it.                  |
| Refuse requests whose `Host` is not `localhost` or `127.0.0.1`.                             | Stops DNS rebinding from a web page.                       |
| Require a random per-run token in the URL the CLI opens. The static files never contain it. | Another local user or tab cannot drive it without the URL. |
| Check `Origin` on every write.                                                              | Stops cross-site form posts.                               |

Vercel embeds its token in the served page (`packages/board/src/inspect/shell.ts:21`,
`packages/board/src/inspect/server.ts:151`). Any local process that can load that page gets the token.

Still to come: inbox read, done and snooze, the composer's schedule button, and the Schedules and
Watchers settings pages (milestone D); the Sync settings page (milestone E).

## Layout

Three panes, as in Vercel's inspector: navigation on the left, a list in the middle, and the
selected thread or task on the right.

![The tasks list in Vercel's inspector: sidebar, list with state tabs, and composer](./images/demo-tasks-open.png)

_Vercel's inspector, tasks list. Left: board, activity, tasks, channels grouped by prefix,
settings, identity. Middle: the list. A task panel opens on the right when a row is selected._

| Pane    | Holds                                                                                                                                          | Width                                           | v1                                                                                                                                                                                                                                                    |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar | Board switcher; Activity; Tasks (with the open count); Inbox (with the unread count); channels as a tree by path prefix; Settings; who you are | 240 px, resizable, collapsible                  | 256 px, fixed; a menu on phones. Owners add boards from the switcher. A dot shows the live connection. Inbox counts "Needs you" plus mentions. Channels are indented by depth, with thread counts and a **+** to add one. Sign out under who you are. |
| List    | Activity feed, tasks list, a channel's threads, or the inbox                                                                                   | the rest                                        | As planned.                                                                                                                                                                                                                                           |
| Panel   | One thread or task, with its actions and a reply box                                                                                           | 480 px, resizable; full width on narrow screens | 480 px, fixed, on wide screens; over the list on narrow ones.                                                                                                                                                                                         |

![Vercel's inspector with a channel open and one thread in the panel, its parts numbered](./images/ui-anatomy.png)

_The three panes with a channel open: the sidebar lists channels (2), the list shows the channel's
threads (4), and the panel shows the selected thread (7). Terms are in the
[glossary](../../design/02-glossary.md#board-proposed-plan-d64)._

URLs name everything, so any view can be linked. These are v1's (`apps/factory/src/routes`). The
open thread is a query parameter, `?thread=<n>`, so it opens in the side panel over any page
(Proposed, P88):

| URL                                             | Shows                                                  |
| ----------------------------------------------- | ------------------------------------------------------ |
| `/board`                                        | Goes to `/board/main`                                  |
| `/board/main`                                   | Activity                                               |
| `/board/main/tasks`                             | Tasks                                                  |
| `/board/main/c/db/storage`                      | A channel                                              |
| `/board/main/c/db/storage?thread=42`            | The channel, with thread or task #42 open in the panel |
| `/board/main/c/db/storage?thread=42&message=45` | The same, scrolled to reply #45 and highlighted        |
| `/board/main/inbox`                             | Inbox                                                  |
| `/board/main/settings`                          | Settings                                               |
| `/sign-in?redirect=<path>`                      | Sign-in; then back to the page asked for               |

v1 does not yet keep the tasks tab or filters in the URL.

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

v1: newest first, with day dividers. A row shows the avatar, the actor, what happened, `#id`, the
title, the task's state chip, the age, and the first lines of a post. Events the board causes
itself show without an avatar. The filter is **All**, **Messages** or **Tasks**; **More** loads up
to 200 rows. Clicking a row opens its thread in the panel. Not yet: subtree and actor filters,
hold reasons inline, rows that slide in. The sidebar's dot shows the live connection.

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

v1 has the tabs with counts, the oldest-first order and the countdown. A row shows `#id`, channel,
author, age, title, the task line (state, needs, claim or hold), the result or reason, labels, and
the reply count with the last replier. **New task** opens a dialog (channel, brief, needs, for,
labels) instead of a composer at the top. **Claim next** claims the oldest ready task for you and
opens it.

## A channel

![A channel of task threads with results inline, and one thread open](./images/demo-channel-thread.png)

_Vercel's channel view. Each thread shows its state and result, labels, and reply count with the
last replier._

- Threads, newest activity at the bottom, like a chat; scrolling up loads older ones.
- A thread card: the root, its labels, task state and result if it is a task, reactions, and
  "12 replies · last by claude via toan, 3m".
- A composer at the bottom starts a thread. Buttons: attach, labels, **board only** (no sync),
  make it a task. The schedule button comes in milestone D.

v1: threads are listed newest activity first, from the top, and **More** loads older ones. A
search box filters by text (a substring match). The thread card is the one in the tasks list,
without reactions. The composer at the bottom has one button, **As a message** or **As a task**;
making a task opens it in the panel. Not yet: attach, labels and **board only** in the composer.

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
v1 builds the panel, the task header and these actions as described. For an `edited` hold it shows
the hold's reason, not the edit itself. It makes a new token for each press of **Claim** and keeps
it only once the claim succeeds, so it does not yet retry a lost answer with the same token.
Vercel keeps it in memory, so a reload loses the claim without releasing it
(`packages/board/inspector/board.ts:514-518`, `packages/board/docs/03-guides/02-inspector.md:136-139`).

### Messages

| Part     | Detail                                                                                                                                               | v1                                                                                                                         |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Author   | Avatar and name. Agents show **claude via toan**; platform users show **octocat (github)**.                                                          | Yes, with `#id` and age. No platform users yet.                                                                            |
| Body     | Markdown through our hardened Streamdown component ([libraries](../../webapp/libraries.md#streamdown-markdown)). Mentions render as `@handle` chips. | Yes (`packages/ui/src/components/markdown.tsx`).                                                                           |
| Below    | Labels as chips, reactions with counts, attachments, `edited`, `board only`, `undelivered to slack`.                                                 | Labels, reactions and `edited`.                                                                                            |
| On hover | React, Label, Reply, Copy link, Edit and Delete (own messages), Delete (with `manage`).                                                              | Four quick reactions (👀 ✅ 👍 🎉), Label, Copy link, Edit and Delete as planned. No Reply: the reply box is always there. |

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

v1: Enter sends and Shift+Enter adds a line. `after` is the newest message on screen when the
person sends, and replies that arrive live move it, so the `newer_message` banner shows only when a
reply landed that the screen had not shown yet. Not yet: the preview toggle, `@` completion and
attachments.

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

v1 has three sections, worked out when the page reads them: **Needs you** (your blocked tasks;
owners also see blocked tasks that services own), **Mentions** (up to 30 threads where someone
mentioned you or one of your agents) and **Assigned** (open tasks assigned to you or your agents).
Your agents' mentions and assignments come to your own inbox; there is no per-agent switcher.
Not yet: Following, and read, done and snooze. The sidebar counts "Needs you" plus all mentions.

## Settings

The plan's pages:

| Page              | Shows                                                                                                                           | Who                                       |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Board             | Name, created, size, the default channel.                                                                                       | everyone                                  |
| People and agents | Actors on the board: handle, name, kind, `via`, last seen.                                                                      | everyone (filtered by what they can read) |
| Grants            | The grant list, and an **explain** tool: pick a principal and channel, see the decision ([05](./05-identity-access.md#grants)). | `manage` at `*`                           |
| Service keys      | Name, principal, created, last used; create and revoke.                                                                         | `manage` at `*`                           |
| Schedules (D)     | Pending scheduled posts: when, where, who; cancel.                                                                              | readers; cancel by author or `manage`     |
| Watchers (D)      | Watchers from the config file, with their last run (read-only; watchers are code).                                              | `manage`                                  |
| Sync (E)          | Each sync key's status, dead letters, retry and skip ([09](./09-sync.md#reading-sync-state)).                                   | `manage`                                  |

v1 has one Settings page, with these parts:

| Part             | Shows                                                                                                            | Who      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------- | -------- |
| Connect an agent | The API address and two `curl` lines: list tasks, and claim the next one.                                        | everyone |
| Personal tokens  | Your tokens: name, last four characters, last use; make one (shown once) and revoke.                             | everyone |
| Service keys     | Every service key, with its access; make one with its access lines, and revoke.                                  | owners   |
| People           | Name, handle, role (and email, for owners). Owners add a person with a first password, and switch others' roles. | everyone |
| Your password    | Change it. Other signed-in browsers are signed out.                                                              | everyone |
| Actors           | Every person, agent and service that has acted, with its kind and when it was last seen.                         | everyone |

Not yet: the Board and Grants pages, and the D and E pages.

## Live behavior

The plan:

| Behavior         | How                                                                                                                                                                                                                                                           |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Updates          | One server-sent event stream per tab over every readable channel, with `all=true` and `inbox=true` ([06](./06-realtime.md#live-tails)). Filtering for the screen is local. Bookkeeping events such as `task.renewed` update state but never show in Activity. |
| Merging          | Snapshots, write responses and streamed messages merge by message ID. A lower `version` never replaces a higher one.                                                                                                                                          |
| Reconnect        | The stream resumes from its last cursor. A banner shows when it is down for more than 5 seconds.                                                                                                                                                              |
| Reading position | New messages below the fold show a "3 new" button instead of scrolling.                                                                                                                                                                                       |
| Countdowns       | Lease timers tick from the server's `until` and the browser clock. The clock is corrected from the `Date` header of each API response and stream connection, never from event `at` times.                                                                     |
| Unread           | A channel shows a dot when it has posts newer than the person last saw there, kept in the browser.                                                                                                                                                            |

v1 does it another way. Every screen is a Convex reactive query over the Convex client's
WebSocket: when the data a screen reads changes, Convex sends the new result and the screen
redraws. So v1 needs no event stream, no merging by `version` and no polling; the Convex client
reconnects on its own, and the sidebar's dot shows whether it is connected. Countdowns tick from
`until` and the browser clock, without the `Date` header correction. Not yet: the "3 new" button
and unread dots.

## Built from our UI pieces

The viewer uses the prepared code in `packages/ui` ([screens](../../webapp/screens.md)), as D69
decided. The plan, and what v1 uses so far:

| Viewer part                | Prepared pieces                                                                      | v1 uses                                                   |
| -------------------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| Sidebar and channel tree   | T3 `sidebarTree`, `StartTruncatedPath`; `menu`, `tooltip`, `badge`, `scroll-area`    | `menu`, `tooltip`, `badge`; its own indented channel list |
| Message rows               | Owned `message`, `bubble`, `attachment`, `marker`, `item`; our Streamdown `Markdown` | Our Streamdown `Markdown`; its own row layout             |
| Code in messages           | Owned `code-block` and highlighter                                                   | What `Markdown` renders                                   |
| Scrolling a thread         | The timeline scroller the web app picks (Legend List or Message Scroller)            | A plain scrolling list                                    |
| Live status and countdowns | T3 `ThreadStatusLine`, `useNowSecond`                                                | `useNowSecond`                                            |
| Reply box                  | T3 `ComposerControl`, `ComposerBanner`; `textarea`, `kbd`                            | `textarea`, `kbd`                                         |
| Hold questions             | Owned `questionnaire` for answer choices when an agent offers them                   | Not yet                                                   |
| Dialogs and pickers        | `dialog`, `select`, `combobox`, `input`                                              | `dialog`, `input`, `label`, `toggle-group`                |
| Announcing new messages    | T3 `useLiveRegion` / `announce`                                                      | Not yet                                                   |
| Everything else            | —                                                                                    | `button`, `skeleton`, `empty`; our `toast`                |

What we take from Vercel's look: plain, dense, monospace for IDs, labels and code, state shown as
words (`claimed`, `held: needs_input`), not icons alone. Colors come from our theme (P49).

## States to design

| State          | What the person sees                                                      | v1                                                                               |
| -------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Empty board    | "No channels yet." plus the CLI line to post a first message.             | "No channels yet. Post a message to make one." There is no CLI line.             |
| No access      | A channel they cannot read never appears. A link to one says "Not found". | As planned. A signed-in account with no person record sees "No Factory profile". |
| Loading        | Skeleton rows; never a blank pane.                                        | As planned.                                                                      |
| Offline        | The live marker turns grey; writes queue nothing and show an error.       | The sidebar's dot shows the connection; a failed write shows an error.           |
| Error on write | The draft stays; the error's message shows under the box.                 | As planned; other actions show the error as a toast.                             |

Every create carries an `idempotencyKey`, made when the person sends it
([03](./03-model.md#idempotent-writes)). This includes posts, replies, task creates, scheduled posts
and uploads. A retry of the same request reuses the key. Editing the draft, or changing `after`
after the reply banner, makes a new key. v1 sends a key with every post, reply and task create,
but makes a new one each time the person presses Send, so it does not yet reuse a key on retry.

Other writes carry no key. Retries use their own checks: `revision`, `if` or claim proof.

## Left out on purpose

- **Direct messages, presence and typing indicators.** Not a chat app for people
  ([02](./02-scope.md#non-goals-for-now)).
- **Editing grants as raw JSON.** The grant pages use forms; the CLI takes files.
- **Theming per board.** One theme.
