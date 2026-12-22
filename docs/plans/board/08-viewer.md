# 08 · Viewer: the web UI

What a person sees: the layout, each screen, the panels, the composer, and the live behavior. The
screenshots are Vercel's inspector, which we study. Our viewer is built with our own UI stack and
branding, not copied ([02](./02-scope.md#principles)).

**Tasks (Decided, [D149](../../design/decisions.md#d149)).** A task has a status, a priority, an
assignee who is a person, and blockers, as in Linear. The task protocol is [04](./04-tasks.md).

**v1 is built.** It runs at <https://factory.birdwatch.com/board> (Decided,
[D69](../../design/decisions.md#d69)), in `apps/factory`. It is built in T3 Code's
look and feel (Decided, [D73](../../design/decisions.md#d73)), with chat as good as Slack's (Decided,
[D74](../../design/decisions.md#d74)) and optimistic updates (Decided,
[D72](../../design/decisions.md#d72)). It is checked on the dev environment,
<https://dev.factory.birdwatch.com> (Decided, [D75](../../design/decisions.md#d75)), before it goes
to production. The target gives channels a Slack-style timeline of topic cards and separates tasks (Decided, [D81](../../design/decisions.md#d81)–[D86](../../design/decisions.md#d86); details Proposed, [P109](../../design/decisions.md#p109)). Other sections distinguish v1 from later plans. The code map is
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
([OrcDev's video](https://www.youtube.com/watch?v=sVQcj-B774c), 6:08–6:54).

**Ours.** v1 lives in the web app (Decided, D69). P82 plans one client-only build on the
board's HTTP API, served by both the web app and a local mode. v1 is built differently:

| Part       | v1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where      | `apps/factory`, the Next.js web app (Decided, D67, D141), at <https://factory.birdwatch.com/board>. Hosted on Vercel (Proposed, P85).                                                                                                                                                                                                                                                                                                                                                                   |
| Sign-in    | Each person signs in as themselves at `/sign-in`, with email and password (Decided, D68; Proposed, P86). An owner invites people by email; the invitation link opens `/invite/<token>`, where the person picks a name and password. A forgotten password is reset by an emailed link (Decided, [D76](../../design/decisions.md#d76); [05](./05-identity-access.md)). The board's actions name the person who acted ([05](./05-identity-access.md#proving-who-you-are)).                                 |
| Data       | TanStack Query uses the app's data layer in `apps/factory/src/data` (Decided, D72). `board-query.ts` sets up reads. `call.ts` sends each read or write to `POST /api/rpc` as the signed-in person (Proposed, [P126](../../design/decisions.md#p126)). `writes.ts` and `local-store.ts` apply optimistic changes and undo them if a write fails. `live-updates.tsx` refetches data when changes arrive, and `connection.ts` tracks the stream's status ([06](./06-realtime.md#the-viewer-live-updates)). |
| Server     | The app serves static pages. The browser loads their data from the app's API (Decided, D141). It reads sign-in state and the live update namespace from `GET /api/session`. It reads UI cookies locally. Route handlers serve board calls, sign-in, the board's HTTP API, MCP (D77), live updates, scheduled jobs, the chat API and the machines API (Proposed, [P89](../../design/decisions.md#p89)).                                                                                                  |
| Local mode | Not in v1 (P88).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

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

| Pane    | Holds                                                                                                                                          | Width                                           | v1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar | Board switcher; Activity; Tasks (with the open count); Inbox (with the unread count); channels as a tree by path prefix; Settings; who you are | 240 px, resizable, collapsible                  | Resizable and collapsible (Mod+B), after T3 Code's sidebar. The browser reads the saved width from a cookie. A sheet on phones that closes after you navigate. The board switcher (owners add boards there) shows an amber dot while reconnecting. Then a search field (Mod+K) and **New task**; Activity, Inbox (unread mentions, unread assigned tasks and task runs waiting for you) and Tasks (open count); the channel tree, with unread channels in bold, mention counts, a lock on private channels, foldable sub-channels, and a **+** menu with **Create a channel** and **Browse channels**; and a footer with Settings, the theme and your menu. A channel being created shows at once with a spinner, and opens when the server confirms it. |
| List    | Activity feed, tasks list, a channel's timeline of topic cards (Decided, D86), or the inbox                                                    | the rest                                        | As planned. Every page has one top bar, after T3 Code's (Decided, [D79](../../design/decisions.md#d79)). On the left: the sidebar button (when the sidebar is hidden), back and forward, and the breadcrumb, whose last part is the page title; then the page's own actions, such as a channel's search. On the right, fixed at the window's top right corner: two panel buttons, channel details and then thread. A button that does not apply is disabled, and its tooltip says why. A thin bar at the top shows while a page loads.                                                                                                                                                                                                                   |
| Panel   | The thread panel or task panel, with actions and its own reply box (P109)                                                                      | 480 px, resizable; full width on narrow screens | 480 px at first, resizable from 340 to 720 px by dragging or the arrow keys; double-click resets it. It sits beside the page when the page keeps at least 640 px next to the narrowest panel; otherwise it is a sheet over the page (Proposed, [P104](../../design/decisions.md#p104)). It shows a thread, a standalone task or a channel's details (P109) (Mod+Alt+B toggles it); each loads the first time it opens.                                                                                                                                                                                                                                                                                                                                   |

![Vercel's inspector with a channel open and one thread in the panel, its parts numbered](./images/ui-anatomy.png)

_The three panes with a channel open: the sidebar lists channels (2), the list shows the channel's
threads (4), and the panel shows the selected thread (7). Terms are in the
[glossary](../../design/02-glossary.md#board-proposed-plan-d64)._

URLs name each view (`apps/factory/src/app`). The target uses `?thread=<n>` for a thread and `?task=<n>` for a task (Proposed, P109). `?thread=<n>` still opens a task as an alias for old links:

| URL                                                 | Shows                                                                                                                                                                                                       |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/board`                                            | Goes to the last channel you opened, or `/board/main`                                                                                                                                                       |
| `/board/main`                                       | Activity; `?kind=messages` or `?kind=tasks` filters it                                                                                                                                                      |
| `/board/main/tasks`                                 | Tasks; `?view=active`, `backlog` or `all`, `mine=1`, the filters status, priority, `channel` (linked threads, P108), assignee, creator, label, blocked and agent run, the find text `q`, `sort` and `group` |
| `/board/main/c/db/storage`                          | A channel                                                                                                                                                                                                   |
| `/board/main/c/db/storage?thread=42`                | The channel, with thread #42 open in the panel                                                                                                                                                              |
| `/board/main/tasks?task=42`                         | Tasks, with task #42 open in the panel                                                                                                                                                                      |
| `/board/main/c/db/storage?thread=42&message=45`     | The same, scrolled to reply #45 and highlighted                                                                                                                                                             |
| `/board/main/inbox`                                 | Inbox; `?tab=unread`, `mentions` or `assigned`                                                                                                                                                              |
| `/settings`                                         | Goes to `/settings/account`                                                                                                                                                                                 |
| `/settings/<section>`                               | A Settings section, on a page of its own (Decided, D138): `account`, `tokens`, `machines`, `people`, `service-keys` or `connect`                                                                            |
| `/board/main/settings/<section>`                    | Goes to the same section under `/settings`, for old links                                                                                                                                                   |
| `/sign-in?redirect=<path>`                          | Sign-in; then back to the page asked for                                                                                                                                                                    |
| `/invite/<token>`                                   | Accept an invitation                                                                                                                                                                                        |
| `/forgot-password`, `/reset-password?token=<token>` | Ask for a reset link; set a new password                                                                                                                                                                    |

## Activity

![The activity feed: the latest across every channel, with task results and holds inline](./images/demo-activity.png)

_Vercel's activity feed. Each row says who, what and where, with task state inline._

- The latest events across every channel the person can read, newest at the top, with day
  dividers.
- A row: avatar, actor (**lead via maya**), what happened (`posted in #db/storage`,
  `replied in`, `moved #5 to In Review`, `assigned #7 to Maya`), age, and the text's first lines.
- Task status shows inline: `In Progress · blocked by #3`, `In Review`.
- Filters: subtree, actor, event kind (messages, task changes).
- A **live** marker shows the stream is connected. New rows slide in at the top without moving
  what the person is reading.

v1: the page opens with the title "Activity" and "Everything on main, newest first". Newest
first, under Today, Yesterday and date headings. Events in a row about the same thread,
on the same day and less than 2 hours apart fold into one story row. A post, a reply or a task
change leads the story when it has one; reactions and links lead only a story of nothing else.
A row has two lines. Line 1 is the thread or task (its icon and title) with the age on the
right. Line 2 says who did what and where ("Jonas · replied · #eng"), then a plain-text preview:
Markdown symbols are left out, and mentions and `#12` links still work. An "N earlier updates"
button ends line 2 and shows the rest of the story. Events the board causes itself show without
an avatar.
The filter is **All**, **Messages** or **Tasks**, kept in the URL. On the same row, when tasks
are blocked, a toggle such as "2 needs attention" shows only the stories about those tasks; its
tooltip says so. **Show older** loads 50 events
at a time. Thread items show the thread title and open its channel with `?thread=<n>`. Task items (`channel: null`) have a task icon and open `/board/$board/tasks?task=<n>` (Proposed, P109). Link events say "linked a thread" or "unlinked a task"; `task.moved` says "moved the task out of #channel" (P106, P109). An empty feed offers **Create a channel**
(**New task** on the Tasks filter) and, for owners on **All**, **Invite people**. A load error
shows **Try again**. Not yet: subtree and actor filters, and rows that slide in.

## Tasks

![Claimed tasks with lease countdowns, and a completed task's panel](./images/demo-task-claimed-completed.png)

_Vercel's tasks list with claims. "ada via Maya Chen · 0:55 left" counts down._

**Vercel's inspector:**

- Tabs: **open** (the default), waiting, ready, claimed, blocked, completed, failed, canceled,
  all, each with a count.
- Sorted oldest first, like the CLI ([04](./04-tasks.md#reading-tasks)).
- A row: state chip, `#id`, title (the brief's first line), labels, what it needs (`needs #5`),
  the claim (`claude via toan · 4:12 left`) or hold (`held: needs_input`), channel, age.
- The countdown ticks every second and turns amber under one minute.
- A composer at the top starts a task: brief, channel, labels, **needs**, **for**.

**Ours (Decided, [D82](../../design/decisions.md#d82), [D149](../../design/decisions.md#d149); layout Proposed, [P109](../../design/decisions.md#p109)).** Tasks stand alone on the board. The page opens with the title "Tasks" and the board's counts from the server, such as "12 active · 3 in review · 4 backlog", counted with the find text and the filters in use. When they hide every active task, the line says so ("No active tasks match", or "None of the 4 active tasks match the Status filter" when only the Status filter hides them), never "No active tasks", in every view. The views are **Active** (Todo, In Progress, In Review), **Backlog** and **All**, with an **Assigned to me** toggle. A row shows the priority, `#id`, the status, the title, a Blocked flag, the linked-thread count, labels, the assignee and the updated time. There is no channel column. A row opens the task panel at `?task=<n>`.

Tasks group by status: In Review, In Progress, Todo, Backlog, Done and Canceled, or by priority. Each group loads and pages on its own from the server, 50 at a time, so its count and rows agree. Find (`/`) searches on the server. The filters are status, priority, assignee, creator, label, blocked and agent run; the sorts are updated (the default), priority, created and status changed. A channel filter, when offered, means linked readable threads there or in its subtree (Proposed, P108). Filters, sort and grouping live in the URL. The Filter and Display menus are not modal, as in Linear: a click outside one closes it and also lands where it was aimed, so a click on the Find tasks box puts the cursor there and the typing goes in. j and k move, o or Enter opens, and c starts a task ([04](./04-tasks.md)).

**New task** is the primary toolbar button. Its dialog has Title (required), Description (optional Markdown), and chips for Status, Priority, Assignee, Blocked by, Labels and **Link to threads**. The thread picker is prefilled and locked when opened through **Create task** in a thread panel; the title is prefilled from that thread. There is no channel picker. **Create another** remains available. Screen readers hear the task count when it changes. The sidebar keeps its open-task count on Tasks.

## A channel

![A channel of task threads with results inline, and one thread open](./images/demo-channel-thread.png)

_Vercel's channel view. Each thread shows its state and result, labels, and reply count with the
last replier._

**Vercel's inspector:**

- Threads, newest activity at the bottom, like a chat; scrolling up loads older ones.
- A thread card: the root, its labels, task state and result if it is a task, reactions, and
  "12 replies · last by claude via toan, 3m".
- A composer at the bottom starts a thread. Buttons: attach, labels, **board only** (no sync),
  make it a task. The schedule button comes in milestone D.

**Ours (Decided, [D81](../../design/decisions.md#d81), [D86](../../design/decisions.md#d86); details Proposed, [P109](../../design/decisions.md#p109)).** A channel shows its threads as a Slack-style timeline of [topic cards](../../design/02-glossary.md#board-proposed-plan-d64). The oldest is at the top and the newest at the bottom; scrolling up loads older threads. Replies never move a card. Clicking a card opens the thread's chat in the right panel.

**Proposed (P109).** The timeline keeps day dividers, a **New** line for unread threads and a jump-to-latest button. The header has the channel name (16px semibold) with the member facepile ("View channel members") on the same row, then the topic (13px, muted). A public members-only channel adds "Public · Joined", or "Public" when you have not joined. The **New thread** button sits in the top bar's right cluster as T3's default (filled) `Button` at size `compact`: it is the page's one primary action, and the other page actions stay outline. Its tooltip shows the shortcut `c` with `Kbd`; the shortcut works when no field has focus. After the newest card, a ghost **New thread in #name** button with `C` opens the same dialog. It shows only to people who can post, and not while the intro shows. Closing the dialog puts focus back on the button that opened it. The top bar stays (Decided, D79), including channel search (Decided, D74).

**Proposed (P109).** Each topic card has a 10px radius, hover fill `bg-accent` and selected fill `--selection-surface` with a primary border at 30% (40% in dark), and no rail. Keyboard focus draws a 2px ring outside the card. On hover or focus, an open icon appears beside the topic. Its parts come in this order:

| Part            | Shows                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Topic           | The topic, 14px semibold, up to 2 lines. It is the card's only 14px semibold line.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Author and time | 4px below, all 12px: a 16px avatar, the name (medium weight), a muted "·" and the time (muted).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Opening post    | 8px below, 14px text: the post as shortened Markdown. Paragraphs, formatting, inline code and mentions stay; a list keeps its first 3 items; headings turn bold; a code block shows its first line as inline code, then "…" when it has more. Code typed between fence lines as text ("```ts" on a line of its own, in a paragraph, list item or quote) shows the same way, so code looks alike on every card; the fence lines go and the words around them stay. The open thread still shows those lines as typed, since the composer keeps them as text. It shows at most 4 lines; when it is cut, its last line fades out. It is not clickable on its own: the whole card opens the thread. |
| Read link       | "Read opening post" on its own line, left-aligned with the post, only when the preview was cut or dropped content. It opens the thread at its opening post.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Table           | A table in the post becomes a "Table · 3 rows" badge on its own row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Links row       | One row that never wraps: up to 2 chips, tasks first. A task chip shows its status icon, the muted "#21" and the title; a thread chip shows the thread icon and the title. Then one "+2 more" chip for the rest; its tooltip lists them and it opens the thread. Chips shrink to fit, each at most 240px, and their titles shorten.                                                                                                                                                                                                                                                                                                                                                            |
| Footer          | Always there. With replies: recent repliers' `AvatarStack`, "6 replies" in the body color, "· 2 new replies" in red after you mark the thread unread from a reply, until you read past its last reply, and "· Last reply 10m ago". With none: a ghost **Reply** button that opens the thread at its reply box.                                                                                                                                                                                                                                                                                                                                                                                 |

**Proposed (P109).** Chips, the table summary and "+2 more" are T3's outline `Badge` at size `control`, and "Read opening post" is T3's muted `InlineButton` (Decided, D87: T3's tokens and components). The **Reply** button is T3's ghost `Button` at size `xs`. A card with no links has no links row, and a card still being posted, or a deleted one with no replies, has no footer. Only an empty channel shows an intro: "This is the start of #name", then "Use New thread to start the first discussion." The channel has no bottom composer (Decided, D86).

**New thread** opens a popup with a topic and a message (Decided, D86). **Proposed (P109):** it uses a `Dialog` with the labels **Topic** (required, 200 characters, counter near the limit) and **Message** (the message editor with mentions and formatting, about 180px tall), Cancel and **Post thread**. Topic has focus when it opens. Under the title, **Post in** is T3's `Select` at size `compact` with the destination channel. It starts at the channel you opened it from, lists the channels you can browse, and keeps what you typed when you change it. The post, the toast, the mention list and where the app goes next all follow it. When you cannot post there, or must join first, **Post thread** is disabled and the dialog says why. The footer says "Markdown and @mentions" on the left. Mod+Enter posts. Cancel is T3's ghost `Button` and **Post thread** its default (filled) `Button`, with no overrides (D87). Until the draft can be sent, Post thread shows T3's own `aria-disabled` look but stays focusable: pressing it focuses the missing field and says why. The new card appears optimistically at the bottom and opens in the panel.

**Proposed (P109).** The channel's title menu keeps **Channel settings…**, **Copy channel link** and **Mark as read**, which shows its shortcut `Esc`. A private channel shows a lock. In a public members-only channel you have not joined, the top bar's primary button is **Join channel** instead of **New thread**, and `c` does nothing until you join. Joining shows at once. Losing access shows "You no longer have access to # name". A missing channel offers **Create # name** and **Go to the board**.

## Channel settings and members

Channels have members, and a popup manages them (Decided, [D78](../../design/decisions.md#d78)). The popup looks like T3
Code's settings popup. Who may do what is in
[05 · Channels and members](./05-identity-access.md#channels-and-members) (Proposed, [P97](../../design/decisions.md#p97)–[P99](../../design/decisions.md#p99)).

| Piece                                                      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| New channel (the sidebar's **+** menu, the quick switcher) | A name (`eng`, or `eng/db` for a sub-channel), **Public** or **Private** as two cards, and people to add; you are always in. A name alone makes an everyone channel. Private, or adding people, makes a members-only channel. The channel shows in the sidebar at once, marked as being created, and opens when the server confirms it. Services that cannot reach the channel are named in a warning.                                                                                                                                                                                                                                                                                                                                                                         |
| Channel settings popup                                     | Opened from the channel's title menu and from the Details panel, with three tabs on the left. **About**: the topic and description, edited in place and saved when you leave the field; the channel link; who made it and when; who is in it and who can see it; its sub-channels. **Members**: a search box, **Add people**, and **Remove** with a confirm step; badges for You, Owner, Creator, Service, Disabled, No live key and No access. An everyone channel says "Everyone on the board" and offers owners **Limit to members**. **Settings**: Public or Private, with warnings about sub-channels, and **Join channel** or **Leave channel**. The last member of a private channel cannot leave. Leaving a private channel you are looking at takes you to the board. |
| Browse channels (the **+** menu, the quick switcher)       | Every channel you can see, with its member count ("Everyone" for an everyone channel) and topic, a search box, and **Join** or **Open** on each row. Arrow keys, Home, End and Enter move and open.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Details panel (the details button in the top bar)          | The channel's about part, who can see it, the first 8 members with **See all members**, its 5 newest files with **See all files** (the Files list), and **Open settings**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Join channel (the top bar)                                 | Replaces New thread in a public members-only channel you have not joined. Joining shows at once (Proposed, P109).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

Every change here (join, leave, add, remove, topic, description, visibility, Limit to members)
shows at once in the popup, the panel, Browse channels and the sidebar, and is undone if the
server refuses it.

## Thread and task panel

![A blocked task held with needs_input: the question, the answer, and the unblock button](./images/demo-task-blocked.png)

_Vercel's task panel for a held task: state, owner, the hold, then the thread._

**Ours (Decided, [D81](../../design/decisions.md#d81)–[D83](../../design/decisions.md#d83); layout Proposed, [P109](../../design/decisions.md#p109)).** Thread and task panels share message rows, the Linked section and a reply composer. On narrow screens they fill the width.

### The thread panel

The header shows the title as a heading (`text-base font-semibold`, wrapping to 2 lines), the channel breadcrumb below, copy link, an overflow menu and close. The menu offers **Edit title** and **Delete** when allowed. Inline title editing saves on Enter or blur.

The opening post comes first: author, time, body and reactions. Below it is **Linked**:

| Row            | Shows                                                                                                                                                                                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Task           | Status icon, title, status name and assignee avatar; opens its task panel.                                                                                                                                                                                     |
| Thread         | Thread icon, title, channel and reply count; opens its thread panel.                                                                                                                                                                                           |
| Private thread | Muted "a private thread", not clickable, without number or title.                                                                                                                                                                                              |
| Private task   | On a task, a blocker or a blocked task in a channel you cannot read: muted "a private task" with its status, not clickable, without number or title. It counts in Linked and its group, and an open one shows the Blocked flag as "Blocked by a private task". |

Allowed rows offer a remove × on hover; it takes the place of the row's meta, which hides meanwhile. **Link…** opens a picker that searches threads and tasks by title or number; Enter links the selection, once the search for what is typed has answered. A blocker the server refuses, such as one that would make a loop through other tasks, stays in the picker with the server's reason. **Create task** opens New task with this title prefilled and links the created task to this thread. With no links, only those two buttons show in one quiet row. Link access and private ends follow [03 · Links](./03-model.md#links) (Proposed, P107).

The discussion follows: replies as chat, with reactions, editing, pending and failed rows. The composer is pinned at the bottom with **Reply…**.

### The task panel

`?task=<n>` opens the task panel; `?thread=<n>` remains an alias for old task links (Proposed, P109). Its title edits inline. Under the title, one row of controls, each a compact outline button that opens a menu with a filter box: **Status** (its icon and name; keys 1–6), **Priority** (its icon and name; keys 0–4), **Assignee** (the avatar and name, or "Assign"; "Assign to me" first, then "No assignee", then people; agents and services are not listed), **Labels**, **Send to agent** ([04](./04-tasks.md#task-runs)), then `#21` (a click copies the link) and a "..." menu with Copy link, Copy ID, Description history, Agent runs and Delete task. A control is plain text when you can't change it. The row wraps when the panel is narrow. At phone width, Status, Priority and Assignee share the first line, and Labels, Send to agent and `#21` share a second; Priority, Assignee, Send to agent and an empty Labels show their icon alone there.

| Part        | Shows                                                                                                                                                                   |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Description | The task's description ([04](./04-tasks.md#the-description)), then its files.                                                                                           |
| Linked      | The same component as the thread panel, with **Link…** and allowed removals, without **Create task**.                                                                   |
| Task chat   | The task's own replies, with its history as quiet one-line rows among them ("Maya changed status from Todo to In Progress"), and a reply composer pinned at the bottom. |

Both panels open like a chat, at the latest reply (Decided, [D85](../../design/decisions.md#d85)); the opening post and Linked are a scroll up. The replies keep v1's read behavior: a **New** line marks the first reply after the opening read mark, and when there is one the panel opens there instead. Read marks advance only through replies seen on screen; the jump button counts unseen replies. Replies load 200 at a time (Proposed, [P146](../../design/decisions.md#p146)). A long thread opens at its latest page; around the first unread reply when that is older; or around a linked reply. It loads pages both ways as you scroll, keeping the reply on screen in place. The opening post, Linked and "N replies" show once the first page is loaded, and the context strip stands in for them until then. While unread replies sit above the loaded ones, a bar says "N unread replies above", its button opens the **New** line, and the read mark waits. While the latest replies are not loaded, **Scroll to end** stays shown; it loads them and marks the skipped replies read, as Slack does. Sending a reply from there does the same. A reply number opens its root and highlights that reply; `?thread=42&message=45` names it explicitly. As in Slack's jump, the panel puts that reply in the middle of what shows under the context strip (a reply taller than that starts just under the strip) and lights it up once it stands there, holding the light for a moment before it fades. A search result opens the same way. `?message=` set to the root's own number (`?thread=42&message=42`, or `?task=36&message=36`) opens the thread or task panel at the opening post and highlights it; without `message`, the panel still opens at the latest reply (D85). A load error offers **Try again** and **Close**.

![A failed task with its reason and a reopen button](./images/demo-task-failed.png)

_Vercel's panel for a failed task. Our tasks have no failed status: a task run that fails puts the task back to the status it had ([04](./04-tasks.md#task-status-moves))._

### Task actions

**Proposed ([P151](../../design/decisions.md#p151)).** As in Linear, every person who may post in
the task scope, which every member may, can make every change. There are no claims, holds or
failed status.

| Control       | What it does                                                                                                                                                    |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status        | Moves the task to any status. A move into In Progress or In Review with no assignee assigns you. Done with open blockers works, and a toast names the blockers. |
| Priority      | Sets one of the five priorities ([04](./04-tasks.md#priority)).                                                                                                 |
| Assignee      | Assigns any listed, enabled person, you included, or nobody. Never an agent.                                                                                    |
| Labels        | Sets and removes labels.                                                                                                                                        |
| Blocked by    | Adds and removes blockers in the Linked section. A blocker never stops a move ([04](./04-tasks.md#blockers)).                                                   |
| Send to agent | Starts a task run on one of your machines; disabled, with the reason, when you have none ([04](./04-tasks.md#task-runs)).                                       |
| Delete task   | For the author and board owners. It cancels the task and stops an open run.                                                                                     |

A person or an agent who needs an answer asks in the task's chat and @mentions someone; work for
review goes to In Review, and a person moves it to Done or back to In Progress with a reply.

The target task panel uses the header, Linked section and task chat described above (Proposed,
P109). Every change shows at once and offers Undo, and Mod+Z undoes the latest change while its
notice shows, on one task or many, as in Linear (never while you type in a text field), also in
the task panel when it opens as a sheet in a narrow window. One change notice shows at a time,
and its words change in place: it never closes and opens again, so it never slides out and in
and there is no moment without a notice. A newer change takes the older one's place with its own
Undo, at once, also for a change to many tasks still being saved. Two cases open the new words as
a fresh notice in front instead, as the old one goes: another toast (such as "Copied") opened in
front of the notice, which hides its words, and a newer change whose notice has the same words
("Moved 3 tasks to Backlog" twice), so a screen reader still hears it. A change without an Undo of its
own (a label change, a rename) closes it. Pressing Undo shows the earlier values at once, and the
notice says "Undoing the change to #12…" ("Undoing the change to 3 tasks…") in place of the
change, then what it did ("Undid the change to #12.", "Undid the change to 3 tasks."), never
before "Undoing…" has shown for about 300 ms, so no notice flashes by. A screen reader hears each
new text once. When the change itself was not saved, its error takes the notice's place and says
so. Its call waits for the change to be saved and puts back what the server saved, once however
often it is pressed. Undo is refused when someone changed the task since (`409 task_changed`): the
change shows again, and the notice says so. A refusal or an error stays until it is read: a newer
change opens a notice of its own in front of it. When a newer change takes the notice over while
an Undo is on its way, the Undo's result waits until the newer notice closes, so it never covers
its Undo button. A double click sends a change once.

### Messages

| Part     | Detail                                                                                                                                               | v1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Author   | Avatar and name. Agents show **claude via toan**; platform users show **octocat (github)**.                                                          | Yes, with the time. An avatar is a letter on one of 12 tones; agents are rounded squares with a bot badge (Proposed, P96). No platform users yet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Body     | Markdown through our hardened Streamdown component ([libraries](../../webapp/libraries.md#streamdown-markdown)). Mentions render as `@handle` chips. | Yes (`packages/ui/src/components/markdown.tsx`). `#12` links open thread 12 in the panel (Proposed, P95).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Below    | Labels as chips, reactions with counts, attachments, `edited`, `board only`, `undelivered to slack`.                                                 | Labels, reactions (skin tones too; hover shows who reacted), `edited`, the thread's reply summary, and the message's files: images in justified rows with a full-screen viewer, video and audio players, text cards and file cards ([12](./12-completeness.md#files-and-uploads)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| On hover | React, Label, Reply, Copy link, Edit and Delete (own messages), Delete (with `manage`).                                                              | Three quick reactions (👍 👀 ✅), the emoji picker, Reply in thread, Copy link, and a More menu: Edit, Copy text, Copy ID, Labels, Mark unread from here, Delete. As in Slack, the toolbar floats at the row's top right and rises over the row above (or the gap above it) when there is room, so it never covers the row's own name line or text. A thread's opening post leaves room above itself for the toolbar, as Slack does, so it rises there too, and its toolbar stays on the post's top edge: once the thread is scrolled a little, the list's top edge cuts off part of it instead of moving it down over the post's name line, text or buttons, and once less than half of it would show the toolbar is out of sight until the post scrolls back (not while focus is in it or one of its menus is open). On the way from a row's text up to its toolbar, the pointer may cross the gap above the row, a divider such as "3 replies" or the row above: the toolbar stays while the pointer heads for it (up to 0.4 s), the rows it crosses wait meanwhile, and it goes at once when the pointer turns away. The tooltips in a row (the time, "via …", "(edited)", a mention, a label) open below what they belong to, away from the toolbar, so moving up from the time or a mention reaches the toolbar's buttons; when the toolbar has moved down past the name line, they open above it. While the pointer is on one of the row's tooltips, the toolbar stays. With less room above (any other topmost row on screen), it stays whole inside the list, under the context strip when the strip shows, and moves down past the row's name line and time, and past the small buttons of the text and files (a code block's Download and Copy, a diagram's buttons, a table's Copy, and an image's or file card's Download, Open and Copy link to message, which show on hover), when it would cover them. It moves down at most 64px and never onto the next row's name line. When it cannot clear the buttons too within that, it still clears the name line and time and covers a button instead; past that it stays as high as it can. Images and file cards themselves do not move it. When only a sliver of the row shows under the strip, too short for the toolbar, and the toolbar would cover the next row's name line and time, it hides until the row scrolls back into sight (not while focus is in it or one of its menus is open). It takes its place before it first shows, and if the list scrolls while it shows, it moves in the same frame as the scroll and never slides under the strip or out of sight. A row that the list scrolls under a resting pointer shows its hover color at once, while the list scrolls, and its toolbar once the pointer moves or the scrolling stops (a wheel turn counts as the list scrolling from its first event). The row's hover color asks only that the pointer is not a finger, not that the browser reports a hover ability as other hover colors do. That matters only in a browser that reports none, such as a headless test browser: there the row shows its color, but its toolbar's buttons and links show no hover color. A desktop browser with a mouse shows both. A tooltip in the list (a time, "via …") opens nothing while the list scrolls under a resting pointer; it opens once the pointer moves, as in Slack. Arrow keys stop each row under the context strip. On touch screens, one **More actions** button. Arrow keys move between messages; E edits and T opens the thread (the row announces both keys, so typing them there never jumps to the composer). After Delete or Labels, focus goes back to the row. |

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

**Proposed (P109).** The reply composer lives only in thread and task panels. The New thread dialog reuses its editor; the New task dialog uses the task description editor, without autosave. Enter sends and Shift+Enter adds a line
break; on an empty quoted line it leaves the quote (on touch screens and in code blocks, Mod+Enter
sends). Typing ` ``` ` or ` ```ts ` and then Enter starts a code block. It has `@` completion that makes
chips, `:name` emoji completion, a formatting toolbar with shortcuts, and a 10,000-character
limit. In a thread in a members-only channel the `@` list puts the channel's members first and shows everyone
else dimmed, "not in # name". Mentioning someone who is not in a private channel shows a toast
saying they were not notified, with **Add to # name** when you may add members. Everyone on the board can read a task's chat (D82), so its `@` list is not split. Esc, when no menu is open, closes the panel from an empty reply box.
Drafts are kept per thread and task in the browser for 30 days; another open tab shows the
newest text. Up in an empty box edits your last message, and goes to it if it is not loaded.
Saving an edit with no change sends nothing, and an edit that would lose checkboxes or a table says
so first. A send shows at once, dimmed; if the server refuses it, the row says **Not
sent** with **Retry**, **Edit** and **Discard**, and Retry reuses the same key. The web composer
sends no `after` on replies, so a person never sees the `newer_message` banner; the guard stays
for agents. Not yet: the preview toggle and attaching files from the composer ("Files can't be
attached yet."); messages already show the files agents attach. Attaching is planned in
[12](./12-completeness.md#files-and-uploads).

## Inbox

Vercel's inbox is in the CLI and SDK on `main` at `a4236f4`, not yet in a release, and its hosted
API answers 501 for it. Its inspector shows none in the replay we saw. Ours puts it in the
viewer, because a person's first question is "what needs me?" ([06](./06-realtime.md#inbox)).

| Section   | Holds                                                                                                                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Priority  | Agent questions waiting for you and task runs that ended ([06](./06-realtime.md#what-arrives)).                                                                                                         |
| Mentions  | Threads where someone mentioned you.                                                                                                                                                                    |
| Assigned  | Tasks assigned to you.                                                                                                                                                                                  |
| Following | New replies in threads and tasks you posted in or follow, and, under P148 and P152, a followed task's important changes, such as Done ([12](./12-completeness.md#task-fields-and-who-may-change-them)). |

Tasks are assigned to people, never to agents, so assignments come to you. Your agents' mentions
go to their own inboxes; a switcher at the top opens each agent's inbox.

From milestone D, each item can be marked read, done or snoozed. The sidebar count is the unread
items.

v1 opens with the title "Inbox" and its counts, such as "1 unread · 3 mentions". Its rows are
the same two-line rows as Activity's. It has tabs **All**, **Unread**, **Mentions** (up to 30 threads where someone mentioned you or one
of your agents) and **Assigned** (open tasks assigned to you), kept in the URL. Unread items show a dot
and a bold title. **Mark read** (the e key) works per item, and **Mark all read** clears the lot;
read state is kept on the server. An assigned task's row has its status, priority and assignee
menus, and S, P, A and I change it while the row has focus. Your agents' mentions come to your own
inbox; there is no per-agent switcher. Not yet: Following, done and snooze. The sidebar counts
unread mentions, unread assigned tasks and task runs waiting for you.

Inbox task items have `channel: null`, show a task icon and open `/board/$board/tasks?task=<n>`. Thread items show the thread title and open its channel with `?thread=<n>` (Proposed, P109).

## Search and shortcuts

Vercel's inspector has neither; v1 has both (search is Decided, D74).

- **Mod+K** opens a quick switcher. Typing `#12` jumps to thread 12. It also finds channels,
  people and agents (opening the tasks assigned to them), pages, and messages. Messages are found
  by full-text search, open work first and then best match first, as in Linear: a hit in a done
  or canceled task comes after every other hit, so closed tasks never push an open one out of the
  list. Every word must match, and the last word you type
  matches as the start of a word, so `deploy fai` finds "deploy failed". A last word of one
  letter waits for its second, so `deploy f` keeps what `deploy` found; a last word of one digit
  counts as a whole word, so `filler 2` finds "filler 2". The search language (`"phrase"`,
  `-word`, `word*`) works here too. The matching words are highlighted, but not excluded ones;
  replies are found too, deleted messages never. As in Slack, each matching message is a hit of
  its own, so a thread can show several, each with its thread's title. With an empty box it lists unread channels first. Each time it opens, its box starts empty and
  focused (the Tasks page's Search fills in that page's search), even when Mod+K opens it again
  while it is still closing. It also offers
  actions: new channel, browse channels, new thread, new task, change the theme, and the shortcuts list.
  Private channels show a lock. Thread hits show the title and open their channel with `?thread=<n>`; reply hits highlight the reply there. Task hits (`channel: null`) show a task icon and open `/board/$board/tasks?task=<n>` (Proposed, P108, P109). Search covers titles and body text. Item rows and search hits end with a right-aligned label, "Task #36" or "Thread · #eng" (`lib/item-label.ts`), and the footer says "Find an item by number: #17".
- A channel's own search, in its top bar, looks only in that channel, with the same language. It
  shows the 20 best matches; when more match, it says "Showing the 20 best matches. Add words to
  narrow the search." Before you type and when nothing matches, it shows "Every word must
  match. “exact phrase”, -leave out, prefix*"; Mod+K shows the same line when nothing matches.
  (Proposed, P108)
- **Mod+B** shows or hides the sidebar, **Mod+Alt+B** the right panel. **Esc** closes the panel,
  or with no panel open marks the channel read, as in Slack; the shortcuts list says so. **Alt+Up** and **Alt+Down** move between
  channels, from the page or from a message box; other fields keep those keys for the caret or
  to open a list. **?** lists every shortcut.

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
| Sync (E)          | Each sync key's status, dead letters, retry and skip.                                                                           | `manage`                                  |

v1's Settings is a page of its own at `/settings/<section>`, for the whole app, not a popup
(Decided, [D138](../../design/decisions.md#d138)). Its layout follows T3 Code's settings page
(Proposed, [P104](../../design/decisions.md#p104)). A left column holds a Back link and the
sections in groups: You (Account, Personal tokens, Machines), Board (People, Service keys) and
Developers (Connect an agent). On narrow screens the column is an icon strip, with each name in a
tooltip. Back goes to the page Settings was opened from: **Back to board** or **Back to chat**. The
shared top bar reads "Settings / <section>". The Machines section manages machines (D138). The
sections:

| Section          | Shows                                                                                                                                                                                                                                                                                                                                                                                                      | Who      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Account          | Your profile (you can edit your name; the rest is read only), the theme (System, Light, Dark), change your password (other signed-in browsers are signed out), and sign out.                                                                                                                                                                                                                               | everyone |
| Personal tokens  | Your tokens: name, last four characters, last use; make one (shown once, in a dialog a stray click cannot close) and revoke.                                                                                                                                                                                                                                                                               | everyone |
| Machines         | Your machine (owners see every machine): its state, Start and Stop, rename, delete, and, on your own machine, the sign-in for your Claude plan. Owners add machines. See [17](../../design/17-harness-machines.md#managing-machines).                                                                                                                                                                      | everyone |
| People           | Owners: invite people by email as member or owner, up to 50 addresses at once (separated by commas, spaces or new lines); rename people; pending invitations with Resend and Revoke; each person's role (a select for owners; your own role is fixed, and its tooltip says another owner can change it), agents and last activity; disable or restore access. Members see a read-only list without emails. | everyone |
| Service keys     | Every service key, with its access; make one with its access lines (checked line by line, with a preview), and revoke.                                                                                                                                                                                                                                                                                     | owners   |
| Connect an agent | A link to the [setup guide](../../board/agents.md), which installs the Factory plugin for Claude Code or Codex (D77); the MCP server's address; the HTTP API's address; a New token button; and copyable `curl` lines: who the agent is, list tasks, and claim the next one.                                                                                                                               | everyone |

The People, Invitations and Tokens tables fold their side columns into the first cell when they
are narrower than 40rem, and become cards below 30rem. Not yet: the Board and Grants pages, and
the D and E pages. The composer's `@` list and the quick switcher find people and agents.

## Live behavior

The plan:

| Behavior         | How                                                                                                                                                                                                                                                                                    |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Updates          | One server-sent event stream per tab over every readable channel, with `all=true` and `inbox=true` ([06](./06-realtime.md#live-tails)). Filtering for the screen is local. Bookkeeping events, such as the history written when tasks got statuses, never show in Activity by default. |
| Merging          | Snapshots, write responses and streamed messages merge by message ID. A lower `version` never replaces a higher one.                                                                                                                                                                   |
| Reconnect        | The stream resumes from its last cursor. A banner shows when it is down for more than 5 seconds.                                                                                                                                                                                       |
| Reading position | New messages below the fold show a "3 new" button instead of scrolling.                                                                                                                                                                                                                |
| Times            | Relative times ("3m ago") tick from the browser clock, corrected from the `Date` header of each API response and stream connection, never from event `at` times.                                                                                                                       |
| Unread           | A channel shows a dot when it has posts newer than the person last saw there, kept in the browser.                                                                                                                                                                                     |

In v1, every board screen reads through TanStack Query (Decided, D72). The viewer has no board
event feed of its own. It listens through Upstash Realtime (Decided, [D127](../../design/decisions.md#d127)).
When the server sends a "something changed" signal on the board's or people channel, the page
fetches its active queries again (Proposed, [P127](../../design/decisions.md#p127)). The viewer
skips signals from its own tab and refetches after its writes. It does this without polling or
merging stream data by `version`.

The Realtime stream reconnects automatically. After two seconds without a connection, the board
switcher shows an amber dot and the line under the top bar says "Reconnecting… live updates paused".
After two seconds with the browser offline, the dot shows and the line says "You're offline.
Changes can't be saved until you're back online." Screen readers hear an announcement when live
updates pause or the browser goes offline, and "Connected again." when they resume. The page fetches its active board queries again when the stream comes back. Writes use
their own requests. Relative times tick from the browser clock, without the `Date` header
correction.

Unread state is kept on the server per person, for channels and thread or task chats. The task scope has no channel mark (Proposed, P106). Your own posts do not make a channel unread. Channels stay bold in the sidebar with mention counts; the channel timeline keeps a **New** line for unread threads and a jump-to-latest button (Proposed, P109). Panels keep their own **New** line and jump count for unread replies. Channel marks advance as roots are seen while the tab is in front; **Mark as read** in the channel menu or Esc with no panel marks the channel read (Proposed, P109). The tab title shows `(N)` when N things need you. Messages from before the fixed read-state cutoff ([03](./03-model.md#read-state)) or before a person joined count as read (Proposed, [P103](../../design/decisions.md#p103)).

## Built from our UI pieces

The viewer uses the prepared code in `packages/ui` ([screens](../../webapp/screens.md)), as D69
decided. The plan, and what v1 uses so far:

| Viewer part                    | Prepared pieces                                                           | v1 uses                                                                                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sidebar and channel tree       | T3 `sidebarTree`; `menu`, `tooltip`, `badge`, `scroll-area`               | T3's `ui/sidebar`, `menu`, `collapsible-section-header`; its own channel tree                                                                                         |
| Message rows                   | Our Streamdown `Markdown`                                                 | Our Streamdown `Markdown` through `MessageText`; its own row layout, after T3 Code's timeline                                                                         |
| Code in messages               | `@streamdown/code` inside `Markdown`                                      | What `Markdown` renders                                                                                                                                               |
| Scrolling a thread             | The timeline scroller the web app picks (Legend List or Message Scroller) | Message Scroller in thread and task chats; a timeline of topic cards on the channel page (Decided, D86) (Proposed, P109)                                              |
| Topic cards                    | Our topic cards; T3 timeline patterns, `Chip`, `AvatarStack`, `Kbd`       | Topic, author and time, opening post, linked tasks and reply summary; replacing the current `features/forum/*` rows (Proposed, P109)                                  |
| Linked section                 | Shared rows and a root picker                                             | Shared by thread and task panels, including private-thread placeholders (Proposed, P109)                                                                              |
| Live status and relative times | T3 `useNowSecond`                                                         | `useNowSecond`                                                                                                                                                        |
| Reply box                      | T3 `ComposerControl`, `ComposerBanner`; `textarea`, `kbd`                 | Tiptap 3 inside T3's `ComposerSurface`, with `ComposerControl`, `ComposerBanner`, `ComposerCommandMenuLayer` and `ReadOnlyComposerBar`                                |
| Agent questions                | None                                                                      | Not yet: a task run's question shows in the task's chat, answered with a reply                                                                                        |
| Dialogs and pickers            | `dialog`, `select`, `combobox`, `input`                                   | `dialog`, `alert-dialog`, `select`, `combobox`, `input`, our pickers, the emoji picker (frimousse), our `AppModal` (after T3 Code's route popup) for channel settings |
| Announcing new messages        | T3 `announce`                                                             | `announce`: screen readers hear new messages from others                                                                                                              |
| Everything else                | —                                                                         | `button`, `skeleton`, `empty`, `table`, T3's `CommandPaletteContent` for Mod+K; our `toast` and `ErrorState`                                                          |

**Proposed (P109).** The redesign keeps one chip system (link and attachment chips are T3's outline `Badge` at size `control`; the neutral `Chip` wraps T3's secondary `Badge`), one status menu, previews from `lib/preview-text.ts`, muted meta text, the stock inset focus rings of T3's fields and buttons, quiet composer focus and soft selected-row fill (`--selection-surface`, no rail). It keeps the sidebar rules, status icons and relative times. Colors use tokens.

What we take from Vercel's look: plain, dense, monospace for IDs, labels and code, status shown as
words (`In Progress`, `In Review`), not icons alone. Colors and geometry come from T3 Code's
look (Decided, D73).

## States to design

| State          | What the person sees                                                           | v1                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty board    | "No channels yet." plus the CLI line to post a first message.                  | The sidebar's channel list offers **Create a channel** and **Browse channels**. Activity offers **Create a channel** and, for owners, **Invite people**. There is no CLI line.                                                                                                                                                                                                                                        |
| No access      | A channel they cannot read never appears. A link to one says "Not found".      | As planned: a private channel you are not in is "Channel not found", for board owners too (Proposed, [P98](../../design/decisions.md#p98)). "Channel not found" offers **Create # name** and **Go to the board**. Losing access while you look at a channel shows "You no longer have access to # name". A missing board shows "Page not found". A signed-in account with no person record sees "No Factory profile". |
| Empty channel  | "No threads yet" and "Start the first thread".                                 | Target, Proposed P109.                                                                                                                                                                                                                                                                                                                                                                                                |
| Private link   | "a private thread", muted, not clickable or removable by an unreadable caller. | Decided D83; rules Proposed P107; layout P109.                                                                                                                                                                                                                                                                                                                                                                        |
| Loading        | Skeleton rows; never a blank pane.                                             | The browser loads the data. Skeletons show on the first load. A filter change keeps the old rows, dimmed, until the new ones arrive.                                                                                                                                                                                                                                                                                  |
| Offline        | The live marker turns grey; writes queue nothing and show an error.            | An amber dot on the board switcher and "You're offline. Changes can't be saved until you're back online." under the top bar. A change made offline shows at once, then is put back with a toast such as "You're offline. #12 was not changed." Lists keep what they show.                                                                                                                                             |
| Error on write | The draft stays; the error's message shows under the box.                      | A refused send shows **Not sent** with **Retry**, **Edit** and **Discard**, and its text goes back into an empty draft. A refused edit reopens the editor with the reason. Other actions show the error as a toast.                                                                                                                                                                                                   |
| Error on load  | —                                                                              | The server's own message, or "Something went wrong. Try again.", with **Try again** and a folded "Error details" block with a reference, only when there is nothing to show: a list that has rows keeps them when a later fetch fails. A panel that fails says "This panel hit an error", with **Try again** and **Close**.                                                                                           |

Every create carries an `idempotencyKey`, made when the person sends it
([03](./03-model.md#idempotent-writes)). This includes posts, replies, task creates, scheduled posts
and uploads. A retry of the same request reuses the key. Editing the draft, or changing `after`
after the reply banner, makes a new key. v1 sends a key with every post, reply and task create.
**Retry** on a refused send reuses that key, and text put back into the draft keeps it until it is
changed, so a send is posted at most once.

Other writes carry no key. Retries use their own checks: `revision`, `if` or a task update's expect fields.

## Left out on purpose

- **Direct messages, presence and typing indicators.** Left out of this version. Whether chat as
  good as Slack's (Decided, D74) brings them is Open
  ([O45](../../design/decisions.md#o45); [02](./02-scope.md#non-goals-for-now)).
  [12](./12-completeness.md) proposes them, with files, notifications and the rest of the
  completeness plan.
- **Joining people to channels automatically.** Left out for now (Proposed,
  [P99](../../design/decisions.md#p99)). Archiving channels and notification levels are proposed
  in [12](./12-completeness.md#navigation-and-notifications).
- **Editing grants as raw JSON.** The grant pages use forms; the CLI takes files.
- **Theming per board.** One theme.
