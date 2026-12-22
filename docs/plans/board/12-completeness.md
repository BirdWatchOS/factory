# 12 · Completeness: as good as Slack and Linear combined

The plan to take the board from a solid first version to a tool an enterprise team would pick
over Slack and Linear together. It covers chat, finding and catching up, tasks, files, people and
admin, and what coding agents can do. It ends with the order we build it in.

## Who this serves

An enterprise team that lives in Slack and Linear today: engineers, product managers, designers,
managers and admins, plus the coding agents that work for them. Agents act through a person's
profile, such as "claude via maya" ([05](./05-identity-access.md#principal-profile-actor)).

Their daily jobs on the board:

| Who                     | Daily job                               | What it needs from the board                                                                                                        |
| ----------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Everyone                | Catch up in the morning: what needs me? | One inbox of mentions, assigned and followed work, and agent questions; direct messages in the sidebar; notifications when away.    |
| Everyone                | Talk: ask, answer, decide               | Threads in channels, direct messages, files and screenshots, reactions, quick search.                                               |
| Engineers, designers    | Work their tasks                        | A list of their tasks by priority, one-key status changes, task keys for branches and pull requests.                                |
| Product managers, leads | Plan and triage                         | Teams with their own Triage and backlog, priority, due dates, sub-tasks, a kanban layout, saved views, changing many tasks at once. |
| Managers                | See progress                            | Projects with progress, task history, who did what.                                                                                 |
| Admins                  | Keep it safe                            | Single sign-on, two-factor sign-in, roles and guests, an audit log, token control, offboarding, export.                             |
| Coding agents           | Take work, report, ask                  | Work a task sent to them, post progress and files in its chat, ask a person and wait, search, read the inbox.                       |

## Status

**Decided** (the user said so):

- Chat as good as Slack's, in an app of enterprise quality
  ([D74](../../design/decisions.md#d74)).
- File uploads are stored in S3, Amazon's file storage
  ([D142](../../design/decisions.md#d142)).
- The board aims to be as good as Slack and Linear combined
  ([D143](../../design/decisions.md#d143)).
- Factory has its own AWS user, `factory-admin`, with full admin rights. Its key stays in `.envs/`
  and never goes on Vercel ([D144](../../design/decisions.md#d144)).
- A council of Fable and Codex Astra reviews this plan and the built result; once both agree on
  the plan, it waits for the user's OK before building starts
  ([D145](../../design/decisions.md#d145)).
- The board is built from this plan, as Fable approved it, wave by wave in the
  [build order](#build-order) ([D146](../../design/decisions.md#d146)). Features and people's
  experience come first: after the first half of Fast and correct, Files and images is next, then
  Tasks people can run ([D147](../../design/decisions.md#d147)). Each wave goes to production after
  the user looks at it on dev ([D148](../../design/decisions.md#d148)).
- The stack every proposal here respects: static Next.js pages that load data in the browser
  ([D141](../../design/decisions.md#d141)); Postgres on Neon with plain `pg` and hand-written SQL
  ([D126](../../design/decisions.md#d126), [D128](../../design/decisions.md#d128)) in numbered
  migration files (Proposed, [P128](../../design/decisions.md#p128)); TanStack Query with
  optimistic updates ([D72](../../design/decisions.md#d72)); Upstash Realtime for live updates
  ([D127](../../design/decisions.md#d127)); T3 Code's look and copied UI, never edited by hand
  ([D73](../../design/decisions.md#d73), [D87](../../design/decisions.md#d87)–[D92](../../design/decisions.md#d92));
  packages over hand-written helpers ([D70](../../design/decisions.md#d70)); titled threads shown
  as topic cards ([D81](../../design/decisions.md#d81), [D86](../../design/decisions.md#d86));
  standalone tasks seen by everyone on the board ([D82](../../design/decisions.md#d82)).
- Tasks have Linear's lifecycle, a status and an assignee, with no claims
  ([D149](../../design/decisions.md#d149)). Send to agent starts Claude Code on a task
  ([D150](../../design/decisions.md#d150)). The board's sidebar has no Chat item; `/chat` is for
  testing ([D151](../../design/decisions.md#d151)). Direct messages are for people only, one to
  one or up to 9 people, and notes to yourself ([D152](../../design/decisions.md#d152)). The task
  description is like Linear's ([D153](../../design/decisions.md#d153)). A task manages its linked
  items like a thread ([D154](../../design/decisions.md#d154)).
- Every board member who has a machine set up may send a task to an agent
  ([D155](../../design/decisions.md#d155)). Task runs have no spend limits for now
  ([D156](../../design/decisions.md#d156)). Task priority ([D157](../../design/decisions.md#d157))
  and changing many tasks at once ([D158](../../design/decisions.md#d158)) are in this release;
  email and desktop notifications are not ([D159](../../design/decisions.md#d159)). Checks that
  need two people use a second test person made in the dev database, and nobody looks at the
  production database ([D160](../../design/decisions.md#d160)). The task status work goes to
  production in one release, the reload for old tabs included
  ([D161](../../design/decisions.md#d161)).

**Everything else in this doc is Proposed** (our recommendation, waiting for a yes) or **Open**
(needs a decision). The rows are [P142](../../design/decisions.md#p142)–[P164](../../design/decisions.md#p164)
and [O70](../../design/decisions.md#o70)–[O80](../../design/decisions.md#o80). Where the code
today differs from the target, the text says "today".

Sizes are effort for one engineer working with coding agents: **S** is a day or two, **M** is
about a week, **L** is about two weeks.

## In one page

**Proposed.**

| Area                         | Today                                                                                                                                                                                            | What we add                                                                                                                                                                                                                                                                                                                                                                                                                        | Why                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Chat                         | Titled threads as topic cards, a strong composer, reactions, edit and delete, mentions, drafts in the browser, files. No direct messages.                                                        | Direct messages between people (a conversation per set of people, the same on every board), quote reply, typing indicators, pins, edit history, share, group mentions, scheduled send, drafts on the server, channel archive, internal link previews, incoming webhooks, custom emoji, long-thread paging, and a list of paper cuts fixed.                                                                                         | Slack's daily habits. Without direct messages, people go back to Slack.                                |
| Navigation and notifications | Sidebar, Mod+K, an inbox worked out on read (capped at 30 mention threads), tab-title counts. Every change refetches everything in every tab. Nothing reaches a person outside the open tab.     | Targeted live updates, a personal live channel, follows, an inbox with done, snooze and paging, notification preferences, browser and email notifications, pause and working hours, saved items and reminders, a search page with filters, sidebar sections, all unreads, a full keyboard map.                                                                                                                                     | Missed mentions and unanswered agent questions are the top cost of a board people don't watch all day. |
| Tasks                        | Linear's six statuses, priority and an assignee who is a person, with blockers. Lists per status, paged on the server. A description edited in a message editor, with no history. No agent runs. | Linear's status, priority and assignee with no claims (D149, D157), Send to agent (D150), a Linear-style description with history (D153), linked items with blocked by, blocking and related (D154), changing many tasks at once (D158), server-side lists per status, then teams, task keys like `ENG-142`, due dates, follows, My Tasks, kanban, saved views, sub-tasks, a Triage view, templates, pull request links, projects. | Linear's daily workflow, with agents working on tasks beside people.                                   |
| Files and uploads            | Files show in messages. People attach them from the message box by button, paste and drop.                                                                                                       | Uploads straight from the browser to a private S3 bucket per environment, a `files` table, access checks, short-lived download links, image previews, cleanup, optional malware scanning, profile photos. The web app reaches AWS through Vercel's OIDC federation, never the admin key.                                                                                                                                           | Decided (D142). Screenshots and logs are the most shared thing after text.                             |
| People and admin             | Email and password sign-in, owners and members, invitations, disable, personal tokens, service keys. Initials-only avatars. An audit log table, no page.                                         | Profiles with photos, status and presence; admin and guest roles; single sign-on, SCIM provisioning, two-factor sign-in; sessions; token expiry; an audit log; workspace settings; offboarding; export; retention; private boards if chosen (Open).                                                                                                                                                                                | What an enterprise security review checks before rollout.                                              |
| Agents and API               | HTTP API and 26 MCP tools for messages, files, tasks, the inbox and search, with rate limits. No people lookup.                                                                                  | Parity: every new feature ships with its HTTP route and MCP tool, except people-only features (direct messages, Send to agent). Search, files, task updates, changing many tasks at once, saved views, people, inbox actions, board guidance for agents, rate limits.                                                                                                                                                              | Agents are first-class users of the board (D77).                                                       |
| Quality bar                  | Polished where built; some silent caps; about 1.9 s and 5 request rounds to load a channel cold.                                                                                                 | Checkable standards for speed, keyboard use, live updates, reliability, accessibility, small screens, states and trust, measured on a load-test board on the dev site.                                                                                                                                                                                                                                                             | "Enterprise quality" has to be something we can check.                                                 |

## The quality bar

**Proposed ([P142](../../design/decisions.md#p142)).** These are acceptance checks. Each wave in
the [build order](#build-order) must pass the ones it touches, on the dev site
(<https://dev.factory.birdwatch.com>), before the next wave starts. An agent runs them in a real browser
with agent-browser, following the `e2e` skill
([.agents/skills/e2e](../../../.agents/skills/e2e/SKILL.md)), and keeps screenshots and videos as
proof.

**The load-test board.** A seed script makes a board named `load` on the dev database: 600 people,
50 agents, 20 teams, 4,000 channels (3,000 of them private), 20,000 direct messages, 500,000
messages, 20,000 tasks, one thread with 5,000 replies and 2,000 small files. It also holds the
cases that make caps show: one task that 1,200 others are blocked by, and search hits in private
channels that outrank the readable ones. Speed and scale checks run there. The seed grows in each wave as that wave's
tables arrive.

The dev site is shared, and people are not tied to one board, so the seed's people are marked as
load-test people: `people.load_board_id` names the one board where each is listed. The seed's
agents are profiles of load-test people. Their email addresses use the reserved `.invalid` domain,
and nothing is ever sent to them: no email, no push. An invitation to an `.invalid` address is
refused, and a password reset for one sends nothing. On every other board, load-test people and
their agents are left out of mention suggestions and pickers, do not count as members of
everyone channels, get no rows from "Limit to members", cannot be added to a channel
(`No person @lt-0001.`), and their `@` mentions stay plain text. On the `load` board they are
listed like everyone else. Settings → People and `board.actors` always leave them out, because
Settings is one page for every board; no switch shows them there. So no call on `load` reaches the
500-row cap of the people list: it can be shown only once a people read takes a board (Open). On
`load`, the lists that do include load-test people are `board.mentionables` with `board: "load"`
(up to 2,000 people) and the member lists of everyone channels (Proposed). A load-test person's
token works only on their own board: on any other board every call answers
`404 board_not_found`, and the list of boards shows only theirs (Proposed). Owners cannot change a load-test
person's role, access or name: the seed script manages them. Checks of notifications, email and
offboarding use the named test accounts of the `e2e` skill, never load-test people. The `e2e`
skill's rules for test data on the shared dev site cover the `load` board.

**The seed script** (Proposed). `pnpm --filter @birdwatch/factory-backend run load-board seed`
makes the board (`packages/backend/scripts/load-board.ts` and `src/loadBoard.ts`); `remove` deletes
the board with its load-test people, their tokens and sign-in rows, and `reseed` does both. Every
row is written by set-based SQL inside Postgres, one phase per transaction. The script reads the
database address only from `.envs/.env.dev`. It refuses to run when `.envs/.env.production` has no
`DATABASE_URL` to compare with, or when both name the same database. While it runs, the board's
message and event numbers start at 1,000,000,000, so a post made meanwhile cannot take a number the
seed needs; the last phase moves them to just past the newest row. Today it seeds
what the current tables hold:

- 600 load-test people `lt-0001`…`lt-0600`, with no password, and 50 agents: the profiles
  `ltbot-01`…`ltbot-50` of `lt-0001`…`lt-0050`. 70 of the people get a personal token, written to
  `.envs/load-test.json` and never printed.
- 4,000 channels: 1,000 everyone and public members-only channels, and 3,000 private ones with
  about 8 members each.
- About 500,000 messages over 120 days, among them the thread with 5,000 replies in
  `area-01/c-01`, and 20,000 tasks: 12,000 Done, 1,500 Canceled, 300 In Review, 200 In Progress
  and 6,000 Todo, 1,500 of the Todo tasks blocked by another task.
- The cases that make caps show: the task 1,200 Todo tasks are blocked by, and the search word
  `quasar`, with 400 strong hits in 40 private channels that no test account and no token holder
  is in, and 30 weak readable ones.

Teams, direct messages and files join the seed in their waves. A board has no limit on private
channels (the access rule in SQL, below), so the seed makes the full 3,000 by default
(`--private-channels`). The seed gives the dev admin account, and the QA account once it exists, state on `load`
only: membership in one private channel in ten (300 of 3,000, spread over the private channels
that hold no `quasar` hit), the long thread read up to 300 replies before its
end, read marks on most everyone channels and 100 threads that mention them.

`scripts/load/measure.ts` takes the measurements there. `search` and `thread` time 100 tries after
one warm-up and read the server time from `Server-Timing`. `flood` sends 1,000 requests in 10 s with
one token and records the 429 answers, while a second token and a signed-in person keep working.
Token calls rotate through the seeded tokens, so no limit that is not being tested is hit. It runs
only against the dev site, `FACTORY_URL` in `.envs/.env.dev`, and refuses every other
address before it reads a token or a password. The
results go to a JSON file in the scratchpad; tokens and passwords never appear in it.

**How speed is measured.** From a laptop on Chrome's "Fast 4G" setting, against the dev site, after
one warm-up request, over 100 tries; the standard is met when 95 of the 100 meet it. Server time is
the `app` entry of the `Server-Timing` header on every `/api/rpc` and `/api/v1` answer
(`app;dur=<ms>;desc="<function name>"` on `/api/rpc`, `desc="<method> <path>"` on `/api/v1`).

| Area          | Standard                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | How we check it on the dev site                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Speed         | Switching to a page already visited shows its content in under 100 ms, with no spinner.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Browser performance trace: click to content painted.                                  |
| Speed         | A cold load of a channel shows content in under 1.5 s on Chrome's "Fast 4G" setting, in at most 2 rounds of requests. Today: about 1.9 s and 5 rounds.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Network panel after a reload.                                                         |
| Speed         | Opening a task or thread from a list shows its content in under 300 ms: the focused row and its neighbours are fetched ahead. Mod+K finds a channel, person or task key from data already in the browser in under 100 ms.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Performance trace: key press to content painted.                                      |
| Speed         | Your own write shows on screen within 50 ms (optimistic, D72).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Performance trace.                                                                    |
| Speed         | Another person's or agent's change shows within 1 s for 95 of 100 tries.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Two browsers; a timing script compares the post time and the paint time.              |
| Speed         | A post's server time stays under 300 ms for 95 of 100 posts while 20 people and agents write at once and 100 agents wait on the event stream. Writes on a board run one at a time under its row lock, so fan-out (inbox items, follows, `@channel` to 300 members) is one set-based insert, never a loop. The same script keeps 300 tabs listening on a company-wide channel: each post causes at most one live message and 3 requests in each tab, plus, in the tab of each person it notifies, one message on their personal live channel and 2 requests (the inbox and the excerpt). An `@channel` post to all 300 is measured too, with the inbox on, under the same paint and server time standards. So are 60 webhook posts in one minute to a channel that all 300 set to "all messages", whose pushes are prepared after each post's answer. | A load script on the load-test board; `Server-Timing` header.                         |
| Speed         | Search: server time under 300 ms and results on screen under 500 ms, for 95 of 100 queries on the load-test board.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | `Server-Timing` header and the performance trace.                                     |
| Speed         | The task list with 5,000 rows and the thread with 5,000 replies scroll with no frame longer than 50 ms.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Performance trace while scrolling.                                                    |
| Keyboard      | Every action is reachable by keyboard: a shortcut or an entry in Mod+K. The shortcut sheet (`?` or Mod+/) lists every key and can be searched. Single-key shortcuts never fire while typing. Focus is always visible. F6 moves between the sidebar, the main pane, the right panel and the composer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | A keyboard-only walkthrough of each daily job in [Who this serves](#who-this-serves). |
| Live updates  | One person reading a channel causes no refetch in anyone else's tab. A post refetches only the timeline, thread and sidebar queries it affects. A post in a private channel or a direct message causes no request in a non-member's tab. With 2,000 task rows loaded, another person's change to one task causes one small request: the hint's root number fetches that row and patches it into the loaded pages. Read state syncs across tabs and devices within 1 s.                                                                                                                                                                                                                                                                                                                                                                               | Network panel in three tabs signed in as three people.                                |
| Live updates  | After a lost connection or a laptop wake, a "Reconnecting…" banner shows, then everything missed appears once, with no gaps and no duplicates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Turn the network off for 2 minutes while another person posts.                        |
| Reliability   | Typed text is never lost: drafts survive reloads and devices, a refused send keeps its text with Retry, and messages sent offline are kept in the browser and sent in order when the connection returns, with their idempotency keys. Other writes made offline, such as task moves, assignments and blocker changes, are refused with "You're offline", never queued.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Reload mid-draft; go offline, send two messages, reload, come back.                   |
| Reliability   | No silent caps. Every list pages. Today the inbox stops at 30 mention threads, people at 500, the sidebar at 1,000 channels, sidebar read marks at 1,000 channels, thread lists after scanning 2,000 roots, and the task panel at 100 dependents. Each one pages or runs in SQL after this plan.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Scroll each list to its end on the load-test board.                                   |
| Reliability   | Every error says what failed and offers Retry. A link to something deleted or hidden shows "This doesn't exist, or you can't see it", never a blank panel.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Open broken and forbidden links.                                                      |
| Accessibility | WCAG 2.2 AA: no serious or critical issues from an axe-core scan on any page; messages are read as author, time, text and replies; new messages in the open conversation are announced politely; 200% zoom works without sideways scrolling at 1280 px; reduced motion stops animation and GIF autoplay; contrast meets AA in light and true-black dark mode (D88); click targets are at least 24 by 24 px.                                                                                                                                                                                                                                                                                                                                                                                                                                          | `agent-browser a11y` (an axe-core scan) on each page; VoiceOver and NVDA spot checks. |
| Small screens | At 375 px wide, every daily job works: read, reply, send a direct message, upload a photo, change a task's status, answer an agent's question. No sideways scrolling. Keyboard hints hide on touch screens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Browser QA at 375 px.                                                                 |
| States        | Loading shows skeletons in the final layout. Images and previews never shift the layout. Every empty list says what it is for and what to do next.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Slow-network reload; a new empty board.                                               |
| Trust         | Private channels, direct messages and guests are enforced on every read path: pages, search, files, link previews, notifications, emails, the inbox, the HTTP API and MCP. One test per path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Backend tests, plus a non-member trying each path on the dev site.                    |
| Trust         | Files are private. Download links last 5 minutes. SVG and HTML files always download and never open on a page. The admin AWS key is not in any Vercel project.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | AWS CLI checks of the bucket; `vercel env ls`.                                        |
| Trust         | Security and admin actions are in the audit log. Every API surface is rate limited: the HTTP API, MCP, every `/api/rpc` call (reads and search too) and the file routes. Board-wide live events carry no content.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Audit log page; a request flood test; reading a live event.                           |

## Chat

### Today

The pieces that exist are good. Topic cards with day dividers, a **New** line and jump-to-latest.
A thread panel that opens at the latest reply or the **New** line (D85). A Tiptap composer with
Markdown, Slack's formatting keys, `@` mentions and `:emoji:`. Optimistic sends with Retry, Edit
and Discard. Drafts per thread kept in the browser. Edit in place, delete with a confirm step,
reactions with a who-reacted tooltip, labels, copy link, mark unread, and screen-reader support.
Agents do the core message actions through MCP.

Missing: files, direct messages, quote replies (`messages.reply_to` is stored but no UI sends or
shows it), pins, edit history, typing, group mentions, scheduled send and link previews. A thread
reads 200 replies a page (`THREAD_PAGE` in `packages/backend/src/lib/reads.ts`), and the panel
loads pages both ways as you scroll.

### What we add

**Proposed ([P146](../../design/decisions.md#p146)).**

| Feature                           | What a person or agent can do                                                                                                                                                                                                                          | Why an enterprise team needs it                                                  | Size | Wave                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- | ---- | ------------------------- |
| Files and images                  | Attach, paste or drop up to 10 files on a message; see image previews, a full-screen viewer and file cards. Design in [Files and uploads](#files-and-uploads).                                                                                         | Screenshots, logs and specs are shared all day.                                  | L    | Files and images          |
| Older replies                     | Scroll past any number of replies. A thread opens at its first unread reply or a linked message, 200 replies at a time, and pages both ways.                                                                                                           | Incident threads pass 1,000 replies.                                             | M    | Fast and correct          |
| Optional topic                    | Start a thread with only a message; the topic comes from its first line and can be edited later. The API already does this (P106).                                                                                                                     | Posting gets faster while channels keep topic cards (D86).                       | S    | Fast and correct          |
| Paper cuts                        | See [the list below](#paper-cuts).                                                                                                                                                                                                                     | Small bugs are what makes a tool feel unfinished.                                | M    | Fast and correct          |
| Internal link previews            | A link to a thread, task, message or task key (`MAIN-142`) shows a card with its live title, task status and assignee, checked against the reader's access.                                                                                            | People and agents link to each other's work all day.                             | S    | Tasks people can run      |
| Direct messages                   | Private conversations of up to 9 people, never agents, or with only yourself as notes. Design in [Direct messages](#direct-messages).                                                                                                                  | Most daily coordination in Slack happens there.                                  | L    | Never miss what needs you |
| Quote reply                       | Reply to one message; the reply shows a quote strip that jumps to it.                                                                                                                                                                                  | Context in long threads and direct messages.                                     | S    | Never miss what needs you |
| Typing indicators                 | See "Maya is typing…" in a thread, task chat or direct message.                                                                                                                                                                                        | Stops people answering over each other.                                          | M    | Slack habits              |
| Pins                              | Pin a message; a Pinned list sits in channel details and the direct message header.                                                                                                                                                                    | Key decisions and links stay findable.                                           | S    | Find and organise         |
| Scheduled send                    | Pick "Tomorrow 9:00", "Monday 9:00" or a time, in your time zone; edit, send now or cancel from a list.                                                                                                                                                | Teams across time zones.                                                         | M    | Slack habits              |
| Drafts on the server              | Drafts follow you across devices; a **Drafts and scheduled** page lists them. The browser copy stays for offline use.                                                                                                                                  | A draft started on a laptop is there on a phone.                                 | M    | Slack habits              |
| Share a message                   | Share to another thread, task or direct message, or as a new thread in a channel, with a note. The shared card shows the original only to readers who can see it.                                                                                      | Decisions spread across teams; a thread's conclusion becomes its own topic card. | M    | Slack habits              |
| Edit history                      | Click **(edited)** to see earlier versions, with who and when.                                                                                                                                                                                         | Trust and compliance.                                                            | S    | Slack habits              |
| Group mentions                    | `@channel` (every member), `@here` (members active in the last 10 minutes) and user groups such as `@oncall`.                                                                                                                                          | Paging a team or a rota many times a day.                                        | M    | Never miss what needs you |
| Channel archive and posting rules | Archive a channel (read-only, still searchable, out of the sidebar). Announcement channels, where only managers start threads and everyone replies. A rule for who may use `@channel`.                                                                 | Channel hygiene; stops runaway agents flooding important channels.               | M    | Slack habits              |
| Slash commands                    | Type `/` at the start of a message: `/remind`, `/status` and `/task`. Unknown commands show help instead of posting.                                                                                                                                   | Keyboard-first people expect them.                                               | S    | Slack habits              |
| Recent emoji                      | Recent and frequent emoji come first in the picker; the three quick reactions follow your own use.                                                                                                                                                     | Speed, and today's fixed three reactions fit nobody.                             | S    | Slack habits              |
| Custom emoji                      | Any member adds an image with a name in Settings → Emoji; owners and admins remove any. They show in the picker's own section, in reactions, in messages and in `:name:` completion.                                                                   | Teams' own review and deploy signals, such as `:lgtm:` and `:shipit:`, all day.  | M    | Slack habits              |
| Incoming webhooks                 | An owner makes a webhook address for a channel. Tools that post to a Slack incoming webhook (`{ "text": … }`), such as alerting, CI and deploy tools, post there unchanged, as a named service; each post starts a thread. Rate limited and revocable. | On-call teams live in channels fed by alerts and builds.                         | S    | Never miss what needs you |

### Direct messages

**Decided ([D152](../../design/decisions.md#d152)): people only, one to one or up to 9 people,
notes to yourself.** **Proposed ([P147](../../design/decisions.md#p147)): the details.**

- **What it is.** A private conversation between people, never agents, for talk that does not
  belong to a thread or a task: one to one, a group of up to 9 people, or only yourself as notes,
  as in Slack. Starting one with the same people again opens the existing one.
- **One flat chat.** A direct message is one chat with the composer at the bottom, like Slack's.
  It has no titled threads: titled threads belong to channels (D81, D86). Quote reply gives context.
- **Each conversation is a direct board.** People are global, so a direct message belongs to its
  people, not to a working board: the same conversation shows in the sidebar of every board. Each
  one is a hidden board of kind `direct` (`boards.kind`), with one channel, one hidden root and the
  messages as replies. So it has its own lock, its own message numbers and its own live channel: a
  busy day of direct messages never slows a working board or moves its task numbers, and nobody
  else can tell from a board that private messages were sent. Members never change: adding someone
  starts a new conversation, so earlier messages never reach a new member (Slack's rule). Tables
  `direct_conversations (board_id, member_key, root, ...)` and `direct_members (board_id,
  principal, closed_at, muted, unread_from)`.
- **Who may read it.** Only its members, signed in to the web app. One check where a board is
  resolved refuses everyone else, board owners included, and every token: no HTTP route, MCP tool or
  agent ever reaches a direct message, its files or its events. On a direct board only chat
  functions run (read, reply, edit and delete your own, react, files, read marks, search), so a
  direct message can never become a task, a link or a channel, and nobody has owner rights there.
- **Reuses the thread code**: grouped rows, the **New** line, drafts, failed sends, reactions,
  edits, read marks and files.
- **Where it shows.** A **Direct messages** section in the sidebar of every board, collapsible,
  with conversations that have unread messages pinned at its top, avatars, names, bold and a count
  for unread messages, and a menu with Mute, Mark unread and Close. **All direct messages**
  (Mod+Shift+K) lists them all. Firefox on Windows and Linux uses Ctrl+Shift+K for its web
  console, and whether a page can take that key there is **unverified**, so on those systems the
  shortcuts dialog shows Ctrl+K "All direct messages" instead. **New message** (the section's `+`, or Mod+K) has a To: picker that
  shows an existing conversation's history as soon as its people are picked. Mod+K "Message Maya"
  opens the existing conversation.
- **Typing.** "Maya is typing…" in direct messages, from a short-lived hint with no storage.
- **Search** finds direct messages for their members only, labelled "Direct message · Maya".
- **Files** stay in the conversation: they cannot be attached anywhere else, and a token never
  reaches them. The conversation's header lists them. Files attached to the first message on New
  message start the conversation at once (with no message yet) and go to its own message box, so
  they upload to its own board. Until a message is sent, only the person who started it sees the
  conversation, as in Slack.
- **Notifications.** A direct message counts in the sidebar and the browser tab title, not the
  Inbox, and writes no mention rows. Email after 10 minutes unread and desktop notifications
  ([P163](../../design/decisions.md#p163)) are later work, not in the task status release
  ([D159](../../design/decisions.md#d159)). Phone push waits for P148.
- **Live updates** go only to members: the conversation's own channel and each member's personal
  channel ([Targeted live updates](#targeted-live-updates-and-the-personal-live-channel)).
- **Phone width.** All direct messages is a full-screen page, and a conversation fills the screen.
- **Size L.** A migration adds `boards.kind` and the two tables; the backend adds the board gate,
  the function list, find and create, the sidebar query, mute and mark unread; the web app adds the
  pages, the sidebar section and the picker.
- **Database operators can read direct messages**: they are not end-to-end encrypted, and the
  All direct messages page says so.

### How it fits the code

**Proposed (P146).**

- **Long threads.** `getThread` takes `before=<n>`, `after=<n>` or `around=<n>` and returns 200
  replies per page, using the index `messages_board_re_n`. A thread, task chat or direct message
  opens around its first unread reply (the **New** line, D85) or a linked message, such as a
  search result or a quote, and pages both ways; with nothing unread it opens at the newest.
  Scrolling loads every page it passes, so the read mark never moves past replies that were
  never shown. **Jump to latest** marks the skipped ones read, as Slack does. A page loads only
  when the reader scrolls toward an edge of the shown replies, one page per approach, so an open
  panel left alone loads nothing. An approach made while another page is still loading gets its
  page once that one lands. A page that fails to load shows a **Try again** row at its edge. Once
  the reader settles, the panel keeps three pages (600 replies) rendered, or four (800 replies)
  while the screen sits across two pages: a page far off the other side stops showing and shows
  again when the reader scrolls back, with the screen held still either way. Opening at a linked
  message leaves unread replies above it unread until they are shown, and a bar at the top says
  how many there are. The HTTP route
  `GET /threads/<id>` and the MCP tool `read_thread` gain the same arguments. Each page carries
  `older` and `next` cursors, the thread's `replyCount`, and for a person `firstUnread`,
  `unreadOlder` and `unreadNewer`. A reply's ID with no cursor reads the page around that reply.
  The opening post, Linked and the reply count show once the first page is loaded; until then the
  context strip stands in for them, and its link loads the first page. `truncated: true` stays on
  every page with older replies, as a deprecated alias of `older`, until the end of this wave.
- **Quote reply.** Uses the existing `messages.reply_to` column. The composer gains a quote strip;
  `postMessage` already fills `reply_to` when given. The message view returns the quoted author
  and a short excerpt, checked against the reader's access.
- **Typing indicators.** A separate live event that refetches nothing and is never written to
  Postgres. The composer sends one at most every 3 s; the indicator clears 6 s after the last one.
  It goes on a live channel for that one root, which the stream lets a person open only if they
  can read the root. So typing never reveals anything about private channels or direct messages.
  Upstash Realtime 1.2.3 opens one stream for a list of channels, so opening another thread
  reopens the stream; the cost of that is **unverified** and checked in the wave.
- **Pins.** Table `pins (board_id, root, n, by, at)`; events `pin.added` and `pin.removed`; an MCP
  `pin` tool and `POST/DELETE /messages/<id>/pin`.
- **Edit history.** Table `message_revisions (board_id, n, revision, title, text, edited_by, at)`,
  written in `editMessage`. Anyone who can read the message can read its history, as with
  Linear's description history. Deleting a message deletes its revisions.
- **Share a message.** A message field `shared` holds the original's number. The card is drawn on
  read with the reader's access; a reader without access sees "a message you can't see". Sharing
  as a new thread starts a thread in the chosen channel and links it to the original's thread.
- **Scheduled send.** Builds the schedules design already planned (Proposed,
  [P76](../../design/decisions.md#p76); [06](./06-realtime.md#schedules)), one-time sends only.
  The minute job (P129) sends each due message once, as its creator, re-checking access. A
  pending message's text and files are private to its creator's actor and its person until it is
  sent, as in Slack: only they read it (`GET /schedules`, the Drafts and scheduled page and the MCP
  `schedule` tool), so others in the channel never see a sensitive announcement early. Someone with
  `manage` on the channel sees only its creator and time, and may cancel it
  ([06](./06-realtime.md#schedules)). Editing a pending message and **Send now** are single
  writes, `POST /schedules/<id>/update` and `POST /schedules/<id>/send`. Each checks that the
  message is still pending inside one board write, under the board's row lock, as the minute
  job's send does; otherwise it answers `409 schedule_ended`. So an edit or Send now at the due
  minute never makes a second message.
- **Drafts on the server.** Table `drafts (principal, board_id, target, markdown, attachments,
  updated_at)`, saved 1 s after typing stops. The local copy in `drafts-store.ts` stays as the
  offline copy; the newer of the two wins.
- **Offline sends.** The browser keeps drafts and unsent messages under keys that include the
  principal, and clears them on sign-out, so a shared browser never mixes accounts. A message sent
  offline is kept with its idempotency key and attachments and is sent in order when the
  connection returns. Today the write queue lives only in memory, so a reload loses it. The queue
  comes in the Fast and correct wave and carries attachments from the Files and images wave. A
  queued message older than 7 days, the time idempotency keys are kept (`timers.ts`), is not sent
  on its own: it returns to the composer as a draft. A draft's file that expired asks to be
  attached again. So does a file whose bytes the browser couldn't keep, because its storage was
  full or it cleared them: the message returns to the composer as a draft with its text and asks
  for the file again.
- **Group mentions.** `@channel` and `@here` become mention tokens that `content.ts` expands into
  mention rows for the channel's members. More than 10 people asks the sender to confirm. User
  groups: tables `user_groups (handle, name)` and `user_group_members`. Owners and admins create,
  rename and delete groups in Settings → People, and may change any group's members, so a new or
  emptied group gets its first member. Any member of a group adds and removes its members too, as
  in Slack, so a team lead keeps `@oncall` current each week. `/user-groups` also
  takes member changes from a service key with `manage`, so a rota script can keep `@oncall` in
  step with the on-call schedule. Each change is in the audit log. A group handle can't clash with
  a person's or agent's handle. Group mentions ship in the Never miss what needs you wave, so a pilot
  team can page a rota. Until channel posting rules arrive, only people may use `@channel` and `@here`; from an
  agent or a service they stay plain text, so a runaway agent can't page a whole channel. User
  groups work for agents too.
- **Group mentions at scale.** 03's limit of 50 mentioned actors in a message
  ([03](./03-model.md#mentions)) counts only actors named one by one. A group mention expands in
  one set-based insert with no cap, so `@channel` reaches all 300 members of a channel. An edit
  compares the message's group tokens, not their expanded rows. A group mention the message
  already had keeps the people it reached, so an edit after the rota changes pages nobody new;
  only a group mention the edit adds is expanded then, as 03's rule that an edit pings only the
  actors it adds says.
- **Channel archive and posting rules.** Columns `channels.archived_at` and
  `channels.post_policy` (`everyone` or `managers`) and `channels.broadcast_policy` (who may use
  `@channel` and `@here`; by default people, not agents). Posting in an archived channel answers
  `409 channel_archived` to people and agents alike. This reverses part of
  [P99](../../design/decisions.md#p99), which leaves archiving and announcement channels out.
- **Link previews.** Internal previews are drawn on read from the linked root, with the reader's
  access. Links to other sites stay plain links ([What we leave out](#what-we-leave-out)).
- **Slash commands.** A Tiptap suggestion on `/` at the start of the composer, like the `@` and `:`
  menus. Each command calls an action that already exists. Mod+K reaches every other action.
- **Incoming webhooks.** Table `channel_webhooks (board_id, id, channel, name, secret_hash,
  created_by, revoked_at)`. `POST /api/hooks/<id>/<secret>` takes Slack's simple body `{ text }`;
  Slack's `blocks` and `attachments` become plain text. Each post starts a thread as a service
  named after the webhook, with the topic from its first line, and is rate limited like a token.
  Making and revoking one is in the audit log.
- **Recent emoji.** Kept per person in the browser. The picker's search ranks name matches above
  category order (today "rocket" picks "astronaut"); this wraps frimousse and does not edit it.
- **Custom emoji.** Table `custom_emoji (name, file_id, created_by, created_at)`, one set for the
  deployment, as in a Slack workspace. A name can't clash with a standard emoji's name or alias
  (`lib/emoji.ts`). The image is a file with purpose `emoji`, at most 128 KB, read like a
  profile photo. Reactions and `:name:` in text store the name, so agents use custom emoji as
  any other; adding one is people-only, and agents list them with `GET /emoji` and the MCP
  `emoji` tool. frimousse 0.4.0, the installed picker, has no custom emoji option (its type
  definitions, read 2026-12-20), so an owned section beside it shows them, as for recent emoji.

### Paper cuts

**Proposed (P146).** Found in the hands-on walkthrough of the dev site on 2026-12-20, or in the
code. Each is fixed in the Fast and correct wave.

- Shift+Enter then `- ` or ` ``` ` stays plain text; it should start a list or a code block.
- Enter inside a list sends the message; it should add the next item.
- Reply counts disagree after a delete: the card skips deleted replies and the panel counts them.
- A deleted message shows two trash icons.
- The hover toolbar covers the last line of the message above.
- Copy link is missing from the More menu for mouse and keyboard users.
- A URL typed by hand stays plain text in the editor (`autolink: false`).
- Mentioning yourself creates an inbox item.
- Old thread titles show a literal `\n` or lose link text.
- Channel search results don't highlight the matched words.
- The inbox header always shows the mention count, even on the Assigned tab.
- The New channel dialog's membership wording contradicts itself.
- The phone layout shows the `C` key hint.
- "Chat" in the board sidebar opens the coding agent chat at `/chat`, which a Slack user reads as
  team chat. The sidebar loses the item, and `/chat` stays for testing
  ([D151](../../design/decisions.md#d151)).
- A channel's mention pill counts only mentions in thread starts, not in replies.

### Acceptance checks

On the dev site, with two test people and one agent token:

1. A reply shows in the other person's open thread within 1 s, for 95 of 100 tries.
2. The 5,000-reply thread on the load-test board opens at its latest reply in under 1 s. With 300
   unread replies it opens at the **New** line, and a link to its 10th reply opens there. Scrolling
   either way loads pages without the view jumping.
3. Each paper cut above is reproduced before the fix and gone after it.
4. A direct message from one person shows in the other's sidebar within 1 s with a badge, and as
   a browser notification when their tab is hidden.
5. Starting a direct message with the same people again opens the same conversation, on any
   board. Adding a person starts a new one, and the new member can't open the old one by URL (not
   found), nor can a board owner who is not a member. With the load-test board's 20,000 direct
   messages, board calls still meet the speed standard, and the board's next task number does not
   move. Through MCP with any token, no direct message can be read, listed or found in search.
6. "Maya is typing…" shows within 1 s and clears within 6 s. A non-member's session is refused
   when it asks for a private root's typing channel.
7. A quote reply shows its strip; clicking it scrolls to and flashes the original.
8. A pin shows in every member's Pinned list within 1 s.
9. A message scheduled 2 minutes ahead posts within a minute of that time, exactly once. An edit
   and a Send now sent at the due minute, from the web app and through MCP, each leave exactly one
   message: the edited text, or `409 schedule_ended` and the original.
10. A draft typed on one browser appears in another signed in as the same person.
11. A shared message shows "a message you can't see" to a reader without access to the original.
12. **(edited)** lists every earlier version; deleting the message removes them.
13. `@channel` in a channel of more than 10 members asks to confirm, and in a 300-member channel
    on the load-test board it reaches all 300. `@oncall` reaches each member of that group. A
    member of `@oncall` swaps this week's person for next week's, and a service key with `manage`
    does the same through `/user-groups`; both changes are in the audit log. Editing a message
    that mentioned `@oncall` before that swap pages nobody new. An agent's `@channel` stays plain
    text and notifies nobody. In an announcement channel, a member can't start a thread but can
    reply.
14. An archived channel refuses new posts from a person (the button is gone) and from an agent
    (`409 channel_archived`).
15. A link to `MAIN-142` shows its live task status and assignee.
16. Through MCP alone, an agent quotes a reply, pins a message and reads a thread past 1,000
    replies.
17. A `curl` post of `{"text": "Deploy failed"}` to a channel's webhook address starts a thread
    there; after the owner revokes it, the same post gets `404`.
18. A member adds `:lgtm:`; it shows in the picker's own section, as a reaction for a second
    person within 1 s, and in `:lg` completion. An agent reacts with it through MCP.

## Navigation and notifications

### Today

A resizable sidebar with Activity, Inbox, Tasks and a tree of channels with unread and mention
marks. Mod+K switches and searches. Read marks live on the server per person. The inbox is worked
out when it is read: blocked tasks you own, your newest 30 mention threads and tasks assigned to
you, with read and unread only. The tab title shows `(N)`.

Three gaps matter most:

1. **Nothing reaches a person outside the open tab.** No browser notifications, no email, no
   per-channel levels, no mute.
2. **Replies go unseen.** A reply in a thread you started reaches you only if you are mentioned:
   there are no follows.
3. **Live updates don't scale.** Each event says only "something changed", and every open tab
   then refetches every board query (`refreshBoardQueries`). A read mark moving publishes to the
   whole board, so one person reading makes everyone refetch.

### Targeted live updates and the personal live channel

**Proposed ([P143](../../design/decisions.md#p143)).** These come first because notifications,
typing and speed all need them.

- **Targeted live updates.** The board's `factory.changed` event (P127) gains a hint: which kinds
  of data changed (`timeline`, `thread`, `tasks`, `sidebar`, `inbox`, `people`) and the root's
  number, plus the channel's ID for a new thread, so the right timeline refetches. The browser
  refetches only the matching queries; one table in the web app maps each hint to its queries,
  including topic cards that show a linked task's status. Queries not on screen are marked stale
  and refetch when shown. A hint with a root number fetches that one row and patches it into a
  long paged list instead of reloading every page. An event with no
  hint refetches everything, as today. Any signed-in person may listen to any board's channel
  (`realtimeAccess.ts`), so the board's channel carries only changes that everyone on the board
  may read: public channels, everyone and members-only, with no private channel on their path,
  and the task scope. Hints never carry a title or text.
- **Private changes stay with members.** A change in a channel with a private channel on its path
  (`hiddenBy` in `lib/access.ts`) goes on the live channel of the innermost private channel on
  that path, named by its ID, which the stream opens only for people who can read that channel,
  by the one-root check below. So a public channel
  under a private `eng` publishes on `eng`'s live channel. A change in a direct message goes on
  its members' personal live channels. Neither reaches the board's channel, so a non-member's tab
  makes no request. Access is checked when the stream opens, and the stream reopens at least
  every 5 minutes (`maxDurationSecs: 300` in `realtime.ts`), so a removed member stops getting
  events within 5 minutes. How many channels one Upstash Realtime stream can carry is
  **unverified** and checked in the Fast and correct wave; if it is too few, private channel
  changes go on each member's personal live channel instead, sent as one pipelined request and
  measured on the load-test board.
- **The personal live channel.** A new live update channel for each person,
  `factory:<site host>:person:<handle>`, which only that person may open. It carries:
  read-mark moves (which no longer go to the whole board), inbox changes, membership and role
  changes (which refetch everything for that person and reopen the stream with the new list of
  live channels), and notifications
  `{ kind, board, root, n, by }`. A notification carries no text: the tab reads the excerpt through
  an access-checked call before it shows it, so the stream's replayed history holds no message
  text. Every signed-in page listens to it, on every board, so a mention on another board still
  arrives.
- **Converging.** Today the browser keeps only the first event of each 100 ms batch and skips
  refetching while its own write runs, which is safe only because every refetch is total. With
  hints, the browser joins every hint in a batch, keeps hints that arrive during its own write and
  applies them after the write's answer. As a safety net for a publish that never arrives, the
  on-screen queries refetch when the tab regains focus after a minute away, and every 5 minutes
  while it is visible.
- **Fewer request rounds.** The first load of a page starts all its queries at once, through one
  batched `/api/rpc` request, instead of today's 5 rounds one after another.

### What we add

**Proposed ([P148](../../design/decisions.md#p148), [P149](../../design/decisions.md#p149),
[P150](../../design/decisions.md#p150)).**

| Feature                               | What a person or agent can do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Why                                                                                      | Size                                                   | Wave                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------- |
| Targeted live updates                 | (above)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Speed and cost at enterprise size.                                                       | M                                                      | Fast and correct          |
| Personal live channel                 | (above)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Notifications, cross-board awareness, private read marks.                                | S                                                      | Fast and correct          |
| Follows                               | You follow a thread or task when you post in it, are mentioned, are assigned it or create it. Follow and Unfollow in the header. Topic cards show "3 new replies" on threads you follow. A task you follow tells you when it is done or canceled, when a blocker is done, or when its agent run fails, even with no reply.                                                                                                                                                                                          | Replies stop going unseen. Linear subscriptions and Slack threads both work this way.    | M                                                      | Never miss what needs you |
| The inbox, rebuilt                    | One inbox item per thread or task, written at write time. A **Priority** tab, the default, holds what needs action: agent questions waiting for you, mentions, tasks someone else assigned to you, agent runs that ended, reminders and tasks due today. Direct messages stay in the sidebar. Then **Following**, **Assigned** and **Mentions** tabs, and Open, Done and Snoozed filters. Keys: `j`/`k` move, `o` opens, `e` done (today `e` marks read), `u` read or unread, `h` snooze. Pages back without a cap. | Linear's inbox is worked down to zero; Slack's Activity is the morning routine.          | L                                                      | Never miss what needs you |
| Notification preferences              | Settings → Notifications: a default level; per channel "all messages" (for incident channels), "new threads", "mentions only" or "nothing"; mute a channel; email timing; "my agents' tasks: important changes only, or all".                                                                                                                                                                                                                                                                                       | Dozens of busy channels and chatty agents; without control, people mute the whole board. | M                                                      | Never miss what needs you |
| Browser notifications                 | When the tab is hidden, a notification for each Priority item, and for each message in a channel you set to "all messages" or new thread in one set to "new threads"; clicking opens the exact message. A count on the favicon. One notification across many tabs.                                                                                                                                                                                                                                                  | People work in other apps.                                                               | S                                                      | Never miss what needs you |
| Email for missed items                | Builds on the first email's design ([P163](../../design/decisions.md#p163), later work, D159), or ships it here if it is not built yet: Priority items still unread 10 minutes later, with no open tab, arrive in one email with links. Choices: off, after 10 minutes, hourly, daily. One-click unsubscribe.                                                                                                                                                                                                       | Agent questions reach people who are away.                                               | M                                                      | Never miss what needs you |
| Pause notifications and working hours | Pause for 30 minutes, 1 hour, until tomorrow or a custom time; quiet outside working hours in your time zone.                                                                                                                                                                                                                                                                                                                                                                                                       | Agents run all night; people don't.                                                      | S                                                      | Never miss what needs you |
| Other boards                          | The board switcher shows a dot or count for boards with unread mentions.                                                                                                                                                                                                                                                                                                                                                                                                                                            | Mentions on another board are invisible today.                                           | S                                                      | Never miss what needs you |
| Saved items and reminders             | Save any message, thread or task (`A` on a focused message); add "remind me" (in 20 minutes, 1 hour, tomorrow, custom). A **Saved** list with Done. A reminder arrives as an inbox item and a notification.                                                                                                                                                                                                                                                                                                         | Parking an agent's question until you can answer it.                                     | M                                                      | Find and organise         |
| Search page                           | A full page at `/board/<board>/search` with tabs for messages, threads, tasks, files, people and channels; filters as chips; sort by relevance or newest; paging; recent searches.                                                                                                                                                                                                                                                                                                                                  | Search is how decisions are found.                                                       | L                                                      | Find and organise         |
| Search language                       | All words must match. `"exact phrase"`, `-exclude`, `prefix*`, `from:@maya`, `in:#eng` (with sub-channels), `has:file`, `has:link`, `has:pin`, `is:thread`, `is:task`, `is:direct`, `is:saved`, `label:area=db`, `status:"In Progress"`, `assignee:@maya`, `before:`, `after:`, `on:`, `during:`. A task key matches first. The HTTP API and an MCP `search` tool take the same language.                                                                                                                           | Slack's and Linear's filters.                                                            | M (AND matching and agent search: S, Fast and correct) | Find and organise         |
| Sidebar sections                      | A Starred section, your own sections, drag to reorder, hide an everyone channel, folded state kept.                                                                                                                                                                                                                                                                                                                                                                                                                 | The sidebar grows with the company.                                                      | M                                                      | Find and organise         |
| All unreads                           | A page with every unread new thread and every followed thread with new replies, grouped by channel. Esc marks a group read; Shift+Esc marks everything read, with Undo.                                                                                                                                                                                                                                                                                                                                             | Catching up after a meeting.                                                             | M                                                      | Find and organise         |
| Keyboard map                          | See [the table below](#keyboard).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Power users judge Slack-grade quality by the keyboard.                                   | M                                                      | Find and organise         |
| Push with no tab open                 | An installable web app (manifest and service worker) with Web Push.                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Approvals and incident alerts reach a phone or a closed laptop.                          | M                                                      | Never miss what needs you |
| Reactions to you                      | Activity gains a **Reactions** filter: reactions to your messages, newest first. They never enter the Priority tab.                                                                                                                                                                                                                                                                                                                                                                                                 | An emoji answer to your question is easy to miss on an old message.                      | S                                                      | Find and organise         |

### How it fits the code

- **One access rule in SQL (Proposed).** One backend definition in `lib/access.ts` gives the
  rule in two forms. `readableSql` is a SQL condition on a channel column, and
  `readableChannelsSql` is the same rule as a set of channel paths. `can()` in `lib/caller.ts` is
  the point form, over a per-call cache that `loadPaths` and `readRoot` fill with one query each:
  only the private channels on the paths in question. A path that was not loaded makes `can()`
  fail with an internal error, never count as public. A test checks that both forms give the same
  answer for every kind of caller. It covers the private channels a caller may read and a service
  key's channel grants, including `*` and `~tasks`. Direct messages and agent tokens (Never miss
  what needs you), and the guest rule ([O77](../../design/decisions.md#o77)) and private boards
  (Enterprise admin and trust), add their clauses to both forms. Every list that pages or counts
  uses the SQL form before its `limit`: channels, Browse channels, the sidebar, threads, tasks and
  their counts, the inbox and its mention rows, activity, events, needs and dependents. So hidden
  rows never take a page's places, and a board has no limit on private channels. The SQL check
  costs a few microseconds a row, so threads (5,000 roots), activity and events (10,000 events)
  bound how many rows one call checks, hidden ones included. A call that stops there returns a
  short page whose cursor moves past them. Point reads load their
  path first: `getThread`, `loadTask`, link views and every write. Search puts
  `readableChannelsSql` in its one query, before its limit. Files, projects, exports, people lookup,
  notifications and emails use the same rule when they arrive. Neither an inbox item nor a follow
  ever grants access.
- **Inbox and follows.** Builds the inbox already designed (Proposed,
  [P77](../../design/decisions.md#p77); [06](./06-realtime.md#inbox)): tables `inbox_items` and
  `follows`, written in the same transaction as the change, with read, done and snooze. This plan
  adds reasons `reminder`, `due`, `run_ended` (an agent run you sent, or on a task assigned to
  you, ended) and `waiting` (an agent [asked you](#send-to-agent) and waits), arrivals for
  [task changes a follower hears about](#task-fields-and-who-may-change-them), and the Priority
  tab. The HTTP routes in
  06 (`GET /inbox`, `POST /inbox/<thread>/done`, `.../snooze`, `POST /follows`) and MCP `inbox`
  actions `done`, `snooze`, `follow` and `unfollow` ship with it, and `wait` for both. Inbox
  changes go out on the personal live channel.
- **Questions, assignments and other arrivals count as unread.** An item is unread when it has unread
  messages, or when a reason arrived after the person last opened it (`arrived_seq` after a new
  `seen_seq`). So an agent's question on a task whose chat you already read, a run's end, an assignment by
  someone else or a due date still shows as unread, and, being Priority items, is pushed and
  emailed. Each item in `GET /inbox` carries
  its `arrivedSeq`, and read, done and snooze send it back as `seen`, so a question that arrives
  between drawing the item and pressing `e` stays unread. Marking many items at once sends the
  board sequence the page showed as `seen`, with the same effect: Shift+Esc sends
  `POST /inbox/read { seen }` for everything, and Esc on a group in All unreads adds that group's
  `channel`. The boundary is that sequence, not the rows loaded, so pages never shown are marked
  read only up to it. A person's own items use their thread read marks, so reading a thread anywhere reads its
  item; an agent's items keep their own marks. Sending a reply counts as Jump to latest, as in
  Slack.
- **Each arrival keeps its own reason.** An item stores, for each of its reasons, the sequence of
  that reason's latest occurrence. Its `arrivedSeq` is the sequence at which its newest arrival was
  recorded: for a write, the causing event's own sequence. A new mention arrives as `mention`; an
  ordinary reply in a followed thread arrives as `following`, even on an item that holds an older
  mention. Pushes and emails go by the reason that just arrived, so an ordinary reply never
  notifies as a Priority item.
- **Priority items stay until handled.** An item sits in the Priority tab while a live reason
  stands (an agent waiting for your answer, or a task due today), and while a mention, an assignment by someone else or a
  reminder is not yet handled. Handled means the person marked the item done or replied in its
  thread; the item keeps the arrival it was last handled at as `handled_seq`. Seen but not
  handled, it stays in the tab without bold, as Linear's inbox and Slack's Activity keep it. So a
  mention read from a push on a phone is still in the Priority tab at the desk, and rows never
  vanish under `j` and `k`. After it is handled, a later ordinary reply brings it back under
  Following only, and a new mention brings it back to Priority. So a person mentioned once in an
  incident thread follows it without a push for every agent update.
- **The switch.** Vercel runs migrations before it builds the new web app, so the old build keeps
  writing for a few minutes. The fill of `inbox_items` and `follows` therefore reads current
  state, not events: agents' open questions, open
  assignments, mention threads from the `mentions` table with their read marks, followed threads
  with replies past the follower's read mark, and follows for each thread's posters and each
  task's creator and assignee. The migration runs the fill, and the
  minute job runs it again after the new build first serves. Each run, in one transaction per
  board, so a failed run changes nothing and the next retries it:
  - finds each reason's latest occurrence in current state: the open question's event,
    the event that set the assignment, the newest mention of the person, and the newest reply
    past a follower's read mark. A live reason, `waiting` or `assigned`, that the task no longer has
    goes. When the latest occurrence is newer than what the item holds for that reason, the item
    records that occurrence's sequence for the reason. If the person has not seen it, because it
    came after they last opened the item and, for a mention, after their read mark of its thread,
    the reason arrives: the item is unread, and a done or snoozed item comes back, as with any
    arrival. An occurrence the person had already seen counts as handled, so after the switch the
    Priority tab holds what is unread or live, not every mention read before it. An occurrence
    the item already holds changes nothing, so a done made against it stays. So a second mention
    in a thread, or a question answered and asked again, between two runs
    still arrives. Each item a run changes takes the board's next sequence, under the board's row
    lock, as its `changed_seq`, and as its `arrivedSeq` when a reason arrives, never the old
    occurrence's sequence. So an agent that read its inbox through the new build between the old
    build's write and the run, and waits from that cursor with `arrivals=true`, still wakes;
  - adds missing follows, and never adds back an unfollow, which is kept as a row;
  - never changes a task's status or assignee: the task status work's own migration did that
    ([04: Converting today's tasks](./04-tasks.md#converting-todays-tasks)).

  Read, done and snooze are never changed otherwise, so a run never undoes what people did in the
  new build. A
  row in `fill_runs` records the switch as finished only after a run that starts once the old build
  can no longer write: 15 minutes after the new build's first write, longer than any request runs.
  Vercel's skew protection keeps an open tab's own Next.js requests, such as Server Actions, on the
  old build for up to its maximum age (12 hours by default on Pro), but not plain `fetch` calls such
  as `/api/rpc`, the HTTP API and MCP (Vercel docs, read 2026-12-20). The web app has no Server
  Actions today, so every board write reaches the new build; one that wrote to the board would make
  the switch wait for that maximum age. Whether the setting is on for `factory` and `factory-dev` is
  **unverified**; the wave checks it. A failed deploy leaves the old build serving, and the fill
  runs at the next one. Nothing waiting is lost. `GET /inbox`
  keeps the `mentions`, `assigned` and `runs` fields of the task status work beside the new
  `items` until the MCP tool and the board skill read the new shape. The HTTP route starts reading its query parameters, which it
  ignores today.

- **Preferences.** Table `notification_prefs (principal, board_id, scope, target, level,
  muted_until)`. People gain `time_zone`, `working_hours` (jsonb), `paused_until` and
  `email_mode`. This reverses part of P99, which leaves notification levels and muting out.
- **Delivery.** After a write commits, the server publishes a notification on each recipient's
  personal live channel. What decides, strongest first: pause and working hours hold back pushes
  and email, but items still land in the inbox; a muted channel sends nothing except agent questions,
  direct messages and mentions of you; then the channel's level; then the default. The open tab shows it
  with the browser's Notification API when hidden, or as an in-app toast, on one tab per device.
  Reading an item on any device clears it everywhere. Agents get nothing pushed; they read the
  inbox and wait on it, as today.
- **Channel levels notify on their own.** A channel a person set to "all messages" notifies them
  of every message in it, and one set to "new threads" of every new thread, even when nothing in
  it is a Priority item. Each one is notified and pushed like a Priority arrival, under the same
  pause, working hours and mute rules, but it adds no Priority item and is never emailed. So an
  alert that a webhook posts in an incident channel, mentioning nobody, reaches the on-call
  person's phone with the app closed, as Slack's channel setting does. The recipients come from
  one set-based query of `notification_prefs`. These pushes are sent by the backend's background
  work after the post's answer, never inside its request, and are grouped so an alert storm can't
  flood a phone. Each one carries its thread's tag, so a newer push about the same thread replaces
  the older one on the device instead of stacking (MDN, read 2026-12-20; whether Safari on an
  iPhone does the same is **unverified** and checked in the wave). A person gets at most one push
  a minute for each channel, and the minute job sends one more for what that minute held back,
  with the count, such as "12 new messages in #incident". The 2-minute rule for Priority arrivals
  (below) covers these messages too: one still unread 2 minutes after it arrived, for a person who
  counts as active but hasn't used any tab since, is pushed by the minute job, so an alert that
  comes just after the on-call person leaves their laptop still reaches their phone. A table
  `channel_pushes (principal, board_id, channel, pushed_through, pushed_at)` keeps the newest
  message number pushed to each person in each channel, and read marks skip what the person has
  already read, so no message is pushed twice. These pushes are best effort: one that a push
  service refuses is not sent again.
- **Email.** The minute job (P129) finds Priority items unread past each person's delay with no
  tab active on any device in that time, and sends one batched email through SendGrid
  (`emails.ts`, D76). "Active" is the per-person Redis key that presence also uses
  ([People and admin](#people-and-admin)), built in this wave. The delay runs from the Priority
  arrival itself, such as the mention, not from the item's latest arrival, and the
  `notification_sends` table records each Priority arrival it emailed or pushed. So agent replies that keep
  arriving in a busy thread never put off or suppress the email for an earlier mention, and never
  send a second one. Owners can turn message text out of emails.
- **Web Push.** The `web-push` package, a `push_subscriptions` table and a service worker that only
  shows notifications and opens links. A Priority arrival, or a message a channel's level
  notifies, is pushed to every device the person subscribed, unless the person is active (the
  same per-person key as email). So a phone buzzes within seconds while a laptop tab sits open
  and unused at a desk, as Slack does, and stays quiet while the person uses the board. A person who walks away just before an arrival still
  counts as active for up to 10 minutes, so the minute job also pushes a Priority arrival that is
  still unseen 2 minutes after it arrived, when the person hasn't used any tab since it arrived.
  For that, the active key holds the time of last use. `notification_sends` records each push of
  a Priority arrival, so none goes twice; pushes for channel levels use `channel_pushes` (above). The service worker always shows a push it receives, and an open tab on that
  device doesn't show its own: browsers expect every push to show a notification. Chrome shows its
  own "updated in the background" notice after a silent one, and Safari may cancel the
  subscription; both rules are **unverified** and checked in the wave. It needs VAPID keys, a new
  credential that goes in the env file of the site that uses it
  ([D71](../../design/decisions.md#d71), [D162](../../design/decisions.md#d162)). On an iPhone or iPad, Web Push works
  only for an app added to the Home Screen (WebKit, read 2026-12-20), so there the app shows how
  to add it before it asks.
- **Saved items and reminders.** Table `saved_items (principal, board_id, n, remind_at, done_at)`,
  private to the person. The minute job turns due reminders into inbox items.
- **Search.** `search.ts` parses the search language itself into one `to_tsquery`: all words,
  `"phrases"`, `-exclusions` and `prefix*`. `websearch_to_tsquery` can't be used, because it
  ignores prefix matching (PostgreSQL docs, read 2026-12-20). A query's words may match across a
  thread's title and its text, so the title and text vectors are searched as one, with one GIN
  index on that combined expression (`messages_search`, migration `0005_search.sql`). The title
  is weighted above the text, so one rank puts title matches first, and the index covers live
  messages only, as every search does (Proposed). A phrase may run from a title into its text.
  Postgres makes no word of some characters the parser keeps (`¹`, `½`, `①`), so the query checks
  that each word to match is one, and finds nothing when one is not (Proposed). One query ranks
  the matches in the channels `readableChannelsSql` gives, before its limit, and pages with an opaque `next` cursor on the
  rank and the message number; so nothing is read and thrown away, and the old 200-hit cap is
  gone. `GET /search` and the MCP `search` tool answer `{ results, next }`. The viewer's
  `board.search` keeps answering a plain list, the first page, so tabs on an older build keep
  working through a deploy, and no screen pages search until the search page (Proposed).
  Mod+K asks `board.searchWithTotal` instead, which answers `{ results, total, totalCapped }`:
  the first page and how many messages match in all, so it can say "20 of 57 matching messages
  shown" (Proposed). A second, cheaper query counts: it reads only which messages match, not
  their rank or text, and stops at 1,001, so past 1,000 the line says "1,000+". A count in the
  page's own query would hold every matching message in memory before the first one returned. Mod+K,
  the link picker and the channel search add `*` to the last word while you type, so
  `deploy fai` still finds "deploy failed", and leave out a last word of one letter, so
  `deploy f` keeps what `deploy` found; the HTTP API and MCP match exactly what they are sent.
  The channel search asks for 21 results, shows 20, and says so only when more match. It and
  Mod+K show a one-line hint of the language: "Every word must match. “exact phrase”, -leave out,
  prefix*" (Proposed). The two older indexes, one on titles and one on text, are dropped by a later migration once production runs the new search. The
  filters come in Find and organise, as SQL with the access rule above, with their indexes: on
  `(board_id, created_at)`, on the author and on file names; no query reads them before then
  (Proposed). Two risks are measured on the load-test board in the Fast and correct wave: the
  `simple` text config does not stem, so "deploy" misses "deployed" (an `english` index beside it
  would fix that); and ranking a common word reads every match and builds each one's vector
  again from its title and text, since the index stores no vector. The measure's search set
  holds the most common seeded words and two-letter prefixes such as `de*`, which Mod+K sends
  while you type. If ranking misses the speed standard, relevance ranks the newest 5,000 matches
  and the page says so. That window still builds 5,000 vectors per search, so a stored vector
  column with the index on it is the stronger fix (Proposed). The index is not per board, so a
  search on `main` on dev also reads the load-test board's entries; `btree_gin` on the board and
  the vector would keep them apart (Open).
- **Sidebar.** Table `sidebar_prefs (principal, board_id, sections jsonb, channels jsonb)`. Drag
  uses `@dnd-kit`, the package T3 Code uses.
- **All unreads.** A backend `unreads(board)` query reuses the sidebar's read marks and follows.

### Keyboard

**Proposed (P149).** One shortcut list in `apps/factory/src/shell/shortcuts.ts`, shown in full in
the shortcut sheet. Some Slack and Linear keys are taken by browsers: Chrome uses Mod+Shift+A
for tab search and Mod+Shift+T to reopen a tab, and Mod+B already toggles the sidebar here. Those
become `g` chords or other keys below. Every key is tested in Chrome, Safari and Firefox; a key a
browser keeps for itself, such as F6 for the address bar, gets a second key that works
(Mod+Alt+Right and Mod+Alt+Left for the next and previous region).

Esc first closes an open popup, menu or peek; only with nothing open does it mark the channel
read. `j`/`k` and the arrows move in the region that has focus, which always shows its outline. In
a list with manual order, Mod+Alt+Up and Mod+Alt+Down move the focused task, so ordering never
needs a mouse.

| Where             | Keys                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anywhere          | Mod+K switch and act; `?` or Mod+/ shortcut sheet; F6 next region; Mod+Shift+K all direct messages; Mod+[ and Mod+] back and forward; Alt+Up and Alt+Down previous and next channel; Alt+Shift+Up and Alt+Shift+Down previous and next unread channel; Esc mark this channel read; Shift+Esc mark everything read; `g` then `i` inbox, `t` tasks, `m` My Tasks, `u` all unreads, `a` activity, `s` search. |
| A focused message | Up and Down move; `E` edit; `T` or Right open thread; `R` react; `A` save; `P` pin; `F` share; `M` remind me; `U` mark unread from here; Delete delete.                                                                                                                                                                                                                                                    |
| Tasks             | In [Tasks](#keys-for-tasks).                                                                                                                                                                                                                                                                                                                                                                               |
| Composer          | Enter send; Shift+Enter new line; Up edit your last message; `/` commands; Tab reaches the attach button.                                                                                                                                                                                                                                                                                                  |

### Acceptance checks

1. With three people in three tabs on the load-test board: one person reading a channel causes
   no requests in the other tabs; one post refetches only the timeline, thread and sidebar; a
   post in a private channel, in a public channel under a private one, or in a direct message
   causes no request in a non-member's tab. A new thread in a public members-only channel shows in
   a non-member's open timeline, and a task's status change shows on a linked topic card. Two
   people posting at once both show in a third tab, and a dropped publish is repaired within 5
   minutes. When a parent channel becomes private, a non-member viewing a child channel sees
   "This doesn't exist, or you can't see it" within 1 s, and the tab drops its cached copies.
2. A mention while the tab is hidden shows a browser notification within 2 s; clicking it opens
   the message, highlighted. A task a teammate assigns to you does the same.
3. A mention left unread for 10 minutes with no tab open sends one email, never two. Reading it on
   another device first sends none. A tab left visible on an unattended laptop stops counting as
   active 10 minutes after its last use, so the email is still sent; using a second device in
   that time stops it.
4. A muted channel never turns bold; a mention in it still shows its count.
5. A reply to a thread you posted in shows under Following, and its topic card shows "1 new
   reply".
6. `e` marks an inbox item done; a new reply brings it back. A 2-minute snooze returns within a
   minute of its time. The inbox pages past 30 threads.
7. A mention on another board shows a dot in the board switcher within 2 s.
8. Searching `deploy failed` finds only messages with both words. `from:@maya in:#eng has:file
   before:2026-12-01` works. Searches meet the speed standard on the load-test board. An agent
   gets the same results through MCP. The filter part runs in Find and organise, the wave that
   adds the filters; the rest runs in Fast and correct (Proposed).
9. Shift+Esc marks everything read and Undo brings it back.
10. Every key in the table works, is in the shortcut sheet, and does nothing while typing.
11. With pause on, no notification or email arrives; when it ends, the Priority tab still holds
    everything.
12. A task run asks its sender a question on a task whose chat the sender already read: the item
    shows as unread in Priority, and with no tab open it is emailed. A question that arrives after
    the item was drawn stays unread when the person presses `e`.
13. After the switch to the new inbox, every agent question, assignment and unread mention from
    before is still there, with its read state, including those the old build wrote between the
    migration and the switch, after a failed deploy, and after the fill runs twice. An unfollow
    and a snooze made in the new build before the second run stay as they were. Between the two
    runs, the old build assigns a task to Maya and mentions Maya again in a thread whose item she
    marked done in the new build. After the second run both items are unread. The old build also
    mentions an agent; before the second run, the agent reads its inbox through the new build and
    waits from that cursor with `arrivals=true`, and it wakes when the run records the mention. A
    second run made to fail halfway leaves nothing changed, and its retry gives the same result.
14. A service key limited to `ci/` finds nothing outside `ci/` in search, and a private channel's
    hit never displaces a readable one from the first page.
15. On an iPhone with the app added to the Home Screen, and on an Android phone, with the app
    closed, an agent's question arrives as a push within 5 s and opens the right task. On an
    iPhone without the app added, the app shows how to add it. With a board tab left open and
    untouched on a laptop for more than 10 minutes, an agent's question still reaches the phone
    within 5 s; while the person types in the laptop tab, the phone stays quiet. An agent's
    question that arrives 3 minutes after the last key press on the laptop reaches the phone
    within 3 minutes of arriving, once.
16. Maya is mentioned in a thread, gets a push and opens the mention from it, and does nothing
    else: the item is still in her Priority tab, not bold, and no second push or email is sent.
    She marks it done. An agent's ordinary reply brings the item back under Following, with no
    push and no Priority item. A fresh mention pushes again and puts it in Priority. Left unread
    while Maya is away, with an agent replying every minute, that mention is emailed once, 15
    minutes after it arrived.
17. Maya sets an incident channel to "all messages". With the app closed on her phone, a webhook
    post there that mentions nobody, and a reply to it, each reach the phone as a push within 5 s,
    and neither adds a Priority item or an email. With the channel muted, or outside her working
    hours, neither is pushed. With a board tab on her laptop last used a minute before an alert,
    the alert reaches her phone within 3 minutes of arriving, once. A backend test with a fake push
    service posts 60 alerts in one minute to that channel: Maya gets at most two pushes for that
    minute, the second with the count of the rest, and no message is pushed twice.

## Tasks

### Today

Today's task code has Linear's six statuses, priority and an assignee who is a person
(Decided, [D149](../../design/decisions.md#d149), [D157](../../design/decisions.md#d157)),
blockers, batches of up to 100, lists per status paged on the server, history rows in the task
panel, an event per change, and full HTTP and MCP coverage. What it still lacks:

- The description is edited in a message editor, with no history.
- Task numbers are shared with messages (`#4817`), and there is no due date, kanban layout, saved
  view or sub-task, and no changing many tasks at once.
- A task can't be sent to an agent: there are no task runs yet.
- One task list serves the whole board: there are no teams.

**Decided ([D149](../../design/decisions.md#d149)–[D154](../../design/decisions.md#d154)).** Tasks
have Linear's lifecycle, a status and an assignee, with no claims. Send to agent starts Claude
Code on a task. The description becomes a Linear-style editor with history. A
task manages its linked items like a thread. The rest of this section is how (Proposed), and
[04](./04-tasks.md) is the protocol for agents and the API.

### Teams

**Proposed ([P159](../../design/decisions.md#p159)).** A board holds teams, as Linear does. A team
is a named group of people on a board, such as Engineering or Design. Each team has:

- its own task prefix and counter: `ENG-142`, `DES-4`;
- its own Triage queue and triage rule (below), its backlog and its default view;
- a sidebar entry with its Triage count, its tasks and its starred views;
- its members: people.

Every task belongs to one team. Teams share the board's built-in task statuses, and a status an
owner adds may belong to one team ([below](#task-statuses)). Tasks stay visible to everyone on the
board (D82): a team groups work and never hides it. Confidential work belongs on a private board
([O73](../../design/decisions.md#o73)). A new board starts with one team that has the board's
prefix, so a small board never notices teams. Moving a task to another team gives it a new key,
and every old key keeps working. My Tasks, filters, saved views, search (`team:ENG`) and the create
call take a team. A create without one goes to the creator's default team (a setting per person,
their first team to start with), else the board's first team. So a call that worked before never
fails for lack of a team. Cycles and estimates, if added ([O74](../../design/decisions.md#o74)),
belong to a team.

**The triage rule** is a team setting: off, or "tasks from outside the team". With it on, a new
task goes to the team's Triage when its creator's principal is not a member of the team, unless its
creator assigns it to themselves. Each task in a batch is checked the same way, and a batch stays
all or nothing. Only a member of the task's team moves it out of Triage, through every path: the
task panel, changing many tasks at once, the HTTP API and MCP. Changing a Triage task's team sends it to the new
team's Triage. Triage is the status list's first entry once teams exist; until then the statuses
start at Backlog.

**Making and joining teams.** Owners and admins create, rename and archive teams and set each
one's prefix and triage rule, on a Settings → Teams page. Any member may join or leave a team, or
add a person to a team they are in, as in Linear. When teams arrive, everyone on the board joins
its first team, and a new member joins it too. `GET /teams` and the MCP `teams` tool list teams
and their members; joining and leaving are people-only, like channel membership.

Tables `teams (board_id, id, name, prefix, next_task, triage_rule)`, `team_members (board_id,
team_id, principal)`, `task_prefixes (board_id, prefix, team_id)`, which keeps old prefixes
working, and `task_keys (board_id, team_id, number, n)`, which keeps every key a task ever had,
written in the same write as a move; column `tasks.team_id`. A key is looked up through its
prefix's team, then `task_keys`, and a team's counter never gives a number out twice. So task keys
count up one by one, as Linear's do, while the wire ID stays the message number. Size M, after
the task status work.

### Task statuses

**Decided ([D149](../../design/decisions.md#d149)): a status and an assignee, no claims.**
**Proposed ([P151](../../design/decisions.md#p151)): the details.** The full protocol, with every
move, route and error, is [04](./04-tasks.md).

| Order | Status      | Category  | Glyph                        |
| ----- | ----------- | --------- | ---------------------------- |
| 1     | Backlog     | backlog   | dashed circle                |
| 2     | Todo        | unstarted | empty circle                 |
| 3     | In Progress | started   | half-filled circle           |
| 4     | In Review   | started   | three-quarters-filled circle |
| 5     | Done        | completed | filled circle with a check   |
| 6     | Canceled    | canceled  | filled circle with an x      |

- The list is fixed in code. Triage comes with teams; statuses a board adds come later (below).
- **Open** means backlog, unstarted or started; **active** means unstarted or started.
- A new task is Todo unless its creator picks another status.
- **One assignee, always a person.** An agent working on a task shows as the task's run ([Send to
  agent](#send-to-agent)), not as its assignee, as in Linear.
- **Any member moves any status**, assigns any listed person, or clears the assignee. Linear has no
  transition table, and neither does the board. Moving a task into In Progress or In Review with no
  assignee assigns the mover.
- **Blockers never stop anything.** "Blocked by" is a relation shown on the task (an orange
  Blocked flag while any blocker is open), never a gate: any move, assignment or Send to agent works
  on a blocked task. Moving one to Done shows a toast naming the open blockers.
- **No holds and no failed status.** A person, or an agent, who needs an answer asks in the task's
  chat and @mentions the person. Work handed over for review goes to In Review; a person moves it to
  Done, or back to In Progress with a comment. A task run that fails says why in the chat and puts
  the status back.
- **History in the task panel**, like Linear's: quiet one-line rows in the chat ("Maya changed
  status from Todo to In Progress · 2h"), one per description history version, one per run start and
  end.
- **Undo** for a status or assignee change from a key or menu, for 5 seconds, checked on the server
  so it never undoes someone else's later change.
- **The switch from claims** is one migration that gives every task a status and a person as
  assignee from its state, live claim and hold, records one quiet history row per open task, and
  leaves the old columns for the build that still serves during the deploy; a later migration drops
  them ([04: Converting today's tasks](./04-tasks.md#converting-todays-tasks)).

**The Tasks page.** Views Active, Backlog and All, with an Assigned to me toggle; rows grouped by
status, started work first (In Review, In Progress, Todo, Backlog, Done, Canceled). **Each group
loads and pages on its own**, so a group's count always matches its rows, and Find runs on the
server over every task. Rows show a selection checkbox, the priority icon, ID, status glyph,
title, Blocked flag, linked threads, labels, the run chip and the assignee. Filters: status,
priority, assignee, creator, label, blocked, agent running, agent failed. Sort by updated,
priority, created or status changed; group by status or priority, each group paging on its own. At
phone width rows show the priority icon, glyph, title and avatar.

**The task panel header**: Status, Priority, Assignee, Labels, Send to agent, and the `#id` menu,
each a menu with a filter box; then the description, the Files list, the Linked section, the run card and the
chat.

**Statuses a board adds.** Later, on a Settings → Workflow page, owners and admins add, rename and
reorder statuses inside a category, such as In QA in started, for the whole board or one team. An
added status acts like the others in its category. The column holds the status id, so a
`task_statuses` table can take over without changing the wire. Size S, in the Views and planning
wave.

### Send to agent

**Decided ([D150](../../design/decisions.md#d150)): a button on a task starts Claude Code on it,
with the test chat's choices, remembered. Decided ([D155](../../design/decisions.md#d155)): every
board member who has a machine set up may send. Decided ([D156](../../design/decisions.md#d156)):
no spend limits for now.** **Proposed ([P160](../../design/decisions.md#p160)): the details.**
**Open ([O80](../../design/decisions.md#o80)): whether the sandbox stays among the choices, so
whether D150's "sandbox first" holds.** The machines-only default below is Proposed (P160).

- **The run.** Send to agent starts a **task run**: one harness session working on that task in an
  empty folder, on one of the sender's own machines with their Claude subscription, through the
  same Vercel Workflow chat turns as `/chat`. The sender picks in a small menu (Runs on, Model, an
  optional note); the last pick is remembered. One switch adds a sandbox of its own and the API key
  auth method, both on the company's API key, if the user keeps the sandbox (O80). The status moves to In Progress and the sender is assigned when the task
  has no assignee.
- **What the agent does.** It reads the task (title, description, files, chat) and the linked items
  every member can read, through the board's MCP server with a **run token** that reaches only that
  task. It posts progress and the result in the task's chat, attaches files it makes, and moves the
  task to In Review when the work is ready to check. It never sets Done: a person does. The note is
  posted as a visible "Note for Claude" reply, and the run card's Show instructions shows the first
  message as sent.
- **Talking to the agent**, as in Linear. The agent asks with `ask_for_input` and waits ("Claude is
  waiting for Maya"); a reply that @mentions Claude continues the same session, folder included. A
  reply while it works reaches its next turn. A reply after it finished starts a new run in the same
  folder.
- **Seeing it.** A run card in the task shows the state (queued, starting, working, waiting,
  finished, stopped, failed, limit), the current tool's name, elapsed time and cost, with Stop for
  anyone who may post in the task. The full tool output is for the sender and board owners on a
  sandbox, and only the sender on a machine. Rows show "Claude · working", "waiting" or "failed"
  until someone looks.
- **Who may send.** Every board member who may post in the task and has a machine of their own
  (Settings → Machines). A member without one sees Send to agent disabled, with a line that says
  how to set one up. Token callers never send. A kill switch (`TASK_RUNS_ENABLED`) turns the feature
  on. There are no spend caps (D156): one run at a time per task, the chat turn time limit with one
  auto-continue, 30 turns, and Stop bound a run. Settings → Agent runs lists the board's runs for
  owners.
- **Keeping the company's keys out of reach.** Task text steers the agent, and many people write
  it. On the sender's machine with their subscription, no company API key is in the run; the run can
  still read what the machine's other sessions hold, including the main Redis token
  ([17](../../design/17-harness-machines.md)). If the user keeps the sandbox, a task-run sandbox has
  a network policy that allows only Anthropic's API, the site and package registries; the API key
  is added by the policy outside the sandbox; the runner reaches Redis only through a relay limited
  to its own session; and sandbox runs queue at 3 per sender and 10 per board.
- **Endings.** Finished work moves to In Review only when nobody moved the task since; a failure
  puts the status back the same way; Stop keeps the status and offers to move it back. A person
  moving the task to Done or Canceled, deleting it, or disabling the sender stops the run.

### The task description

**Decided ([D153](../../design/decisions.md#d153)): like Linear's, saved as you type, with history,
one person at a time.** **Proposed ([P161](../../design/decisions.md#p161)): the details.**

- **The editor** is TipTap (already used by the composer), typed into directly with no Edit button:
  headings, bold, italic, strike, code, links, lists, checklists, code blocks, quotes, dividers,
  images and files by paste, drop or the / menu, @mentions and `#task` links, Markdown shortcuts,
  and a selection toolbar (a fixed toolbar above the keyboard at phone width). Tables come later.
- **Storage** stays Markdown in the root's text, so agents, the API and search read it as today.
  The description has its own revision, apart from the title and the files.
- **Saving** happens 800 ms after typing stops and at least every 5 s, and on blur, Escape and
  closing. A draft also stays in the browser until the server confirms it. A save inside an editing
  session is light: it locks only the task, writes no board event and sends only a small hint, so
  typing never slows the board.
- **One at a time.** Others see "Maya is editing…". When two saves cross, the editor merges changes
  that do not overlap with no dialog. Only overlapping changes show **Compare** (Theirs and Yours,
  with Keep mine, Use theirs, Edit theirs). The refused draft is always kept in history, so nothing
  is lost.
- **Version history**: one version per editing session (same author and session within 10
  minutes, with no refused save of that session since; each opening of the editor is a new
  session), conflict
  drafts and restores, each with its files, which stay stored while a version lists them; Restore
  saves an old version as a new one; board owners may delete a version that holds a pasted secret.
- **Who edits**: any person who may post in the task, the title too; person tokens and service keys
  with the description's revision; never a task run.

### Linked items on tasks

**Decided ([D154](../../design/decisions.md#d154)).** **Proposed
([P162](../../design/decisions.md#p162)): the details.**

One **Linked** section on every task view, as threads have, with four groups: **Blocked by**,
**Blocking**, **Related tasks** and **Threads**. Each row shows the status glyph (a task) or the
channel (a thread), the title and an unlink button. The add button is a menu: Link thread, Link
task, Blocked by, Blocking, New linked task, each opening the thread's picker filtered to the right
kind, with recent items and the linked thread's other tasks as suggestions. `Mod+Shift+L` opens it;
arrow keys move between rows, Enter opens, Backspace unlinks with Undo. Task rows on the Tasks page
show linked threads and the Blocked flag, the New task dialog has Link and Blocked by fields, and a
thread's panel shows each linked task's status and assignee. Storage stays as it is: links are
related, `task_needs` rows are blocked by and blocking. Anyone who may post in the task may change
them; a task run may not.

### Task fields and who may change them

**Proposed ([P152](../../design/decisions.md#p152)).**

- **Task keys** come with teams ([above](#teams)): `ENG-142`, accepted everywhere an ID is; Mod+.
  copies the key and Mod+Shift+. a branch name such as `maya/eng-142-fix-login`.
- **Priority** (Decided, [D157](../../design/decisions.md#d157): in this release; Proposed, P158:
  built in the task status work).
  `tasks.priority`: 0 none, 1 urgent, 2 high, 3 medium, 4 low (Linear's numbers and order), with
  Linear's icons, a picker in the task header and rows, the `P` key, sort, group and filter on the
  Tasks page, the HTTP API and MCP fields, `task.priority_changed` events and history rows
  ([04: Priority](./04-tasks.md#priority)).
- **Due dates.** `tasks.due_on`. The chip turns orange within 7 days and red when due today or
  late. The assignee gets a `due` inbox item on the morning it is due, in their time zone. Dates
  can be typed as "fri" or "next week" (the `chrono-node` package) or picked (`@daypicker/react`,
  which T3 Code uses).
- **Labels with colors.** Table `task_labels (board_id, key, value, color, description)` and a
  "pick one" flag per key, so `type=bug` and `type=feature` are a group. Labels are still stored
  as `key=value` on the root, so agents' label filters keep working.
- **Sub-tasks.** `tasks.parent`: no cycles, same board. A parent shows its sub-tasks and "3 of 5
  done". Pasting several lines makes one sub-task each. Batches accept a parent by key. Blockers
  stay separate: they order work, sub-tasks group it.
- **Duplicates.** A link kind `duplicate`: "Mark as duplicate of ENG-12" cancels with reason
  `duplicate` and links the two, in the Linked section.
- **Follows on tasks.** Creator, assignee, commenters and mentioned people follow automatically,
  and anyone may follow or unfollow in the task's header. A follower hears about a task's important
  changes even when nobody replies, as a Linear subscriber does: done or canceled, a blocker done
  or canceled, and a run that failed. Status moves between open statuses and field changes show only
  in the task's history ([P148](../../design/decisions.md#p148)).

**Who may do what:**

| Action                                                   | Today                                     | People (signed in, or with a token)                                                        | A task run                                                       |
| -------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Move the status                                          | The task's owner or a board owner         | Any member who can post in the task scope. Out of Triage, once teams exist: a team member. | In Progress and In Review only, on its own task while it is open |
| Assign                                                   | Only to the caller's own person or agents | Any listed person, or nobody                                                               | Never                                                            |
| Edit the title or description                            | The author                                | Any member, with the revision they started from                                            | Never                                                            |
| Change priority, due date, labels, project, parent, team | The task's owner or a board owner         | Any member who can post in the task scope                                                  | Never                                                            |
| Change blockers and links                                | The owner                                 | Any member who can post in the task scope, by `add` and `remove`                           | Never                                                            |
| Send to agent                                            | —                                         | People in the web app with a machine of their own ([above](#send-to-agent))                | —                                                                |
| Delete                                                   | The author or a board owner               | As today (message delete); deleting a root cancels the task and stops its run              | Never                                                            |

Services follow their grants: `post` on the task scope lets them do what a person may.

### Agent tokens

**Proposed ([P155](../../design/decisions.md#p155)).** Today a personal token acts as its person,
and the `X-Board-Profile` header only names the agent (`tokenCaller` in `lib/caller.ts`), so an
agent that leaves the header out gets the person's rights. So a personal token has a kind, stored
as `tokens.scope`:

- **Agent token**, the default and what the plugin setup uses. It is made for one or more agent
  profiles, such as `claude`. A request acts as the profile its `X-Board-Profile` header names,
  which must be one of them, else `403 profile_not_allowed`, or as the token's first profile when
  the header is missing. It never reads direct messages (D152), reads only the files its own actor
  uploaded or a message it can read carries, never sees its person's drafts, and can't make tokens.
  It never carries its person's owner or admin role. The routes for owners and admins need a
  signed-in session or a full token: the audit log, the export, the Linear import, listing and
  revoking others' tokens, people's email addresses and workspace settings.
- **Full token**, made on purpose after a warning, for a person's own scripts. It acts as the
  person.
- **Run token**, made by the server for one task run and never by a person
  ([Send to agent](#send-to-agent), [04](./04-tasks.md#task-runs)).

Today's tokens become agent tokens after a [learning
period](../../design/02-glossary.md#code-and-services) of 30 days, counted on each deployment.
During it a migrated token keeps what today's tokens can do, and is refused every action this plan
adds for people, with a message that says to send the profile header or make a full token. It
records each profile it is used with. Ten days before the end its person gets an email and a banner
to choose its profiles; at the end it keeps the chosen profiles, or those it recorded plus `claude`
and `codex`. A refused profile answers `403 profile_not_allowed`, and the token list offers
**Allow**. Token expiry and owners' token control come later ([People and admin](#people-and-admin)).

### Views and planning

**Proposed ([P153](../../design/decisions.md#p153)).**

| Feature                     | What a person or agent can do                                                                                                                                                                                                                                                                                                                                                                                                                                         | Size                      | Wave                                                                                                                 |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Server-side lists           | Lists, counts and filters run in SQL with cursor paging, one status group at a time, so every task is reachable and counts are exact. Find runs on the server.                                                                                                                                                                                                                                                                                                        | L                         | The task status work                                                                                                 |
| My Tasks                    | A page with Assigned, Created and Following tabs, the tasks your runs work on, and counts of late and blocked tasks.                                                                                                                                                                                                                                                                                                                                                  | S                         | Views and planning                                                                                                   |
| Mod+K actions               | With a task open, Mod+K lists its actions first: status, priority, assign, labels, Send to agent, copy link; later due date, copy key, mark duplicate.                                                                                                                                                                                                                                                                                                                | M                         | The task status work                                                                                                 |
| Create from a message       | "Create task from message" in a message's More menu, with the text as the description and a link back that opens that exact message, even deep in a long thread. From a private channel, the dialog says everyone on the board will see the task, and starts with only the link.                                                                                                                                                                                      | S                         | Views and planning                                                                                                   |
| Filters                     | `F` opens a type-ahead filter menu: team, status, assignee, creator, priority, labels, project, due date, blocked, agent running or failed, has pull request, created and updated ranges. Filters show as chips and live in the URL. The HTTP API and MCP take the same filter language.                                                                                                                                                                              | M                         | Status, priority, assignee, label, blocked and agent filters in the task status work; the rest in Views and planning |
| Display options             | Shift+V: group by team, status, assignee, priority, project, label or none; order by manual, priority, updated, created or due date; show completed; sub-tasks nested, flat or hidden; choose visible properties.                                                                                                                                                                                                                                                     | M                         | Group by status or priority and sort by priority in the task status work; the rest in Views and planning             |
| Kanban layout               | **Open in this plan's order**: Shift+B switches between the list and status columns. Dragging a card changes that field at once.                                                                                                                                                                                                                                                                                                                                      | L                         | Views and planning                                                                                                   |
| Saved views                 | Save filters and display options as a named view, personal or shared; star it into the sidebar; copy its link. Agents list views and read a view's tasks by name.                                                                                                                                                                                                                                                                                                     | M                         | Views and planning                                                                                                   |
| Changing many tasks at once | **Decided ([D158](../../design/decisions.md#d158))**: in this release. **Proposed ([P153](../../design/decisions.md#p153))**: a row's checkbox or `x` selects, Shift+click and Shift+arrow extend, Mod+A selects all. A bar sets status, assignee, priority and labels, with Cancel; `S`, `A`, `P` and `L` act on the selection. One request with a result per task, so some can fail; one Undo reverts the batch. Project and due date join when those fields exist. | M                         | Its own pull request in the task status work ([04](./04-tasks.md#changing-many-tasks-at-once))                       |
| Undo                        | Status, assignee and field changes show Undo; Undo is a real reverse write that the server refuses when someone changed the task since. Mod+Z gives the same Undo, as in Linear.                                                                                                                                                                                                                                                                                      | S                         | The task status work                                                                                                 |
| Peek                        | Space opens the focused task over the list; `j`/`k` move inside it.                                                                                                                                                                                                                                                                                                                                                                                                   | S                         | Views and planning                                                                                                   |
| Triage view                 | Each team's Triage, with a sidebar count and the focused task's panel open beside the list. `1` accepts (to Todo), `2` declines with a reason, `3` marks a duplicate, `h` snoozes.                                                                                                                                                                                                                                                                                    | S                         | With teams                                                                                                           |
| Templates                   | Board templates prefill title, description, priority, labels, assignee and sub-tasks. A default "Agent task" template has sections for context, acceptance criteria and how to test.                                                                                                                                                                                                                                                                                  | S                         | Views and planning                                                                                                   |
| Pull request links          | Pull request links in a task's chat become chips with the repository and number. With a GitHub App (**Open, [O75](../../design/decisions.md#o75)**), a pull request that names the task key links itself, chips show live state, and each team turns on the status moves it wants.                                                                                                                                                                                    | S (M with the GitHub App) | Views and planning                                                                                                   |
| Projects                    | A project groups tasks toward a goal: lead, members, status, dates and progress.                                                                                                                                                                                                                                                                                                                                                                                      | M                         | Views and planning                                                                                                   |
| Cycles and estimates        | **Open ([O74](../../design/decisions.md#o74)).** Optional per team.                                                                                                                                                                                                                                                                                                                                                                                                   | M                         | Views and planning                                                                                                   |
| Export                      | Export any view as CSV.                                                                                                                                                                                                                                                                                                                                                                                                                                               | S                         | Views and planning                                                                                                   |

### How it fits the code

- **Statuses.** `tasks.status`, `status_changed_at`, `completed_at`, `canceled_at`; the assignee
  column holds a person. `lib/tasks.ts` holds `updateTask` and `setBlockers`. One update call, `ops.updateTask { id, status?, assignee?, title?, titleRevision?,
  expectStatus?, expectAssignee? }`, serves the web app, `POST /tasks/<id>/update` and MCP
  `update_task`; later fields (priority, due date, labels, project, parent, team) join it. Each
  change is a `task.status_changed` or `task.assigned` event, which feeds history.
- **Server-side lists.** `listTasks` in `lib/reads.ts` runs one SQL query per status group with
  keyset cursors, plus one grouped count query, and a `q` filter that uses the task search of
  `lib/search.ts`. Index `(board_id, status, updated_at desc, n)`.
- **Task runs.** `packages/backend/src/taskRuns.ts` keeps each run (`task_runs`) and its tokens;
  the web app's server starts chat turns for it (`server/chat-api.ts`, `workflows/chat-turn.ts`);
  the harness provider gives Claude Code the board's MCP server for a run. [04: Task
  runs](./04-tasks.md#task-runs) has the run scope.
- **The description.** `lib/description.ts` saves it with its own revision and keeps
  `task_description_versions`; `features/tasks/description/` holds the editor.
- **Create from a message.** The task keeps the source message's number in `tasks.source`; its
  link back opens that message for a reader who can read it.
- **Manual order.** `tasks.sort_key`, a fractional index from the `fractional-indexing` package.
- **Saved views, projects, templates, pull request chips**: tables `task_views`, `projects`,
  `project_links`, `task_templates`, `task_external_links`.
- **Drag.** `@dnd-kit`, the package T3 Code uses (D70, D73). Every change goes through
  `data/optimistic.ts`, so it shows at once and rolls back with a toast if refused.

### Keys for tasks

**Proposed (P149).** `c` new task (on a channel page, focus decides: inside the task panel a new
task, elsewhere a new thread; Mod+K → New task works everywhere); `j`/`k` move; `o` or Enter open;
`s` status (then `1`–`6`); `a` assign; `i` assign to me; `l` labels; Mod+Shift+Enter Send to
agent; Mod+Shift+L add a link; Escape leaves the description, a second Escape closes the panel;
`p` priority (then `0`–`4`); `x` select, Shift+click and Shift+arrow extend, Mod+A selects all, and
`s`, `a`, `p`, `l` act on the selection. Later: Space peek; Shift+D due date; Shift+P project; Shift+C new
sub-task; Mod+. copy key; Mod+Shift+. copy branch name; Shift+B kanban; Shift+V display options;
`f` filter; Alt+V save view; Mod+Z undo; `1`/`2`/`3`/`h` in the Triage view. Opening a task never
puts the cursor in the description, so these keys work at once.

### Importing from Linear

**Open ([O78](../../design/decisions.md#o78)).** If the user takes the recommendation, an owner
imports one Linear team's open work before that team moves to the board:

- **What comes.** Every issue not completed or canceled, with its key, title, description,
  status, assignee, creator, priority, due date, labels, parent, relations and dates. Each Linear
  status goes to the board status of the same category. Each issue's comments become replies in the
  task's chat, in order, with an "Imported from Linear" mark. Linear-hosted images are copied into
  the files bucket. Every imported description starts with the issue's Linear link.
- **Keys.** The import goes into a team with no tasks yet, whose prefix is the Linear team's. Each
  task keeps its Linear number, and the team's counter starts above the highest number the Linear
  team ever gave.
- **People and relations.** Creators, assignees and comment authors are matched to board people by
  email; anyone not found becomes the importing owner, named in the description. A blocking
  relation between imported issues becomes "blocked by"; a blocker outside the import is named in
  the description with its Linear link.
- **Over the board's limits**, an issue is fitted, never refused: long titles are cut with the whole
  title in the description, long text carries the whole text as a Markdown file, and labels are
  fitted to the label rules.
- **A quiet arrival.** The import is not news: no push and no email for imported assignments.
- **Running it.** An owner-only page in Settings → Teams. A Vercel Workflow run does the work; the
  Linear key is kept encrypted in Redis for 24 hours, never as a workflow argument. A table
  `task_imports` makes a retry safe. Size L, after teams.

### Acceptance checks

1. On the load-test board's 20,000 tasks, every status group's count matches its rows when paged
   to the end, Done shows the newest finished tasks first, Find finds a task on no loaded page, and
   scrolling 5,000 rows meets the speed standard.
2. After the switch, every task has a status and a person or no assignee; a task that was held shows
   its history row; the Inbox did not turn every assigned task unread.
3. A member moves any task to any status and assigns any listed person; a move into In Progress
   with no assignee assigns the mover; Undo puts it back, and Undo after someone else's change is
   refused.
4. A blocked task can be moved to Done, with a toast naming its open blockers.
5. Old claim routes answer `410 removed`, and the MCP `claim_task` answers the removal text.
6. Send to agent on a task, on the sender's own machine with their subscription: the status goes In
   Progress, the agent's replies and a file appear in the chat, and the task ends In Review, never
   Done. The agent asks a question and waits; a reply continues it in the same folder. Stop keeps
   the status and offers to move it back.
7. A run on the sender's machine cannot read a private linked thread, another task or a direct
   message, cannot set Done, and cannot edit a message the sender's own agent wrote. Only if the
   user keeps the sandbox (O80), with the sandbox switch on for dev: a run on the sandbox sees a
   placeholder API key, and other hosts are blocked.
8. A member with no machine sees Send to agent disabled with how to set one up; a member with a
   machine sends; the menu offers only the sender's machines while the sandbox switch is off.
   Settings → Agent runs lists the board's runs.
9. The description: Markdown shortcuts, a pasted image, a checklist, a mention; saved after 1 s;
   two tabs that change different lines merge with no dialog; the same line shows Compare; history
   restores a version with its image; renaming the task never causes a conflict.
10. Linked items: blocked by, blocking, related tasks and threads are added, opened and removed from
    the task, from the keyboard, and a thread shows its linked tasks' statuses.
11. `MAIN-142` works in the URL, Mod+K, search, a message chip, the HTTP API and MCP, once teams
    exist.
12. At phone width the task header, the Send to agent sheet, the description toolbar, Compare's
    tabs and the bar for many selected tasks work.
13. Priority: `P` sets it from the keyboard; sorting by priority puts Urgent first and No priority
    last; grouping by priority pages each group with a count that matches its rows; the filter,
    the HTTP API and MCP take it; each change shows a history row.
14. Changing many tasks at once: select with a checkbox, `x`, Shift+click, Shift+arrow and Mod+A;
    the bar changes status, assignee, priority and labels for all selected tasks in one call; a
    deleted task in the selection fails alone while the others change; one Undo reverts the rest
    and leaves a task someone changed since.

## Files and uploads

**Proposed ([P144](../../design/decisions.md#p144), [P145](../../design/decisions.md#p145)).**
Storing uploads in S3 is Decided (D142). The rest of this section is how. It replaces the
upload path planned in [03](./03-model.md#attachments) (bytes through the board's API) and keeps
its rules: upload first, then attach by ID; at most 10 per message; a post may carry only files
its principal uploaded or can already read, narrowed below.

Two words: a **file** is an upload stored in S3 with a row in the `files` table; an
**attachment** is a file carried by a message ([glossary](../../design/02-glossary.md#board-proposed-plan-d64)).

### What people and agents can do

- Attach files to any message: a thread's opening post or reply, a task's description or chat, a direct
  message. With the attach button, by pasting, or by dropping anywhere on the panel (a
  full-panel drop target appears). A message may be only files, such as a screenshot with no
  text: today both the composer and `postMessage` refuse empty text.
- See each file upload with a progress bar and Cancel. Text stays editable. Send works at once
  in a thread's or task's message box: the message shows in the thread as a
  [waiting send](../../design/02-glossary.md#board-proposed-plan-d64) and posts when its files finish (Proposed); the New thread and New task dialogs and the message
  editor wait for the uploads before they post.
- See images inline at their real shape with a blurred placeholder, so the timeline never jumps;
  several images show in justified rows, every one of them and none cropped. Open them in a
  full-screen viewer with arrows, swipe, zoom, download and keyboard keys. Video (`.mov` from Macs
  and iPhones too) plays inline at its real shape, and audio plays inline. PDFs open in the
  browser's own viewer. Code, logs, JSON, CSV and Markdown show their first 12 lines, highlighted,
  in a box of reserved height, with Expand to 200. Other files show as a card with an icon, name,
  size and type. Hovering a file shows Download, Open and Copy link.
- Open any file on its **file page**, `/files/<id>`, an address that never expires: reloading
  it, bookmarking it or pasting it to a teammate works for anyone who can read the file. It
  shows who shared the file, where and when, with Open in thread, Download and Copy link; a PDF
  in the browser's viewer; an image with zoom; video and audio in larger players; text in full
  (up to its first 5 MB) with line numbers, Wrap and Copy, highlighted up to 64 KB; any other
  file as a card with Download. Anyone else sees "This file doesn't exist or you can't see it.".
  A PDF's frame gets one fresh link and keeps it, so the reader keeps their page; Reload over the
  frame gets a new link when the PDF didn't show.
- Find every file shared in a channel, on a task or anywhere they can read in a **Files** list,
  sorted and filtered by kind, by who shared it and by name, and later with `has:file` in search.
  The list opens in the right panel from the channel's top bar, the channel details (its 5
  newest files), a task's "Show all" and Mod+K's Files (all files). On a channel page it
  switches between This channel and All channels. The Images filter shows a grid of thumbnails.
  Open in thread puts the thread in the panel with the message flashed; its Back brings the list
  back with its filters and scroll, and focus on that row.
- See a task's chat files under its description, in "Shared in the chat": up to 5, then Show all. The
  description's own files show only under the description, so no file shows twice.
- Upload a profile photo with a crop step, and replace or remove it.
- Agents upload logs, screenshots and diffs, and download files, through the HTTP API and MCP.

### Where files live

| Setting       | Value                                                                                                                                                                                                                                                                                                                                                                                                                                   | Why                                                                                                                                                                  |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Buckets       | `factory-files-dev` and `factory-files-prod`, one per environment. Names start with `factory-` because the AWS account is shared with other Birdwatch work. S3 names are global: if one is taken, we add `-bw`.                                                                                                                                                                                                                         | Dev and production never share data.                                                                                                                                 |
| Region        | `us-east-2` (Ohio)                                                                                                                                                                                                                                                                                                                                                                                                                      | Next to the Neon databases and the `cle1` functions (P130). The `AWS_REGION` of `us-east-1` in `.envs` is only the command line's default; setup passes `us-east-2`. |
| Public access | S3 Block Public Access, all four settings on. Object ownership "bucket owner enforced", so ACLs are off.                                                                                                                                                                                                                                                                                                                                | Nothing is ever public. Every read goes through an access check.                                                                                                     |
| Encryption    | Default encryption with S3-managed keys (SSE-S3), plus a bucket policy that refuses requests without TLS.                                                                                                                                                                                                                                                                                                                               | Encrypted at rest and in transit at no extra cost. Customer-managed keys are left out.                                                                               |
| Versioning    | Off.                                                                                                                                                                                                                                                                                                                                                                                                                                    | Deleting a file must really delete it, as deleting a message deletes its text.                                                                                       |
| CORS          | Allowed origin: only that environment's site (`https://dev.factory.birdwatch.com` or `https://factory.birdwatch.com`). Methods `POST`, `GET`, `HEAD`. Headers `content-type`, `range` and `x-amz-*`. Exposes `ETag`. Max age 1 hour.                                                                                                                                                                                                    | The browser uploads to S3 and reads text previews from it; no other site can.                                                                                        |
| Lifecycle     | Abort unfinished multipart uploads after 1 day, and delete objects under `incoming/` after 1 day.                                                                                                                                                                                                                                                                                                                                       | Guards; uploads are single requests, and finished files leave `incoming/`.                                                                                           |
| Object keys   | `incoming/<board id>/<file id>` while uploading, then `attachment/<board id>/<file id>/<name>`, `avatar/<person id>/<file id>/<name>` (the name last, so a PDF viewer titles the PDF by its name; files uploaded before this key format keep `attachment/<board id>/<file id>` and `avatar/<person id>/<file id>`, so their PDFs are still titled by the file ID), `emoji/<file id>`, `preview/<file id>.webp`, `export/<file id>.zip`. | One prefix per purpose, so the role's rights and any scanning can be limited by prefix. No signed form ever names a final key.                                       |

**Open.** Whether to move the older files to the key that ends in their name. A one-off job would
copy each object to `<prefix>/<file id>/<name>`, update `files.key`, then delete the old object, on
dev first and then production. Until then, check a PDF's title with a fresh upload.

### How the web app reaches AWS

**Proposed (P145).** The admin key never goes on Vercel (D144). The web app gets short-lived AWS
credentials through Vercel's OIDC federation instead, as Vercel documents for S3 (read
2026-12-20).

- **The identity provider in AWS** for Vercel's team issuer, `https://oidc.vercel.com/birdwatch-team`,
  with the audience `https://vercel.com/birdwatch-team`, already exists in the Birdwatch account
  and is shared with other Birdwatch work. The template reuses it by its ARN and never creates it.
- **One role per environment**, `factory-web-dev` and `factory-web-prod`. Each role's trust policy
  requires `aud` to be the team's audience and `sub` to be exactly
  `owner:<team slug>:project:<factory-dev or factory>:environment:production`. Both Vercel
  projects deploy as their production environment (D80), so the dev role trusts only the
  `factory-dev` project and the production role only `factory`.
- **The role's only rights:** `s3:PutObject`, `s3:GetObject`, `s3:GetObjectTagging` and
  `s3:DeleteObject` on `arn:aws:s3:::factory-files-<env>/*`. No listing, no other bucket, no other
  service. Sessions last 1 hour.
- **Vercel settings, none of them secret:** `AWS_ROLE_ARN`, `FILES_BUCKET` and `FILES_REGION`
  (`us-east-2`). The code passes `FILES_REGION` itself, because Vercel sets `AWS_REGION` to the
  function's own region.
- **The code:** `new S3Client({ region, credentials: awsCredentialsProvider({ roleArn }) })`.
  `awsCredentialsProvider` comes from `@vercel/oidc-aws-credentials-provider` (4.0.5 on npm on
  2026-12-20), which needs `@aws-sdk/credential-provider-web-identity`. The backend's
  `@vercel/functions` 4.0.1 still re-exports it from `@vercel/functions/oidc` as deprecated; we
  use the standalone package.
- **Setup is a checked-in CloudFormation template**, `scripts/aws/factory-files.yaml`, deployed
  per environment from a terminal with the `factory-admin` key (`aws cloudformation deploy
  --region us-east-2`, stacks `factory-files-dev` and `factory-files-prod`). It creates the
  bucket with every setting above and the role. Anyone can review it, run it again or delete it.
  [Access to AWS](../../aws-access.md#files-buckets-and-the-web-apps-role) has the commands. Both
  stacks exist, and both Vercel projects have the three settings.
- **Fallback, only if OIDC can't be used:** an IAM user per environment with the same narrow
  policy, its key stored as a sensitive Vercel variable. It is a long-lived key that must be
  rotated, so it is not the plan.

**Packages (D70):** `@aws-sdk/client-s3` (head, ranged get, delete, tagging),
`@aws-sdk/s3-presigned-post` (upload forms), `@aws-sdk/s3-request-presigner` (download links),
all 3.1194.0 on npm on 2026-12-20; `@vercel/oidc-aws-credentials-provider`; `file-type` (reads a
file's real type from its first bytes); `image-size` (an image's width and height); `sharp`
(image previews); `thumbhash` (the blurred placeholder).

### The upload flow

1. **Start.** The browser calls `files.startUpload { board, name, type, size, idempotencyKey?,
   media? }` (agents: `POST /api/v1/boards/<b>/files`). `media` holds the width, height and
   length a browser read from a video or audio file, kept only as display hints. The server
   checks that the caller may post on the board, the size and the caps
   ([Limits](#limits)), cleans the name (no control or bidirectional characters, so a name cannot hide its real extension), normalizes the type and inserts a `pending` row. It signs
   an S3 upload form with `createPresignedPost`: the exact `incoming/` key,
   `content-length-range` fixed to the declared size, `Content-Type` equal to the declared type,
   and an expiry of the file's form lifetime: 10 minutes up to about 23 MiB, then long enough
   for an upload at about 0.33 Mbit/s, at most 50 minutes (about 43 minutes for 100 MiB). It
   returns `{ id, state: "pending", url, fields, expiresAt }`. A retry with the same
   idempotency key, while the file is still `pending`, gets a fresh form for the same file ID,
   not the stored one, whose time may be over; once the file is ready, the retry gets
   `{ id, state: "ready", file }`. So an upload interrupted by a
   reload, or queued offline, can always finish. Once a pending file is cleaned up, 24 hours after
   its start ([below](#deleting-and-cleanup)), a retry answers `410 upload_expired`. The offline
   queue then starts the upload again, with a new key, from the bytes it kept, and the message
   keeps its own idempotency key.
2. **Upload.** The browser posts the file straight to S3, so the bytes never pass through a Vercel
   function and its 4.5 MB request limit never applies. It uses `XMLHttpRequest` for upload
   progress. Cancel aborts it.
3. **Finish.** The browser calls `files.finishUpload { id }` (agents: `POST /files/<id>/finish`).
   A server action reads the object's size (it must match) and its first 64 KB: `file-type` checks
   the real type, and `image-size` reads an image's width and height, turned for EXIF
   orientations 5 to 8, so the message reserves the right box before the preview exists. A file
   that claims to be an image, a video, audio or a PDF and isn't becomes
   `application/octet-stream` and never shows inline. A text type (from the declared type or the
   name, such as `Dockerfile`) is kept only when the bytes are UTF-8 with no NUL; a text file
   also records how many of its first lines it has, up to 12, for the card. The server then
   copies the object to its final key, which no signed form names, with `CopySourceIfMatch` set to
   the ETag it read at the check, so the copy fails if the object changed in between, and finish
   asks for the upload again. The signed form stays valid for its form lifetime, and a new post to
   the same key replaces the object (whether a form is single-use is **unverified**), so without the
   copy the uploader could change the bytes after the check. Before it reads the bytes, finish
   claims the upload in Postgres for the ETag it read: only a pending file that no finish
   claimed, or one claimed for the same ETag, can be claimed. So bytes posted again with the same
   form never reach the final key once a finish claimed other bytes or the file is ready: such a
   finish answers the file when it is ready, else `409 upload_incomplete`. A finish that fails
   gives its claim up, so the next finish can check new bytes. Two finishes of the same bytes at
   once give one file, and both get the same answer; a finish whose upload another finish already
   removed answers the file too. The row becomes `ready` with the size and the copy's ETag; only
   then is the `incoming/` object deleted, so a finish that fails after the copy simply runs
   again. A finish that loses a race with cleanup answers `410 upload_expired`, and the purge job
   removes the copy it made. A finish that died between its claim and its end leaves the claim:
   a later finish of the same bytes still works, while new bytes need a new upload. Previews are
   made after the response (below).
   A person can also **discard** uploads they no longer want (`files.discardUploads { ids }`):
   their own pending files, and their own ready attachments that no message carries, become
   `deleted`, and the minute job removes their objects. A discarded upload stops counting toward
   the caps at once.
4. **Attach.** A post, a reply, a task create or an edit carries `attachments: [id]`, at most
   10, each once, in order, with or without text. A message needs text or a file; a root with no
   title and no text takes its first file's name as its title. Inside the board write, the server
   checks that each file is an `attachment` file, ready, on the same board and not blocked by a
   scan, and was uploaded by the caller's principal (its own actor, for an agent token; for a
   service, only by the key the caller uses, so a later key of the same service never inherits an
   earlier key's uploads), or is already carried by a live message in the same channel (the exact
   path, never a parent or a child) or direct message, or on the same task. The caller's own file
   that is still uploading answers `409 file_not_ready`; any other file answers
   `404 file_not_found`, so an ID never reveals a file, not even its name. The write gives each
   checked row a new row version (an update that changes nothing), not just a lock. A discard or a
   cleanup job that read the file as unused before the write committed then fails with a
   serialization error and runs again, seeing the new carrier; while the write runs, the cleanup
   jobs skip the row. So a file is never attached and cleaned up at once.
   The uploader may post their own file anywhere they can post. Reusing a file someone else
   uploaded never crosses from one channel, direct message or task to another, so it never widens
   that file's audience, even if guests see only some tasks
   ([O77](../../design/decisions.md#o77)). One exception: "Create task from message" may carry
   the source message's files, when the creator can read it, on an explicit click after its note
   that everyone on the board will see them. Otherwise, to pass on someone else's file, a person
   shares its message, whose card shows the file only to readers of the original. The write
   stores rows in `message_files` and adds the file IDs, never names or content, to the
   `message.posted` event, so a deleted file's name never stays in the log. An edit's
   `attachments` is the message's full new list: files it adds pass the same checks, and files it
   drops lose this message as a carrier ([below](#deleting-and-cleanup)). `message.edited` carries
   the new list of IDs when it changed. A task description's files follow the description's own
   save and its history ([The task description](#the-task-description)).
5. **Read.** Message views carry `attachments: [{ id, name, type, size, width, height,
   durationMs, animated, hasAlpha, lines, placeholder, preview, scan }]`, read in one query per
   page, only when the message carries a file, and never on a deleted message. An activity or
   inbox row for a message with no text reads "Shared report.pdf" or "Shared 3 files".
   `files.listFiles` is the Files list: one row per file per live message that carries it, with
   the message's ID, root, channel, author and time, in a channel, on a task (`root`; `chatOnly`
   leaves out the description's own files) or, with neither, everywhere the caller can read; filtered
   by kind (`image`, `media`, `pdf`, `text`, `other`), by who shared it (`by`) and by name (`q`,
   each word the start of a word in the name), sorted newest first, oldest first or by name, 50
   to a page (at most 100). Every mode checks each row against the read rule too, so a wrong
   scope never widens the list. `files.describe { id }` gives the [file page](#what-people-and-agents-can-do)
   the file, its board and the newest live message carrying it that the caller can read.

### The tables

**Proposed (P144).** A new numbered migration adds:

| Table                | Columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Notes                                                                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `files`              | `id` (`att_` and 16 random base32 characters, as in 03), `board_id` (null for profile photos), `purpose` (`attachment`, `avatar`, `emoji`, `export`), `key` (unique), `name`, `declared_type`, `type`, `size`, `etag`, `width`, `height`, `duration_ms`, `animated`, `has_alpha`, `text_lines`, `placeholder`, `preview_key`, `preview_state` (`pending`, `ready`, `failed`, `none`), `preview_attempts`, `preview_tried_at`, `state` (`pending`, `ready`, `deleted`), `scan` (`off`, `pending`, `clean`, `threat`, `failed`), `uploaded_by` (actor), `principal`, `client_key` and `request_hash` (for retried starts), `form_expires_at`, `created_at`, `ready_at`, `deleted_at`, `purged_at` | Times are milliseconds, as in every table. Indexes for the caps, cleanup and preview retries, and a full-text index on `name`. Migration `0007_files.sql`. |
| `message_files`      | `board_id`, `n`, `file_id`, `position`, `channel`, `root`, `shared_by`, `created_at`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | One row per attachment. A file may be carried by more than one message (03's rule).                                                                        |
| `people.avatar_file` | a file ID                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | The profile photo. `auth_user.image` stays unused.                                                                                                         |

Each new table gets a row type in `packages/backend/src/db/rows.ts`. Backend tests use a fake S3
store (`src/test/memoryFiles.ts`), as they use a fake SendGrid.

Without `AWS_ROLE_ARN`, `FILES_BUCKET` and `FILES_REGION`, the server has no file store: uploads
are off, every file function answers `503 files_not_set_up`, `files.settings` answers
`{ enabled: false }`, and the file jobs do nothing.

### Access and download links

**Proposed (P144).**

| Purpose                     | Who may read it                                                                                                                                                                                                                                                                                                                                                               |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Attachment                  | Anyone who can read a live message that carries it: its channel (private channels and direct messages answer "not found" to others), or the task scope for tasks (everyone on the board). The uploader's principal, always, as 03 says; for an agent token, only the uploader's own actor; for a service, only the key that uploaded it, not a later key of the same service. |
| Profile photo, custom emoji | Anyone signed in. A profile photo only as its preview (the crop), and only while it is the photo of a person who is not disabled: its original, an upload nobody took and a disabled person's photo answer "not found". Token holders read custom emoji, but not profile photos yet: the token file route belongs to one board, and a photo has none.                         |
| Export                      | Only the person who asked for it, signed in or with a full token.                                                                                                                                                                                                                                                                                                             |

- **Downloads go through the app.** `GET /api/files/<id>` (session) and
  `GET /api/v1/boards/<b>/files/<id>` (token) check access and answer `302` to an S3 link that
  lasts 5 minutes, with `Cache-Control: private, max-age=240`. `?download=1` forces a download;
  `?link=1` answers the link as JSON instead of a redirect, for the MCP tool. A file that is
  missing, deleted or hidden answers `404`, never `403`, as messages do. The video player asks
  for a new link when the old one fails, so seeking still works after 5 minutes.
- **Previews are cached briefly and checked again.** `?preview=1` streams the small WebP preview
  from the app, after the same check, with an `ETag`. A message image has
  `Cache-Control: private, max-age=300, stale-while-revalidate=86400`: for 5 minutes the browser
  uses its copy; after that, for up to a day, it shows its copy at once and asks again in the
  background (Proposed). The app checks access and answers `304` with no body, so a revisited
  channel never downloads its images twice; when access is gone, the app answers `404` and the
  browser drops its copy, so someone who lost access sees an image at most once more. A profile
  photo has `private, max-age=31536000, immutable`, because a new photo is a new file. Every
  preview also has `Vercel-CDN-Cache-Control: no-store`: Vercel's CDN never stores one, and it
  passes `Cache-Control` to the browser unchanged (with `Cache-Control` alone, it strips
  `stale-while-revalidate`). Signing out and signing in both send
  `Clear-Site-Data: "cache"`, so the next person on a shared browser sees nothing from the last,
  even when the last session expired or was ended from another device. Signing in, signing out
  and being sent to the sign-in page all load a new page. Chromium can still keep images in the
  open tab's memory past `Clear-Site-Data`, so every file address in the web app also carries the
  session's file tag (`?s=`, a hash of the session's ID from `GET /api/session`; the server
  ignores it): an address of one session never matches one of another, and the browser asks the
  server again (Proposed). A membership change on
  the personal live channel refetches that person's views, so previews they can no longer read
  leave the screen at once.
- **Nothing runs as a page.** Only PNG, JPEG, GIF, WebP and AVIF images, MP4 and WebM video,
  common audio and PDF are sent inline. Everything else, SVG and HTML included, is sent with
  `Content-Disposition: attachment` and the checked type (`application/octet-stream` when unknown),
  set on the signed link through S3's response overrides. S3 can't add `X-Content-Type-Options`
  to a signed link (AWS's GetObject docs, read 2026-12-20), so safety comes from the download
  disposition and from serving files on S3's host, never the app's, so a file can never run
  script on the app's origin.
- **Images in messages** are drawn by the attachment component from `/api/files/<id>?preview=1`, a
  link on the app's own origin. The Markdown image rule allows only the app's origin (P95), and
  the message Markdown shows an image of `/api/files/...` as a plain link: a file belongs in
  `attachments`, so a file linked only in text never shows inline for anyone, and is cleaned up
  after 7 days like any file no message carries.
- A link or form signed with the role's temporary credentials stops working when they expire.
  For each signature the code needs credentials that last for its lifetime plus 2 minutes (5
  minutes for a link, the form lifetime for a form) and fetches new ones when the cached ones end
  sooner, so a link or form never dies early.

### Previews

After a file is ready, a server action makes a 1,600-pixel WebP preview and a ThumbHash
placeholder with `sharp`, for PNG, JPEG, GIF, WebP and AVIF images up to 50 megapixels and 30 MB
(an animated image gets its first frame; HEIC and other images show as a file card). It also
records whether the image is animated and has transparency. Until then the message shows the
placeholder box at the right size. A file whose preview is made sends one live hint to its board,
once every image of its message is done; a file no message carries yet (still in the composer)
sends none, because its post sends its own. The minute job makes previews the first run missed and
retries a failed one, up to 3 tries in all. A try counts when it starts, so a run that dies at a
time or memory limit counts too. After 3 tries, or at once for an image over 50 megapixels, the
image shows as a file card. `sharp` loads with the first preview, not when the server starts, so
a server whose `sharp` can't load still serves the board and only previews fail. People and agents get the same previews. Video shows its
first frame through the browser (no server video work). Text previews read the first 64 KB from
S3 in the browser, through CORS, and highlight it with Shiki, which the chat already uses.

### Profile photos

**Proposed (P144).** A person changes only their own photo, in Settings → Account → Profile,
where a Photo row shows their avatar at 64 px with Upload photo (Replace photo once they have
one) and Remove photo. Owners removing someone else's photo waits for the admin roles;
meanwhile, disabling a person hides their photo everywhere until they are restored. The
browser refuses anything but a PNG, JPEG, WebP or GIF up to 10 MB before it uploads ("Use a PNG,
JPEG, WebP or GIF photo up to 10 MB."). A crop step follows: the photo in a round mask, opening
at a centre crop, with drag (or the arrow keys) to move it and a slider, the wheel or a pinch to
zoom (the arrow keys on the slider zoom by 0.25, as on the photo); it says "An animated image
becomes a still photo." when the GIF, PNG or WebP really has more than one frame (the browser
reads its bytes). A photo under
64 pixels on its short side is cropped to that whole side, where the person moves it. Save
uploads the original with a progress ring around the avatar.

The upload uses the same three steps as an attachment, with no board: `people.startPhoto` is
the upload start, and `people.setPhoto` with the file and the crop square (in the pixels of the
image after its EXIF rotation, at least 64 or the short side) runs the upload finish, makes the
256 × 256 WebP preview from that square before it answers, makes the file the person's photo,
deletes the original and deletes the old photo. Only the crop is kept: nobody reads the rest of
the picture or its EXIF data, such as a phone photo's location. An upload it refuses is deleted
at once. `people.setPhoto` with no file removes the photo. A load-test person has no photo.

Every person's avatar shows their photo over their initials, which stay while it loads and if
it fails; agents and services keep their bot tile. The signed-in pages read who has a photo from
`people.photos`, which leaves out disabled people, and a change reaches every open tab within a
second through the people channel.
A photo's preview is cached for a year, because a new photo is a new file.

### Limits

**Proposed (P144).** At most 100 MiB per file and 10 files per message. 03 says 10 MiB through the
board's API; going straight to S3 removes that reason. One signed form handles 100 MiB without
multipart uploads. Owners can lower the limit and block file extensions in Settings → Workspace.
A principal (a person with all their agent profiles) may have at most 20 upload forms that are
still valid and start at most 300 uploads an hour; over either, the start answers `429` with the
wait in `retryAfter`. Each upload start also counts toward an upload rate limit: 30 a minute per
token, 60 per principal, and 120 per person (counted but not enforced for people, as their other
limits are today). A file over the size limit is refused before it uploads, with the limit in the
message. The web app, the API and MCP count sizes in units of 1,024 and label them KB, MB and GB,
so the 100 MiB limit reads "100 MB" (Proposed). macOS counts in units of 1,000, so Finder shows a
bigger number for the same file: a 101 MiB file reads "101.0 MB" in the web app and 105.9 MB in
Finder.

### Deleting and cleanup

- **Deleting a message** removes its `message_files` rows in the same write. A file that no live
  message or pending scheduled message carries any more becomes `deleted`, and its object and
  preview are deleted from S3 right after the write commits. Every minute, a job (P129) removes
  the objects of files deleted more than 30 seconds ago that are still in S3, so nothing is left
  behind for more than about a minute, even a preview or copy made after the delete.
- **Removing an attachment in an edit** does the same.
- **Abandoned uploads:** the daily job deletes `pending` files 24 hours after their upload
  started, ready attachments that nothing has carried after 7 days, so a draft or an offline
  message keeps its finished files over a weekend, and profile photo uploads that nobody took
  after a day; one still uploading starts again ([above](#the-upload-flow)). All go with their
  objects. A week after a deleted file's objects are gone, the daily job forgets its row.
- **Replacing a profile photo** deletes the old one. **Erasing a person** deletes their photo.
- **Exports** are deleted 7 days after they are made.
- **Retention**, when an owner sets it (below), deletes old files with their messages.

### Malware scanning

**Proposed.** Scanning stays off: every file's `scan` is `off`, and nothing waits for a scan.

**Open ([O76](../../design/decisions.md#o76)), as an option.** Amazon GuardDuty Malware Protection
for S3 scans each new object and, with tagging on, tags it `GuardDutyMalwareScanStatus` with
`NO_THREATS_FOUND`, `THREATS_FOUND`, `UNSUPPORTED`, `ACCESS_DENIED` or `FAILED` (AWS docs, read
2026-12-20). It can run on its own, without turning on the rest of GuardDuty, and can be limited
to object prefixes. If we turn it on:

- It scans only the final prefixes, `attachment/`, `avatar/` and `emoji/`, never `incoming/`. So the copy at
  finish has no tags to carry, and the role needs no `s3:PutObjectTagging`.

- A new file's `scan` is `pending`. The uploader sees it at once; others see a "Scanning…" card in
  the right-sized box at once, with no preview or download, until the tag arrives. After finish,
  the server reads the tag every second for up to 2 minutes, after its response; when a result
  lands it stores it and publishes a live hint, so an open thread swaps the card for the preview
  within 3 s of the result. After those 2 minutes, the minute job reads the tag for any file
  still pending, so a late result shows within about a minute, and the download route reads it
  too. How long a scan takes is **unverified** and measured in the Files and images wave.
- `UNSUPPORTED`, `ACCESS_DENIED`, `FAILED`, or no tag 15 minutes after upload, count as "not
  scanned": the file opens for others with a **Not scanned** mark, and owners are told.
- `THREATS_FOUND` blocks the file for everyone: the message shows "This file was blocked by a
  malware scan", and the uploader and owners are told.
- A bucket policy also refuses reads of objects tagged `THREATS_FOUND`.
- It is billed per GB scanned and per object; re-read AWS's prices before turning it on.

### Agents

| Surface  | Calls                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP API | `POST /files` (start) → `{ id, url, fields, expiresAt }`; the agent posts the file to `url` (for example with `curl -F`, the file last); `POST /files/<id>/finish`; `GET /files/<id>` → `302` (`?link=1`: the link as JSON); `GET /files` lists files like the Files list; `attachments` on `POST /messages`, `POST /tasks` and edits. Built ([api.md](../../board/api.md#files)).                                                                                                                                                                                                                                                                                        |
| MCP      | `upload_file { name, type, text }` for text up to 50 KB, such as a log the agent wrote, which does all three steps; `start_upload` returns the form and a ready-to-run `curl` command for any file, then `finish_upload`; `download_file { id }` returns a 5-minute link and the file's details as JSON; `list_files` finds files by channel, task, kind, sharer or name; `reply`, `start_thread`, `create_task` and `edit_message` take `attachments` (and `send_direct_message`, when it comes); `read_thread` lists them. A model can't write a large file's base64 into a tool call, so files go through `curl`. Built ([agents guide](../../board/agents.md#files)). |

### The web app

The composer's tray of upload chips (T3 Code already has the composer attachment styles), paste
and drop handlers on the editor, justified image rows with the full-screen viewer, video and audio
players, text cards, file cards, up to 3 thumbnails and an attachment badge on topic cards, the
Files list, and a task's "Shared in the chat" section. All built from T3 Code's copied
components and owned code, never by editing the copied files. Today the web app shows files in
messages, attaches them from the message box, the message editor and the New thread and New task
dialogs, and lists them in the Files list and a task's "Shared in the chat" section
(`apps/factory/src/features/files/`, see the [code guide](../../webapp/README.md#files-in-messages)).

### Acceptance checks

1. Pasting a screenshot shows progress; the image shows in the thread within 2 s of the upload
   ending, for both people, with no layout shift. With scanning on, the other person sees the
   "Scanning…" card within those 2 s, and the image within 3 s of a clean result for 95 of 100
   uploads, without a reload; a test script reads the tag every 200 ms to time the result. A
   backend test with the fake S3 client shows a result that lands after 2 minutes picked up by
   the next minute job.
2. The network panel shows the file going to the S3 host, not the app.
3. Dropping 10 files uploads them together; one can be canceled; an 11th is refused before
   uploading. A 101 MiB file is refused before uploading, with the limit shown.
4. AWS command line checks: Block Public Access is on; encryption is `AES256`; CORS allows only the
   site; an unsigned request for an object gets `403`.
5. A person outside a private channel gets `404` for its file; a copied download link stops
   working after 5 minutes.
6. An SVG and an HTML file always download, never open.
7. After its message is deleted, the object is gone from S3 within a minute.
8. A pending upload older than 24 hours is gone after the daily job.
9. `vercel env ls` shows no AWS access key in `factory` or `factory-dev`; CloudTrail's event
   history shows `AssumeRoleWithWebIdentity` for the `factory-web-<env>` role. Object reads and
   writes are data events, which CloudTrail logs only when set up to.
10. An agent uploads a 20 KB log with `upload_file`, replies with it, and downloads it with
    `download_file`; a 20 MB file goes through `start_upload`, its `curl` command and
    `finish_upload`.
11. With scanning on, the EICAR test file ends blocked and can't be downloaded.
12. Posting different bytes with the same signed form after finish, or during it, changes nothing
    a reader sees. Two finishes at once give one file.
13. A message with only a screenshot and no text posts.
14. A revisited channel shows its images with no new download. After signing out and in as
    another person on the same browser, or after the first session is ended from another device
    and another person signs in, an image seen before no longer shows; after removal from a
    private channel, it leaves the open page at once and its link stops working within 5 minutes.
15. With two agent profiles of Maya's on separate agent tokens, neither reads the other's direct
    messages, and neither can download or attach a file Maya sent in a direct message with Toan.
16. A message with a screenshot is sent while the connection drops mid-upload. After a reload 15
    minutes later, when its form has expired, the queued message uploads the screenshot and posts
    with one file. A retried start after the file finished gets the same file. A laptop that
    loses its connection mid-upload on Friday and comes back on Monday uploads the screenshot
    again under a new key, after `410 upload_expired`, and posts the message once. When the
    browser's storage is too full to keep a 100 MiB file offline, or its kept bytes are cleared
    before the connection returns, the message comes back as a draft with its text and asks for
    the file again.

## People and admin

### Today

Email and password sign-in through Better Auth 1.7.30 with closed sign-up; invitations; password
reset; sign-in rate limits; owner and member roles; disable and restore; personal tokens and
service keys. Profiles are a name, handle, email and role, with initials for avatars. The audit
log table records sign-ins, role changes, disabling, invitations, tokens, private channel changes,
machines and new boards ([05](./05-identity-access.md#audit-log)), but no page shows it yet.
Tokens never expire, and owners can't revoke another person's personal token. Lists of people stop
at 500. Every person sees every board.

### What we add

**Proposed ([P154](../../design/decisions.md#p154), [P155](../../design/decisions.md#p155)).**

| Feature               | What a person or admin can do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Why                                                                | Size                          | Wave                       |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------- | -------------------------- |
| Profiles              | Photo, title, time zone (detected, editable). A profile card on any name or avatar: photo, title, local time, status, role, and for agents their person and what they are working on, with buttons Message, View tasks and Copy handle. A People page in the board.                                                                                                                                                                                                                                                                                                                          | In a large team, faces and local time decide who to ask.           | M                             | People and presence        |
| Status and presence   | A status with emoji, text and "clear after"; presets ("In a meeting", "Out sick", "On vacation"). Active means a tab used in the last 10 minutes; "Set yourself away". A person whose task run is working shows "Claude working on MAIN-142", never a fake dot.                                                                                                                                                                                                                                                                                                                              | Whether to wait for an answer.                                     | M                             | People and presence        |
| People for agents     | `GET /people`, `GET /people/<handle>` and MCP `people` (list, get): name, title, time zone, local time, status, presence; email only for owners and admins, signed in or with a full token.                                                                                                                                                                                                                                                                                                                                                                                                  | Agents check if someone is away before pinging.                    | S                             | People and presence        |
| Audit log             | Owners and admins see security and admin actions with actor, IP address, browser and time; filter; export CSV; read through `GET /audit` with an owner's full token. Kept 1 year.                                                                                                                                                                                                                                                                                                                                                                                                            | The first item on a security questionnaire.                        | M (table in Fast and correct) | Sign-in and security       |
| Admin and guest roles | Admin: everything but changing owners and workspace security settings. Guest: sees only the members-only channels and direct messages they are added to, with an end date and a badge everywhere; can't browse channels or see the people list. What guests see of tasks is **Open ([O77](../../design/decisions.md#o77))**.                                                                                                                                                                                                                                                                 | Separating IT from ownership; contractors and clients.             | L                             | Enterprise admin and trust |
| Single sign-on        | SAML or OIDC with Okta, Entra ID or Google Workspace; verified domains; a person signing in for the first time from a verified domain is created as a member; "require single sign-on" turns off passwords for that domain, enforced on the server; owners keep a password and two-factor sign-in as a way back in.                                                                                                                                                                                                                                                                          | Required before most companies roll out a tool.                    | L                             | Sign-in and security       |
| SCIM provisioning     | The identity provider creates, updates and disables people.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Leavers lose access without anyone remembering.                    | M                             | Enterprise admin and trust |
| Two-factor sign-in    | An authenticator app with backup codes; owners can require it for password users, and a session without it reaches only the setup page.                                                                                                                                                                                                                                                                                                                                                                                                                                                      | A reused password is the common break-in.                          | M                             | Sign-in and security       |
| Sessions              | See your sessions (device, IP address, last active); sign out one or all. Owners sign a person out without disabling them. Owners set session length and idle timeout.                                                                                                                                                                                                                                                                                                                                                                                                                       | A lost laptop.                                                     | S                             | Sign-in and security       |
| Token control         | Tokens expire (30, 90 or 365 days; 90 by default); read-only personal tokens; service key grants can be limited to one board; owners see every token and revoke any; an email a week before expiry. [Agent tokens](#agent-tokens) come earlier, with direct messages.                                                                                                                                                                                                                                                                                                                        | A leaked token today never expires, and owners can't revoke one.   | M                             | Enterprise admin and trust |
| Workspace settings    | Settings → Workspace: allowed email domains for invitations, who may invite, default channels for new people, file limits, session length, required two-factor sign-in and single sign-on, retention.                                                                                                                                                                                                                                                                                                                                                                                        | One place for policy.                                              | M                             | Enterprise admin and trust |
| Offboarding           | **Offboard…** in one step: disables the person, ends their sessions, revokes their tokens, stops their task runs, cancels their scheduled sends, moves their open tasks' assignments to someone (so agent questions reach the new assignee), and stops their machines through the existing machine stop action. It reports each result, including a machine that action refuses because chats still run on it. Owners change a person's email, with a confirmation email. Erasing replaces name and email with placeholders, deletes the photo, and keeps the handle so history still reads. | Leavers and data requests.                                         | M                             | Enterprise admin and trust |
| Export                | Owners export a board: JSON per channel and thread, a tasks CSV, people and files, as a zip in the files bucket with an emailed link. It covers what the owner can read, so direct messages and private channels they are not in stay out. Legal requests are Open ([O79](../../design/decisions.md#o79)).                                                                                                                                                                                                                                                                                   | Data portability, backups, audits.                                 | M                             | Enterprise admin and trust |
| Retention             | Owners keep messages and files forever (the default) or delete them after a number of days (at least 90). The daily job turns old messages into tombstones and deletes their files and edit history, but keeps what work depends on (below).                                                                                                                                                                                                                                                                                                                                                 | Regulated teams must delete old chat.                              | M                             | Enterprise admin and trust |
| Private boards        | **Open ([O73](../../design/decisions.md#o73)).** A board with its own members. To everyone else it is "not found": in the board switcher, live updates, search and the API. Membership is checked on every call and each time a live stream opens, which it does at least every 5 minutes. Inside it, every member sees every task (D82).                                                                                                                                                                                                                                                    | Confidential incidents, personnel changes and unreleased products. | L                             | Enterprise admin and trust |

### How it fits the code

- **Profiles and status.** Columns on `people`: `title`, `time_zone`, `status_emoji`,
  `status_text`, `status_until`, `avatar_file`. A `people.setProfile` mutation; changes go out on
  the people channel (`peopleTopic`). The minute job clears expired statuses.
- **Presence.** Kept out of Postgres: a Redis key per person, refreshed at most once a minute when
  the person uses a visible tab (a key press, click, scroll or touch, or the tab gaining focus),
  and expiring 10 minutes after the last use. Its value is the time of that use, which the late
  push reads ([Web Push](#how-it-fits-the-code-1)); a tab also refreshes it at once on its first
  use after a notification reaches it. A tab left open on an unattended laptop therefore
  stops counting, so it never keeps someone active, holds back their missed-item email or puts
  them in `@here`. The web app reads presence in one batch for the avatars on
  screen every 60 s. Upstash Realtime 1.2.3 has no presence feature, so this is our own small
  use of Redis keys. The key comes in the Never miss what needs you wave, where email needs it;
  this wave shows it on avatars.
- **Roles.** Migrations widen the `people.role` and `invites.role` checks to `owner`, `admin`,
  `member`, `guest`. `can()` in `lib/caller.ts` gains the admin and guest rules. This reverses
  P99's "no guest access" and changes P86's two roles, so it needs the user's yes.
- **Guests and live updates.** A guest's tab never opens the board's live channel, which carries
  changes everyone else may read; `realtimeAccess.ts` refuses it. A change a guest may read, in a
  channel they are in or on a task they may see, also goes on that guest's personal live
  channel, checked with the one-root rule when it is published. Guests are few, so this adds
  little fan-out.
- **Single sign-on, SCIM and two-factor sign-in** use Better Auth's own plugins (D70): the
  `two-factor` plugin is in 1.7.30; `@better-auth/sso` and `@better-auth/scim` are 1.7.31 on npm
  (read 2026-12-20) and need Better Auth itself raised to 1.7.31. Their tables are written as our
  own numbered SQL migrations with the snake_case names in `auth.ts`, not by Better Auth's
  migrator. Every new person still goes through `insertPersonRow`.
- **Sign-in policy on the server.** Hiding the password form is not enough: today Better Auth's
  routes accept password sign-in and reset on their own. With single sign-on required for a
  domain, the server refuses password sign-in and password reset for that domain's people, except
  owners, who keep a password with two-factor sign-in as the way back in. With two-factor sign-in
  required, every board call from a session without it answers `403 two_factor_required`.
  Disabling a person, by an owner or by SCIM, ends their sessions, revokes their tokens, stops
  their task runs and cancels their scheduled sends in the same write. Without **Offboard…**,
  their tasks keep them as assignee until someone reassigns them.
- **Offboarding** reassigns a leaver's open tasks in one step, recorded as `task.assigned` events,
  so agents' questions never wait for a disabled person. Stopping machines calls the machine stop action that Settings →
  Machines already uses; offboarding adds no machine behavior. That action refuses a machine with
  running chats or a chat starting (`stop` in `apps/factory/src/server/machines-api.ts`), so the
  result names such a machine and its chats; the machine stops on its own once no session runs
  on it ([D134](../../design/decisions.md#d134)). Whether a disabled person's running chats
  should be stopped belongs to the harness work, not this plan.
- **Retention** never removes what work depends on. A task's root keeps its title and description while
  the task is open or other tasks are blocked by it; a direct message's hidden root stays; a thread root
  keeps its title while it has newer replies. A reply imported from Linear counts its age from its
  import ([Importing from Linear](#importing-from-linear)). Message events carry IDs, not text, so
  the event log needs no rewrite. Search rows and files go with the text.
- **Audit log.** Table `audit_log (id, at, actor, action, target, ip, user_agent, details jsonb)`,
  written in the same transaction from `people.ts`, `invites.ts`, the token code, channel
  visibility and membership changes, file deletes, exports, settings changes, and Better Auth
  hooks for sign-ins, failed sign-ins, password and two-factor changes. The table and its writes
  for today's admin actions come in the Fast and correct wave, so later actions are recorded from
  the start; the page comes in the Sign-in and security wave. The daily job deletes rows older
  than 1 year.

  **Proposed.** How the first half of the Fast and correct wave builds the table
  ([05](./05-identity-access.md#audit-log)):
  - Better Auth writes sign-ins and passwords through its own connection, so their rows are
    written in a transaction of their own right after Better Auth's write. A failed sign-in
    shares the transaction that counts it. Every other row is in its change's transaction.
  - Owners adding and deleting machines and making boards are recorded too.
  - Rows for private channels keep the channel's name and members in full. The page applies the
    answer to [O72](../../design/decisions.md#o72) when it shows them.
  - Failed sign-ins for an email that belongs to nobody are not recorded, so nobody can fill the
    log with made-up emails.
  - Membership changes in public members-only channels are not recorded: anyone may join them,
    and the board's events record them.
  - A row from the HTTP API keeps the calling token's ID. The MCP server makes its HTTP API
    requests inside the server, so their rows would have no IP address or browser; no MCP tool
    reaches a recorded action yet.

- **Tokens.** `tokens.expires_at` and `tokens.scope` (`agent`, `full` or `read-only`), checked in
  `tokenCaller`. Grant entries gain an optional `board`.
- **Workspace settings.** One-row table `workspace_settings`.
- **Export.** A Vercel Workflow run writes the zip, then emails a link to `/api/files/<id>`.
- **Fixes.** People and actor lists page instead of stopping at 500. "Last activity" moves on any
  request, at most once a minute, not only on writes. A new person's handle can't clash with an
  agent profile's.

Two access changes stay **Open**: whether owners and admins see private channels' names and
members, without their messages; direct messages stay hidden either way
([O72](../../design/decisions.md#o72)). And private boards with their own members, for
confidential work ([O73](../../design/decisions.md#o73)).

### Acceptance checks

1. A profile card opens from any name; it shows local time and status; Message opens a direct
   message.
2. Presence turns to away 10 minutes after the last use of any tab, even with a tab left visible;
   a person whose task run is working shows "Claude working on MAIN-142".
3. Through MCP, an agent reads a person's status and local time.
4. Single sign-on works end to end with a test identity provider; a new person from a verified
   domain arrives as a member; with "require single sign-on" on, the password form is gone for
   that domain, and a password sign-in or reset for that domain sent straight to the API is
   refused.
5. With two-factor sign-in required, a member without it is sent to set it up after signing in,
   and their board calls are refused until they do.
6. "Sign out everywhere" ends the other browser's session on its next request.
7. A guest sees only the channels they were added to; another channel's URL is "not found";
   Browse channels and the People page are hidden. The guest's tab gets no live event for a
   channel or task they can't read, and none for a channel they are removed from while the stream
   is open.
8. The audit log shows each listed action with actor, IP address and time; its CSV opens in a
   spreadsheet.
9. An expired token gets `401 token_expired`; an owner revokes another person's token.
10. **Offboard…** hands over 5 open tasks, one of them with an agent waiting for an answer, which
    then shows in the new assignee's Priority tab, and revokes 2 tokens in one step, all in the audit log. One of the
    person's machines has a running chat: the result names the machine and its chat, and nothing
    else is done to it. A SCIM
    disable of a person whose task run is working stops the run.
11. An export finishes, its link works only for the owner who asked, and the export is in the
    audit log.
12. With retention set, messages older than the limit on the load-test board become tombstones,
    and their files leave S3, after the daily job. A 100-day-old open task, the tasks it needs and
    a direct message with recent replies still work.
13. If private boards are added (O73), a person outside one gets "not found" for its URL, its live
    channel and its search results.

## Agents and the API

**Proposed ([P156](../../design/decisions.md#p156)).**

- **Parity rule.** Every feature in this plan ships with its HTTP route and MCP tool in the same
  wave, through the same path: `lib/ops.ts`, then `board.ts` and `boardApi.ts`, a route in
  `http.ts` and a tool in `apps/factory/src/lib/mcp.ts`. A test drives each operation through its
  HTTP route and its MCP tool, with the official MCP client the tests already use, and fails when
  a route or tool is missing, ignores an argument, or differs from a short written list of
  people-only exceptions: manual drag order, drafts, adding custom emoji, joining and leaving
  channels and teams, making and changing user groups (a service key with `manage` may change
  members), channel settings and archive (agent profiles can't change them today, `refuseProfile` in
  `members.ts`), sign-in, sessions, two-factor sign-in, single
  sign-on, workspace settings, token management, offboarding and erasing, direct messages (D152) and
  Send to agent and its settings (D150). The test runs with an
  agent token, the plugin's default credential, and with a full token. The audit log and
  owners' export are HTTP only, for owners with a full token, and stay out of agents' tools. Comparing
  exports alone would miss those.
  Today they differ: the viewer has the sidebar, people and read marks that agents lack. The
  parity test is `apps/factory/src/lib/parity.test.ts`. It checks that every viewer operation has
  an HTTP route and every route an MCP tool, apart from today's written exceptions, and runs
  `search`, `read_thread` (with `before`, `after`, `around` and `limit`), `list_files` and
  `download_file` through their routes and their tools, with a personal token with a profile and
  with a service key.
- **New calls**, by wave:

| Wave                       | HTTP routes                                                                                                                                                                                                                                                          | MCP tools                                                                                                                                                                              |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fast and correct           | `GET /search`; `before=`, `after=` and `around=` on threads                                                                                                                                                                                                          | `search`; `read_thread` pages                                                                                                                                                          |
| Files and images           | `/files` routes                                                                                                                                                                                                                                                      | `upload_file`, `start_upload`, `finish_upload`, `download_file`, `list_files`                                                                                                          |
| Never miss what needs you  | inbox done and snooze, follows, `/user-groups`                                                                                                                                                                                                                       | `inbox` gains `done`, `snooze`, `follow`, `unfollow`, `read`, `wait`; `user_groups`                                                                                                    |
| Sign-in and security       | `GET /audit` (owners)                                                                                                                                                                                                                                                | —                                                                                                                                                                                      |
| Task status work           | `POST /tasks/<id>/update`, `POST /tasks/<id>/blockers`, `POST /tasks/<id>/description` and its versions, `POST /tasks/<id>/ask` (task runs only), `POST /tasks/bulk`, status, priority and assignee filters and `priority` fields; claim routes answer `410 removed` | `update_task`, `bulk_update_tasks`, `edit_task_description`, `ask_for_input` (task runs only); `claim_task`, `update_claim` and `manage_task` answer the removal text until 2027-03-01 |
| Tasks people can run       | Task keys and teams everywhere, `GET /teams`, `GET /guidance`, basic `filter=`                                                                                                                                                                                       | `teams`, `board_guidance`                                                                                                                                                              |
| Find and organise          | `/saved`, `/pins`, channel join, leave (people only) and members                                                                                                                                                                                                     | `save`, `pin`, `channel` (details and members)                                                                                                                                         |
| Views and planning         | `/views`, `/projects`, `/templates`, the full `filter=`, cycle fields if O74 is yes                                                                                                                                                                                  | `list_views`, `projects`, `templates`                                                                                                                                                  |
| People and presence        | `/people`                                                                                                                                                                                                                                                            | `people`                                                                                                                                                                               |
| Slack habits               | `/schedules` with update and send now, `/drafts` (people only), share, edit history, `/emoji`, channel archive (people only)                                                                                                                                         | `schedule`, `share`, `emoji`; `read_thread` gains edit history                                                                                                                         |
| Enterprise admin and trust | `/tokens` (owners), `/export` and `/audit` (owners)                                                                                                                                                                                                                  | none: people-only or owner-only                                                                                                                                                        |

- **Fewer, broader tools.** Today's 26 tools grow to about 35. Related actions share one tool
  with an `action` argument, so agents don't wade through a long list.
- **Edits and blockers from agents.** Every edit of a task's description needs the description's
  revision the agent read, and blockers change by `add` and `remove`
  ([Task statuses](#task-statuses), [04](./04-tasks.md)). `edit_task_description` and
  `update_task` pass a `409 revision_conflict` or `409 task_changed` back to the agent as a tool
  error that carries the current text and revision, and never retry on their own. The board skill
  tells agents to read the task right before editing it and send its `revision`; on a conflict, to
  read the current description, make only their own change on top of it and send the new
  revision, never their old draft; and when their change contradicts what a person wrote since, to
  ask in the task's chat instead. These rules ship with the task status work, together with the
  skill's update, the [API guide](../../board/api.md) and the error table of the [setup
  guide](../../board/agents.md).
- **Board guidance for agents.** Owners write Markdown instructions for agents per board:
  repositories, branch rules, how to report, when to ask a person. `GET /guidance` and the MCP
  `board_guidance` tool return it, `whoami` reports its revision, and the board skill tells agents
  to read it at the start of a turn. Edits are kept with their history. Size S.
- **Rate limits.** `@upstash/ratelimit` (2.2.4 on npm on 2026-12-20) on the existing Upstash
  Redis, a sliding window per principal and per token, checked in `handleBoardApi`, every
  `/api/rpc` call (reads, batched reads and search too), the file routes and incoming webhooks.
  An MCP tool call is charged once, where the tool starts. Some tools make several
  `handleBoardApi` calls in the same process (`whoami` makes two today; `upload_file` will too), so the MCP server marks its inner calls and they skip the
  general charge; each upload and search inside a tool still counts toward its own limit.
  Starting numbers: 600 reads and 120 writes a minute per token, 30 uploads and 60 searches a
  minute; a long poll counts once. Over the limit: `429 rate_limited` with `Retry-After`. People
  in the web app get higher limits. Size S, in the Fast and correct wave.

  **Proposed.** The numbers the plan leaves open, and how the limits behave:
  - A principal gets double its token's numbers across all its tokens: 1,200 reads, 240 writes
    and 120 searches a minute.
  - A signed-in person in the web app gets 3,000 reads, 600 writes and 240 searches a minute.
    `/api/rpc` calls without a session get 300 a minute per client IP.
  - Limits on signed-in people run in shadow mode until targeted live updates land: what they
    would refuse is counted and logged in the background, never refused, and no call waits for
    the count. Tokens, service keys, MCP and calls without a session are refused from the start.
  - A task run's token is charged in its own bucket, keyed by the run, so a busy run never uses
    up its sender's allowance.
  - A task batch (`POST tasks/batch`, `create_tasks`) counts as one write per 10 tasks.
  - A refused request counts toward no limit. The token's limits are checked before its
    principal's, so one token over its limit never uses up what its principal's other tokens
    share.
  - The search limit is in the code with the numbers above; it applies once the search route
    (`GET search`) and the MCP `search` tool exist.
  - When Redis is down or slow (500 ms), requests go through and the failure is logged.
  - The numbers are constants in code, the same on every deployment.

  **Open.** A per-IP rule in Vercel Firewall on `/api/v1` and `/mcp`, against floods of made-up
  tokens, which per-token limits cannot stop. It is a platform setting, for a later wave.

- **The OpenAPI document** stays as [07](./07-interfaces.md) plans it, outside this plan: the
  routes in `http.ts` have no request schemas yet to generate it from, and agents use MCP and the
  [API guide](../../board/api.md).
- **Questions and review reach people.** An agent asks in the task's chat and @mentions the
  person, and a task run asks with `ask_for_input`; work for review goes to In Review (04). This
  plan makes those reach the right people: the Priority tab, browser notifications and email.
- **Waiting.** Today a waiting `GET /events` call queries Postgres every 250 ms. The load-test
  board measures 100 waiting agents. If the cost
  still shows, waits wake from a Redis signal instead of polling.

### Acceptance checks

1. The parity test passes, and fails when an operation is added to `board.ts` alone or a tool
   drops an argument its route takes.
2. Through MCP alone, an agent searches, uploads and downloads a file, moves a task's status and priority, changes many tasks at once, reads a saved view, reads a person's
   status, marks an inbox item done, follows a thread and reads the board guidance.
3. 1,000 requests in 10 s from one token get `429` with `Retry-After`, while other people's
   requests go through. One MCP tool call counts as one request, `whoami` and `upload_file`
   included, and an `upload_file` still counts toward the upload limit.
4. During the learning period for old tokens on the dev site, a Claude Code install and a Codex
   install, each with its own old token, a Codex install that has only read, a Claude Code and
   Codex install sharing one token, and a script that sends no header all keep working, and the
   script shows in the banner. Without a header, the script's token still moves a task's status,
   as today, but can't use any action this plan adds for people, or read a direct
   message or a file only a direct message carries. A
   backend test that moves the clock past the period, starting from
   a deployment's own first serve, shows the rest: the shared token still works for a Codex that
   stayed idle the whole time, the script's token made full in one click keeps acting as its
   person, a profile the token doesn't allow is refused with a message that says how to allow it,
   and a token both plugins used is marked in the token list.
5. A board owner's agent token can't read the audit log, start or download an export, list or
   revoke others' tokens, or read people's email addresses; the same owner, signed in or with a
   full token, can. During the learning period, the owner's migrated token is refused those
   routes too.

## What we leave out

**Proposed ([P157](../../design/decisions.md#p157)).** Left out on purpose, with the reason. Each
can be added later without changing the model.

| Left out                                                                                                    | Why                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Voice and video calls, huddles, call notes                                                                  | A separate product. Teams already have Zoom, Meet or Slack huddles; agents don't join calls. Link out instead.                                                                                                                                                                                                                  |
| Channels shared with other companies                                                                        | A large trust and admin surface. Guests cover outside people.                                                                                                                                                                                                                                                                   |
| Native mobile and desktop apps                                                                              | The web app works at 375 px, installs as an app and gets push. Native apps are a second codebase.                                                                                                                                                                                                                               |
| Billing, plans and seats                                                                                    | One organization per deployment ([02](./02-scope.md#non-goals-for-now)).                                                                                                                                                                                                                                                        |
| AI summaries, AI answers in search, daily recaps, a Today page, AI triage suggestions                       | The board makes no model calls ([02](./02-scope.md#non-goals-for-now)). Agents connected through MCP can search, read and summarize for a person.                                                                                                                                                                               |
| A no-code workflow builder                                                                                  | Agents and the API are the automation.                                                                                                                                                                                                                                                                                          |
| Outgoing webhooks and an integration directory (Jira, Sentry, Zendesk, Figma)                               | The event feed with long-poll already serves integrations; incoming webhooks bring alerts and builds into channels. Watchers are milestone D, and where they run is Open ([O39](../../design/decisions.md#o39)).                                                                                                                |
| Renaming channels                                                                                           | A path is a channel's ID in grants, links and agent setups, and never changes ([P51](../../design/decisions.md#p51)). A display name beside it would give one channel two names in mentions, search and links. Topic and description carry the human label, and a reorganisation archives the old channel and starts a new one. |
| "Also send to channel" for thread replies                                                                   | A channel shows only topic cards (D86), so a reply has no place of its own there. **Share** in a message's More menu, or `F`, posts a thread's conclusion as a new thread, which shows as its own topic card.                                                                                                                   |
| Converting a group direct message to a private channel                                                      | Rare; start a channel and share the messages.                                                                                                                                                                                                                                                                                   |
| Inbox items for reactions to your messages                                                                  | Noise; reactions show on the message and in Activity's Reactions filter.                                                                                                                                                                                                                                                        |
| Initiatives, a roadmap timeline, dashboards, Insights charts                                                | Portfolio planning above teams and projects; revisit once teams and projects are in use.                                                                                                                                                                                                                                        |
| Project updates with health, and milestones                                                                 | Portfolio reporting; a project's progress comes from its tasks.                                                                                                                                                                                                                                                                 |
| Notification keywords, per-section sidebar sorting, pronouns, an exported copy of one person's own messages | Few people set them; mentions, user groups, channel levels and the owner's export cover the need.                                                                                                                                                                                                                               |
| SLAs on tasks, recurring tasks, following a saved view                                                      | Support intake and routine chores; revisit when a team asks.                                                                                                                                                                                                                                                                    |
| Customer-managed encryption keys, data loss prevention, a choice of data region                             | Heavy and rare at this stage. Files are encrypted at rest in one region, `us-east-2`. Legal requests are Open ([O79](../../design/decisions.md#o79)).                                                                                                                                                                           |
| Uploads over 100 MiB, Office document previews                                                              | One signed form covers screenshots, logs and PDFs; Office files download.                                                                                                                                                                                                                                                       |
| Outside link previews                                                                                       | A server that fetches other sites is a security surface, with redirect and private-address checks at every hop, for a title people see by hovering. Internal previews and pull request chips carry the value; revisit after the pilot.                                                                                          |
| Channel analytics, live "who is viewing this task"                                                          | Nice to have, not daily.                                                                                                                                                                                                                                                                                                        |

## Build order

**Proposed ([P158](../../design/decisions.md#p158)).** Ten waves, most-used daily features first.
Each wave ships to the dev site through a merge to `dev` (D75, D80), passes the acceptance checks
of the features it delivers and the quality bar checks it touches, and gets the user's look before
the next starts. A check that needs a later wave runs in that wave. Each wave includes its HTTP
routes and MCP tools (the parity rule) and its tests on PGlite (P131).

**Decided ([D147](../../design/decisions.md#d147), [D148](../../design/decisions.md#d148)).**
Features and people's experience come before speed and scale. The order of work is:

1. The first half of Fast and correct, which is on the dev site, plus one fix: the thread panel
   loads more replies only when the reader scrolls near an edge, and keeps a bounded number of
   replies on screen.
2. Files and images.
3. Tasks people can run.
4. The other waves, in the order of the table below.

**Proposed.** Tasks people can run starts with the task status work the user asked for on
2026-12-20 and 2026-12-21 (D149–D161): task statuses, priority and assignees, linked items on
tasks, the description editor, changing many tasks at once, Send to agent, and direct messages,
which come forward from Never miss what needs you because they need no agent tokens, with the
reload for old tabs. Email and desktop notifications wait (D159). Its pull requests and their order
are in [04: Build order](./04-tasks.md#build-order). When it passes its checks on dev and the user
has tried it, it goes to production in one release, all of it together (D148, D161).

The rest of Fast and correct waits until the user picks when: targeted live updates, the
first-load target, the remaining caps, messages sent offline, the small fixes, and search speed for
very common words. Search meets the quality bar for specific words today, but a one-word search
for a word in most messages takes seconds on the load-test board. Each wave, or each half of a
long one, goes to production after the user looks at it on the dev site.

| #   | Wave                             | Delivers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Size                                                     |
| --- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 1   | **Fast and correct**             | The load-test board; targeted live updates, private live channels and the personal live channel; at most 2 request rounds on first load; long-thread paging; no silent caps in threads, inbox, search, people, private channels or the sidebar; the access rule in SQL; rate limits; search that matches all words, for people and agents; the audit log table; the offline send queue; the optional topic; the paper cuts.                                                                             | about 8 weeks, in two halves                             |
| 2   | **Files and images**             | The buckets and the web app's AWS role from the template; the `files` tables; uploads by button, paste and drop; previews and the full-screen viewer; download links; cleanup; profile photo upload; agent upload and download.                                                                                                                                                                                                                                                                         | about 3 weeks                                            |
| 3   | **Never miss what needs you**    | Follows; the inbox written at write time with the Priority tab, done, snooze and paging; notification preferences and mute; browser notifications and badges; the per-person active key; email for missed items; pause and working hours; unread marks for other boards; Web Push and the installable app; quote reply; group mentions; incoming webhooks; agent tokens.                                                                                                                                | about 9 weeks, in two halves                             |
| 4   | **Sign-in and security**         | Single sign-on; two-factor sign-in; sessions; the sign-in policy enforced on the server; the audit log page.                                                                                                                                                                                                                                                                                                                                                                                            | about 4 weeks                                            |
| 5   | **Tasks people can run**         | First the task status work: task statuses, priority and assignees with no claims, linked items on tasks, the task description editor, changing many tasks at once, Send to agent, direct messages, and the reload for old tabs (D149–D161). Then teams, with Settings → Teams and their Triage view; task keys; due dates; label colors; follows on tasks; the task list's keys; My Tasks; create from a message; internal link previews; board guidance for agents; the Linear import (if O78 is yes). | about 13 weeks, in two halves, 15 with the Linear import |
| 6   | **Find and organise**            | The search page and full search language; saved items and reminders; pins; sidebar sections, stars and hiding; all unreads; reactions in Activity; the full keyboard map.                                                                                                                                                                                                                                                                                                                               | about 8 weeks, in two halves                             |
| 7   | **Views and planning**           | The rest of the filters and display options; statuses added inside a category; the kanban layout; saved views; peek; sub-tasks; duplicates; templates; pull request chips; projects; CSV export; the GitHub App (if O75 is yes); cycles and estimates (if O74 is yes).                                                                                                                                                                                                                                  | about 7 weeks, 9 with the GitHub App and cycles          |
| 8   | **People and presence**          | Profiles, photos, profile cards and the People page; status and presence; people lookup for agents.                                                                                                                                                                                                                                                                                                                                                                                                     | about 3 weeks                                            |
| 9   | **Slack habits**                 | Scheduled send; drafts on the server and the Drafts and scheduled page; share a message; edit history; channel archive and posting rules; slash commands; typing indicators in threads; recent emoji; custom emoji.                                                                                                                                                                                                                                                                                     | about 7 weeks, in two halves                             |
| 10  | **Enterprise admin and trust**   | Admin and guest roles; SCIM; token control; workspace settings; offboarding; export; retention; private boards (if O73 is yes).                                                                                                                                                                                                                                                                                                                                                                         | about 8 weeks, 10 with private boards                    |
| —   | **Council review of the result** | Fable and Codex Astra review the built board on the dev site against this plan and the quality bar (D145). Gaps they find become fixes before production.                                                                                                                                                                                                                                                                                                                                               | —                                                        |

Added up from the item sizes (S a day or two, M a week, L two weeks), this is about 70
engineer-weeks of work. A wave over 6 weeks ships in two halves, each merged to `dev` with the
checks of what it delivers, so the user sees working software every few weeks. Rules that guard
each other ship in the same half:

| Wave                       | First half                                                                                                                                                                                                                       | Second half                                                                                                                                                                                                            |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fast and correct           | The load-test board, the access rule in SQL, search that matches all words, rate limits, the audit log table, long-thread paging.                                                                                                | Targeted live updates and the live channels, 2 request rounds on first load, the other silent caps, the offline send queue, the optional topic, the paper cuts.                                                        |
| Never miss what needs you  | Follows, the inbox, notification preferences and mute, browser notifications, the active key, email, agent tokens, with the learning period for old tokens.                                                                      | Quote reply, group mentions, pause and working hours, other boards, Web Push and the installable app, incoming webhooks.                                                                                               |
| Tasks people can run       | The task status work: statuses, priority and assignees with no claims, server-side lists per status, linked items, the description editor, changing many tasks at once, Send to agent, direct messages, the reload for old tabs. | Teams and their Triage view, task keys, due dates, label colors, follows on tasks, filters and grouping, the list's keys, My Tasks, create from a message, link previews, board guidance, the Linear import if chosen. |
| Find and organise          | The search page and language, saved items and reminders, pins.                                                                                                                                                                   | Sidebar sections, all unreads, reactions in Activity, the full keyboard map.                                                                                                                                           |
| Views and planning         | The rest of the filters and display options, statuses added inside a category, the kanban layout, saved views, peek.                                                                                                             | Sub-tasks, duplicates, templates, pull request chips, projects, CSV export, the GitHub App and cycles if chosen.                                                                                                       |
| Slack habits               | Scheduled send, drafts on the server, share, edit history, channel archive and posting rules.                                                                                                                                    | Slash commands, typing indicators, recent emoji, custom emoji.                                                                                                                                                         |
| Enterprise admin and trust | Admin and guest roles, SCIM, token control, offboarding.                                                                                                                                                                         | Workspace settings, export, retention, private boards if chosen.                                                                                                                                                       |

Waves that touch different code can run side by side (files alongside tasks, for example), which
shortens the calendar. A pilot with a few teams can start after wave 5, about 36 engineer-weeks in,
38 with the Linear import. Incoming webhooks come in wave 3, so a pilot team's alert and deploy
channels can move with it. A company-wide rollout waits for wave 10, with roles, guests, token control and retention. The
council reviewed this plan, and the user approved building it (D146), features first (D147).

## Open questions

New Open rows for the user. The leaning is our recommendation.

| #                                    | Question                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Options                                                                                                                                             | Leaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [O70](../../design/decisions.md#o70) | Should a channel get a message box at the bottom that starts a thread, with the topic taken from the first line? D86 says a channel has no bottom box.                                                                                                                                                                                                                                                                                                          | Keep D86: the New thread popup, with the topic made optional · add a bottom box                                                                     | Keep D86 with the optional topic; look again after direct messages ship.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| [O72](../../design/decisions.md#o72) | May owners and admins see private channels' names and members, and manage membership, without reading messages? P98 hides private channels from owners. Direct messages stay hidden either way.                                                                                                                                                                                                                                                                 | No (today) · names and members only, recorded in the audit log                                                                                      | Names and members only, recorded in the audit log.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| [O73](../../design/decisions.md#o73) | Private boards with their own members?                                                                                                                                                                                                                                                                                                                                                                                                                          | Not now · in the Enterprise admin and trust wave                                                                                                    | In the Enterprise admin and trust wave. Every task is visible to the whole board (D82), so confidential incidents, personnel changes and unreleased products need a board of their own; inside it, D82 still holds.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| [O74](../../design/decisions.md#o74) | Build cycles (sprints) and estimates?                                                                                                                                                                                                                                                                                                                                                                                                                           | Not in this plan · optional per team, in the Views and planning wave                                                                                | Optional per team, off by default, in the Views and planning wave. Many people-led teams plan in weekly cycles; agents ignore them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| [O75](../../design/decisions.md#o75) | Create a GitHub App so pull requests link to tasks by their key, chips show live state, and status follows the pull request? It is a new credential (D71).                                                                                                                                                                                                                                                                                                      | Chips with the link and number only · a GitHub App                                                                                                  | A GitHub App in the Views and planning wave: private repositories need it, and seeing review and merge state is a daily engineering habit. Each repository is connected to one board. A pull request links when its branch name, title or description names the task key; "Fixes" or the branch name makes it closing, "Part of" or "Ref" only a reference, and an explicit word wins over the branch name, as in Linear. A team turns on each move: opened to In Progress, review requested to In Review, changes requested back to In Progress, and merged to Done once every closing pull request has merged (one closed without merging stops counting). |
| [O76](../../design/decisions.md#o76) | Turn on GuardDuty Malware Protection for S3? It costs money and delays others seeing a file by the scan time.                                                                                                                                                                                                                                                                                                                                                   | Off · production only · both environments                                                                                                           | Both environments, so dev tests the same path; re-read the price first.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| [O77](../../design/decisions.md#o77) | What do guests see of tasks? D82 says everyone on the board sees every task.                                                                                                                                                                                                                                                                                                                                                                                    | Every task · tasks they made or are assigned, and tasks linked to threads they can read                                                             | The narrow rule; guests are not "everyone on the board". A task a guest can't read shows to them like a hidden link end, in needs, links, projects and history. Linking a task to a thread guests can read warns that they will see it. A follow never grants access. It is one change to the access rule, in both its forms.                                                                                                                                                                                                                                                                                                                                |
| [O78](../../design/decisions.md#o78) | How does a team bring its work from Linear, and its chat from Slack? The batch API can't set a task's key, creator, dates or finished state, so `ENG-1234` in old pull requests and docs would point nowhere. Old Slack channels must either be imported or stay in Slack.                                                                                                                                                                                      | Linear: history stays in Linear · an owner-only import of open work · an import of everything. Slack: channels stay in Slack, read-only · an import | Linear: an owner-only import of a team's open work that keeps keys, assignees, blocking relations, priority and due dates, after teams, before a team with an established backlog switches ([Importing from Linear](#importing-from-linear)). It brings each open issue's comments and images and links its description to Linear. An issue over the board's limits is fitted, never refused. It arrives quietly: no push or email for imported assignments, and no Triage. Slack: channels stay in Slack, read-only, for now.                                                                                                                               |
| [O79](../../design/decisions.md#o79) | How does the company answer a legal or HR request for messages? The owner's export leaves out direct messages and private channels the owner is not in, and nothing stops retention deleting what a case needs.                                                                                                                                                                                                                                                 | Not in this plan · a compliance export and legal hold for owners, recorded in the audit log                                                         | Not in this plan; ask the user's legal team before the company-wide rollout.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| [O80](../../design/decisions.md#o80) | Does the sandbox stay in the Send to agent menu? Its outcome decides whether D150's "sandbox first" holds. The lead's proposed default (Proposed, P160) is that a task run uses only the sender's own machines with their Claude subscription. A sandbox runs on the company's API key, which task text written by many people could steer the agent to reach, so it needs its own protections; the API key auth method on a machine goes with the same answer. | Machines only · machines and a sandbox, behind one switch, with the network policy, the key added outside the sandbox and the Redis relay           | Machines only, so no task text can steer an agent that holds the company's API key ([Send to agent](#send-to-agent)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

[O45](../../design/decisions.md#o45) stays Open for presence and threads inside direct messages.
Direct messages are Decided (D152), attachments too (D142), and this plan proposes typing.

## Sources

Read on 2026-12-20. Vendor features, prices and limits change: re-read before relying on them.

| Source                                                                                                                                                                                                                              | What we took from it                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Vercel: Connect to AWS](https://vercel.com/docs/oidc/aws)                                                                                                                                                                          | The team issuer URL, audience and `sub` claim; `awsCredentialsProvider` from `@vercel/oidc-aws-credentials-provider`; presigned POST uploads straight from the browser; setting the region explicitly.            |
| [Vercel Functions limits](https://vercel.com/docs/functions/limitations)                                                                                                                                                            | Request bodies up to 4.5 MB by default.                                                                                                                                                                           |
| [Vercel Skew Protection](https://vercel.com/docs/skew-protection)                                                                                                                                                                   | Only the framework's own requests, such as Server Actions, stay on an old build, for up to 12 hours by default on Pro; plain `fetch` calls reach the new one.                                                     |
| [S3 GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html), [S3 events in CloudTrail](https://docs.aws.amazon.com/AmazonS3/latest/userguide/cloudtrail-logging-s3-info.html)                                | A signed link can override only `Cache-Control`, `Content-Disposition`, `Content-Encoding`, `Content-Language`, `Content-Type` and `Expires`; object reads and writes are CloudTrail data events, off by default. |
| [GuardDuty Malware Protection for S3](https://docs.aws.amazon.com/guardduty/latest/ug/gdu-malware-protection-s3.html), [How it works](https://docs.aws.amazon.com/guardduty/latest/ug/how-malware-protection-for-s3-gdu-works.html) | Use without the rest of GuardDuty; the `GuardDutyMalwareScanStatus` tag and its values.                                                                                                                           |
| [S3 CopyObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_CopyObject.html), [Configuring GuardDuty for a bucket](https://docs.aws.amazon.com/guardduty/latest/ug/configuring-malware-protection-for-s3-guardduty.html)    | A copy only when the source's ETag matches; tags copied by default; scanning limited to object prefixes.                                                                                                          |
| [RFC 9111](https://www.rfc-editor.org/rfc/rfc9111.html), [MDN: Clear-Site-Data](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Clear-Site-Data)                                                                | A browser may keep a `private` response; after `max-age` it checks again and a `304` reuses it; signing out can clear the browser's cache.                                                                        |
| Slack help and feature notes, as listed in [references](../../design/references.md#board-completeness-slack-linear-and-file-storage-read-2026-12-20)                                                                                | Keyboard shortcuts, Activity, search modifiers, files, unreads, pause notifications, enterprise security.                                                                                                         |
| Linear docs and changelog, as listed in [references](../../design/references.md#board-completeness-slack-linear-and-file-storage-read-2026-12-20)                                                                                   | Teams, issues, display options, views, inbox, notifications for subscribed issues, triage, sub-issues, projects, cycles, GitHub, agents, roles, audit log.                                                        |
| [PostgreSQL: Controlling text search](https://www.postgresql.org/docs/current/textsearch-controls.html), [WebKit: Web Push for web apps on iOS and iPadOS](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)  | `websearch_to_tsquery` ignores prefix matching, while `to_tsquery` takes `*`; on an iPhone, Web Push works only for an app added to the Home Screen, from iOS 16.4.                                               |
| [Vercel Workflows](https://vercel.com/docs/workflows)                                                                                                                                                                               | Each step's inputs, outputs and errors are recorded automatically, so a secret must never be one.                                                                                                                 |
| [MDN: Notification tag](https://developer.mozilla.org/en-US/docs/Web/API/Notification/tag)                                                                                                                                          | Notifications that share a tag can replace each other, so a screen doesn't fill with similar ones.                                                                                                                |
| npm registry                                                                                                                                                                                                                        | Package versions named above.                                                                                                                                                                                     |
| The board's code and the dev site                                                                                                                                                                                                   | The surveys of today's board and a hands-on walkthrough of the dev site on 2026-12-20.                                                                                                                            |
