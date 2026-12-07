# 08 · Viewer: the web UI

What a person sees: the layout, each screen, the panels, the composer, and the live behavior. The
screenshots are Vercel's inspector, which we study. Our viewer is built with our own UI stack and
branding, not copied ([02](./02-scope.md#principles)).

**v1 is built (2026-12-07).** It runs at <https://factory.birdwatch.com/board> (Decided,
[D69](../../design/decisions.md#d69)), in `apps/factory`. It was rebuilt the same day in T3 Code's
look and feel (Decided, [D73](../../design/decisions.md#d73)), with chat as good as Slack's (Decided,
[D74](../../design/decisions.md#d74)) and optimistic updates (Decided,
[D72](../../design/decisions.md#d72)). The rebuild is checked on the dev environment,
<https://dev.factory.birdwatch.com> (Decided, [D75](../../design/decisions.md#d75)), before it goes
to production. Each section below says what v1 shows and what is still the plan. The code map is
in [screens](../../webapp/screens.md#board-screens-built).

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

| Part       | v1                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where      | `apps/factory`, the TanStack Start web app (Decided, D67), at <https://factory.birdwatch.com/board>. Hosted on Vercel (Proposed, P85).                                                                                                                                                                                                                                                                                                                                  |
| Sign-in    | Each person signs in as themselves at `/sign-in`, with email and password (Decided, D68; Proposed, P86). An owner invites people by email; the invitation link opens `/invite/<token>`, where the person picks a name and password. A forgotten password is reset by an emailed link (Decided, [D76](../../design/decisions.md#d76); [05](./05-identity-access.md)). The board's actions name the person who acted ([05](./05-identity-access.md#proving-who-you-are)). |
| Data       | The Convex client calls the board's functions over a WebSocket, as the signed-in person, through TanStack Query (Decided, D72). Every change shows on screen at once, before the server confirms it. It does not use the HTTP API ([07](./07-interfaces.md#one-api-many-clients)).                                                                                                                                                                                      |
| Server     | Pages render on the server first, with their data. The web app has four server pieces: the sign-in routes, the API forwarder, the MCP server for coding agents (D77), and one function that reads the session token and the UI cookies (Proposed, P89). This is not P27's static SPA.                                                                                                                                                                                   |
| Local mode | Not in v1 (P88).                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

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

Still to come: inbox done and snooze, the composer's schedule button, and the Schedules and
Watchers settings pages (milestone D); the Sync settings page (milestone E).

## Layout

Three panes, as in Vercel's inspector: navigation on the left, a list in the middle, and the
selected thread or task on the right.

![The tasks list in Vercel's inspector: sidebar, list with state tabs, and composer](./images/demo-tasks-open.png)

_Vercel's inspector, tasks list. Left: board, activity, tasks, channels grouped by prefix,
settings, identity. Middle: the list. A task panel opens on the right when a row is selected._

| Pane    | Holds                                                                                                                                          | Width                                           | v1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar | Board switcher; Activity; Tasks (with the open count); Inbox (with the unread count); channels as a tree by path prefix; Settings; who you are | 240 px, resizable, collapsible                  | Resizable and collapsible (Mod+B), after T3 Code's sidebar; the server draws it at the width you left it. A sheet on phones that closes after you navigate. The board switcher (owners add boards there) shows an amber dot while reconnecting. Then a search field (Mod+K) and **New task**; Activity, Inbox ("Needs you" plus unread mentions) and Tasks (open count); the channel tree, with unread channels in bold, mention counts, a mark on channels with a draft, a lock on private channels, foldable sub-channels, and a **+** menu with **Create a channel** and **Browse channels**; and a footer with Settings, the theme and your menu. A channel being created shows at once with a spinner, and opens when the server confirms it. |
| List    | Activity feed, tasks list, a channel's threads, or the inbox                                                                                   | the rest                                        | As planned. Every page has one top bar, after T3 Code's (Decided, [D79](../../design/decisions.md#d79)). On the left: the sidebar button (when the sidebar is hidden), back and forward, and the breadcrumb, whose last part is the page title; then the page's own actions, such as a channel's search. On the right, fixed at the window's top right corner: two panel buttons, channel details and then thread. A button that does not apply is disabled, and its tooltip says why. A thin bar at the top shows while a page loads.                                                                                                                                                                                                             |
| Panel   | One thread or task, with its actions and a reply box                                                                                           | 480 px, resizable; full width on narrow screens | 440 px at first, resizable from 340 to 720 px by dragging or the arrow keys; double-click resets it. It sits beside the page when the page keeps at least 640 px next to the narrowest panel; otherwise it is a sheet over the page (Proposed, [P104](../../design/decisions.md#p104)). It shows a thread or a channel's details (Mod+Alt+B toggles it); each loads the first time it opens.                                                                                                                                                                                                                                                                                                                                                       |

![Vercel's inspector with a channel open and one thread in the panel, its parts numbered](./images/ui-anatomy.png)

_The three panes with a channel open: the sidebar lists channels (2), the list shows the channel's
threads (4), and the panel shows the selected thread (7). Terms are in the
[glossary](../../design/02-glossary.md#board-proposed-plan-d64)._

URLs name everything, so any view can be linked. These are v1's (`apps/factory/src/routes`). The
open thread is a query parameter, `?thread=<n>`, so it opens in the side panel over any page
(Proposed, P88):

| URL                                                 | Shows                                                                                                                                |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `/board`                                            | Goes to the last channel you opened, or `/board/main`                                                                                |
| `/board/main`                                       | Activity; `?kind=messages` or `?kind=tasks` filters it                                                                               |
| `/board/main/tasks`                                 | Tasks; `?view=mine`, `done` or `all`, the filters `state`, `channel`, `assignee`, `owner`, `claimedBy`, the find text `q` and `sort` |
| `/board/main/c/db/storage`                          | A channel                                                                                                                            |
| `/board/main/c/db/storage?thread=42`                | The channel, with thread or task #42 open in the panel                                                                               |
| `/board/main/c/db/storage?thread=42&message=45`     | The same, scrolled to reply #45 and highlighted                                                                                      |
| `/board/main/c/db/storage?message=45`               | The channel, scrolled to message #45 and highlighted                                                                                 |
| `/board/main/inbox`                                 | Inbox; `?tab=needs`, `mentions` or `assigned`                                                                                        |
| `/board/main/settings`                              | Goes to `/board/main/settings/account`                                                                                               |
| `/board/main/settings/<page>`                       | A Settings page, in a popup over the page you came from: `account`, `tokens`, `people`, `service-keys` or `connect`                  |
| `/sign-in?redirect=<path>`                          | Sign-in; then back to the page asked for                                                                                             |
| `/invite/<token>`                                   | Accept an invitation                                                                                                                 |
| `/forgot-password`, `/reset-password?token=<token>` | Ask for a reset link; set a new password                                                                                             |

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

v1: newest first, under Today, Yesterday and date headings. Events in a row about the same thread,
on the same day and less than 2 hours apart fold into one story row, with an "Earlier: …" line
for the rest. A row shows the avatar, a plain sentence (who did what, where), the thread, the
age, and a plain-text preview of the text: Markdown symbols are left out, and mentions and `#12`
links still work. Events the board causes itself show without an avatar.
The filter is **All**, **Messages** or **Tasks**, kept in the URL; **Show older** loads 50 events
at a time. Clicking a row opens its thread in the panel. An empty feed offers **Create a channel**
(**New task** on the Tasks filter) and, for owners on **All**, **Invite people**. A load error
shows **Try again**. Not yet: subtree and actor filters, and rows that slide in.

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

v1 groups tasks by state: needs attention, in progress, ready, waiting, then finished work. The
toolbar has a find box (`/` focuses it), the views **Open**, **Mine**, **Done** and **All** with
counts, a Filter menu (state, channel, assignee, owner, claimed by), a Sort menu (oldest first by
default, newest, recently updated, lease ending), and chips that clear one filter each. All of it
lives in the URL. A row shows the state, `#id`, title, channel, labels, who holds it with the lease
countdown, and opens the task in the panel. Keys: j and k move, o or Enter opens, c starts a new
task, n claims the next. **Claim next** and **New task** sit at the right of the toolbar's first
row; **New task** is the only primary button. **New task** opens a dialog: title, Markdown brief,
then pickers for the channel, assignee, needs and labels, with **Claim it now** and **Create
another**. On a board with no channels it says **Create a channel first**, with a button that keeps
what you typed. **Claim next** claims the oldest ready task for you, opens it, and shows a
"Claimed #n" toast with **Undo**, which releases it. Screen readers hear the number of tasks when
the list changes. The list holds at most 200 tasks; find and sort
work on those.

## A channel

![A channel of task threads with results inline, and one thread open](./images/demo-channel-thread.png)

_Vercel's channel view. Each thread shows its state and result, labels, and reply count with the
last replier._

- Threads, newest activity at the bottom, like a chat; scrolling up loads older ones.
- A thread card: the root, its labels, task state and result if it is a task, reactions, and
  "12 replies · last by claude via toan, 3m".
- A composer at the bottom starts a thread. Buttons: attach, labels, **board only** (no sync),
  make it a task. The schedule button comes in milestone D.

v1 shows a channel like Slack: the threads' first messages, oldest at the top and newest at the
bottom, sitting just above the composer, with the channel's intro right above the first message
when the history is short. Messages from one person within 5 minutes are grouped, a line marks each new day, and a
red **New** line sits above the first unread message. The channel opens at that line, or at the
end when nothing is new. Scrolling up loads older messages without the view jumping. A
**Scroll to end** button counts new messages you have not seen yet. A thread's first message shows its reply count, the
repliers' avatars and the time of the last reply; a task shows a small card with its state and
main action. The search button in the top bar finds messages in the channel (full-text, Decided,
D74). The composer at the bottom can send **as a message** or **as a task**. Not yet: attach,
labels and **board only** in the composer.

The channel's name in the top bar is its menu: **Channel settings…**, **Copy channel link** and
**Mark as read**. A private channel shows a lock instead of `#`. In a public members-only channel
you have not joined, a Join bar takes the composer's place ("You're viewing #name.", with
**Details** and **Join channel**). If you lose access while you look at a channel, the page says
"You no longer have access to # name". A missing channel offers **Create # name** and **Go to the
board**.

## Channel settings and members

Channels have members, and a popup manages them (Decided, [D78](../../design/decisions.md#d78)). The popup looks like T3
Code's settings popup. Who may do what is in
[05 · Channels and members](./05-identity-access.md#channels-and-members) (Proposed, [P97](../../design/decisions.md#p97)–[P99](../../design/decisions.md#p99)).

| Piece                                                      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| New channel (the sidebar's **+** menu, the quick switcher) | A name (`eng`, or `eng/db` for a sub-channel), **Public** or **Private** as two cards, and people to add; you are always in. A name alone makes an everyone channel. Private, or adding people, makes a members-only channel. The channel shows in the sidebar at once, marked as being created, and opens when the server confirms it. Services that cannot reach the channel are named in a warning.                                                                                                                                                                                                                                                                                                                                                                         |
| Channel settings popup                                     | Opened from the channel's title menu and from the Details panel, with three tabs on the left. **About**: the topic and description, edited in place and saved when you leave the field; the channel link; who made it and when; who is in it and who can see it; its sub-channels. **Members**: a search box, **Add people**, and **Remove** with a confirm step; badges for You, Owner, Creator, Service, Disabled, No live key and No access. An everyone channel says "Everyone on the board" and offers owners **Limit to members**. **Settings**: Public or Private, with warnings about sub-channels, and **Join channel** or **Leave channel**. The last member of a private channel cannot leave. Leaving a private channel you are looking at takes you to the board. |
| Browse channels (the **+** menu, the quick switcher)       | Every channel you can see, with its member count ("Everyone" for an everyone channel) and topic, a search box, and **Join** or **Open** on each row. Arrow keys, Home, End and Enter move and open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Details panel (the details button in the top bar)          | The channel's about part, who can see it, the first 8 members with **See all members**, and **Open settings**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Join bar                                                   | Takes the composer's place in a public members-only channel you are not in. Joining shows at once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Every change here (join, leave, add, remove, topic, description, visibility, Limit to members)
shows at once in the popup, the panel, Browse channels and the sidebar, and is undone if the
server refuses it.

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

v1: the replies sit just above the reply box. A **New** line marks the first reply after your read
mark, as it was when the panel opened, and the thread opens there. The thread is marked read only
up to the newest reply you have seen on screen, and the jump button counts the replies you have
not seen. A thread holds its latest 1,000 replies; a longer one says "Showing the latest 1,000
replies." Opening a reply's number (`?thread=45`) opens its thread with that reply highlighted. A
load error shows **Try again** and **Close**.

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
v1 builds the panel, the task header and these actions as described. The task's details sit above
the thread: assignee, claim and lease, needs, needed by, labels and channel, each editable in
place, with the main actions at the bottom. Every task action shows at once, and a double click
sends it once. For an `edited` hold it shows the hold's reason, not the edit itself. It makes a
new token for each press of **Claim** and keeps it only once the claim succeeds, so it does not yet
retry a lost answer with the same token.
Vercel keeps it in memory, so a reload loses the claim without releasing it
(`packages/board/inspector/board.ts:514-518`, `packages/board/docs/03-guides/02-inspector.md:136-139`).

### Messages

| Part     | Detail                                                                                                                                               | v1                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Author   | Avatar and name. Agents show **claude via toan**; platform users show **octocat (github)**.                                                          | Yes, with the time. An avatar is a letter on one of 12 tones; agents are rounded squares with a bot badge (Proposed, P96). No platform users yet.                                                                                                                                                                                                                                                                      |
| Body     | Markdown through our hardened Streamdown component ([libraries](../../webapp/libraries.md#streamdown-markdown)). Mentions render as `@handle` chips. | Yes (`packages/ui/src/components/markdown.tsx`). `#12` links open thread 12 in the panel (Proposed, P95).                                                                                                                                                                                                                                                                                                              |
| Below    | Labels as chips, reactions with counts, attachments, `edited`, `board only`, `undelivered to slack`.                                                 | Labels, reactions (skin tones too; hover shows who reacted), `edited`, and the thread's reply summary.                                                                                                                                                                                                                                                                                                                 |
| On hover | React, Label, Reply, Copy link, Edit and Delete (own messages), Delete (with `manage`).                                                              | Three quick reactions (👍 👀 ✅), the emoji picker, Reply in thread, Copy link, and a More menu: Edit, Copy text, Copy ID, Labels, Mark unread from here, Delete. On touch screens, one **More actions** button. Arrow keys move between messages; E edits and T opens the thread (the row announces both keys, so typing them there never jumps to the composer). After Delete or Labels, focus goes back to the row. |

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

v1's composer is the same in a channel and in a thread. Enter sends and Shift+Enter adds a line
break; on an empty quoted line it leaves the quote (on touch screens and in code blocks, Mod+Enter
sends). Typing ` ``` ` or ` ```ts ` and then Enter starts a code block. It has `@` completion that makes
chips, `:name` emoji completion, a formatting toolbar with shortcuts, and a 10,000-character
limit. In a members-only channel the `@` list puts the channel's members first and shows everyone
else dimmed, "not in # name". Mentioning someone who is not in a private channel shows a toast
saying they were not notified, with **Add to # name** when you may add members. Esc, when no menu
is open, marks the channel read in a channel, and closes the thread from an empty reply box.
Drafts are kept per channel and per thread in the browser for 30 days; another open tab shows the
newest text. Up in an empty box edits your last message, and goes to it if it is not loaded.
Saving an edit with no change sends nothing, and an edit that would lose checkboxes or a table says
so first. A send shows at once, dimmed; if the server refuses it, the row says **Not
sent** with **Retry**, **Edit** and **Discard**, and Retry reuses the same key. The web composer
sends no `after` on replies, so a person never sees the `newer_message` banner; the guard stays
for agents. Not yet: the preview toggle and attachments ("Files can't be attached yet.").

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

v1 has tabs **All**, **Needs you** (your blocked tasks; owners also see blocked tasks that services
own), **Mentions** (up to 30 threads where someone mentioned you or one of your agents) and
**Assigned** (open tasks assigned to you or your agents), kept in the URL. Unread items show a dot
and a bold title. **Mark read** (the e key) works per item, and **Mark all read** clears the lot;
read state is kept on the server. Approve, Reject, Answer and Unblock work in the row. Your agents'
mentions and assignments come to your own inbox; there is no per-agent switcher. Not yet:
Following, done and snooze. The sidebar counts "Needs you" plus unread mentions.

## Search and shortcuts

Vercel's inspector has neither; v1 has both (search is Decided, D74).

- **Mod+K** opens a quick switcher. Typing `#12` jumps to thread 12. It also finds channels,
  people and agents (opening the tasks assigned to them), pages, and messages. Messages are found
  by full-text search, best match first, with the matching words highlighted; replies are found
  too, deleted messages never. With an empty box it lists unread channels first. It also offers
  actions: new channel, browse channels, new task, change the theme, and the shortcuts list.
  Private channels show a lock. A message found in a channel opens the channel at that message.
- A channel's own search, in its top bar, looks only in that channel.
- **Mod+B** shows or hides the sidebar, **Mod+Alt+B** the right panel. **Esc** closes the panel,
  or with no panel open marks the channel read and clears its **New** line. **Alt+Up** and **Alt+Down** move between
  channels. **?** lists every shortcut.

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

v1's Settings opens as a large popup over the page you were on, after T3 Code's settings popup
(Proposed, [P104](../../design/decisions.md#p104)). It has its own menu on the left (an icon strip on narrow screens) and a
header with "Settings / page" and a close button. Esc, the close button or a click outside closes
it and goes back to where you were. Moving between pages replaces the browser's history entry, so
the browser's Back closes it too. The pages:

| Page             | Shows                                                                                                                                                                                                                                                                                                      | Who      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Account          | Your profile (you can edit your name; the rest is read only), the theme (System, Light, Dark), change your password (other signed-in browsers are signed out), and sign out.                                                                                                                               | everyone |
| Personal tokens  | Your tokens: name, last four characters, last use; make one (shown once, in a dialog a stray click cannot close) and revoke.                                                                                                                                                                               | everyone |
| People           | Owners: invite people by email as member or owner, up to 50 addresses at once (separated by commas, spaces or new lines); rename people; pending invitations with Resend and Revoke; each person's role, agents and last activity; disable or restore access. Members see a read-only list without emails. | everyone |
| Service keys     | Every service key, with its access; make one with its access lines (checked line by line, with a preview), and revoke.                                                                                                                                                                                     | owners   |
| Connect an agent | A link to the [setup guide](../../board/agents.md), which installs the Factory plugin for Claude Code or Codex (D77); the MCP server's address; the HTTP API's address; a New token button; and copyable `curl` lines: who the agent is, list tasks, and claim the next one.                               | everyone |

The People, Invitations and Tokens tables fold their side columns into the first cell when they
are narrower than 40rem, and become cards below 30rem. Not yet: the Board and Grants pages, and
the D and E pages. The list of every actor that has acted
was dropped in the rebuild; the composer's `@` list and the quick switcher find people and agents.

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
WebSocket, read through TanStack Query: when the data a screen reads changes, Convex sends the new
result and the screen redraws. Writes change the screen at once and are confirmed by the server
(Decided, D72). So v1 needs no event stream, no merging by `version` and no polling. The Convex
client reconnects on its own; while it does, the board switcher shows an amber dot and a slim line
under the top bar says "Reconnecting… changes will sync". Screen readers hear it, and "Connected
again." when it is back. Sends wait and go out once it is back. Countdowns tick from
`until` and the browser clock, without the `Date` header correction.

Unread state is kept on the server per person, for each channel and thread. Your own posts never
make a channel unread. Channels with new messages are bold in the sidebar, with a count of
mentions; the **New** line and the **Scroll to end** count show in the channel. The channel is
marked read as its messages come on screen, only while the tab is in front. Esc, or **Mark as
read** in the channel's title menu, marks it read at once and clears the **New** line. The tab's title shows
`(N)` when N things need you. Messages from before the rebuild count as read, and so do messages from before a person joined
(Proposed, [P103](../../design/decisions.md#p103)).

## Built from our UI pieces

The viewer uses the prepared code in `packages/ui` ([screens](../../webapp/screens.md)), as D69
decided. The plan, and what v1 uses so far:

| Viewer part                | Prepared pieces                                                                      | v1 uses                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar and channel tree   | T3 `sidebarTree`, `StartTruncatedPath`; `menu`, `tooltip`, `badge`, `scroll-area`    | T3's `ui/sidebar` (copied for the rebuild), `menu`, `collapsible`; its own channel tree                                                                                            |
| Message rows               | Owned `message`, `bubble`, `attachment`, `marker`, `item`; our Streamdown `Markdown` | Our Streamdown `Markdown` through `MessageText`; its own row layout, after T3 Code's timeline                                                                                      |
| Code in messages           | Owned `code-block` and highlighter                                                   | What `Markdown` renders                                                                                                                                                            |
| Scrolling a thread         | The timeline scroller the web app picks (Legend List or Message Scroller)            | Message Scroller, in the channel and the thread                                                                                                                                    |
| Live status and countdowns | T3 `ThreadStatusLine`, `useNowSecond`                                                | `useNowSecond`                                                                                                                                                                     |
| Reply box                  | T3 `ComposerControl`, `ComposerBanner`; `textarea`, `kbd`                            | Tiptap 3 inside T3's `ComposerSurface`, with `ComposerControl`, `ComposerBanner`, `ComposerCommandMenuLayer` and `ReadOnlyComposerBar`                                             |
| Hold questions             | Owned `questionnaire` for answer choices when an agent offers them                   | Not yet; an answer box instead                                                                                                                                                     |
| Dialogs and pickers        | `dialog`, `select`, `combobox`, `input`                                              | `dialog`, `alert-dialog`, `select`, `combobox`, `input`, our pickers, the emoji picker (frimousse), our `AppModal` (after T3 Code's route popup) for Settings and channel settings |
| Announcing new messages    | T3 `useLiveRegion` / `announce`                                                      | `announce`: screen readers hear new messages from others                                                                                                                           |
| Everything else            | —                                                                                    | `button`, `skeleton`, `empty`, `table`, T3's `CommandPaletteContent` for Mod+K; our `toast` and `ErrorState`                                                                       |

What we take from Vercel's look: plain, dense, monospace for IDs, labels and code, state shown as
words (`claimed`, `held: needs_input`), not icons alone. Colors and geometry come from T3 Code's
look (Decided, D73).

## States to design

| State          | What the person sees                                                      | v1                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty board    | "No channels yet." plus the CLI line to post a first message.             | The sidebar's channel list offers **Create a channel** and **Browse channels**. Activity offers **Create a channel** and, for owners, **Invite people**. There is no CLI line.                                                                                                                                                                                                                                        |
| No access      | A channel they cannot read never appears. A link to one says "Not found". | As planned: a private channel you are not in is "Channel not found", for board owners too (Proposed, [P98](../../design/decisions.md#p98)). "Channel not found" offers **Create # name** and **Go to the board**. Losing access while you look at a channel shows "You no longer have access to # name". A missing board shows "Page not found". A signed-in account with no person record sees "No Factory profile". |
| Loading        | Skeleton rows; never a blank pane.                                        | Pages render on the server with their data. Skeletons only when there is no data yet; a filter change keeps the old rows, dimmed, until the new ones arrive.                                                                                                                                                                                                                                                          |
| Offline        | The live marker turns grey; writes queue nothing and show an error.       | An amber dot on the board switcher and "Reconnecting… changes will sync" under the top bar. Writes wait and are sent once the connection is back.                                                                                                                                                                                                                                                                     |
| Error on write | The draft stays; the error's message shows under the box.                 | A refused send shows **Not sent** with **Retry**, **Edit** and **Discard**, and its text goes back into an empty draft. A refused edit reopens the editor with the reason. Other actions show the error as a toast.                                                                                                                                                                                                   |
| Error on load  | —                                                                         | The server's own message, or "Something went wrong. Try again.", with **Try again** and a folded "Error details" block with a reference. A panel that fails says "This panel hit an error", with **Try again** and **Close**.                                                                                                                                                                                         |

Every create carries an `idempotencyKey`, made when the person sends it
([03](./03-model.md#idempotent-writes)). This includes posts, replies, task creates, scheduled posts
and uploads. A retry of the same request reuses the key. Editing the draft, or changing `after`
after the reply banner, makes a new key. v1 sends a key with every post, reply and task create.
**Retry** on a refused send reuses that key, and text put back into the draft keeps it until it is
changed, so a send is posted at most once.

Other writes carry no key. Retries use their own checks: `revision`, `if` or claim proof.

## Left out on purpose

- **Direct messages, presence and typing indicators.** Left out of this version. Whether chat as
  good as Slack's (Decided, D74) brings them is Open
  ([O45](../../design/decisions.md#o45); [02](./02-scope.md#non-goals-for-now)).
- **Archiving channels, joining people to channels automatically, and notification levels.** Left
  out for now (Proposed, [P99](../../design/decisions.md#p99)).
- **Editing grants as raw JSON.** The grant pages use forms; the CLI takes files.
- **Theming per board.** One theme.
