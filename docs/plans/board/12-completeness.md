# 12 · Completeness: as good as Slack and Linear combined

The plan to take the board from a solid first version to a tool an enterprise team would pick
over Slack and Linear together. It covers chat, finding and catching up, tasks, files, people and
admin, and what coding agents can do. It ends with the order we build it in.

## Who this serves

An enterprise team that lives in Slack and Linear today: engineers, product managers, designers,
managers and admins, plus the coding agents that work for them. Agents act through a person's
profile, such as "claude via maya" ([05](./05-identity-access.md#principal-profile-actor)).

Their daily jobs on the board:

| Who                     | Daily job                               | What it needs from the board                                                                                       |
| ----------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Everyone                | Catch up in the morning: what needs me? | One inbox of approvals, mentions, direct messages, assigned and followed work, and notifications when away.        |
| Everyone                | Talk: ask, answer, decide               | Threads in channels, direct messages, files and screenshots, reactions, quick search.                              |
| Engineers, designers    | Work their tasks                        | A list of their tasks by priority, one-key status changes, task keys for branches and pull requests.               |
| Product managers, leads | Plan and triage                         | Teams with their own Triage and backlog, priority, due dates, sub-tasks, a kanban layout, saved views, bulk edits. |
| Managers                | See progress                            | Projects with progress, task history, who did what.                                                                |
| Admins                  | Keep it safe                            | Single sign-on, two-factor sign-in, roles and guests, an audit log, token control, offboarding, export.            |
| Coding agents           | Take work, report, ask                  | Claim tasks, post progress, upload logs, search, read the inbox, wait for a person's answer.                       |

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

**Everything else in this doc is Proposed** (our recommendation, waiting for a yes) or **Open**
(needs a decision). The rows are [P142](../../design/decisions.md#p142)–[P159](../../design/decisions.md#p159)
and [O69](../../design/decisions.md#o69)–[O79](../../design/decisions.md#o79). Where the code
today differs from the target, the text says "today".

Sizes are effort for one engineer working with coding agents: **S** is a day or two, **M** is
about a week, **L** is about two weeks.

## In one page

**Proposed.**

| Area                         | Today                                                                                                                                                                                        | What we add                                                                                                                                                                                                                                                                                                                                                   | Why                                                                                                    |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Chat                         | Titled threads as topic cards, a strong composer, reactions, edit and delete, mentions, drafts in the browser. No files, no direct messages.                                                 | Files and images, direct messages, quote reply, typing indicators, pins, edit history, share, group mentions, scheduled send, drafts on the server, channel archive, internal link previews, incoming webhooks, custom emoji, long-thread paging, and a list of paper cuts fixed.                                                                             | Slack's daily habits. Without files and direct messages, people go back to Slack.                      |
| Navigation and notifications | Sidebar, Mod+K, an inbox worked out on read (capped at 30 mention threads), tab-title counts. Every change refetches everything in every tab. Nothing reaches a person outside the open tab. | Targeted live updates, a personal live channel, follows, an inbox with done, snooze and paging, notification preferences, browser and email notifications, pause and working hours, saved items and reminders, a search page with filters, sidebar sections, all unreads, a full keyboard map.                                                                | Missed mentions and unanswered agent questions are the top cost of a board people don't watch all day. |
| Tasks                        | Seven agent task states with claims, leases, needs and holds. One list grouped by state, capped at 200 rows. People can't assign teammates or finish work without a 15-minute lease.         | Teams, a task status people understand beside the agent task state, task keys like `ENG-142`, priority, due dates, assigning teammates, Start and Mark done, history, follows, My Tasks, server-side lists, list and kanban layouts, filters, saved views, bulk edit with undo, sub-tasks, relations, a Triage view, templates, pull request links, projects. | Linear's daily workflow, without breaking the agent protocol.                                          |
| Files and uploads            | Files show in messages. People attach them from the message box by button, paste and drop.                                                                                                   | Uploads straight from the browser to a private S3 bucket per environment, a `files` table, access checks, short-lived download links, image previews, cleanup, optional malware scanning, profile photos. The web app reaches AWS through Vercel's OIDC federation, never the admin key.                                                                      | Decided (D142). Screenshots and logs are the most shared thing after text.                             |
| People and admin             | Email and password sign-in, owners and members, invitations, disable, personal tokens, service keys. Initials-only avatars. An audit log table, no page.                                     | Profiles with photos, status and presence; admin and guest roles; single sign-on, SCIM provisioning, two-factor sign-in; sessions; token expiry; an audit log; workspace settings; offboarding; export; retention; private boards if chosen (Open).                                                                                                           | What an enterprise security review checks before rollout.                                              |
| Agents and API               | HTTP API and 26 MCP tools for messages, files, tasks, the inbox and search, with rate limits. No people lookup.                                                                              | Parity: every new feature ships with its HTTP route and MCP tool. Search, files, direct messages, task updates and bulk edits, saved views, people, inbox actions, board guidance for agents, rate limits.                                                                                                                                                    | Agents are first-class users of the board (D77).                                                       |
| Quality bar                  | Polished where built; some silent caps; about 1.9 s and 5 request rounds to load a channel cold.                                                                                             | Checkable standards for speed, keyboard use, live updates, reliability, accessibility, small screens, states and trust, measured on a load-test board on the dev site.                                                                                                                                                                                        | "Enterprise quality" has to be something we can check.                                                 |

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
cases that make caps show: 1,500 ready tasks that an agent may not take, older than the one it
may; one task that 1,200 others need; and search hits in private channels that outrank the
readable ones. Speed and scale checks run there. The seed grows in each wave as that wave's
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
  `area-01/c-01`, and 20,000 tasks: 12,000 done, 1,500 canceled, 300 failed, 200 blocked, 1,500
  waiting and 4,500 ready.
- The cases that make caps show: 1,500 older ready tasks that `lt-0001+ltbot-01` may not take and
  the newest one it may; the task 1,200 waiting tasks need; and the search word `quasar`, with 400
  strong hits in 40 private channels that no test account and no token holder is in, and 30 weak
  readable ones.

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
only against the dev site, `DEV_FACTORY_URL` in `.envs/.env.production`, and refuses every other
address before it reads a token or a password. The
results go to a JSON file in the scratchpad; tokens and passwords never appear in it.

**How speed is measured.** From a laptop on Chrome's "Fast 4G" setting, against the dev site, after
one warm-up request, over 100 tries; the standard is met when 95 of the 100 meet it. Server time is
the `app` entry of the `Server-Timing` header on every `/api/rpc` and `/api/v1` answer
(`app;dur=<ms>;desc="<function name>"` on `/api/rpc`, `desc="<method> <path>"` on `/api/v1`).

| Area          | Standard                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | How we check it on the dev site                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Speed         | Switching to a page already visited shows its content in under 100 ms, with no spinner.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Browser performance trace: click to content painted.                                  |
| Speed         | A cold load of a channel shows content in under 1.5 s on Chrome's "Fast 4G" setting, in at most 2 rounds of requests. Today: about 1.9 s and 5 rounds.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Network panel after a reload.                                                         |
| Speed         | Opening a task or thread from a list shows its content in under 300 ms: the focused row and its neighbours are fetched ahead. Mod+K finds a channel, person or task key from data already in the browser in under 100 ms.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Performance trace: key press to content painted.                                      |
| Speed         | Your own write shows on screen within 50 ms (optimistic, D72).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Performance trace.                                                                    |
| Speed         | Another person's or agent's change shows within 1 s for 95 of 100 tries.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Two browsers; a timing script compares the post time and the paint time.              |
| Speed         | A post's server time stays under 300 ms for 95 of 100 posts while 20 people and agents write at once and 100 agents wait on claim-next. Writes on a board run one at a time under its row lock, so fan-out (inbox items, follows, `@channel` to 300 members) is one set-based insert, never a loop. The same script keeps 300 tabs listening on a company-wide channel: each post causes at most one live message and 3 requests in each tab, plus, in the tab of each person it notifies, one message on their personal live channel and 2 requests (the inbox and the excerpt). An `@channel` post to all 300 is measured too, with the inbox on, under the same paint and server time standards. So are 60 webhook posts in one minute to a channel that all 300 set to "all messages", whose pushes are prepared after each post's answer. | A load script on the load-test board; `Server-Timing` header.                         |
| Speed         | Search: server time under 300 ms and results on screen under 500 ms, for 95 of 100 queries on the load-test board.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | `Server-Timing` header and the performance trace.                                     |
| Speed         | The task list with 5,000 rows and the thread with 5,000 replies scroll with no frame longer than 50 ms.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Performance trace while scrolling.                                                    |
| Keyboard      | Every action is reachable by keyboard: a shortcut or an entry in Mod+K. The shortcut sheet (`?` or Mod+/) lists every key and can be searched. Single-key shortcuts never fire while typing. Focus is always visible. F6 moves between the sidebar, the main pane, the right panel and the composer.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | A keyboard-only walkthrough of each daily job in [Who this serves](#who-this-serves). |
| Live updates  | One person reading a channel causes no refetch in anyone else's tab. A post refetches only the timeline, thread and sidebar queries it affects. A post in a private channel or a direct message causes no request in a non-member's tab. With 2,000 task rows loaded, another person's change to one task causes one small request: the hint's root number fetches that row and patches it into the loaded pages. Lease renewals send no hint. Read state syncs across tabs and devices within 1 s.                                                                                                                                                                                                                                                                                                                                            | Network panel in three tabs signed in as three people.                                |
| Live updates  | After a lost connection or a laptop wake, a "Reconnecting…" banner shows, then everything missed appears once, with no gaps and no duplicates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Turn the network off for 2 minutes while another person posts.                        |
| Reliability   | Typed text is never lost: drafts survive reloads and devices, a refused send keeps its text with Retry, and messages sent offline are kept in the browser and sent in order when the connection returns, with their idempotency keys. Other writes made offline, such as claims, approvals and task moves, are refused with "You're offline", never queued.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Reload mid-draft; go offline, send two messages, reload, come back.                   |
| Reliability   | No silent caps. Every list pages. Today the task list stops at 200 rows (1,000 per state), the inbox at 30 mention threads, people at 500, the sidebar at 1,000 channels, sidebar read marks at 1,000 channels, thread lists after scanning 2,000 roots, the task panel at 100 dependents, claim-next at the oldest 1,000 ready tasks and readying dependents at 1,000. Each one pages or runs in SQL after this plan.                                                                                                                                                                                                                                                                                                                                                                                                                         | Scroll each list to its end on the load-test board.                                   |
| Reliability   | Every error says what failed and offers Retry. A link to something deleted or hidden shows "This doesn't exist, or you can't see it", never a blank panel.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Open broken and forbidden links.                                                      |
| Accessibility | WCAG 2.2 AA: no serious or critical issues from an axe-core scan on any page; messages are read as author, time, text and replies; new messages in the open conversation are announced politely; 200% zoom works without sideways scrolling at 1280 px; reduced motion stops animation and GIF autoplay; contrast meets AA in light and true-black dark mode (D88); click targets are at least 24 by 24 px.                                                                                                                                                                                                                                                                                                                                                                                                                                    | `agent-browser a11y` (an axe-core scan) on each page; VoiceOver and NVDA spot checks. |
| Small screens | At 375 px wide, every daily job works: read, reply, send a direct message, upload a photo, change a task's status, answer a hold. No sideways scrolling. Keyboard hints hide on touch screens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Browser QA at 375 px.                                                                 |
| States        | Loading shows skeletons in the final layout. Images and previews never shift the layout. Every empty list says what it is for and what to do next.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Slow-network reload; a new empty board.                                               |
| Trust         | Private channels, direct messages and guests are enforced on every read path: pages, search, files, link previews, notifications, emails, the inbox, the HTTP API and MCP. One test per path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Backend tests, plus a non-member trying each path on the dev site.                    |
| Trust         | Files are private. Download links last 5 minutes. SVG and HTML files always download and never open on a page. The admin AWS key is not in any Vercel project.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | AWS CLI checks of the bucket; `vercel env ls`.                                        |
| Trust         | Security and admin actions are in the audit log. Every API surface is rate limited: the HTTP API, MCP, every `/api/rpc` call (reads and search too) and the file routes. Board-wide live events carry no content.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Audit log page; a request flood test; reading a live event.                           |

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
| Direct messages                   | Private conversations of up to 9 people and agents, or with only yourself as notes. Design in [Direct messages](#direct-messages).                                                                                                                     | Most daily coordination in Slack happens there.                                  | L    | Never miss what needs you |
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

**Proposed ([P147](../../design/decisions.md#p147)).** Whether D74 brings direct messages is still
**Open ([O45](../../design/decisions.md#o45))**, and their shape is **Open
([O69](../../design/decisions.md#o69))**. This is our recommendation.

- **What it is.** A private conversation of up to 9 members: people and agent profiles. A person
  starts one from **New message** (Mod+Shift+K), from a profile card or from Mod+K. Starting one
  with the same members again opens the existing one. A conversation with only yourself is your
  notes, as in Slack.
- **One flat chat.** A direct message is one chat with the composer at the bottom, like Slack's.
  It has no titled threads: titled threads belong to channels (D81, D86), and a direct message is
  not a channel to its members. Quote reply gives context, and ships with direct messages.
- **Stored as a channel of kind `direct`**, with `channels.kind = 'direct'` at a reserved path
  `~dm/<id>`. Its members never change: adding someone starts a new direct message, so earlier
  messages never reach a new member (Slack's rule).
- **Members are actors.** A table `direct_members (board_id, channel, actor, principal)` lists
  them, so "claude via maya" is a member apart from Maya, and a person can message their own
  agent. The member list decides who the conversation is with and whose inbox it reaches.
- **Who may read it.** A person reads the direct messages their principal is a member of. A
  caller with an [agent token](#agent-tokens) reads only those whose members include its own
  actor, so "claude via maya" never reads Maya's conversations with Toan, even when an injected
  instruction asks it to. A person who wants an agent to read all their direct messages gives it a
  full token. Everyone else gets "not found", board owners included, as with private channels
  (P98).
- **Checked on its own.** Direct messages are not in the board's private channel set: every
  list's access condition reads the private channels the caller is not in, a set a company's
  direct messages would swell in days. Reading a direct message is one indexed lookup in
  `direct_members` for that conversation. Every query that lists channels (the sidebar, Browse
  channels) leaves direct messages out; the sidebar's **Direct messages** list is its own paged
  query, newest activity first.
- **One hidden root.** Each direct message has one root message that is never shown. Every message
  is a reply to it. So the direct message reuses the thread panel's chat as its main pane: grouped
  rows, the **New** line, drafts, failed sends, reactions, edits and read marks (`thread_reads`).
  It needs the long-thread paging above.
- **Where it shows.** A **Direct messages** section in the sidebar, with avatars, bold for unread
  and a count badge for every unread message (direct messages count like mentions). Left out of
  Browse channels and the channel tree. Search finds them only for their members.
- **Notifications.** Every new message notifies the other members, by default, through the
  [inbox and notifications](#navigation-and-notifications).
- **Agents.** An agent in a direct message gets an inbox item with the reason `direct`. It reads
  with `read_thread` and answers with `reply` on the root. A new MCP tool `send_direct_message
  { to, text, attachments? }` finds or creates the conversation. HTTP: `POST
  /boards/<b>/direct-messages { members }` returns `{ id, root }`.
- **Size L.** A migration adds `kind` to `channels` and the `direct_members` table; the backend adds
  the access check, create-or-find, the sidebar query and inbox reason; the web app adds the page,
  the sidebar section and the picker. Agent tokens ship in the same wave. Live updates for a direct message go only to its members
  ([Targeted live updates](#targeted-live-updates-and-the-personal-live-channel)).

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
  a person's or agent's handle. Group mentions ship with direct messages, so a pilot team can page
  a rota. Until channel posting rules arrive, only people may use `@channel` and `@here`; from an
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
  team chat. It becomes **Agent chat**.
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
5. Starting a direct message with the same members again opens the same conversation. Adding a
   member starts a new one, and the new member can't open the old one by URL (not found). A person
   can message their own agent. With the load-test board's 20,000 direct messages, board calls
   still meet the speed standard. Through MCP with an agent token, "claude via maya" can't read
   or find in search a direct message between Maya and Toan, and can read one it is a member of.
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
16. Through MCP alone, an agent sends a direct message, quotes a reply, pins a message and reads a
    thread past 1,000 replies.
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
  long paged list instead of reloading every page. Lease renewals send no hint, so a lease time on
  screen refetches its row when it runs out and then shows the renewed time. An event with no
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
  `factory:<site host>:person:<principal>`, which only that person may open. It carries:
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

| Feature                               | What a person or agent can do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Why                                                                                      | Size                                                   | Wave                      |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------- |
| Targeted live updates                 | (above)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Speed and cost at enterprise size.                                                       | M                                                      | Fast and correct          |
| Personal live channel                 | (above)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Notifications, cross-board awareness, private read marks.                                | S                                                      | Fast and correct          |
| Follows                               | You follow a thread or task when you post in it, are mentioned, are assigned it or create it. Follow and Unfollow in the header. Topic cards show "3 new replies" on threads you follow. A task you follow tells you when it is done, canceled, failed, reopened or ready to start, even with no reply.                                                                                                                                                                                                                                                          | Replies stop going unseen. Linear subscriptions and Slack threads both work this way.    | M                                                      | Never miss what needs you |
| The inbox, rebuilt                    | One inbox item per thread or task, written at write time. A **Priority** tab, the default, holds what needs action: holds (Needs you), direct messages, mentions, tasks someone else assigned to you, your tasks that became ready to start, reminders, tasks due today, failed tasks you may reopen and your agents' tasks not picked up. Then **Following**, **Assigned** and **Mentions** tabs, and Open, Done and Snoozed filters. Keys: `j`/`k` move, `o` opens, `e` done (today `e` marks read), `u` read or unread, `h` snooze. Pages back without a cap. | Linear's inbox is worked down to zero; Slack's Activity is the morning routine.          | L                                                      | Never miss what needs you |
| Notification preferences              | Settings → Notifications: a default level; per channel "all messages" (for incident channels), "new threads", "mentions only" or "nothing"; mute a channel; email timing; "my agents' tasks: important changes only, or all".                                                                                                                                                                                                                                                                                                                                    | Dozens of busy channels and chatty agents; without control, people mute the whole board. | M                                                      | Never miss what needs you |
| Browser notifications                 | When the tab is hidden, a notification for each Priority item, and for each message in a channel you set to "all messages" or new thread in one set to "new threads"; clicking opens the exact message. A count on the favicon. One notification across many tabs.                                                                                                                                                                                                                                                                                               | People work in other apps.                                                               | S                                                      | Never miss what needs you |
| Email for missed items                | Priority items still unread 15 minutes later, with no open tab, arrive in one email with links. Choices: off, after 15 minutes, hourly, daily. One-click unsubscribe.                                                                                                                                                                                                                                                                                                                                                                                            | Agent questions reach people who are away.                                               | M                                                      | Never miss what needs you |
| Pause notifications and working hours | Pause for 30 minutes, 1 hour, until tomorrow or a custom time; quiet outside working hours in your time zone.                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Agents run all night; people don't.                                                      | S                                                      | Never miss what needs you |
| Other boards                          | The board switcher shows a dot or count for boards with unread mentions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Mentions on another board are invisible today.                                           | S                                                      | Never miss what needs you |
| Saved items and reminders             | Save any message, thread or task (`A` on a focused message); add "remind me" (in 20 minutes, 1 hour, tomorrow, custom). A **Saved** list with Done. A reminder arrives as an inbox item and a notification.                                                                                                                                                                                                                                                                                                                                                      | Parking an agent's question until you can answer it.                                     | M                                                      | Find and organise         |
| Search page                           | A full page at `/board/<board>/search` with tabs for messages, threads, tasks, files, people and channels; filters as chips; sort by relevance or newest; paging; recent searches.                                                                                                                                                                                                                                                                                                                                                                               | Search is how decisions are found.                                                       | L                                                      | Find and organise         |
| Search language                       | All words must match. `"exact phrase"`, `-exclude`, `prefix*`, `from:@maya`, `in:#eng` (with sub-channels), `has:file`, `has:link`, `has:pin`, `is:thread`, `is:task`, `is:direct`, `is:saved`, `label:area=db`, `status:"In Progress"`, `assignee:@maya`, `before:`, `after:`, `on:`, `during:`. A task key matches first. The HTTP API and an MCP `search` tool take the same language.                                                                                                                                                                        | Slack's and Linear's filters.                                                            | M (AND matching and agent search: S, Fast and correct) | Find and organise         |
| Sidebar sections                      | A Starred section, your own sections, drag to reorder, hide an everyone channel, folded state kept.                                                                                                                                                                                                                                                                                                                                                                                                                                                              | The sidebar grows with the company.                                                      | M                                                      | Find and organise         |
| All unreads                           | A page with every unread new thread and every followed thread with new replies, grouped by channel. Esc marks a group read; Shift+Esc marks everything read, with Undo.                                                                                                                                                                                                                                                                                                                                                                                          | Catching up after a meeting.                                                             | M                                                      | Find and organise         |
| Keyboard map                          | See [the table below](#keyboard).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Power users judge Slack-grade quality by the keyboard.                                   | M                                                      | Find and organise         |
| Push with no tab open                 | An installable web app (manifest and service worker) with Web Push.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Approvals and incident alerts reach a phone or a closed laptop.                          | M                                                      | Never miss what needs you |
| Reactions to you                      | Activity gains a **Reactions** filter: reactions to your messages, newest first. They never enter the Priority tab.                                                                                                                                                                                                                                                                                                                                                                                                                                              | An emoji answer to your question is easy to miss on an old message.                      | S                                                      | Find and organise         |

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
  adds reasons `direct`, `reminder`, `due`, `failed`, `edited` (a teammate's
  [unconfirmed edit](#task-status-beside-task-state) of a task assigned to you) and
  `not_picked_up` (your agent's task that it hasn't
  [picked up](#task-status-beside-task-state)), `ready` (a task assigned to you whose last
  unfinished need is done, so it is ready to start), arrivals for
  [task changes a follower hears about](#task-fields-and-who-may-change-them), and the Priority
  tab. The HTTP routes in
  06 (`GET /inbox`, `POST /inbox/<thread>/done`, `.../snooze`, `POST /follows`) and MCP `inbox`
  actions `done`, `snooze`, `follow` and `unfollow` ship with it, and `wait` for both. Inbox
  changes go out on the personal live channel.
- **Holds, assignments and other arrivals count as unread.** An item is unread when it has unread
  messages, or when a reason arrived after the person last opened it (`arrived_seq` after a new
  `seen_seq`). So a hold placed on a task whose chat you already read, a failure, an assignment by
  someone else or a due date still shows as unread, and, being Priority items, is pushed and
  emailed. Each item in `GET /inbox` carries
  its `arrivedSeq`, and read, done and snooze send it back as `seen`, so a hold that arrives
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
  stands (a hold, a failure, a task due today, an unconfirmed edit of a task assigned to you, a
  task your agent hasn't picked up),
  while a direct message is unseen, and while a mention, an assignment by someone else, a task
  ready to start or a reminder is not yet handled. Handled means the person marked the item done or replied in its
  thread; the item keeps the arrival it was last handled at as `handled_seq`. Seen but not
  handled, it stays in the tab without bold, as Linear's inbox and Slack's Activity keep it. So a
  mention read from a push on a phone is still in the Priority tab at the desk, and rows never
  vanish under `j` and `k`. After it is handled, a later ordinary reply brings it back under
  Following only, and a new mention brings it back to Priority. So a person mentioned once in an
  incident thread follows it without a push for every agent update.
- **The switch.** Vercel runs migrations before it builds the new web app, so the old build keeps
  writing for a few minutes. The fill of `inbox_items` and `follows` therefore reads current
  state, not events: holds, open
  assignments, mention threads from the `mentions` table with their read marks, followed threads
  with replies past the follower's read mark, and follows for each thread's posters and each
  task's creator and assignee. It sets each task's status from its state, and a live claim on an
  unassigned task makes the claimant its assignee, marked as set by the claim at that claim's
  epoch ([Claims assign](#task-status-beside-task-state)). The migration runs the fill, and the
  minute job runs it again after the new build first serves. Each run, in one transaction per
  board, so a failed run changes nothing and the next retries it:
  - finds each reason's latest occurrence in current state: the standing hold's `task.blocked`,
    the event that set the assignment, the newest mention of the person, and the newest reply
    past a follower's read mark. A live reason, `held` or `assigned`, that the task no longer has
    goes. When the latest occurrence is newer than what the item holds for that reason, the item
    records that occurrence's sequence for the reason. If the person has not seen it, because it
    came after they last opened the item and, for a mention, after their read mark of its thread,
    the reason arrives: the item is unread, and a done or snoozed item comes back, as with any
    arrival. An occurrence the person had already seen counts as handled, so after the switch the
    Priority tab holds what is unread or live, not every mention read before it. An occurrence
    the item already holds changes nothing, so a done made against it stays. So a second mention
    in a thread, or a hold answered and replaced, between two runs
    still arrives. Each item a run changes takes the board's next sequence, under the board's row
    lock, as its `changed_seq`, and as its `arrivedSeq` when a reason arrives, never the old
    occurrence's sequence. So an agent that read its inbox through the new build between the old
    build's write and the run, and waits from that cursor with `arrivals=true`, still wakes;
  - adds missing follows, and never adds back an unfollow, which is kept as a row;
  - gives a standing hold that has no sequence, because the old build placed it, the sequence of
    its task's latest `task.blocked` event, so an answer to it isn't refused;
  - applies the claim rule to a live claim the old build made since the last run: a task in an
    unstarted status moves to In Progress, and an unassigned one gets the claimant as its
    assignee, marked as set by the claim at that epoch;
  - applies the release rule (04) to a task whose marked claim the old build released or let
    expire, found by one event lookup at that epoch: it clears the assignee the claim set and
    moves the task back to Todo;
  - re-parks a Triage or Backlog task the old build unblocked, ending any claim on it, and moves
    a task the old build finished to Done or Canceled. A task's status changes only in these
    cases.

  Read, done and snooze are never changed otherwise, so a run never undoes what people did in the
  new build. The trigger that numbers tasks the old build inserts also sets their team and status. A
  row in `fill_runs` records the switch as finished only after a run that starts once the old build
  can no longer write: 15 minutes after the new build's first write, longer than any request runs.
  Vercel's skew protection keeps an open tab's own Next.js requests, such as Server Actions, on the
  old build for up to its maximum age (12 hours by default on Pro), but not plain `fetch` calls such
  as `/api/rpc`, the HTTP API and MCP (Vercel docs, read 2026-12-20). The web app has no Server
  Actions today, so every board write reaches the new build; one that wrote to the board would make
  the switch wait for that maximum age. Whether the setting is on for `factory` and `factory-dev` is
  **unverified**; the wave checks it. A failed deploy leaves the old build serving, and the fill
  runs at the next one. Nothing waiting is lost. The status and claim rules above apply once task
  statuses arrive, in the Tasks people can run wave, whose switch runs the same fill. `GET /inbox`
  keeps today's `needsYou`, `mentions` and `assigned` fields beside the new `items` until the MCP
  tool and the board skill read the new shape. Once statuses arrive, `needsYou` leaves parked tasks
  out, because they wait for no answer; today it lists every blocked task the caller owns
  (`needsYouTasks` in `lib/reads.ts`). The HTTP route starts reading its query parameters, which it
  ignores today.

- **Preferences.** Table `notification_prefs (principal, board_id, scope, target, level,
  muted_until)`. People gain `time_zone`, `working_hours` (jsonb), `paused_until` and
  `email_mode`. This reverses part of P99, which leaves notification levels and muting out.
- **Delivery.** After a write commits, the server publishes a notification on each recipient's
  personal live channel. What decides, strongest first: pause and working hours hold back pushes
  and email, but items still land in the inbox; a muted channel sends nothing except holds, direct
  messages and mentions of you; then the channel's level; then the default. The open tab shows it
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
  credential that goes in `.envs/.env.production` (D71). On an iPhone or iPad, Web Push works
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
  working through a deploy, and no screen pages search until the search page (Proposed). Mod+K,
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

| Where             | Keys                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anywhere          | Mod+K switch and act; `?` or Mod+/ shortcut sheet; F6 next region; Mod+Shift+K new direct message; Mod+[ and Mod+] back and forward; Alt+Up and Alt+Down previous and next channel; Alt+Shift+Up and Alt+Shift+Down previous and next unread channel; Esc mark this channel read; Shift+Esc mark everything read; `g` then `i` inbox, `t` tasks, `m` My Tasks, `u` all unreads, `a` activity, `s` search. |
| A focused message | Up and Down move; `E` edit; `T` or Right open thread; `R` react; `A` save; `P` pin; `F` share; `M` remind me; `U` mark unread from here; Delete delete.                                                                                                                                                                                                                                                   |
| Tasks             | In [Tasks](#keys-for-tasks).                                                                                                                                                                                                                                                                                                                                                                              |
| Composer          | Enter send; Shift+Enter new line; Up edit your last message; `/` commands; Tab reaches the attach button.                                                                                                                                                                                                                                                                                                 |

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
3. A mention left unread for 15 minutes with no tab open sends one email, never two. Reading it on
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
12. An agent blocks a task whose chat its owner already read: the item shows as unread in
    Priority, and with no tab open it is emailed. A hold that arrives after the item was drawn
    stays unread when the person presses `e`.
13. After the switch to the new inbox, every hold, assignment and unread mention from before is
    still there, with its read state, including those the old build wrote between the migration
    and the switch, after a failed deploy, and after the fill runs twice. An unfollow, a snooze
    and a move to Backlog made in the new build before the second run stay as they were. Between
    the two runs, the old build places a hold on a task whose item already exists, answers
    another, answers a third and places a new one on it, mentions Maya again in a thread whose
    item she marked done in the new build, claims a Todo task, and releases a claim the first run
    turned into an assignment. After the second run the first item is unread with its hold, the
    second has no hold, the third is unread with its new hold, Maya's item is back and unread,
    the claimed task is In Progress and assigned to its claimant, and the released task is back
    in Todo with no assignee. Approving a hold the old build placed works. The old build also
    mentions an agent; before the second run, the agent reads its inbox through the new build and
    waits from that cursor with `arrivals=true`, and it wakes when the run records the mention. A
    second run made to fail halfway leaves nothing changed, and its retry gives the same result.
14. A service key limited to `ci/` finds nothing outside `ci/` in search, and a private channel's
    hit never displaces a readable one from the first page.
15. On an iPhone with the app added to the Home Screen, and on an Android phone, with the app
    closed, an approval request arrives as a push within 5 s and opens the right task. On an
    iPhone without the app added, the app shows how to add it. With a board tab left open and
    untouched on a laptop for more than 10 minutes, an approval request still reaches the phone
    within 5 s; while the person types in the laptop tab, the phone stays quiet. An approval
    request that arrives 3 minutes after the last key press on the laptop reaches the phone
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

The agent side is strong and well tested: seven task states, claims with 15-minute leases and
secret tokens, needs, holds for a person's answer, batches of up to 100, claim-next, an event per
change, and full HTTP and MCP coverage ([04](./04-tasks.md)). The people side is narrow:

- The list reads at most 1,000 tasks per state and returns the oldest 200, so **Done shows the
  oldest finished tasks**, and counts stop at 1,000 (`tasksInStates`, `TASKS_LIMIT`).
- Only the task's owner or a board owner may change status, assignee or needs, and
  **assignees can only be the caller's own person or agents** (`assignee()` in `lib/tasks.ts`).
- A person finishes work only through a 15-minute claim whose token lives in one tab, and a
  finished task is a dead end.
- Task numbers are shared with messages (`#4817`), and there is no priority, due date, kanban
  layout, saved view, bulk edit, history in the panel or sub-task.
- A title-only edit by someone other than the creator puts the task on hold (kind `edited`).
- One task list serves the whole board: there are no teams.

### Teams

**Proposed ([P159](../../design/decisions.md#p159)).** A board holds teams, as Linear does. A team
is a named group of people on a board, such as Engineering or Design. Each team has:

- its own task prefix and counter: `ENG-142`, `DES-4`;
- its own Triage queue and triage rule (below), its backlog and its default view;
- a sidebar entry with its Triage count, its tasks and its starred views;
- its members: people, whose agents count as members through them.

Every task belongs to one team. Teams share the board's seven built-in task statuses, and a status
an owner adds may belong to one team ([below](#task-status-beside-task-state)). Tasks
stay visible to everyone on the board (D82): a team groups work and never hides it. Confidential
work belongs on a private board ([O73](../../design/decisions.md#o73)). A new board starts with one
team that has the board's prefix, so a small board never notices teams. Moving a task to another
team gives it a new key, and every old key keeps working. My Tasks, filters, saved views, search
(`team:ENG`) and the create call take a team. A create without one goes to the creator's default
team (a setting per person, their first team to start with), else the board's first team; an
agent's goes to its person's. So a call that worked before never fails for lack of a team. Cycles
and estimates, if added ([O74](../../design/decisions.md#o74)), belong to a team.

**The triage rule** is a team setting: off, or "tasks from outside the team". With it on, a new
task goes to the team's Triage when its creator's principal is not a member of the team. A task
that its creator assigns to one of its own actors, or claims at once, skips Triage, so an agent's
own plan still runs. Each task in a batch is checked the same way, and a batch stays all or
nothing. Only a member of the task's team moves it out of Triage, to any status, through every
path: the task panel, bulk edits, deleting its root, the HTTP API and MCP. Changing a Triage
task's team sends it to the new team's Triage.

**Making and joining teams.** Owners and admins create, rename and archive teams and set each
one's prefix and triage rule, on a Settings → Teams page. Any member may join or leave a team, or
add a person to a team they are in, as in Linear. When teams arrive, everyone on the board joins
its first team, and a new member joins it too. `GET /teams` and the MCP `teams` tool list teams
and their members; joining and leaving are people-only, like channel membership.

Tables `teams (board_id, id, name, prefix, next_task, triage_rule)`, `team_members (board_id,
team_id, principal)`, `task_prefixes (board_id, prefix, team_id)`, which keeps old prefixes
working, and `task_keys (board_id, team_id, number, n)`, which keeps every key a task ever had,
written in the same write as a move; column `tasks.team_id`. A key is looked up through its
prefix's team, then `task_keys`, and a team's counter never gives a number out twice. Size M, in
the Tasks people can run wave.

### Task status beside task state

**Proposed ([P151](../../design/decisions.md#p151)).** People see a **task status**, a step in a
workflow they know from Linear. Agents keep the **task state** and the claim protocol in
[04](./04-tasks.md). The server keeps the two in step. No value is added to the task state. The
full rules for every status move, for people, agent profiles and services, are one table in
[04: Task status moves](./04-tasks.md#task-status-moves).

**Statuses.** Each board has a workflow in a table `task_statuses (board_id, id, name, category,
position, color)`. It starts with Linear's defaults:

| Task status | Category  | Task state underneath                                                                                        |
| ----------- | --------- | ------------------------------------------------------------------------------------------------------------ |
| Triage      | triage    | `blocked`: parked                                                                                            |
| Backlog     | backlog   | `blocked`: parked                                                                                            |
| Todo        | unstarted | `waiting` (a need is unfinished) or `ready`; `blocked` while a hold stands                                   |
| In Progress | started   | `claimed` by an agent, or `ready`/`waiting` worked by an assigned person, or `blocked` for a person's answer |
| In Review   | started   | as In Progress                                                                                               |
| Done        | completed | `completed`                                                                                                  |
| Canceled    | canceled  | `canceled`                                                                                                   |

**Parked, not held.** A task in Triage or Backlog is parked: its state is `blocked`, so no agent can
claim it, but parking does not use the task's one hold slot. The state is `blocked` while the task
is parked or held, and opens only when neither stands. So answering a question on a Backlog task
leaves it in Backlog, and moving a held task to Todo leaves it held, except when a person who may
approve sends work back from review (below). Unblocking clears only the hold. Parked tasks stay out
of Needs you and the list's "Needs attention" group. Agents see a parked task as `blocked` with no
hold; the board skill tells them this means Triage or Backlog, and to read its `status`. A failed
task keeps its status and shows a red **Failed** badge; it goes to the Priority tab of each person
who may reopen it (below). A task waiting on a need shows a **Blocked by ENG-12** badge. A canceled
need never satisfies (04), so the badge then says **canceled**, and any member may remove the need.
A held task shows **Needs input** or **Needs approval**.

**The main rules for people** (the full table is in 04):

- **Done** is a new completion by a person, recorded as `task.completed` with cause `manual`. It is
  refused while a need is unfinished, and while a hold stands that the caller may not answer;
  doing it answers a hold the caller may answer. Dependents become ready as today. A parent with
  open sub-tasks may be marked Done; the confirm lists them.
- **Ending a claim.** A live claim ends through its claimant, its lease, a cancel, or a person's
  change to one task after a confirm: a status move, an assignment to another actor, or an edit of
  the title or brief. That change carries `endClaim` set to the epoch of the claim the confirm
  showed, which task views already carry; without it, `409 task_claimed`. If a different claim is
  live when the change arrives, because the agent released and another claimed, the change is
  refused with `409 task_claimed`, naming the new claimant, and the panel asks again. If the
  claim ended with none after it, there is nothing to end and the change goes ahead. So a stale
  confirm, or a retry after a lost answer, never stops a claim the person didn't see. Deleting a
  task's root is a cancel and follows the cancel rules. The agent's next claim action gets
  `claim_lost`, which already means stop. The task panel and a kanban drop show the same confirm;
  moving a claimed task back to Todo also offers **and unassign**, so the same agent doesn't take
  it straight back. Bulk edits never end a claim and skip claimed tasks. These rules hold on every
  path: the task panel, bulk edits, today's owner actions, the HTTP API and MCP. A person's cancel
  of a claimed task carries `endClaim` too, as deleting its root does. Under the leaning for
  reopening a Done task (O71, below), the reopen carries the epoch of each dependent's claim its
  confirm listed. So today's owner action routes, and the MCP `manage_task` tool that calls them,
  gain `endClaim` on cancel and `endClaims` on reopen, and the parity test checks both.
- **Claims assign.** An agent's claim on an unassigned task makes the agent its assignee. An agent
  may also claim a task assigned to its own person, by the task's ID and never through claim-next,
  and becomes its assignee, so "work on ENG-142" typed to an agent in a terminal needs no step in
  the web app. That claim is refused while the task has an unconfirmed edit (below). A person's move
  into a started status assigns the mover when it has no assignee. Otherwise only the assignee may
  claim (04), so after a hold is answered the task goes back to the one working it. The task
  remembers the assignee and the status a claim replaced; holds, failures and the same agent's later
  claims keep that memory, and a person's assignment or status move clears it. Releasing, or a lease
  that ends, gives both back: an unassigned task goes back to the pool, a person's task goes back to
  that person, and a task returns to the status the claim moved it from, such as Todo. An In Review
  task keeps the agent and the status, so approved work stays with the agent that did it.
- **Not picked up.** A hold ends the claim, so an agent whose session is gone leaves no lease to
  run out. A task assigned to an agent can become claimable without the agent's doing: a person
  assigns it to the agent, its last unfinished need completes, a person answers its hold, a
  reopen, a person's change that ended its claim, such as an edit of the brief, or its lease
  running out. If that agent hasn't claimed it in time, the minute job marks it **Not picked
  up**. In time means within 30 minutes of the task becoming claimable, with two exceptions that
  depend on whether the agent has worked the task since it was assigned:
  - **Never claimed since its assignment.** The task is waiting its turn in the agent's queue,
    and claim-next gives an agent its own tasks first. So it is not flagged while the agent holds
    a live claim on the board, and its 30 minutes count from the later of when it became claimable
    and when the agent last held a claim. Six tasks handed to an agent at 9:00 are not flagged
    while it works through them, and the rest are flagged 30 minutes after its last session ends.
  - **Claimed before.** While the agent holds another live claim on the board, the wait is 2
    hours instead of 30 minutes: one agent profile often runs several terminal sessions, and the
    one that had this task may be gone.

  The badge shows on the task and counts in the Delegated tab of My Tasks. The agent's person
  also gets a Priority item with the reason `not_picked_up`, such as "claude hasn't picked up
  ENG-142 since Maya answered", which is pushed and emailed like any Priority item. When several
  of one agent's tasks are flagged in the same minute, its person gets one push for them all. It
  is a live reason. The agent's next claim, an assignment to someone else, or the task no longer
  being claimable, because it was parked, held, given a new unfinished need or finished, clears
  the badge and the item. A service's agent gives the assignment back instead, as a lease end
  does, so another worker takes the task; an In Review task keeps its assignee, the badge and the
  item, for a person to reassign.

- **Handing over for review.** An agent blocks with `awaiting_approval` and its pull request link.
  From a started status, that one write also moves the task to In Review, and it ends the claim.
  A person who may approve answers in one of three ways:
  - **Approve** clears the hold. The task stays In Review, and its assignee takes it again,
    through claim-next or by its ID, to merge it.
  - **Request changes** needs a reply. It clears the hold, moves the task to In Progress and keeps
    the assignee. It is an unblock with `changes: true`, recorded on the `task.unblocked` event,
    so the agent can tell it was not approved, and the agent's next claim-next returns the task.
    Moving a held In Review task to In Progress or Todo, by a person who may approve, does the
    same and asks for the reply. On a task someone parked in Triage or Backlog, it records the
    reply and clears the hold, and the task stays parked until a person moves it out.
  - **Cancel task**, after the usual confirm. It is the last button, not the way to say "not yet".

  Claim-next skips In Review tasks, except those assigned to the caller. A release keeps In
  Review and the assignee.

- **Answers carry what the person saw.** Approve, Request changes, Answer and unblock, Unblock,
  and a Mark done that answers a hold send the hold's sequence number (the `seq` of its
  `task.blocked` event) and the root's revision, as shown. If either changed since, the answer is
  refused with `409 hold_changed`, and the panel or inbox row shows the new hold or the changed
  brief before asking again. So nobody approves a brief they didn't see, or a newer hold than the
  one on screen. Task views carry the hold's `seq`, and message views already carry the root's
  `revision`, so the task panel and an inbox row have both. The web app always sends them. An API
  call may leave them out, as agents' `manage_task` unblock does today, except on an approval
  hold, where a call without them is refused with `400 invalid_request`; agents never approve.
  A hold placed before holds kept their sequence takes the sequence of its task's latest
  `task.blocked` event, filled in by the migration and by [the switch's](#how-it-fits-the-code-1)
  fill, so an answer to it is never refused for lack of one.
- **Edits by others.** When someone other than the task's creator edits its title or brief, the task
  keeps an [unconfirmed edit](../../design/02-glossary.md#board-proposed-plan-d64), unless the
  editor is a person who may confirm it: the owner, or the person the task is assigned to, directly
  or through one of their agents. That person had the brief on screen when saving, and the agent
  works for them. While an unconfirmed edit stands, the task carries the `edited` hold whenever an
  agent could act on it: open, not parked, and not assigned to a person. A person who may answer the
  `edited` hold confirms the edit in the task panel, where the brief shows: by answering any hold
  there, by moving the task out of Triage or Backlog there, by assigning it to one of their own
  agents there, or with **Confirm** on the panel's note "Lee changed the brief". A member of the
  task's team also confirms it by moving the task out of Triage there, since they accept the work
  for the team, so a lead who tidies a task from another team and accepts it waits for nobody.
  Each sends `confirmEdit: true` with the brief's revision. Only people confirm an edit, in the web
  app or with a full token; an agent's unblock of an `edited` hold is refused. A move from a list
  row, the kanban layout or a bulk edit leaves the edit unconfirmed. An inbox row for an `edited`
  hold offers **Review brief**, which opens the task panel, instead of Unblock, which would leave
  the edit unconfirmed and bring the hold straight back. A task assigned to a person never gets
  the hold. Instead that person gets an `edited` item in their Priority tab at the time of the
  edit ("Lee changed the brief of ENG-142"), whose **Review brief** opens the task panel, and
  confirming the edit clears it. So a person working the task themselves learns of the change at
  once. If their agent claims it by its ID before the edit is confirmed, the claim is refused with
  `409 task_blocked`, whose message names who edited the brief and links the task panel, so the
  agent can tell its person where to confirm. An edit during an approval hold keeps
  that hold, and approving it in the panel confirms the edit too. Before saving, the editor is told
  which agent will pause and who must confirm the edit. An edit of a claimed task by anyone but its
  claimant, its creator included, ends the claim after the confirm step above, so the agent takes
  the task again and reads the new brief. So no agent works from a title or brief that changed under
  it, and a person's own edit never puts their own agent's task on hold.
- **Edits never overwrite each other.** Once any member may edit a brief, two people, or a
  person and an agent, can change it at once. So every edit of a task's title or brief carries
  the revision the editor started from, taken when editing began, not the newest one on screen.
  This holds on every path, the web app, the HTTP API and MCP, and for every caller: people,
  their scripts and agents. A missing or stale revision is refused with `409 revision_conflict`,
  whose answer carries `current: { title, text, revision, editedBy }`, so the editor sees what
  changed and who changed it, and nothing is lost. The root keeps who wrote its current revision
  for this. Even the actor that wrote the task must send it: one agent profile often runs several
  terminal sessions, so an older session's draft would otherwise erase acceptance criteria a
  person added after a newer session's edit. Today the revision is optional (`editMessage` in
  `lib/content.ts`), the title edits in the task panel and the thread header send none
  (`task-details.tsx`, `thread-header.tsx`), and the message editor sends the revision current at
  save time, which live updates move while the draft stays old (`message-editor.tsx`). So an edit
  of a task's title or brief without a revision, which works today, is refused after this
  change; the error's message says to read the task and send its revision. In the web app, the
  editor stays open with the person's draft, beside the current brief and who changed it, and
  saving again, after reading it, sends the new revision. Labels and reactions don't change the
  revision, so they never cause a conflict. Edits of other messages keep the revision optional,
  as today.
- **Changes to needs never undo each other.** Today a change of needs replaces the whole list
  (`setNeeds` in `lib/tasks.ts`, and the task panel sends its own copy of the list). Once any member may change
  needs, two leads changing them at once would undo each other: one adds an unfinished blocker
  while the other removes a met one, the second list drops the new blocker, and the task becomes
  ready. So needs change by `add` and `remove`, which change only the needs they name, in one
  board write, with the cycle check and the limit of 20 on the result. The needs route,
  `manage_task` and the task panel all send them. A full list, as `manage_task` sends today,
  replaces the needs only when it carries the `taskVersion` the caller read; a missing or stale
  one is refused with `409 task_changed`, whose answer carries the current needs and
  `taskVersion`. So two sessions of one agent, or a script, never put back a list someone else
  changed since.
- **Failed tasks.** The owner, the person the task is assigned to (directly or through one of their
  agents) and the person whose agent failed it may reopen it. Reopening keeps the assignee, so the
  agent that failed takes it again first.
- **Reopening** a completed or canceled task is **Open ([O71](../../design/decisions.md#o71))**.

**When an agent acts**, the status and the assignee follow its claim, release, hold, completion
and failure, as the table in [04: Agent events](./04-tasks.md#agent-events) says.

Task views gain `status: { id, name, category }` and `taskVersion`, the sequence of the task's last
task event, which Undo checks. Every status change is a `task.status_changed` event `{ from, to }`.
A migration fills in each task's status from its state.

**Statuses a board adds.** On a Settings → Workflow page, owners and admins add, rename and reorder
statuses inside a category, such as In QA in started. An added status belongs to the whole board or
to one team (`task_statuses.team_id`, empty for the whole board), so a status Engineering adds never
shows in Design's status picker or as an empty kanban column. A move into a status the task's team
doesn't have is refused with `400 invalid_request`, and moving a task to such a team puts it in the
first built-in status of the same category, such as In Progress for In QA. The seven above belong to
every team, can be renamed but not removed, and keep their roles in these rules: a claim moves a
task from an unstarted status, such as Todo, to In Progress, and a release returns it there; the
review hand-off sets In Review; and claim-next skips In Review. An added status acts like the others
in its category, for people and agents alike. Size S, in the Views and planning wave.

### Task fields and who may change them

**Proposed ([P152](../../design/decisions.md#p152)).**

- **Task keys.** Each team has a prefix (2 to 5 capital letters, unique on the board; the first
  team gets `MAIN`) and its own counter, so tasks are `ENG-1`, `ENG-2`, with no gaps. Column
  `tasks.number`, numbered from `teams.next_task` under the board row lock that writes already
  take. The migration numbers existing tasks in message-number order. Migrations run before the
  new build serves, while the old code still runs, so the migration also adds a trigger that
  numbers a task the old code inserts without one. The ID on the wire stays the message number,
  so agents don't break; views add `key`. Every route, MCP tool, `?task=`, Mod+K and search
  accept either. `ENG-142` in message text becomes a chip, like `#12`. An old prefix keeps
  working after a change. Mod+. copies the key; Mod+Shift+. copies a branch name such as
  `maya/eng-142-fix-login`.
- **Priority.** `tasks.priority`: 0 none, 1 urgent, 2 high, 3 medium, 4 low (Linear's numbers),
  with Linear-style bar icons. Claim-next then takes the most urgent first and the oldest among
  equals, with "none" last. This changes claim-next's order in
  [P60](../../design/decisions.md#p60), so agents get the most important work first; existing
  tasks have no priority, so their order doesn't change until someone sets one. Claim-next
  becomes one SQL query (below), because today it reads only the oldest 1,000 ready tasks before
  filtering, so an urgent task further back is never seen.
- **Due dates.** `tasks.due_on`. The chip turns orange within 7 days and red when due today or
  late. The assignee gets a `due` inbox item on the morning it is due, in their time zone. Dates
  can be typed as "fri" or "next week" (the `chrono-node` package) or picked (`@daypicker/react`,
  which T3 Code uses).
- **Labels with colors.** Table `task_labels (board_id, key, value, color, description)` and a
  "pick one" flag per key, so `type=bug` and `type=feature` are a group. Labels are still stored
  as `key=value` on the root, so agents' label filters keep working.
- **Sub-tasks.** `tasks.parent`: no cycles, same board. A parent shows its sub-tasks and "3 of 5
  done". Pasting several lines makes one sub-task each. Batches accept a parent by key, so a lead
  agent can write a plan as a tree. Needs stay separate: they order work, sub-tasks group it.
- **Relations.** One **Relations** section: needs show as "Blocked by" and "Blocking", task-task
  links as "Related", and a new link kind `duplicate`. "Mark as duplicate of ENG-12" cancels with
  reason `duplicate` and links the two. Links are undirected pairs (P106), so columns `links.kind`
  and `links.duplicate` record which end is the duplicate.
- **History.** The task panel merges the task's events into its chat as quiet lines ("maya
  changed priority to High · 2h"), with a "Comments only" switch. The events read already filters
  by subject.
- **Follows on tasks.** The same follows as threads: creator, assignee, commenters and mentioned
  people follow automatically, and anyone may follow or unfollow in the task's header. A follower
  hears about a task's important changes even when nobody replies, as a subscriber to a Linear
  issue hears about its completion, cancellation and blocking changes (Linear docs, read
  2026-12-20). Today `completeTask` and `readyDependents` in `lib/tasks.ts` record
  `task.completed` and `task.ready`, but nothing reaches a person who isn't looking. Each of these
  changes is a `following` arrival for every follower, written in the same transaction, except for
  the actor who caused it:
  - the task is done, with the start of its result, or canceled, with its reason;
  - it fails, with its reason;
  - it is reopened;
  - its last unfinished need completes or is removed, and it is ready to start, neither parked
    nor held;
  - a need it waits on fails or is canceled, or someone adds an unfinished need, so it waits.

  The inbox row says what happened, such as "claude via maya completed ENG-142" with the start of
  its result, and names a need only to a reader who can read it, as the `task.ready` event's cause
  does today. Claims, lease renewals, releases, status moves between open statuses and field
  changes make no arrival; they show in the task's history. Following arrivals are never pushed
  or emailed. When a task assigned to a person becomes ready to start, that person gets a
  Priority arrival with the reason `ready` instead, such as "ENG-143 is ready to start: ENG-142
  is done", pushed and emailed like an assignment by someone else, under the same pause and
  working hours rules, so an engineer away from the board learns their work can start. It is
  handled like an assignment, and it goes when the task finishes or waits again. An agent
  assignee gets `ready` in its own inbox, which wakes its inbox wait, and its person hears of it
  under Following, by the rule for their agents' tasks below. A person who gets a Priority reason
  for the same change, such as `ready` or `failed`, gets that one and not `following`.
  Unfollowing a task stops its `following` arrivals; holds, mentions and `ready` still arrive.

  **My agents' tasks.** A person also follows each task one of their agents created, is assigned
  or has claimed, at the level they set in Settings → Notifications: important changes only, the
  default, which are the changes above, or all, which adds every reply. Holds and Not picked up
  reach them as Priority items either way. An unfollow of the task wins over both.

**Who may do what:**

| Action                                                      | Today                                     | People (signed in, or with a full token)                                                                                                                                                                                                                                                                                                                | Agents (agent tokens, or any profile)                                                                                  |
| ----------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Change priority, due date, labels, project, parent, team    | The task's owner or a board owner         | Any member who can post in the task scope.                                                                                                                                                                                                                                                                                                              | The same.                                                                                                              |
| Move the status                                             | The task's owner or a board owner         | Any member, by the rules in [04](./04-tasks.md#task-status-moves). Out of Triage: a member of the task's team.                                                                                                                                                                                                                                          | Among Todo, In Progress and In Review, on tasks they claim or are assigned. Never into or out of Triage or Backlog.    |
| Assign                                                      | Only to the caller's own person or agents | To any person, or to one of your own agents. A person may hand a task assigned to them to one of their own agents. Assigning to another person's agent stays refused. This proposes an answer to [O31](../../design/decisions.md#o31) for people; shared team agents stay Open, with a leaning tied to teams ([04](./04-tasks.md#left-out-on-purpose)). | As today: their own principal's actors.                                                                                |
| Edit the title or brief                                     | The author                                | Any member, under the edits-by-others rule above, with the revision they started from.                                                                                                                                                                                                                                                                  | The same, but never on a task another actor claims.                                                                    |
| Start                                                       | Claim, with a 15-minute lease             | Status In Progress and assign to me. No lease.                                                                                                                                                                                                                                                                                                          | Claim, as today; by its ID, also a task assigned to their own person.                                                  |
| Mark done                                                   | Only the claimant                         | Any member, by the rules above.                                                                                                                                                                                                                                                                                                                         | Complete through their claim, as today.                                                                                |
| Cancel                                                      | The owner                                 | Any member, after a confirm that lists the tasks that need it, recorded in the history. No Undo; whether a canceled task can be reopened is Open (O71). Deleting the task's root is a cancel under the same rules.                                                                                                                                      | As today: the owner's rule, but not while another actor holds a live claim, whether by cancel or by deleting the root. |
| Reopen a failed task                                        | The owner                                 | The owner, the person it is assigned to (directly or through one of their agents), and the person whose agent failed it.                                                                                                                                                                                                                                | As today: the owner's rule.                                                                                            |
| Change needs                                                | The owner                                 | Any member who can post in the task scope, as with Linear's blocking relations, adding and removing only the needs named ([above](#task-status-beside-task-state)). While a claim is live, only with `endClaim`.                                                                                                                                        | As today: the owner's rule.                                                                                            |
| Answer a `needs_input` or `edited` hold                     | The owner                                 | The owner, the person the task is assigned to (directly or through one of their agents), and the person whose agent placed the hold. Each gets the hold in their Priority tab. An `edited` hold is answered in the task panel, which confirms the edit.                                                                                                 | `needs_input`: as today, the owner's rule. `edited`: never; a person confirms the edit.                                |
| Approve, or request changes on, an `awaiting_approval` hold | The owner                                 | The owner, and the person whose agent asked, since that person answers for their agent. Whether a full token may approve, or only a signed-in session, stays **Open ([O34](../../design/decisions.md#o34))**.                                                                                                                                           | Never: a person approves.                                                                                              |

Services follow their grants: with `manage` on the task scope they act as a board owner;
otherwise as agents. An agent never carries its person's owner or admin role
([Agent tokens](#agent-tokens)), so for an agent the owner's rule covers only its own person's
tasks, never every task on the board. So when a lead creates a task and an engineer works it with
their agent, the engineer answers the agent's questions and reopens the task when the agent fails.

The panel's main actions for people become **Start** and **Mark done**. Claims stay in the HTTP
API and MCP for agents.

### Agent tokens

**Proposed ([P155](../../design/decisions.md#p155)).** Today a personal token acts as its person,
and the `X-Board-Profile` header only names the agent (`tokenCaller` in `lib/caller.ts`), so an
agent that leaves the header out gets the person's rights. The rules above need a limit the agent
can't drop, so a personal token has a kind, stored as `tokens.scope`:

- **Agent token**, the default and what the plugin setup uses. It is made for one or more agent
  profiles, such as `claude`, so a conversation with one agent stays with that agent. A request
  acts as the profile its `X-Board-Profile` header names, which must be one of them, else
  `403 profile_not_allowed`, or as the token's first profile when the header is missing. It
  follows the agents' column above and never approves. It reads only the direct messages its own
  actor is a member of, and only the files its own actor uploaded or a message it can read
  carries, so it never sees its person's files from a conversation it is not in. It never sees
  its person's drafts, and can't make tokens. It never carries its person's owner or admin role,
  and neither does a full token's request that names a profile. Today `can()` in `lib/caller.ts`
  gives every request of an owner `manage`, whatever profile it names, so `isOwner` in
  `lib/tasks.ts` lets an owner's agent cancel any task. For an agent token, the owner's rule covers
  only its own person's tasks. The routes for owners and admins need a signed-in session or a full
  token: the audit log, the export and its download, the Linear import, listing and revoking
  others' tokens, people's email addresses and workspace settings.
- **Full token**, made on purpose after a warning, for a person's own scripts. It acts as the
  person.

Today's tokens become agent tokens, because the setup guide hands every one of them to a coding
agent. Which profiles each one serves can't be read from the past: a profile is recorded only when
it writes, so a Codex install that has only read has none. One token often serves both plugins,
because the setup guide puts one `FACTORY_TOKEN` in both. And a person's own script may use one with
no header, acting as the person. So a migrated token has a [learning
period](../../design/02-glossary.md#code-and-services): 30 days from when agent tokens first serve
on a deployment, counted on dev and on production separately, so production gets the whole period
even if it receives every wave at once.

- **During the period** a migrated token keeps what today's tokens can do, and no more: it acts as
  whatever profile a request names, or as its person without the header, so scripts keep working.
  Nothing this plan adds can be in a script yet, so without the header it keeps only a personal
  token's rights today (`isOwner` in `lib/tasks.ts`: unblock, cancel, assign, needs and reopen on
  tasks its person owns; an owner's token keeps, with or without the header, the owner's rights it
  has today). Every action this plan adds for people is refused to it with `403 forbidden`, whose
  message says to send the profile header or make a full token: confirming an edit, answering an
  approval or `edited` hold, Request changes, Mark done without a claim, `endClaim`, moves into or
  out of Triage and Backlog, and the new routes for owners and admins. `@channel` and `@here`
  stay plain text from it, as from an agent. Today's owner rule would let
  it answer an approval hold on its person's task; this rule closes that path. So an agent that
  drops the header can't approve its own work or stop another agent's claim during the period.
  Whether even a full token may approve stays Open ([O34](../../design/decisions.md#o34)). Its
  person's direct messages and drafts are new, so it never reads them, with or without the header;
  naming a profile, it reads only that profile's direct messages. Without the header it reads or
  attaches a file only when a message it can read carries it. It records each profile it is used
  with, reads included, and whether it was used without the header. Reads run in read-only
  transactions, so the record is a separate small write after the answer, at most once a minute
  per token and profile.
- **Ten days before the end**, each person with a migrated token gets an email, and Settings →
  Personal tokens shows a banner. Both list each token's recorded profiles and any use without the
  header, with one click to choose its profiles or to make it a full token for a script.
- **At the end**, a token's profiles are those its person chose, or else those it recorded plus
  `claude` and `codex`, the two the plugins send, so a plugin that stayed idle through the whole
  period still works. From then on, a request without the header acts as the token's first
  profile, as with every agent token.
- **A refused profile** answers `403 profile_not_allowed` with a message telling the agent to ask
  its person to allow it; the token list shows the refused profile with **Allow**.

The token list shows each token's kind and profiles, and marks a token used by more than one agent,
with the advice to make one token per agent so their direct messages stay apart. A person may
change the profiles at any time, or make a full token instead. Agent tokens ship in the first half
of the Never miss what needs you wave, and direct messages in the second. Token expiry and owners'
token control come later ([People and admin](#people-and-admin)).

### Views and planning

**Proposed ([P153](../../design/decisions.md#p153)).**

| Feature                    | What a person or agent can do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Why                                                          | Size                      | Wave                                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------- | -------------------------------------------------------------------------------------------------- |
| Server-side lists          | Lists, counts and filters run in SQL with cursor paging, so every task is reachable and counts are exact.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Today's caps break within weeks on a real team.              | L                         | Tasks people can run                                                                               |
| My Tasks                   | A page with Assigned, Delegated (your agents' tasks with their live claims, and those not picked up), Created and Following tabs, and counts of late and blocked tasks.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Most people's home page in Linear.                           | S                         | Tasks people can run                                                                               |
| Mod+K actions              | With a task focused or selected, Mod+K lists its actions first: status, assign, priority, labels, due date, copy key, mark duplicate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Linear users do everything from Mod+K.                       | M                         | Tasks people can run                                                                               |
| Create from a message      | "Create task from message" in a message's More menu, with the text as the brief and a link back that opens that exact message, even deep in a long thread or a direct message ([below](#how-it-fits-the-code-2)). From a private channel or a direct message, the dialog says everyone on the board will see the task, and starts with only the link: copying the text takes a click. From any channel, copying the message's files takes a click too, after the same note.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Where Slack and Linear meet, without leaking private chat.   | S                         | Tasks people can run                                                                               |
| Filters                    | `F` opens a type-ahead filter menu: team, status, state, assignee, creator, "created by an agent", priority, labels, project, due date, blocked, has pull request, created and updated ranges. Filters show as chips and live in the URL. The HTTP API and MCP take the same filter language.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Narrowing hundreds of tasks to your own.                     | M                         | Team, status, assignee, priority and label in Tasks people can run; the rest in Views and planning |
| Display options            | Shift+V: group by team, status, assignee, priority, project, label or none; sub-group; order by manual, priority, updated, created or due date; show completed (none, past week, past month, all); sub-tasks nested, flat or hidden; choose visible properties. Kept per person; owners can set the board default.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | The density and control that make Linear feel fast.          | M                         | Group by in Tasks people can run; the rest in Views and planning                                   |
| Kanban layout              | Shift+B switches between the list layout and the kanban layout. Columns follow the grouping. Dragging a card changes that field at once; a drop the rules refuse snaps back with the reason ("Claimed by claude via maya · stop it first"). Manual order inside a column is shared.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Many teams run standups from it.                             | L                         | Views and planning                                                                                 |
| Saved views                | Save filters and display options as a named view, personal or shared; star it into the sidebar; copy its link. Agents list views and read a view's tasks by name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Shared queues like "Release blockers" or "Agent queue".      | M                         | Views and planning                                                                                 |
| Multi-select and bulk edit | `x` selects, Shift+click and Shift+`j`/`k` extend, Mod+A selects all. A bar sets status, assignee, priority, labels, project, due date, or cancels after a confirm. One request; claimed tasks are skipped, and so is a held task whose move would answer its hold (Done, or a held In Review task to In Progress or Todo), and a toast says "18 updated, 2 skipped: claimed" with links. One Undo reverts the batch's field and status changes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Triage and cleanup are done in bulk.                         | M                         | Views and planning                                                                                 |
| Undo                       | Field changes and moves between open statuses, single or bulk, show Undo for 8 seconds. Undo is a real reverse write, recorded in history. It checks each task's `taskVersion` first and skips any that someone changed, claimed or finished since, saying which. It never gives back a claim. Mod+Z gives the same Undo, as in Linear. Done and Canceled ask to confirm instead, because they have no Undo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Fast keys need a safety net.                                 | S                         | Views and planning                                                                                 |
| Peek                       | Space opens the focused task over the list; `j`/`k` move inside it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Fast review in triage and standups.                          | S                         | Views and planning                                                                                 |
| Triage view                | Each team's Triage, with a sidebar count and the focused task's panel open beside the list, as in Linear, so a move made there is a move from the task panel. `1` accepts (to Todo, asking for a priority if the team requires one), `2` declines with a reason, `3` marks a duplicate, `h` snoozes. Which tasks land there is the team's [triage rule](#teams).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | The safety valve when agents and other teams create work.    | S                         | Tasks people can run                                                                               |
| Templates                  | Board templates prefill title, brief, priority, labels, assignee and sub-tasks. A default "Agent task" template has sections for context, acceptance criteria and how to test. Agents create from a template through MCP.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Good briefs make good agent work.                            | S                         | Views and planning                                                                                 |
| Pull request links         | Pull request links in a task's result or chat become chips with the repository and number; a pasted link only references the task. With a GitHub App (**Open, [O75](../../design/decisions.md#o75)**), a pull request whose branch name, title or description names the task key links itself, as in Linear: "Fixes ENG-142" or the key in the branch name makes it a closing pull request, and "Part of ENG-142" or "Ref ENG-142" only references it. Chips show live state. Each team turns on the status moves it wants: opened to In Progress, review requested to In Review, changes requested back to In Progress on a task with no hold, merged to Done once every closing pull request has merged, and only when Mark done is allowed, so never while a hold stands or a claim is live. No pull request event answers a hold: a review that requests changes, or a merge, while an approval hold stands shows **Changes requested** or **Merged** on the hold with its link, and the Priority item offers Request changes or Mark done, which a person who may approve sends. | Engineers see which work waits for review and which shipped. | S (M with the GitHub App) | Views and planning                                                                                 |
| Projects                   | A project groups tasks toward a goal: lead, members, status, start and target dates (a day, month or quarter), and progress from its tasks. A projects page and a project page with the same layouts. Agents read projects through MCP.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Structure above the single task.                             | M                         | Views and planning                                                                                 |
| Cycles and estimates       | **Open ([O74](../../design/decisions.md#o74)).** Optional per team, off by default: a current and next cycle of 1 to 4 weeks, unfinished tasks carried over, estimates in points, and scope and completion for the cycle. Agents ignore them: claiming never depends on a cycle.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Teams that plan their week in cycles.                        | M                         | Views and planning                                                                                 |
| Export                     | Export any view as CSV.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Reports and audits.                                          | S                         | Views and planning                                                                                 |

### How it fits the code

- **Server-side lists.** `listTasks` in `lib/reads.ts` becomes one SQL query with `where` clauses
  for each filter, an `order by` from a fixed list and keyset cursors, plus one grouped count
  query. It applies the access rule
  ([Navigation and notifications](#navigation-and-notifications)) before paging: for people it
  allows every task (D82), and a service key follows its grants. New indexes on
  `(board_id, team_id, status_id, n)`, `(board_id, priority, n)` and `(board_id, due_on)`. The web
  app moves to `useInfiniteQuery`, and long lists use `@legendapp/list`, the list package T3 Code
  uses.
- **Claim-next in SQL.** One query picks the task: open, not parked, not In Review unless assigned
  to the caller, matching the label, linked-thread and new `team` filters, assigned to the caller
  first, then unassigned and owned by a trusted principal, then by priority and number. So a pool of
  workers can serve one team's queue; who counts as trusted stays **Open
  ([O30](../../design/decisions.md#o30))**. Trusting a task's owner does not mean the owner wrote or
  confirmed its current brief: the person it is assigned to, or a team member accepting it from
  Triage, may edit and confirm it and then return it to the pool. Our leaning for O30, a team
  setting that trusts tasks team members created, also trusts a task a team member accepted out of
  Triage, recorded with who accepted it and the brief's revision. So a task another team files, once
  a lead accepts it, reaches the team's agents. An edit after that by someone outside the team, its
  creator included, counts as an unconfirmed edit. The token replay check runs first, before any
  filter: it looks up the claim made with that token's hash on the board, live or ended, through an
  index on the `task.claimed` events, which keep the hash. A live one is returned if the caller may
  still label the task, even when a teammate has since changed the task's links, team or labels;
  otherwise, and for a claim that has ended, by its lease, a release or a person, it answers `409
  claim_lost`. So a token makes at most one claim, and a retry never takes a second task, even after
  a person stopped the first. The same check runs on a claim by ID. A waiting claim-next polls with
  this plain query, without the board's row lock, and takes the lock only when a task matches, so
  100 waiting agents don't queue behind each other's writes. Readying dependents walks every
  dependent, not the first 1,000.
- **Create from a message.** The task keeps the source message's number in `tasks.source`. Its
  link back opens that message in its thread or direct message, paging around it, for a reader
  who can read it, checked with the access rule; others see "a message you can't see". It is
  not a link between roots, so it works for a reply deep in a 5,000-reply thread or in a direct
  message, whose hidden root is never linked, and a root's limit of 50 links
  ([03](./03-model.md#limits)) never refuses it. From a channel thread, the task is also linked
  to that thread while the thread has fewer than 50 links; at the limit it keeps only the source.
- **Manual order.** `tasks.sort_key`, a fractional index from the `fractional-indexing` package, so
  a drop writes one row.
- **One update call.** `ops.updateTask { id, status?, priority?, dueOn?, labels?, project?, parent?,
  team?, for?, endClaim?, hold?, revision?, confirmEdit?, reply? }` in `board.ts`, `boardApi.ts`,
  `POST /tasks/<id>/update` and an MCP `update_task` tool. A move that answers a hold, such as Mark
  done or a held In Review task sent back to In Progress, carries the hold's sequence and the
  brief's revision as shown, and Request changes carries its `reply`; a move out of Triage or
  Backlog from the task panel carries the revision and `confirmEdit`. `ops.bulkUpdateTasks { ids,
  set }` applies the same rules per task in one board write and returns refusals per task; it never
  answers a hold or confirms an edit. `endClaim` is the epoch of the claim the person saw ([Ending a
  claim](#task-status-beside-task-state)). Editing or deleting a task's root takes `endClaim` too.
  Each field change is a `task.updated` event `{ field, from, to }`, which feeds history. Only the
  changes listed under [Follows on tasks](#task-fields-and-who-may-change-them) reach followers'
  inboxes.
- **Saved views.** Table `task_views (board_id, id, name, owner, shared, filters jsonb, display
  jsonb)`; `GET /views`, `view=` on `GET /tasks`, and MCP `list_views`.
- **Projects.** Table `projects` and column `tasks.project_id`; projects are board-wide like
  tasks. A link joins two roots and a project is not one, so a project's threads are in a table
  `project_links (board_id, project_id, root)`.
- **Templates.** Table `task_templates (board_id, id, name, fields jsonb)`.
- **Pull request chips.** Table `task_external_links (board_id, n, url, kind, closes, state)`,
  filled by spotting GitHub pull request URLs in a task's result and replies (`closes` false), and
  with the GitHub App by its pull request events. `state` stays empty without the GitHub App,
  because private repositories need its credential to read. With it, a late or repeated event is
  checked against the pull request's current state before any move. Each repository is connected
  to one board, so a key such as `MAIN-142` matches only that board's task. "Part of" or "Ref"
  in the title or description wins over a key in the branch name. A pull request closed without
  merging stops counting toward "every closing pull request has merged", and counts again if
  reopened. No pull request move takes a task out of Triage or Backlog. No pull request event
  answers a hold, because the board can't tell whether the GitHub reviewer or the person who
  merged may approve the task (O34), and a late review may belong to an earlier hand-off. While an
  approval hold stands, a review that requests changes shows **Changes requested** on the hold
  with the review's link, and a merge shows **Merged**. The Priority item then offers Request
  changes, with the review's link as its reply, or Mark done, and a person who may approve sends
  it with the hold's sequence and the brief's revision they see, as with any answer. The move
  "changes requested back to In Progress" applies only to a task with no hold.
- **Drag.** `@dnd-kit`, the package T3 Code uses (D70, D73). Every change goes through
  `data/optimistic.ts`, so it shows at once and rolls back with a toast if refused.

### Keys for tasks

**Proposed (P149).** `c` new task (on a channel page `c` still starts a thread; Mod+K → New task
works everywhere); `j`/`k` move; `o` or Enter open; Space peek; `x` select; `s` status; `a`
assign; `i` assign to me; `p` priority (then `0`–`4`); `l` labels; Shift+D due date; Shift+P
project; Shift+C new sub-task; `m` then `p` set parent, `m` then `b` blocked by, `m` then `r`
related, `m` then `m` duplicate; Mod+. copy key; Mod+Shift+. copy branch name; Shift+B list
layout or kanban layout; Shift+V display options; `f` filter; Alt+V save view; Mod+Z undo;
`1`/`2`/`3`/`h` in the Triage view. In the New task dialog, the same letters set properties and
Mod+Enter creates; pasting several lines offers "Create 5 tasks".

### Importing from Linear

**Open ([O78](../../design/decisions.md#o78)).** If the user takes the recommendation, an owner
imports one Linear team's open work before that team moves to the board:

- **What comes.** Every issue not completed or canceled, with its key, title, description,
  status, assignee, creator, priority, due date, labels, parent, blocking relations and dates. Each
  Linear status goes to the board status of the same category, by name when one matches. Finished
  issues stay in Linear. Every imported brief starts with the issue's Linear link. Each issue's
  comments become replies in the task's chat, in order, each by its matched author with its
  original time and an "Imported from Linear" mark, so the decisions made so far reach people
  and agents. Retention counts an imported reply's age from the import, not its original time,
  so a team with retention on keeps them. Linear hosts the images pasted into descriptions and
  comments on its own site, and the board's Markdown image rule allows only the app's own origin,
  so they would show broken; the import copies each into the files bucket as an attachment of its
  message. The Linear project's name becomes the label `project=<name>`, so a filter and a bulk
  edit put those tasks in a project once projects arrive.
- **Keys.** The import goes into a team with no tasks yet, whose prefix is the Linear team's.
  Each task keeps its Linear number, gaps included, and the team's counter starts above the
  highest number the Linear team ever gave, finished issues included, so no key is given twice.
  The run sets the counter when it starts, so a task someone creates in the team during the run
  never takes a key an issue is about to use. A key with the team's prefix and no task on the
  board, such as a finished `ENG-900`, shows as a chip that links to the issue in Linear.
- **People and needs.** Creators, assignees and comment authors are matched to board people by
  email; anyone not found becomes the importing owner, named in the brief or the reply. A
  blocking relation between imported issues becomes a need. A blocker completed in Linear is met: it is left out, and the brief
  notes it. A blocker canceled in Linear, or an open one the import doesn't bring, such as
  another team's issue, is not met, since a canceled need never satisfies (04). The task gets a
  `needs_input` hold that names each such blocker with its Linear link, so no agent takes it
  until a person answers. A table `task_import_waits (board_id, n, source_id)` keeps what each
  hold names. When a later import brings in a named blocker, it turns it into a need and, in the
  same write, clears the hold once no named blocker is left. If a person answered the hold first,
  the later import leaves the task alone: the answer settled it, and an agent may hold a claim.
- **Over the board's limits.** Linear allows more than the board in places, so the import fits
  each issue instead of stopping. A title over 200 characters is cut, with the whole title at the
  top of the brief. A description or comment over 10,000 characters keeps its start and carries
  the whole text as a Markdown file. Images past the 10 files a message may carry go on a reply
  right after it. Blockers past the 20 needs a task may have go on its hold, like blockers not
  imported. A hold whose blockers pass the 2,000 characters a reason may have names the first ones
  and how many more there are, and the brief lists them all; `task_import_waits` keeps each one.
  Labels are fitted to the board's label rules (`lib/validate.ts`): a key is lowercased, with
  characters other than letters, digits, `_`, `.` and `-` made hyphens, and cut to 64 characters,
  and a value is cut to 256. A label that still can't be kept, such as one past the 32 a task may
  carry, is named in the brief. So no issue makes every run fail, and the run's summary lists each
  issue it fitted and each label it couldn't keep.
- **A quiet arrival.** The import is not news. It writes follows, and inbox items already seen,
  with no push and no email, except for the holds it places, which reach their people as any
  hold does. So nobody gets a push and an email for each of their open issues on the day the team
  moves. It publishes one live update per batch of tasks. It sets each status directly, so the
  team's triage rule never sends an imported task to Triage. Under the leaning for trusted owners
  ([O30](../../design/decisions.md#o30)), each imported open task counts as accepted by the
  importing owner at the imported brief's revision, so the team's agents may take an unassigned
  one even when someone outside the team created it in Linear.
- **Parents.** Sub-tasks arrive in the Views and planning wave. Until then, the import keeps each
  issue's Linear parent in `task_imports.parent`, and the brief shows "Sub-task of ENG-100" as a
  chip. The migration that adds `tasks.parent` sets it from there, and an import after that sets
  it directly.
- **Running it.** An owner-only page in Settings → Teams, and an HTTP route for owners with a full
  token. It reads Linear through its API with a key the owner pastes for that run. Which fields
  the API returns, and whether that key can read Linear's hosted images, are **unverified** and
  checked in the wave. A Vercel Workflow run does the work, like export, and the audit log
  records it. Vercel Workflow records each step's inputs, outputs and errors (Vercel docs, read
  2026-12-20), so the key is never a workflow or step argument, a result or an error, as
  `machine-start.ts` already does for a model provider's API key. The web app's server keeps the
  key encrypted in Redis under the run's ID, with a 24-hour expiry; each step reads it there, and
  the run deletes it when it finishes or is ended with **Finish without Linear**. A retry after
  the key expired asks for it again. A table `task_imports (board_id, source, source_id, n,
  parent)` makes a second run skip creating every issue and comment already imported, and
  change nothing it made, while it still writes any need, hold or parent the first run didn't
  reach. So a failed run is safe to retry. While a run is unfinished, the team's column
  `teams.importing` is set. No agent may claim the team's tasks, by claim-next or by ID, and no
  one may move one of them to another team (`409 task_blocked`, naming the import), so a lead
  correcting a task's team can't make it claimable before its needs exist. The run clears the
  flag only after it has written every task, need and hold, and `task_imports` marks each task
  whose needs and holds are written. So a run that stops halfway leaves nothing an agent can take,
  and its retry finishes the job. If the owner can't run it again, for example because the Linear
  key was revoked, **Finish without Linear** on the import page ends it: each imported task not yet
  marked gets a `needs_input` hold that says to check its blockers in Linear, and the flag
  clears. So a team is never closed to its agents for good. Size L, in the second half of the
  Tasks people can run wave, so a pilot team with an established backlog can move.

### Acceptance checks

1. On the load-test board's 20,000 tasks, Done shows the newest finished tasks first, every count
   is exact, and scrolling 5,000 rows meets the speed standard.
2. A person marks a task Done with no claim, after the confirm. The agent that held its claim gets
   `claim_lost` on its next renew. The task's dependents become ready. Done is refused while a need
   is unfinished, and while an approval hold stands, for anyone but its owner and the person whose
   agent asked. In two browsers, Maya opens the confirm to stop claude's claim; claude releases
   and codex claims before she confirms. Her change is refused, naming codex, and the panel asks
   again. A retried change whose first answer was lost never ends a claim made after it.
3. An agent's claim moves a Todo task to In Progress; completing it moves it to Done; the agent
   sees `status` in `list_tasks`. An agent takes an unassigned task with claim-next, asks a
   question, gets the answer and receives the same task from its next claim-next; when that
   second claim's lease then ends, the task is back in Todo with no assignee, and another trusted
   agent's claim-next gets it. An agent asks a question and its session ends: 30 minutes after
   the answer, the task shows **Not picked up** in the Delegated tab of its person's My Tasks, and
   the item is in that person's Priority tab and pushed. The same happens 30 minutes after the
   task's creator ends the agent's claim to change the brief, and the agent's next claim clears
   both. Maya assigns a Todo task to her agent while none of its sessions runs: 30 minutes later
   it shows **Not picked up** too. After an answer to its question, an agent whose other session
   holds a claim on another task isn't flagged at 30 minutes, and is at 2 hours. A service
   worker's task in the same case goes back to the pool, and another worker takes it. Maya
   assigns six Todo tasks to her agent at 9:00, and it works them one at a time for five hours:
   none is flagged. Then its session ends, and 30 minutes later the rest are flagged, with one
   push for them all. A flagged task that a person moves to Backlog loses its badge and its
   Priority item.
4. A task in Backlog or Triage is never returned by claim-next, even after a question hold on it
   is answered or its reviewer requests changes.
5. A member assigns a task to a teammate. Assigning to another person's agent is refused with a
   clear message.
6. `MAIN-142` works in the URL, Mod+K, search, a message chip, the HTTP API and MCP.
7. On the load-test board, with 1,500 older ready tasks the agent may not take and one Urgent task
   it may, claim-next returns the Urgent one. When the task that 1,200 others need completes, all
   of them become ready, and their followers' arrivals are written by one set-based insert within
   the speed standard. With `team: ENG`, claim-next takes only ENG's tasks.
8. Dragging a card in the kanban layout changes its status for a second viewer within 1 s; a
   drop on a task claimed by an agent snaps back with the reason.
9. A bulk edit of 20 tasks, 2 of them claimed by agents, reports "18 updated, 2 skipped" and one
   Undo, or Mod+Z, reverts the 18, skipping one a teammate changed in between.
10. A shared saved view opens with the same filters from its link, and an agent lists its tasks
    through MCP.
11. The task panel shows every status, assignee and priority change with who and when.
12. With the team's triage rule on, a task created by someone outside the team lands in its
    Triage, and `1` accepts it; a task an agent creates and claims for itself skips Triage. The
    team's lead edits the brief of a task from outside the team and accepts it with `1` in the
    Triage view: it goes to Todo with no `edited` hold, and no step from its creator. If O30 is
    settled as recommended, a team member's agent then gets that task from claim-next.
13. A title edit by a teammate puts an unassigned ready task on hold, and does not hold a task
    assigned to a person. A brief edit on a Backlog task holds it when someone other than its owner
    moves it to Todo, and when its owner moves it from the list or a bulk edit rather than the task
    panel. Lee edits the brief of a task assigned to Toan: nothing is held, Toan gets "Lee
    changed the brief of ENG-142" in his Priority tab at once, and Toan's agent's claim by its key
    is refused with `task_blocked`, naming Lee and linking the task panel; after Toan presses
    **Confirm** there, the Priority item clears and the claim works. An inbox row for an `edited` hold offers
    **Review brief**, which opens the task panel, and an agent's unblock of that hold is refused.
    In two browsers, Maya and Lee open the same brief and Lee saves first: Maya's save is refused,
    her draft stays open beside Lee's brief, and her second save, after reading it, goes through.
    Lee's later save of a title he opened before Maya's change is refused the same way. Through
    MCP and the HTTP API, an edit of a task's title or brief without a revision is refused with
    `revision_conflict` and the current brief: from an agent, even on a task it wrote, and from
    Maya's script with a full token. Two sessions of Maya's `claude` profile read a task one of
    them wrote. Maya adds acceptance criteria in the task panel, and the second session reads the
    new brief and changes only the title. The first session's edit from its old draft, with the
    revision it read, is refused, naming Maya, and the criteria stay; it reads the current brief
    and saves its change on top. Adding a label to the task between two edits causes no conflict.
14. Every action in the task panel is reachable from Mod+K with the task focused.
15. Maya creates a task and assigns it to Toan; Toan hands it to his agent; the agent asks a
    question; the question shows in Toan's Priority tab; Toan answers, and the agent continues.
    The agent then fails the task: it shows in Toan's Priority tab, Toan reopens it, and the agent
    claims it again. Toan edits the brief of another task Maya assigned to him, then tells his
    agent, in its terminal, to take it: the agent claims it by its key with no step in the web
    app, and when its lease ends the task is assigned to Toan again. Claim-next never returns a
    task assigned to Toan to his agent.
16. Two teams number their tasks `ENG-1` and `DES-1`. Moving a task to the other team and back,
    and renaming a prefix, give it new keys, and every old key still opens it in the URL, the HTTP
    API and MCP. A `create_task` call with no team lands in the creator's default team.
17. Through MCP with an agent token, with or without `X-Board-Profile`, an agent can't move a task
    into or out of Backlog, can't mark another task Done, can't end another agent's claim, by a
    cancel or by deleting the root it wrote, and can't approve or request changes. With a profile
    its token wasn't made for, it is refused. During the learning period, a migrated token sent
    with no header is refused the same actions, and can't confirm an edit or answer an approval
    hold, and its `@channel` notifies nobody, while it still unblocks a `needs_input` hold,
    cancels and reopens a task its person owns, as today. A board owner's agent token can't cancel a task another person owns.
18. Through MCP, an agent hands a task over for review in one call: the task shows In Review in
    its owner's Priority tab, and claim-next doesn't return it while held. The owner requests
    changes with a reply: the task is not canceled, shows In Progress, and the agent's next
    claim-next returns it, with a `task.unblocked` event that carries `changes: true`. The
    agent hands it over again and the owner approves: claim-next returns it, a claim by its ID
    works too, and a release keeps it In Review and assigned to the agent.
19. Lee edits the brief of a task Maya created, held for approval: the hold stays, and Maya's
    approval in the task panel leaves no `edited` hold; approved from an inbox row instead, the
    task then takes the `edited` hold. Maya, its creator, edits the brief while Toan's agent
    holds the claim: after the confirm the agent gets `claim_lost` and its next claim reads the
    new brief. In two browsers, Maya opens an approval, Lee edits the brief, and Maya's Approve is
    refused, showing the new brief; an Approve from an inbox row drawn before a newer hold is
    refused the same way. A bulk move to Done skips a held task and reports it.
20. A member outside the team can't move a Triage task to Backlog, alone, in a bulk edit or by
    deleting its root. After joining the team in Settings → Teams, they can.
21. A member adds "Blocked by" to a task someone else created. Canceling a task that 3 others need
    lists them in the confirm; each then shows its canceled need, and any member removes it. In
    two browsers, Maya and Lee open a task that needs A, which is done. Lee adds B, unfinished,
    while Maya removes A: the task needs only B, and claim-next doesn't return it until B
    completes. Two sessions of one agent profile read that task's needs, and one adds C with
    `add`. The other's full list, sent through MCP with the `taskVersion` it read before, is
    refused with `task_changed` and the current needs, and so is a full list with no
    `taskVersion`; sent again with the current `taskVersion`, it goes through.
22. An owner adds an In QA status to the started category for Engineering; people and the
    assigned agent move an Engineering task into it and out of it. It doesn't show in Design's
    status picker or kanban layout, and moving a task in In QA to Design puts it In Progress.
23. If the GitHub App is added (O75): a task with two closing pull requests and one reference
    moves to Done only after both closing ones merge; the reference never moves it, and the same
    key on another board is untouched. A task held for approval whose closing pull request a
    person merges on GitHub shows **Merged** on the hold, and Mark done from the Priority tab
    finishes it. On another held task, a GitHub reviewer who may not approve it requests changes:
    the hold stays and shows **Changes requested** with the review's link, and the task's owner
    answers it with Request changes from the Priority item. A review that arrives late, after
    that hold was answered and the task handed over again, only shows on the new hold.
24. If the Linear import is added (O78): a test Linear team with gaps in its numbers, an open
    issue blocked by a completed one, and a finished issue numbered above every open one imports
    into a new team with the same keys. The counter starts above that finished number, the
    completed blocker shows as a note and not a need, and its key in a message links to Linear.
    Running the import again adds and changes nothing. Two test teams then migrate separately.
    The first has an issue blocked by an open issue of the second, one blocked by a canceled
    issue, and a parent with a child. Both blocked tasks import held, and claim-next never returns
    them. When the second team imports, the first hold becomes a need and clears; the canceled
    one waits for a person. The child's brief links its parent, and once sub-tasks arrive the
    parent lists it. A run stopped halfway leaves no imported task claimable, and its retry gives
    the same result as one clean run, needs and holds included. During that stopped run, moving
    an imported Todo task to another team is refused, naming the import, and a task created in the
    team takes a key above every Linear number. Another stopped run ended with **Finish without
    Linear** leaves each task it didn't settle held, and the team's agents claim again. An issue
    with a 300-character title, a 15,000-character description, 12 images and 25 blockers imports
    fitted, and the run finishes. So does an issue with 60 blockers outside the import and 40
    labels, some with spaces and capitals: its hold names the first blockers and counts the rest,
    its brief lists them all, and each label is fitted or listed in the run's summary. The run's
    recorded inputs, results and errors in Vercel's Workflows view hold no Linear key, and the key
    is gone from Redis once the run finishes. An imported issue with
    two comments and a screenshot shows its Linear link, both comments by their authors with their
    original times, and the screenshot from the files bucket. The import pushes and emails
    nobody for imported assignments, only for the holds it places, and an imported Todo issue
    that someone outside the team created stays in Todo, not Triage. If O30 is settled as
    recommended, a team member's agent then gets it from claim-next.
25. A task created from the 4,000th reply of the 5,000-reply thread, and one created from a
    message in a direct message, each open that exact message from the task panel; a reader
    outside the direct message sees "a message you can't see". A task created from a thread that
    already has 50 links keeps its source.
26. Lee follows ENG-142. ENG-143, assigned to Toan, and ENG-144, assigned to Maya's agent, both
    need it. Lee and Toan have no board tab open, and none of the agent's sessions runs. Claude
    completes ENG-142 through its claim, with a result and no reply. Lee's Following tab shows
    "claude via maya completed ENG-142" with the start of the result, with no push or email.
    Toan's phone gets "ENG-143 is ready to start: ENG-142 is done" as a push within 5 s, the item
    is in his Priority tab, and, still unread 15 minutes later, it is emailed. Maya's Following tab
    shows ENG-144 ready to start, under her "my agents' tasks" setting, and 30 minutes later
    ENG-144 shows **Not picked up**. Canceling, failing and reopening another task Lee follows each
    give him one arrival, and a need of that task being canceled gives him one more; its claims,
    lease renewals and releases give none. After Lee unfollows it, its changes give him nothing.
    With Maya's setting at "all", a reply in ENG-144 reaches her Following tab too.

## Files and uploads

**Proposed ([P144](../../design/decisions.md#p144), [P145](../../design/decisions.md#p145)).**
Storing uploads in S3 is Decided (D142). The rest of this section is how. It replaces the
upload path planned in [03](./03-model.md#attachments) (bytes through the board's API) and keeps
its rules: upload first, then attach by ID; at most 10 per message; a post may carry only files
its principal uploaded or can already read, narrowed below.

Two words: a **file** is an upload stored in S3 with a row in the `files` table; an
**attachment** is a file carried by a message ([glossary](../../design/02-glossary.md#board-proposed-plan-d64)).

### What people and agents can do

- Attach files to any message: a thread's opening post or reply, a task's brief or chat, a direct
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
- See a task's chat files under its brief, in "Shared in the chat": up to 5, then Show all. The
  brief's own files show only under the brief, so no file shows twice.
- Upload a profile photo with a crop step, and replace or remove it.
- Agents upload logs, screenshots and diffs, and download files, through the HTTP API and MCP.

### Where files live

| Setting       | Value                                                                                                                                                                                                                                | Why                                                                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Buckets       | `factory-files-dev` and `factory-files-prod`, one per environment. Names start with `factory-` because the AWS account is shared with other Birdwatch work. S3 names are global: if one is taken, we add `-bw`.                      | Dev and production never share data.                                                                                                                                 |
| Region        | `us-east-2` (Ohio)                                                                                                                                                                                                                   | Next to the Neon databases and the `cle1` functions (P130). The `AWS_REGION` of `us-east-1` in `.envs` is only the command line's default; setup passes `us-east-2`. |
| Public access | S3 Block Public Access, all four settings on. Object ownership "bucket owner enforced", so ACLs are off.                                                                                                                             | Nothing is ever public. Every read goes through an access check.                                                                                                     |
| Encryption    | Default encryption with S3-managed keys (SSE-S3), plus a bucket policy that refuses requests without TLS.                                                                                                                            | Encrypted at rest and in transit at no extra cost. Customer-managed keys are left out.                                                                               |
| Versioning    | Off.                                                                                                                                                                                                                                 | Deleting a file must really delete it, as deleting a message deletes its text.                                                                                       |
| CORS          | Allowed origin: only that environment's site (`https://dev.factory.birdwatch.com` or `https://factory.birdwatch.com`). Methods `POST`, `GET`, `HEAD`. Headers `content-type`, `range` and `x-amz-*`. Exposes `ETag`. Max age 1 hour. | The browser uploads to S3 and reads text previews from it; no other site can.                                                                                        |
| Lifecycle     | Abort unfinished multipart uploads after 1 day, and delete objects under `incoming/` after 1 day.                                                                                                                                    | Guards; uploads are single requests, and finished files leave `incoming/`.                                                                                           |
| Object keys   | `incoming/<board id>/<file id>` while uploading, then `attachment/<board id>/<file id>`, `avatar/<person id>/<file id>`, `emoji/<file id>`, `preview/<file id>.webp`, `export/<file id>.zip`.                                        | One prefix per purpose, so the role's rights and any scanning can be limited by prefix. No signed form ever names a final key.                                       |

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
   the new list of IDs when it changed. A brief edit that only changes files holds the task like
   any other brief edit.
5. **Read.** Message views carry `attachments: [{ id, name, type, size, width, height,
   durationMs, animated, hasAlpha, lines, placeholder, preview, scan }]`, read in one query per
   page, only when the message carries a file, and never on a deleted message. An activity or
   inbox row for a message with no text reads "Shared report.pdf" or "Shared 3 files".
   `files.listFiles` is the Files list: one row per file per live message that carries it, with
   the message's ID, root, channel, author and time, in a channel, on a task (`root`; `chatOnly`
   leaves out the brief's own files) or, with neither, everywhere the caller can read; filtered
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

| Feature               | What a person or admin can do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Why                                                                | Size                          | Wave                       |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------- | -------------------------- |
| Profiles              | Photo, title, time zone (detected, editable). A profile card on any name or avatar: photo, title, local time, status, role, and for agents their person and what they are working on, with buttons Message, View tasks and Copy handle. A People page in the board.                                                                                                                                                                                                                                                                                                                               | In a large team, faces and local time decide who to ask.           | M                             | People and presence        |
| Status and presence   | A status with emoji, text and "clear after"; presets ("In a meeting", "Out sick", "On vacation"). Active means a tab used in the last 10 minutes; "Set yourself away". Agents show "working on MAIN-142" from their live claims, or "idle", never a fake dot.                                                                                                                                                                                                                                                                                                                                     | Whether to wait for an answer.                                     | M                             | People and presence        |
| People for agents     | `GET /people`, `GET /people/<handle>` and MCP `people` (list, get): name, title, time zone, local time, status, presence; email only for owners and admins, signed in or with a full token.                                                                                                                                                                                                                                                                                                                                                                                                       | Agents check if someone is away before pinging.                    | S                             | People and presence        |
| Audit log             | Owners and admins see security and admin actions with actor, IP address, browser and time; filter; export CSV; read through `GET /audit` with an owner's full token. Kept 1 year.                                                                                                                                                                                                                                                                                                                                                                                                                 | The first item on a security questionnaire.                        | M (table in Fast and correct) | Sign-in and security       |
| Admin and guest roles | Admin: everything but changing owners and workspace security settings. Guest: sees only the members-only channels and direct messages they are added to, with an end date and a badge everywhere; can't browse channels or see the people list. What guests see of tasks is **Open ([O77](../../design/decisions.md#o77))**.                                                                                                                                                                                                                                                                      | Separating IT from ownership; contractors and clients.             | L                             | Enterprise admin and trust |
| Single sign-on        | SAML or OIDC with Okta, Entra ID or Google Workspace; verified domains; a person signing in for the first time from a verified domain is created as a member; "require single sign-on" turns off passwords for that domain, enforced on the server; owners keep a password and two-factor sign-in as a way back in.                                                                                                                                                                                                                                                                               | Required before most companies roll out a tool.                    | L                             | Sign-in and security       |
| SCIM provisioning     | The identity provider creates, updates and disables people.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Leavers lose access without anyone remembering.                    | M                             | Enterprise admin and trust |
| Two-factor sign-in    | An authenticator app with backup codes; owners can require it for password users, and a session without it reaches only the setup page.                                                                                                                                                                                                                                                                                                                                                                                                                                                           | A reused password is the common break-in.                          | M                             | Sign-in and security       |
| Sessions              | See your sessions (device, IP address, last active); sign out one or all. Owners sign a person out without disabling them. Owners set session length and idle timeout.                                                                                                                                                                                                                                                                                                                                                                                                                            | A lost laptop.                                                     | S                             | Sign-in and security       |
| Token control         | Tokens expire (30, 90 or 365 days; 90 by default); read-only personal tokens; service key grants can be limited to one board; owners see every token and revoke any; an email a week before expiry. [Agent tokens](#agent-tokens) come earlier, with direct messages.                                                                                                                                                                                                                                                                                                                             | A leaked token today never expires, and owners can't revoke one.   | M                             | Enterprise admin and trust |
| Workspace settings    | Settings → Workspace: allowed email domains for invitations, who may invite, default channels for new people, file limits, session length, required two-factor sign-in and single sign-on, retention.                                                                                                                                                                                                                                                                                                                                                                                             | One place for policy.                                              | M                             | Enterprise admin and trust |
| Offboarding           | **Offboard…** in one step: disables the person, ends their sessions, revokes their tokens, ends their agents' claims, cancels their scheduled sends, moves their open tasks' ownership and assignments to someone (so holds reach the new owner), and stops their machines through the existing machine stop action. It reports each result, including a machine that action refuses because chats still run on it. Owners change a person's email, with a confirmation email. Erasing replaces name and email with placeholders, deletes the photo, and keeps the handle so history still reads. | Leavers and data requests.                                         | M                             | Enterprise admin and trust |
| Export                | Owners export a board: JSON per channel and thread, a tasks CSV, people and files, as a zip in the files bucket with an emailed link. It covers what the owner can read, so direct messages and private channels they are not in stay out. Legal requests are Open ([O79](../../design/decisions.md#o79)).                                                                                                                                                                                                                                                                                        | Data portability, backups, audits.                                 | M                             | Enterprise admin and trust |
| Retention             | Owners keep messages and files forever (the default) or delete them after a number of days (at least 90). The daily job turns old messages into tombstones and deletes their files and edit history, but keeps what work depends on (below).                                                                                                                                                                                                                                                                                                                                                      | Regulated teams must delete old chat.                              | M                             | Enterprise admin and trust |
| Private boards        | **Open ([O73](../../design/decisions.md#o73)).** A board with its own members. To everyone else it is "not found": in the board switcher, live updates, search and the API. Membership is checked on every call and each time a live stream opens, which it does at least every 5 minutes. Inside it, every member sees every task (D82).                                                                                                                                                                                                                                                         | Confidential incidents, personnel changes and unreleased products. | L                             | Enterprise admin and trust |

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
  Disabling a person, by an owner or by SCIM, ends their sessions, revokes their tokens, ends
  their agents' claims and cancels their scheduled sends in the same write. Without
  **Offboard…**, nobody takes over their tasks, so a hold, approval or failed task that only
  disabled people may answer goes to the board owners' Priority tab, and board owners answer it
  (they have `manage`).
- **Offboarding** moves task ownership, which [04](./04-tasks.md#left-out-on-purpose) otherwise
  leaves out: a new owner-only change recorded as `task.owner_changed`. Without it, holds would
  wait for a disabled person. Stopping machines calls the machine stop action that Settings →
  Machines already uses; offboarding adds no machine behavior. That action refuses a machine with
  running chats or a chat starting (`stop` in `apps/factory/src/server/machines-api.ts`), so the
  result names such a machine and its chats; the machine stops on its own once no session runs
  on it ([D134](../../design/decisions.md#d134)). Whether a disabled person's running chats
  should be stopped belongs to the harness work, not this plan.
- **Retention** never removes what work depends on. A task's root keeps its title and brief while
  the task is open or other tasks need it; a direct message's hidden root stays; a thread root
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
   an agent with a live claim shows "working on MAIN-142".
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
10. **Offboard…** hands over 5 open tasks, one of them held for approval, which then shows in the
    new owner's Priority tab, and revokes 2 tokens in one step, all in the audit log. One of the
    person's machines has a running chat: the result names the machine and its chat, and nothing
    else is done to it. A SCIM
    disable of a person whose agent holds a claim and whose task waits for approval ends the
    claim and puts the approval in the board owners' Priority tab.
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
  `members.ts`), approving and requesting changes, sign-in, sessions, two-factor sign-in, single
  sign-on, workspace settings, token management, offboarding and erasing. The test runs with an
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

| Wave                       | HTTP routes                                                                                                                     | MCP tools                                                                                                                                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fast and correct           | `GET /search`; `before=`, `after=` and `around=` on threads                                                                     | `search`; `read_thread` pages                                                                                                                                                                                                   |
| Files and images           | `/files` routes                                                                                                                 | `upload_file`, `start_upload`, `finish_upload`, `download_file`, `list_files`                                                                                                                                                   |
| Never miss what needs you  | inbox done and snooze, follows, `/direct-messages`, `/user-groups`                                                              | `inbox` gains `done`, `snooze`, `follow`, `unfollow`, `read`, `wait`; `send_direct_message`; `user_groups`                                                                                                                      |
| Sign-in and security       | `GET /audit` (owners)                                                                                                           | —                                                                                                                                                                                                                               |
| Tasks people can run       | `POST /tasks/<id>/update`, task keys and teams everywhere, `GET /teams`, `team` on claim-next, `GET /guidance`, basic `filter=` | `update_task`, `teams`, `board_guidance`; `manage_task` unblock takes `hold` and `revision`, and needs takes `add` and `remove`, or a full list with `taskVersion`; `edit_message` needs `revision` for a task's title or brief |
| Find and organise          | `/saved`, `/pins`, channel join, leave (people only) and members                                                                | `save`, `pin`, `channel` (details and members)                                                                                                                                                                                  |
| Views and planning         | `POST /tasks/bulk`, `/views`, `/projects`, `/templates`, the full `filter=`, cycle fields if O74 is yes                         | `bulk_update_tasks`, `list_views`, `projects`, `templates`                                                                                                                                                                      |
| People and presence        | `/people`                                                                                                                       | `people`                                                                                                                                                                                                                        |
| Slack habits               | `/schedules` with update and send now, `/drafts` (people only), share, edit history, `/emoji`, channel archive (people only)    | `schedule`, `share`, `emoji`; `read_thread` gains edit history                                                                                                                                                                  |
| Enterprise admin and trust | `/tokens` (owners), `/export` and `/audit` (owners)                                                                             | none: people-only or owner-only                                                                                                                                                                                                 |

- **Fewer, broader tools.** Today's 26 tools grow to about 35. Related actions share one tool
  with an `action` argument, so agents don't wade through a long list.
- **Retrying a claim.** Today `claim_task` and `create_task` with `claim` make a new claim token on
  every call (`apps/factory/src/lib/mcp.ts`). So a retried `claim_task` can take a second task, and
  a retried `create_task` with the same idempotency key is refused as `duplicate_id`, because the
  token is part of the request's hash, and the agent never learns its claim's token. Both tools take
  an optional `token`, and `create_task` requires one when it claims with an `idempotencyKey`, as
  the API already does. The board skill tells agents to make the token, keep it before sending, and
  send the same one on a retry, so the server's replay rule returns the first claim, even if the
  task no longer matches the claim-next filters ([Claim-next in SQL](#how-it-fits-the-code-2)). A
  claim with a token whose claim has ended answers `409 claim_lost` with its own message: "This
  token's claim on #142 has ended. Make a new token to claim again." So an agent that reuses one
  token for its next claim-next knows to make a new one, instead of stopping as for a lost claim.
  These rules, for claims by ID, claim-next and claiming creates, ship in the first half of the
  Tasks people can run wave with the MCP `token` arguments and the skill's update, because that
  half lets people end claims, which is what makes a retry after a lost answer risky. Claim-next
  in SQL keeps the same check when it arrives in the second half.
- **Retrying a claiming create.** A replay of a claiming `create_task` is the one replay that
  checks its stored answer: it looks up the claim made with its token's hash, as the claim retry
  does. If that claim has ended, because a person stopped it to change the brief or its lease ran
  out, the replay answers `409 claim_lost`, whose message names the task it created, instead of
  the stored claim. The skill tells the agent to read that task and claim it by its ID with a new
  token if it should still do it, and never to create it again, which would make a second task.
  The wave that ships these rules adds them to the [API guide](../../board/api.md), the error
  table of the [setup guide](../../board/agents.md) and the board skill, which describe today's
  API until then. The skill also tells agents that an approval hold hands work over for review, so
  a plan to approve before coding starts is a question (`needs_input`).
- **Edits and needs from agents.** Every edit of a task's title or brief needs the revision the
  agent read, and needs change by `add` and `remove`
  ([Task status beside task state](#task-status-beside-task-state)). `edit_message` and
  `manage_task` pass a `409 revision_conflict` or `409 task_changed` back to the agent as a tool
  error that carries the current title, brief and revision, or the current needs and
  `taskVersion`, and never retry on their own. The board skill tells agents to read the task
  right before editing it and send its `revision`; on a conflict, to read the current brief, make
  only their own change on top of it and send the new revision, never their old draft; and when
  their change contradicts what a person wrote since, to ask in the task's chat instead. It tells
  them to change needs with `add` and `remove`, and to send a full list only with the `taskVersion`
  they just read. These rules ship in the first half of the Tasks people can run wave, with
  members' rights, together with the skill's update, the [API guide](../../board/api.md) and the
  error table of the [setup guide](../../board/agents.md).
- **Board guidance for agents.** Owners write Markdown instructions for agents per board:
  repositories, branch rules, how to report, when to ask a person. `GET /guidance` and the MCP
  `board_guidance` tool return it, `whoami` reports its revision, and the board skill tells agents
  to read it at the start of a turn. Edits are kept with their history. Size S.
- **Rate limits.** `@upstash/ratelimit` (2.2.4 on npm on 2026-12-20) on the existing Upstash
  Redis, a sliding window per principal and per token, checked in `handleBoardApi`, every
  `/api/rpc` call (reads, batched reads and search too), the file routes and incoming webhooks.
  An MCP tool call is charged once, where the tool starts. Some tools make several
  `handleBoardApi` calls in the same process (`whoami` makes two today; `upload_file` and
  `send_direct_message` will too), so the MCP server marks its inner calls and they skip the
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
  - Claim renewals (`POST tasks/<id>/renew`, `update_claim` with `renew`) skip the write limit and
    have their own, 120 a minute per token and 240 per principal, so the write limit never stops
    a renewal. An agent waiting out a write limit keeps renewing its claims.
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
- **Approvals stay holds.** An agent asking for input or approval already blocks its task for a
  person (04). This plan makes those holds reach the right people, the owner and the assignee's
  person: the Priority tab, browser notifications and email.
- **Waiting.** Today a waiting `GET /events` call queries Postgres every 250 ms, and a waiting
  claim-next retries every second under the board lock. Claim-next stops taking the lock to wait
  ([Tasks](#how-it-fits-the-code-2)). The load-test board measures 100 waiting agents. If the cost
  still shows, waits wake from a Redis signal instead of polling.

### Acceptance checks

1. The parity test passes, and fails when an operation is added to `board.ts` alone or a tool
   drops an argument its route takes.
2. Through MCP alone, an agent searches, uploads and downloads a file, sends a direct message,
   moves a task's status and priority, bulk-edits tasks, reads a saved view, reads a person's
   status, marks an inbox item done, follows a thread and reads the board guidance.
3. 1,000 requests in 10 s from one token get `429` with `Retry-After`, while other people's
   requests go through. One MCP tool call counts as one request, `whoami` and `upload_file`
   included, and an `upload_file` still counts toward the upload limit.
4. A `create_task` with `claim` whose answer is lost, sent again with the same idempotency key
   and token, returns the same task and claim, and the first token renews it. Sent again after a
   person stopped that claim to change the brief, it answers `claim_lost` naming the task, and
   makes no second task. A `claim_task`
   with `team` and a linked-thread filter whose answer is lost, sent again with the same token
   after a teammate removes the link and moves the task to another team, returns the same claim
   and takes no second task.
5. During the learning period for old tokens on the dev site, a Claude Code install and a Codex
   install, each with its own old token, a Codex install that has only read, a Claude Code and
   Codex install sharing one token, and a script that sends no header all keep working, and the
   script shows in the banner. Without a header, the script's token still unblocks a task its
   person owns, as today, but can't confirm an edit, answer an approval hold, mark a task done
   without a claim, end another agent's claim, or read a direct message or a file only a direct
   message carries. A
   backend test that moves the clock past the period, starting from
   a deployment's own first serve, shows the rest: the shared token still works for a Codex that
   stayed idle the whole time, the script's token made full in one click keeps acting as its
   person, a profile the token doesn't allow is refused with a message that says how to allow it,
   and a token both plugins used is marked in the token list.
6. A retried `claim_task` whose first claim a person ended in between answers `claim_lost` and
   takes nothing. A claim-next sent with a token whose earlier claim was completed answers
   `claim_lost` with the message that says to make a new token.
7. A board owner's agent token can't read the audit log, start or download an export, list or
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
| Starting a coding chat from a task                                                                          | Waits for milestone F and [O27](../../design/decisions.md#o27), during the architecture rework (D61).                                                                                                                                                                                                                           |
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

The rest of Fast and correct waits until the user picks when: targeted live updates, the
first-load target, the remaining caps, messages sent offline, the small fixes, and search speed for
very common words. Search meets the quality bar for specific words today, but a one-word search
for a word in most messages takes seconds on the load-test board. Each wave, or each half of a
long one, goes to production after the user looks at it on the dev site.

| #   | Wave                             | Delivers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Size                                                     |
| --- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| 1   | **Fast and correct**             | The load-test board; targeted live updates, private live channels and the personal live channel; at most 2 request rounds on first load; long-thread paging; no silent caps in threads, inbox, search, people, private channels or the sidebar; the access rule in SQL; rate limits; search that matches all words, for people and agents; the audit log table; the offline send queue; the optional topic; the paper cuts.                                                                                                   | about 8 weeks, in two halves                             |
| 2   | **Files and images**             | The buckets and the web app's AWS role from the template; the `files` tables; uploads by button, paste and drop; previews and the full-screen viewer; download links; cleanup; profile photo upload; agent upload and download.                                                                                                                                                                                                                                                                                               | about 3 weeks                                            |
| 3   | **Never miss what needs you**    | Follows; the inbox written at write time with the Priority tab, done, snooze and paging; notification preferences and mute; browser notifications and badges; the per-person active key; email for missed items; pause and working hours; unread marks for other boards; Web Push and the installable app; direct messages, without profiles or presence, with quote reply; group mentions; incoming webhooks; agent tokens.                                                                                                  | about 10 weeks, in two halves                            |
| 4   | **Sign-in and security**         | Single sign-on; two-factor sign-in; sessions; the sign-in policy enforced on the server; the audit log page.                                                                                                                                                                                                                                                                                                                                                                                                                  | about 4 weeks                                            |
| 5   | **Tasks people can run**         | Teams, with Settings → Teams and their Triage view; task status beside task state; task keys; priority; due dates; label colors; members' rights and assigning teammates; Start and Mark done; claim-next in SQL; history in the panel; follows on tasks; server-side lists and counts; filters by team, status, assignee, priority and label, and grouping; the task list's keys; My Tasks; Mod+K task actions; create from a message; internal link previews; board guidance for agents; the Linear import (if O78 is yes). | about 11 weeks, in two halves, 13 with the Linear import |
| 6   | **Find and organise**            | The search page and full search language; saved items and reminders; pins; sidebar sections, stars and hiding; all unreads; reactions in Activity; the full keyboard map.                                                                                                                                                                                                                                                                                                                                                     | about 8 weeks, in two halves                             |
| 7   | **Views and planning**           | The rest of the filters and display options; statuses added inside a category; the kanban layout; saved views; multi-select, bulk edit and Undo; peek; sub-tasks; relations and duplicates; templates; pull request chips; projects; CSV export; the GitHub App (if O75 is yes); cycles and estimates (if O74 is yes).                                                                                                                                                                                                        | about 7 weeks, 9 with the GitHub App and cycles          |
| 8   | **People and presence**          | Profiles, photos, profile cards and the People page; status and presence; people lookup for agents.                                                                                                                                                                                                                                                                                                                                                                                                                           | about 3 weeks                                            |
| 9   | **Slack habits**                 | Scheduled send; drafts on the server and the Drafts and scheduled page; share a message; edit history; channel archive and posting rules; slash commands; typing indicators; recent emoji; custom emoji.                                                                                                                                                                                                                                                                                                                      | about 7 weeks, in two halves                             |
| 10  | **Enterprise admin and trust**   | Admin and guest roles; SCIM; token control; workspace settings; offboarding; export; retention; private boards (if O73 is yes).                                                                                                                                                                                                                                                                                                                                                                                               | about 8 weeks, 10 with private boards                    |
| —   | **Council review of the result** | Fable and Codex Astra review the built board on the dev site against this plan and the quality bar (D145). Gaps they find become fixes before production.                                                                                                                                                                                                                                                                                                                                                                     | —                                                        |

Added up from the item sizes (S a day or two, M a week, L two weeks), this is about 70
engineer-weeks of work. A wave over 6 weeks ships in two halves, each merged to `dev` with the
checks of what it delivers, so the user sees working software every few weeks. Rules that guard
each other ship in the same half:

| Wave                       | First half                                                                                                                                                                          | Second half                                                                                                                                                                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fast and correct           | The load-test board, the access rule in SQL, search that matches all words, rate limits, the audit log table, long-thread paging.                                                   | Targeted live updates and the live channels, 2 request rounds on first load, the other silent caps, the offline send queue, the optional topic, the paper cuts.                                                                     |
| Never miss what needs you  | Follows, the inbox, notification preferences and mute, browser notifications, the active key, email, agent tokens, with the learning period for old tokens.                         | Direct messages and quote reply, group mentions, pause and working hours, other boards, Web Push and the installable app, incoming webhooks.                                                                                        |
| Tasks people can run       | Teams and their Triage view, task status with its move rules, task keys, members' rights, Start and Mark done, server-side lists, claims assign, the claim token rules for retries. | Priority, due dates, label colors, claim-next in SQL, history, follows on tasks, filters and grouping, the list's keys, My Tasks, Mod+K actions, create from a message, link previews, board guidance, the Linear import if chosen. |
| Find and organise          | The search page and language, saved items and reminders, pins.                                                                                                                      | Sidebar sections, all unreads, reactions in Activity, the full keyboard map.                                                                                                                                                        |
| Views and planning         | The rest of the filters and display options, statuses added inside a category, the kanban layout, saved views, multi-select, bulk edit and Undo, peek.                              | Sub-tasks, relations and duplicates, templates, pull request chips, projects, CSV export, the GitHub App and cycles if chosen.                                                                                                      |
| Slack habits               | Scheduled send, drafts on the server, share, edit history, channel archive and posting rules.                                                                                       | Slash commands, typing indicators, recent emoji, custom emoji.                                                                                                                                                                      |
| Enterprise admin and trust | Admin and guest roles, SCIM, token control, offboarding.                                                                                                                            | Workspace settings, export, retention, private boards if chosen.                                                                                                                                                                    |

Waves that touch different code can run side by side (files alongside tasks, for example), which
shortens the calendar. A pilot with a few teams can start after wave 5, about 36 engineer-weeks in,
38 with the Linear import. Incoming webhooks come in wave 3, so a pilot team's alert and deploy
channels can move with it. A company-wide rollout waits for wave 10, with roles, guests, token control and retention. The
council reviewed this plan, and the user approved building it (D146), features first (D147).

## Open questions

New Open rows for the user. The leaning is our recommendation.

| #                                    | Question                                                                                                                                                                                                                                                                   | Options                                                                                                                                                     | Leaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [O69](../../design/decisions.md#o69) | What shape do direct messages take?                                                                                                                                                                                                                                        | One flat chat per direct message · titled threads like channels                                                                                             | One flat chat ([Direct messages](#direct-messages)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| [O70](../../design/decisions.md#o70) | Should a channel get a message box at the bottom that starts a thread, with the topic taken from the first line? D86 says a channel has no bottom box.                                                                                                                     | Keep D86: the New thread popup, with the topic made optional · add a bottom box                                                                             | Keep D86 with the optional topic; look again after direct messages ship.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| [O71](../../design/decisions.md#o71) | May a person reopen a Done or Canceled task, and what happens to tasks that needed it?                                                                                                                                                                                     | Never (today) · Done: reopen to Todo, dependents untouched · Done: reopen and send not-yet-started dependents back to waiting · Canceled: reopen to Backlog | Done: reopen to Todo and send dependents back to waiting, so no task runs before its needs are done. When a dependent is claimed or started, the confirm lists it, and the reopen ends its claim and sends it back too; the reopen carries the epoch of each claim the confirm listed, so a dependent claimed after the confirm refuses it and the confirm shows again. Canceled: reopen to Backlog with its assignee, keeping its key, chat and links, so a slip in Triage or a bulk edit can be put right; a canceled need never satisfies, so no dependent has run, and they simply keep waiting. A task canceled by deleting its root stays canceled. Either reopen runs the cycle check on the task's needs, because the check skips finished tasks, and is refused if it would close a cycle.                                                                                                                                                                                                                       |
| [O72](../../design/decisions.md#o72) | May owners and admins see private channels' names and members, and manage membership, without reading messages? P98 hides private channels from owners. Direct messages stay hidden either way.                                                                            | No (today) · names and members only, recorded in the audit log                                                                                              | Names and members only, recorded in the audit log.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| [O73](../../design/decisions.md#o73) | Private boards with their own members?                                                                                                                                                                                                                                     | Not now · in the Enterprise admin and trust wave                                                                                                            | In the Enterprise admin and trust wave. Every task is visible to the whole board (D82), so confidential incidents, personnel changes and unreleased products need a board of their own; inside it, D82 still holds.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [O74](../../design/decisions.md#o74) | Build cycles (sprints) and estimates?                                                                                                                                                                                                                                      | Not in this plan · optional per team, in the Views and planning wave                                                                                        | Optional per team, off by default, in the Views and planning wave. Many people-led teams plan in weekly cycles; agents ignore them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| [O75](../../design/decisions.md#o75) | Create a GitHub App so pull requests link to tasks by their key, chips show live state, and status follows the pull request? It is a new credential (D71).                                                                                                                 | Chips with the link and number only · a GitHub App                                                                                                          | A GitHub App in the Views and planning wave: private repositories need it, and seeing review and merge state is a daily engineering habit. Each repository is connected to one board. A pull request links when its branch name, title or description names the task key; "Fixes" or the branch name makes it closing, "Part of" or "Ref" only a reference, and an explicit word wins over the branch name, as in Linear. A team turns on each move: opened to In Progress, review requested to In Review, changes requested back to In Progress on a task with no hold, and merged to Done once every closing pull request has merged (one closed without merging stops counting), and only when Mark done is allowed. No pull request event answers a hold: a review requesting changes, or a merge, shows on an approval hold, and a person who may approve answers it.                                                                                                                                                |
| [O76](../../design/decisions.md#o76) | Turn on GuardDuty Malware Protection for S3? It costs money and delays others seeing a file by the scan time.                                                                                                                                                              | Off · production only · both environments                                                                                                                   | Both environments, so dev tests the same path; re-read the price first.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| [O77](../../design/decisions.md#o77) | What do guests see of tasks? D82 says everyone on the board sees every task.                                                                                                                                                                                               | Every task · tasks they made or are assigned, and tasks linked to threads they can read                                                                     | The narrow rule; guests are not "everyone on the board". A task a guest can't read shows to them like a hidden link end, in needs, links, projects and history. Linking a task to a thread guests can read warns that they will see it. A follow never grants access. It is one change to the access rule, in both its forms.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| [O78](../../design/decisions.md#o78) | How does a team bring its work from Linear, and its chat from Slack? The batch API can't set a task's key, creator, dates or finished state, so `ENG-1234` in old pull requests and docs would point nowhere. Old Slack channels must either be imported or stay in Slack. | Linear: history stays in Linear · an owner-only import of open work · an import of everything. Slack: channels stay in Slack, read-only · an import         | Linear: an owner-only import of a team's open work that keeps keys, assignees, needs, priority and due dates, in the Tasks people can run wave, before a team with an established backlog switches ([Importing from Linear](#importing-from-linear)). It brings each open issue's comments and images and links its brief to Linear. A blocker canceled in Linear, or not imported, holds the task for a person, and until the run finishes no agent claims the team's tasks and none moves to another team; an owner who can't retry ends the run with Finish without Linear, which holds each task it didn't settle. An issue over the board's limits is fitted, never refused. It arrives quietly: no push or email except for the holds it places, no Triage, and, under the O30 leaning, each task counts as accepted by the importing owner. Finished history stays in Linear, and its keys link there. Slack: old channels stay in Slack as a read-only archive. The user decides both together, before the pilot. |
| [O79](../../design/decisions.md#o79) | How does the company answer a legal or HR request for messages? The owner's export leaves out direct messages and private channels the owner is not in, and nothing stops retention deleting what a case needs.                                                            | Not in this plan · a compliance export and legal hold for owners, recorded in the audit log                                                                 | Not in this plan; ask the user's legal team before the company-wide rollout.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

[O45](../../design/decisions.md#o45) stays Open: this plan proposes yes to direct messages,
presence and typing, and D142 has decided attachments.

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
