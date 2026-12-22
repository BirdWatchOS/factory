# Factory

Factory is our open-source software factory. A person opens a web app, picks
a project and a coding agent, and gives it a task. The person watches it work
live, answers approvals, and takes the result as a diff, branch or PR. The repo
is public at <https://github.com/BirdWatchOS/factory> under the MIT license (D62).

- Start here: [docs/design/README.md](docs/design/README.md)
- Words: [docs/design/02-glossary.md](docs/design/02-glossary.md)
- Every decision: [docs/design/decisions.md](docs/design/decisions.md)

These are good defaults, not laws. The user's instructions win. If a rule
here fights the task in front of you, say so and get the user's sign-off
before you break it.

## Words in this file

- **you**: the coding agent reading this file.
- **user**: the person you are working with in this repo.

## Current phase

- **Decided (D69).** Factory's first version is the board at
  <https://factory.birdwatch.com/board>. It uses the copied T3 Code UI and
  owned components in `packages/ui` (D58, D60).
- **Decided (D67, D68, D72, D141).** The Next.js web app in `apps/factory`
  uses the App Router. It serves static pages that load data in the browser
  from the [app's API](docs/design/02-glossary.md#code-and-services).
  `packages/backend` holds the Postgres schema and server functions. Better Auth
  signs people in. The board uses TanStack Query with the app's data layer for
  optimistic UI.
- **Decided (D126–D129).** Postgres on Neon holds the board's data, sign-in data
  and the chat's session records. Upstash Redis holds the chat's events (D120).
  The backend uses plain node-postgres with hand-written SQL. Upstash Realtime
  delivers live updates. Factory has no Convex code, Convex projects or Convex
  credentials. See [D129](docs/design/decisions.md#d129).
- **Decided (D73, D74, D78, D79).** The board uses T3 Code's look and feel
  with Factory branding. It aims for Slack-grade chat and enterprise
  quality. Channel members are managed in a popup. Every page uses T3 Code's
  top bar layout.
- **Decided (D75, D76, D80).** Check changes in the dev environment before
  production. A push or merge to `dev` deploys to dev. A push or merge to
  `main` deploys to production. Owners invite people by email through
  SendGrid.
- **Decided (D81–D83, D85, D86).** A channel shows a Slack-style timeline of
  titled thread cards, oldest first. Each card keeps its place when replies
  arrive. A thread opens as a chat in the right panel. Thread and task
  panels open at the latest reply or the unread **New** line. Tasks belong
  to the board and have their own chats. Tasks and threads can link many to
  many. Threads can also link to other threads.
- **Proposed (P85–P89).** Vercel hosts the web app. Sign-in uses email and
  password with closed sign-up. The web app serves the board's HTTP API
  (P87). P88 lists what the first version leaves out of the board plan.
- **Proposed (P126–P131).** The backend runs in the web app's server (P126).
  The people channel and each board's channel carry live updates (P127).
  Numbered SQL files define database migrations (P128).
  Vercel Schedules runs scheduled jobs (P129).
  Server functions run in `cle1`, near the database (P130).
  Backend database tests use PGlite (P131).
- **Proposed (P94–P109).** The board plan covers the chat, channel, sign-in,
  settings, font, thread, task and link details. **Open (O45).** Should
  direct messages have threads, and people an online dot?
- **Decided (D149–D154).** Tasks have Linear's status and assignee, with no
  claims (D149). Send to agent starts Claude Code on a task (D150; where it
  runs: Open, O80). The board's sidebar
  has no Chat item; `/chat` is for testing (D151). Direct messages are for people only: one to one,
  groups of up to 9 people, and notes to yourself (D152). The task description
  is a rich editor with autosave and history, one person at a time (D153). A
  task manages its linked items like a thread, with blocked by, blocking and
  related in one section (D154). **Proposed (P151, P147, P160–P164)** covers
  how; the build order is in [board 04](docs/plans/board/04-tasks.md#build-order).
- **Decided (D155–D161).** Every board member who has a machine set up may
  send a task to an agent (D155). Task runs have no spend limits for now
  (D156). Task priority (D157) and changing many tasks at once (D158) are in
  this release; email and desktop notifications are not (D159).
  Checks that need two people use a second test person made in the dev
  database, and nobody looks at the production database (D160). The task
  status work goes to production in one release, the reload for old tabs
  included (D161). **Open (O80).** Does the sandbox stay in the Send to agent
  menu, or do task runs use only the sender's own machines?
- **Decided (D77).** Coding agents reach the board through a hosted MCP server
  at <https://factory.birdwatch.com/mcp>. The Factory plugin for Claude Code
  and Codex bundles the MCP server configuration with the board skill.
  Setup is in [docs/board/agents.md](docs/board/agents.md).
  The details are **Proposed** (P93).
- **Decided (D8, D61, D123, D150, D151).** Running coding agents is built as
  the simple chat at `/chat`, for testing, and as Send to agent on a task,
  which uses the same parts. The user is reworking the architecture. Do not
  design architecture beyond the board and the chat unless the user asks.
- **Decided (D115, D116).** We build our own harness provider for
  [harnesses](docs/design/decisions.md#d115). The
  [harness-provider package](packages/harness-provider/README.md) has a generic public API. Each harness gets its own folder behind that API.
  The first is `claude-code/`, for Claude Code through the Claude Agent SDK.
  T3 Code is a reference for the harness provider.
- **Decided (D119–D124, D130–D137, D140).** Harness sessions run on Vercel Workflow
  and Upstash Redis. The first version is a simple chat at `/chat` in
  `apps/factory`, at <https://dev.factory.birdwatch.com/chat> on dev. Each
  chat is one session on one host (D131): its own Vercel Sandbox, with the API
  key auth method, or a machine, with the API key or a subscription, which is
  always available there (D140). A machine is a real computer, a Google Cloud
  VM first; a person owns it, and it runs its owner's sessions, many at once
  (D132, D136). Machines are built (Proposed), but no machine has run a chat
  yet.
  Each message is one chat turn: a Vercel Workflow run starts the runner on
  the host and, as the heartbeat check, starts it again when it stops (at most
  3 starts), on both hosts (D133). On a machine, the always-running supervisor
  starts each runner (D137). The runner, the harness provider's program,
  drives Claude Code for that chat turn, writes its events to Upstash Redis
  and exits. When a chat turn reaches the chat turn time limit, its workflow
  run starts the next chat turn, up to the session's continue limit
  (auto-continue, D130). The sandbox stops 10 minutes after its session's
  latest chat turn event; a machine stops on its own when no session is
  running on it (D134). Postgres keeps each session's record (D122, D126).
  The glossary defines these words (D135). See
  [16](docs/design/16-harness-sandbox.md) and
  [17](docs/design/17-harness-machines.md). **Proposed (P119–P125,
  P132–P141)** covers how. **Open (O67, O68).** A daily cap on awake hours and
  when a quiet session is archived, and where event history lives.
- **Decided (D138).** Settings is a page of its own at `/settings/<section>`,
  not a popup. Its Machines section manages machines (Proposed, P140).
  **Proposed (P104).** A left column beside the shared top bar
  holds a Back link and the section groups.
- **Decided (D94).** Google Cloud access: the project `birdwatch-ai` and its
  service account key in `.envs/`.
  **Proposed (P118).** The key is limited to managing Compute Engine.
  **Proposed (P138).** The Google Cloud machines run in this project.
  **Decided (D139).** The web app's server calls Compute Engine through
  `@googleapis/compute`, Google's REST client for Compute Engine.
  **Proposed (P141)** covers how. See [docs/gcp-access.md](docs/gcp-access.md).
- **Decided (D142–D148).** File uploads are stored in S3 (Amazon's file
  storage, D142). The board aims to be as good as Slack and Linear combined
  (D143). Factory has its own AWS user, `factory-admin`, with full admin
  rights; its key is in `.envs/` (D144, [docs/aws-access.md](docs/aws-access.md)).
  A council of Fable and Codex Astra reviews the board plan and the built
  result (D145). The board is built from
  [board 12](docs/plans/board/12-completeness.md), as Fable approved it,
  wave by wave (D146). Features and people's experience come first: Files and
  images is next, then Tasks people can run (D147). Each wave goes to
  production after the user looks at it on dev (D148).
- Do not build features or add workspaces unless the user asks. Use a
  package when it does the job (Decided, D70: "for anything that has package, use it").
- Code and docs that were removed stay removed. Do not restore them unless
  the user asks.
- **Decided so far.** The web UI libraries (D58), lint and format like T3 Code
  (D54), the workspaces (D67), Better Auth (D68), the board as the first
  version (D69), packages for helpers
  (D70), new credentials in `.envs/` (D71), TanStack Query with
  the app's data layer (D72), T3 Code's look (D73), Slack-grade chat (D74),
  the dev environment (D75), email invitations (D76), the board's
  MCP server and plugin (D77), channel members (D78), T3 Code's top bar
  (D79), deploying on merge (D80), titled threads (D81), standalone tasks
  (D82), links (D83), where a thread opens (D85), topic cards (D86), T3 Code's
  tokens and UI components (D87), true black dark mode (D88), T3 Code's type
  scale (D89), conventions for owned code (D90), T3 Code's stock overlays
  (D91), a restyle lint guard (D92), Google Cloud access (D94), our own
  harness provider (D115), the harness-provider package (D116), a sandbox of its
  own for each sandbox session (D119), events in Redis (D120), a heartbeat check that resumes
  the runner (D121), Postgres tracking each session's sandbox and harness
  conversation (D122), Vercel Workflow, Upstash Redis and Vercel Sandbox with
  a simple chat at `/chat` (D123), the sandbox stopping 10 minutes after its
  session's latest chat turn event (D124), worktrees beside the main checkout (D125),
  Postgres on Neon (D126), live updates through Upstash Realtime (D127), plain
  node-postgres (D128), no Convex ([D129](docs/design/decisions.md#d129)),
  auto-continue (D130), two hosts: a sandbox with the API key or a machine
  with the API key or a subscription (D131), many sessions at once on a
  machine (D132), Vercel Workflow and the heartbeat check on both hosts
  (D133), a machine that stops on its own when no session is running on it
  (D134), the words for running a harness (D135), a person owning each
  machine (D136), a supervisor on each machine that starts runners (D137),
  Settings as a full page with a section to manage machines (D138), Google
  Cloud calls through `@googleapis/compute` (D139), the subscription auth
  method always available on a machine (D140), static Next.js pages that
  load data from the app's API in the browser (D141), Linear's task status and
  assignee with no claims (D149), Send to agent (D150), no Chat item in the
  board's sidebar (D151), direct messages for people only (D152), a task
  description like Linear's (D153), linked items on tasks like a thread's
  (D154), and each site's values in its own env file (D162).
  See [decisions.md](docs/design/decisions.md) for the full list.
- The docs describe the target. The code describes today. When they disagree,
  say which one you mean.
- Fight scope creep. Find the real constraint, then the smallest model that
  makes the correct behavior obvious.

## Repo map

What exists today:

```text
apps/factory/            The web app (@birdwatch/factory-app, D67, D141): Next.js 16.5.2 with
                             the App Router, Turbopack, React 19.3 + React Compiler, Tailwind 4,
                             Cache Components and Partial Prefetching (port 3000 in dev).
                             src/app/: static pages for /board (D69), /chat (D123),
                             /settings/<section> (D138), /files/<id> (the file page, P144),
                             /board/<board>/dm (direct messages: the list, dm/new and
                             dm/<key>, D152), /sign-in, /invite/<token>, /forgot-password and
                             /reset-password. layout.tsx sets
                             ensureStatic = "navigation" to keep page output static.
                             next.config.ts redirects / to /board, /settings to /settings/account and
                             /board/<board>/settings/... to the matching Settings section,
                             with /settings/account as the default.
                             Route handlers:
                             /api/auth/* (Better Auth), /api/v1/* (the board's HTTP API, served
                             by the web app, P87), /mcp (the board's MCP server for coding
                             agents, src/lib/mcp.ts, D77), /api/chat/* (the chat's API),
                             /api/realtime (live updates, P127), /api/cron/minute and
                             /api/cron/daily (scheduled jobs, P129), /api/machines/* (Settings →
                             Machines and subscription sign-in, 17), /api/rpc (board reads and
                             writes), /api/session (sign-in state and live update namespace),
                             /api/files/<id> (the session file route: one file after the read
                             rule, P144) and /.well-known/workflow/ (Vercel Workflow).
                             src/shell/: the board's frame (sidebar, top bar, right panel, Mod+K).
                             src/features/: chat, channels, links, tasks, activity, inbox, search,
                             settings (the Settings page's sections, left column and Back link),
                             auth, harness-chat (the /chat pages), machines (Settings →
                             Machines), files (the files a message carries: image rows, the
                             image viewer, video, audio, text and file cards; and the file
                             page with its full text view and PDF frame), direct (direct
                             messages between people: the sidebar section, the pages and the
                             conversation's live channel, D152). features/tasks/description/ is
                             the task description: the read-only view, the TipTap editor that
                             loads on first use, saving as you type, the three-way merge, Compare
                             and History (D153, P161). features/tasks/agent-run/ is Send to
                             agent (D150): the button and its menu of your own machines, the
                             run card, the run chip, Stop and the lists of task runs (also
                             Settings → Agent runs, for owners). src/data/:
                             the app's data layer for TanStack Query, optimistic updates (D72)
                             and live updates (D127). src/server/: rpc.ts runs public backend
                             functions (P126). session.ts checks the session. files-api.ts
                             answers /api/files/<id>; auth-route.ts wraps Better Auth's routes
                             and clears the browser's cache on sign-in and sign-out. chat-api.ts,
                             machines-api.ts and scheduled-job.ts handle their API requests.
                             task-runs-api.ts serves board task runs under /api/chat/task-runs
                             (D150, machines only, O80); task-run-checks.ts checks a machine
                             before a run starts on it; task-run-turns.ts starts a run's chat
                             turn; task-runs.ts stops and continues runs and runs their backstop.
                             src/lib/router.tsx wraps Next.js links and navigation.
                             src/lib/theme-script.ts sets the theme before the first paint.
                             src/styles/: T3 Code's look (D73). src/harness/: the chat's Redis
                             and Vercel Sandbox helpers and its API types; task-run.ts lists the
                             hosts a task run may use. src/harness/machines/:
                             the machine provider calls (Google Cloud, through
                             @googleapis/compute, D139), bringing a machine up, the server's
                             side of the machine's Redis keys, the backstop job and the
                             supervisor's startup script (17). src/workflows/:
                             chat-turn.ts, the Vercel Workflow that runs one chat turn, and
                             turn-check.ts, the decisions of its heartbeat check, auto-continue
                             and idle stop; machine-start.ts and machine-check.ts start the
                             runner on a machine. withWorkflow from workflow/next in
                             next.config.ts builds and serves the workflows.
                             scripts/copy-emojibase.ts copies the emoji data into public/ before
                             each build. Build output is in .next/. Vitest tests sit next to
                             the code.
                             Hosted on Vercel (Proposed, P85): production at
                             factory.birdwatch.com, dev at dev.factory.birdwatch.com (D75).
packages/backend/            The backend workspace (@birdwatch/factory-backend, D67, D126).
                             migrations/ holds the numbered SQL files for the Postgres schema
                             (P128). In src/, functions.ts defines and runs server functions.
                             runtime.ts sets up the database pool and background work. api.ts
                             lists the server functions and resolves public calls (P126).
                             board.ts serves the board UI and boardApi.ts serves token holders
                             through http.ts (the board's HTTP API, P87). people.ts manages
                             people, photos, invitations and tokens. invites.ts handles invite links
                             and acceptance. auth.ts configures Better Auth and authGuard.ts
                             limits sign-in and reset attempts. rateLimits.ts charges each
                             HTTP API request, MCP tool call and /api/rpc call to its token,
                             principal, person or IP; lib/limiter.ts holds the numbers (LIMITS)
                             and counts them in Upstash Redis. emails.ts sends invitations
                             and password resets through SendGrid (D76). harnessSessions.ts
                             stores the chat's session records (D122). machines.ts stores the
                             machine records (17). taskRuns.ts runs board task runs (D150,
                             migrations/0011): their records, starts, ends, replies, run tokens
                             and backstop; lib/taskRuns.ts ends and stops runs and moves their
                             tasks; lib/runScope.ts holds the run scope, what a run token may do;
                             lib/taskRunText.ts writes the messages a run's turns start with. files.ts starts and finishes uploads to S3,
                             discards them, checks who may read a file, makes previews, and
                             serves the file page's data and the Files list (P144);
                             direct.ts and lib/direct.ts run direct messages between people
                             (D152): each conversation is a hidden direct board that only its
                             members, in the web app, can reach;
                             fileJobs.ts purges deleted files' objects, retries
                             previews and expires unused uploads. lib/s3.ts is the file store
                             on S3 with Vercel's OIDC credentials (P145), behind
                             lib/fileStore.ts; lib/fileRules.ts holds the file limits and type
                             rules the web app shares; lib/fileCheck.ts checks an upload's
                             bytes; lib/files.ts holds views, keys, the read rule and
                             attaching files to messages;
                             lib/description.ts saves a task's description with its own
                             revision and history (light saves lock only the task's row;
                             migrations/0010), and taskDescription.ts serves it to the web app
                             (P161);
                             lib/previews.ts makes previews with sharp. lib/audit.ts writes the audit log (P155):
                             security and admin actions, each in its change's transaction,
                             with the IP address and browser from lib/request.ts; audit.ts
                             deletes rows older than 365 days. jobs.ts runs the
                             scheduled jobs (P129). timers.ts deletes old idempotency keys. seed.ts sets up the first owner and board.
                             loadBoard.ts seeds and removes the load-test board `load`
                             (P142).
                             realtime.ts publishes live updates and light hints (a description
                             saved or being edited) and serves the stream.
                             realtime-channels.ts names the channels and realtimeAccess.ts
                             checks who can listen (P127). src/db/ holds database.ts (transactions),
                             sql.ts (the SQL tag), rows.ts (row types) and migrate.ts (the
                             migration runner). src/lib/ holds
                             shared backend helpers. src/test/ sets up PGlite for Vitest
                             tests in src/**/*.test.ts (P131), with an S3 fake in
                             memoryFiles.ts.
                             scripts/migrate.ts applies migrations and scripts/seed.ts sets up
                             a new database. scripts/load-board.ts runs loadBoard.ts against
                             the dev database only. The web app imports
                             @birdwatch/factory-backend/<path> and deploys the backend as part
                             of its server (P126).
packages/harness-provider/   The harness provider (@birdwatch/factory-harness-provider, D115, D116,
                             D135): runs a harness with a model provider, model and auth method.
                             src/generic/: the generic types, the Redis keys and scripts, and the
                             interface each harness folder implements. src/claude-code/: Claude
                             Code through the Claude Agent SDK. src/runner/: the runner, its
                             program that runs one chat turn on a host. src/machine/: the machine
                             protocol (Redis keys and scripts, signed messages, the sealed API
                             key and a task run's sealed run token), on the server-only subpath
                             /machine. src/supervisor/: the
                             supervisor, the always-running program on a machine (17).
                             scripts/embed-runner.ts writes src/runner/files.generated.ts
                             (git-ignored), the runner files the web app copies into each sandbox.
                             It also writes src/supervisor/files.generated.ts (git-ignored), the
                             supervisor files a machine's startup script installs.
packages/typescript-config/  Shared tsconfig: base.json (NodeNext, strict,
                             noUncheckedIndexedAccess), used by packages/ui,
                             packages/harness-provider and scripts.
packages/ui/                 src/vendor/t3code/ holds 77 copied T3 Code files in 8 file sets.
                             src/components/ holds owned shadcn/coss copies and markdown.tsx
                             (ours: hardened Streamdown); src/styles/agent.css holds their CSS;
                             src/lib/ holds stand-ins. UI libraries installed (D58). Used by
                             apps/factory.
scripts/upstream/sync.ts     The sync script: copies and syncs upstream code (D51).
scripts/aws/                 factory-files.yaml: the CloudFormation template for one environment's
                             files bucket and the web app's role (P145, docs/aws-access.md).
scripts/load/measure.ts      Measures search, long-thread and flood checks on the load-test
                             board on the dev site, from Server-Timing (P142). Refuses any
                             address but FACTORY_URL in .envs/.env.dev.
scripts/*-worktree.sh        Worktrees beside the main checkout (D125): create-worktree.sh,
                             setup-worktree.sh and remove-worktree.sh. See docs/worktrees.md.
vendor/t3code/               manifest.jsonc, lock.json, LICENSE, NOTES.md for the UI file sets.
.oxlintrc.json               oxlint 1.94.0 with T3 Code's lint rules (D54), including React
                             Compiler rules and the restyle guard (D92). Skips .next/ and
                             next-env.d.ts.
.oxfmtrc.json                oxfmt 0.79.0 with T3 Code's settings (D54). Formats Markdown and
                             copied files too. See pnpm format below for the exclusions.
.vercelignore                Keeps .envs/, .env, .env.*, _references/, .agents/, .claude/,
                             node_modules/, .next/ and .turbo/ out of Vercel uploads.
.envs/                       Git-ignored. .env.production holds the production site's values and
                             the accounts both sites share. .env.dev holds the dev site's values
                             under the names its Vercel project uses (D162). gcp-factory-admin.json
                             is the Google Cloud service account key (D94). load-test.json holds
                             the load-test board's tokens. Never print, copy or commit their values.
docs/design/                 The design docs: 00, 02, 03, 09, 11, 16, 17, decisions.md,
                             references.md, images/ (PNG diagrams, Mermaid sources in
                             images/src/).
docs/webapp/                 Guide to the UI code in packages/ui, and how apps/factory uses
                             it (D60).
docs/board/api.md            The board's HTTP API (Proposed, P87).
docs/board/agents.md         How coding agents connect to the board: the setup guide a person hands
                             to their agent, and how to change the plugin (D77).
docs/gcp-access.md           Using the Google Cloud project and key (D94, P118).
docs/aws-access.md           Using Factory's own AWS user and key (D144).
docs/worktrees.md            Making, setting up and removing worktrees (D125).
plugins/factory/             The Factory plugin for Claude Code and Codex (D77): one manifest and
                             one MCP settings file each, and the shared board skill
                             (skills/board/SKILL.md). Bump the version in both manifests on any
                             change here.
.claude-plugin/              marketplace.json: the plugin marketplace for Claude Code (birdwatch).
.agents/plugins/             marketplace.json: the plugin marketplace for Codex (birdwatch).
docs/plans/board/            The plan for Factory's board for people and coding agents (D64).
                             It covers the board today and Proposed and Open items.
.agents/skills/              Agent skills (see "Skills" below). .claude/skills/ links here.
_references/t3code/          Git-ignored, read-only clone of T3 Code at cba2f06.
README.md, LICENSE           The public front page and the MIT license (D62).
CONTRIBUTING.md, SECURITY.md How to contribute, and how to report a security problem.
THIRD_PARTY_NOTICES.md       Code from other projects and its licenses.
```

Code guide (D60): [docs/webapp](docs/webapp/README.md).

## Read first

| Area                 | Doc                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| What we are building | [00](docs/design/00-vision.md)                                                                                |
| How T3 Code works    | [03](docs/design/03-t3code-study.md)                                                                          |
| Web app and clients  | [09](docs/design/09-webapp.md)                                                                                |
| Copying from T3 Code | [11](docs/design/11-upstream-vendoring.md)                                                                    |
| Harness and chat     | [16](docs/design/16-harness-sandbox.md), [17](docs/design/17-harness-machines.md)                             |
| Web UI code          | [docs/webapp](docs/webapp/README.md)                                                                          |
| The board            | [board plan](docs/plans/board/README.md), [HTTP API](docs/board/api.md), [agents guide](docs/board/agents.md) |
| Google Cloud access  | [docs/gcp-access.md](docs/gcp-access.md) (D94)                                                                |
| AWS access           | [docs/aws-access.md](docs/aws-access.md) (D144)                                                               |
| Worktrees            | [docs/worktrees.md](docs/worktrees.md) (D125)                                                                 |

## Commands

pnpm 10.33.0 (`packageManager`), Node 24 or later (`engines`), Turborepo 2,
TypeScript 5.9. Workspaces: `apps/*`, `packages/*`. The harness-provider
package requires Node 24.15 or later.

| Command                                                                                                   | What it does today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                                                                                            | Install all workspaces (`corepack pnpm install` when pnpm is not on the PATH).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pnpm dev`                                                                                                | `turbo run dev` runs the web app on :3000 (`next dev` in `apps/factory`). Set `DATABASE_URL` to the dev database, never production. Set `BETTER_AUTH_SECRET`, `SITE_URL`, `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`; optionally `AWS_ROLE_ARN`, `FILES_BUCKET` and `FILES_REGION` (uploads stay off without them). Run `pnpm dev --env-mode=loose` when these variables are exported from the shell. Start it only when the user asks. Check changes on the dev environment.                                                                                                                                                    |
| `pnpm build`                                                                                              | Runs `turbo run build`. In `apps/factory`, it runs the harness embed, `node scripts/copy-emojibase.ts`, then `next build`. In `packages/harness-provider`, it runs the embed and then the TypeScript build. Vercel builds with the Next.js preset.                                                                                                                                                                                                                                                                                                                                                                                            |
| `pnpm lint`                                                                                               | oxlint runs T3 Code's rules on owned code first, then on vendored code with the unused-disable-directive report off (P32). The config skips `.next/` and `next-env.d.ts`. It applies React Compiler rules and warns when owned code restyles copied UI primitives (D92).                                                                                                                                                                                                                                                                                                                                                                      |
| `pnpm format`                                                                                             | oxfmt formats the repo, including Markdown. It skips git-ignored files and the paths in `.oxfmtrc.json` (`.agents/`, `.claude/`, `pnpm-lock.yaml`, `.next/` and `next-env.d.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `pnpm check`                                                                                              | `oxfmt --check`, then `pnpm lint`. CI-safe, read-only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `pnpm typecheck`                                                                                          | `turbo run typecheck` runs the harness embed, then `next typegen` and `tsc --noEmit` in `apps/factory`. Both `packages/backend` and `packages/ui` run `tsc --noEmit`. The harness-provider package runs the embed, then `tsc --noEmit`. Then `tsc -p scripts` checks scripts.                                                                                                                                                                                                                                                                                                                                                                 |
| `pnpm --filter @birdwatch/factory-backend run migrate`                                                    | Applies numbered SQL migrations to the database at `DATABASE_URL` (P128). The Vercel build runs this before building the web app.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `pnpm --filter @birdwatch/factory-backend run load-board <command>`                                       | Makes or removes the load-test board `load` on the dev database (P142): `seed`, `remove`, `reseed`, `viewer` and `facts`. It reads the address only from `.envs/.env.dev` and refuses to run unless `.envs/.env.production` has a `DATABASE_URL` that names another database. `seed` takes `--private-channels <n>` (3,000 by default), `--scale` and `--viewer <email>`. The tokens go to `.envs/load-test.json`, never printed. Run it only when the user asks. See the `e2e` skill.                                                                                                                                                        |
| A push or merge to `main` (or `dev`) on GitHub                                                            | Deploys production (or the dev environment) on its own (Decided, D80). The Vercel project `factory` (or `factory-dev`) runs migrations against its own database, then builds the web app. Pushes to other branches start no deployment (`git.deploymentEnabled` in `apps/factory/vercel.json`), so pull requests get no preview. Push or merge only when the user asks.                                                                                                                                                                                                                                                                       |
| `vercel deploy --prod`                                                                                    | Deploys the web app to production (Vercel project `factory`) from the repo root. `.vercel/` (git-ignored) links the project, whose root directory is `apps/factory` (P85); `.vercelignore` keeps secrets out of the upload. Deploy only when the user asks.                                                                                                                                                                                                                                                                                                                                                                                   |
| `VERCEL_ORG_ID=<VERCEL_TEAM_ID> VERCEL_PROJECT_ID=<VERCEL_PROJECT_ID from .env.dev> vercel deploy --prod` | Deploys from the repo root to the Vercel project `factory-dev` at `https://dev.factory.birdwatch.com` (D75). `VERCEL_TEAM_ID` comes from `.envs/.env.production` and `VERCEL_PROJECT_ID` from `.envs/.env.dev`. The project's root directory is `apps/factory` (P85). The build runs migrations against the dev database, then builds the web app. Check a change here before production.                                                                                                                                                                                                                                                     |
| `pnpm upstream <command>`                                                                                 | The sync script: `status`, `diff`, `deps`, `add`, `pull`, `check`, `drop`. See below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm worktree --name <name>`                                                                             | Makes a git worktree beside the main checkout, `../factory-<name>`, on a new branch `feat/<name>` from `origin/main`, then sets it up. In a terminal it asks for each value. See [docs/worktrees.md](docs/worktrees.md) (D125).                                                                                                                                                                                                                                                                                                                                                                                                               |
| `pnpm worktree:setup`                                                                                     | Sets up the checkout it runs in: copies the env files and `.vercel/project.json` from the main checkout, links `.envs/`, `_references/` and `.claude/settings.local.json` to the main checkout's, runs `pnpm install --frozen-lockfile`, and checks Node, pnpm, `gh` and `vercel`. Run it first in a worktree made any other way, such as Claude Code's `.claude/worktrees/`.                                                                                                                                                                                                                                                                 |
| `pnpm worktree:remove`                                                                                    | Removes the worktrees you pick from a list, after one question. `--merged` picks the ones whose branches `origin/dev` or `origin/main` merged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pnpm test`                                                                                               | Runs workspace test scripts with `turbo run test`. The web app runs the harness embed first, then Vitest for its pure helpers, the chat's event reducer and the MCP server, driven through the official MCP client, and the parity test, which checks MCP tools against their HTTP routes on PGlite. The backend runs Vitest on PGlite (P131), with SendGrid and S3 faked. The harness-provider package runs the embed, then Vitest for its Claude Code event mapping. Run one with `pnpm --filter @birdwatch/factory-app test`, `pnpm --filter @birdwatch/factory-backend test` or `pnpm --filter @birdwatch/factory-harness-provider test`. |
| `pnpm clean`                                                                                              | Removes root `node_modules` and `.turbo`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Run the seed command once per new database after applying the migrations. It
creates the first owner and the board `main`. Production and dev already have
both.

```bash
SEED_PASSWORD=... DATABASE_URL=... BETTER_AUTH_SECRET=... SITE_URL=... \
  pnpm --filter @birdwatch/factory-backend run seed --email <email> --name "<name>"
```

Commands are read from the `package.json` files. Run one
workspace's script with `pnpm --filter @birdwatch/factory-app <script>` or
`pnpm --filter @birdwatch/factory-backend run <script>`.
Docs work needs none of these. Do not start dev servers unless asked.
Stop what you start by the PID you captured; never kill by name pattern.

**Testing in the browser.** Check every change that people can see end to end
on the dev site, <https://dev.factory.birdwatch.com>, in a real browser with
agent-browser, after it deploys there. Follow the `e2e` skill
([.agents/skills/e2e/SKILL.md](.agents/skills/e2e/SKILL.md)): it covers
waiting for the deploy, signing in without printing secrets, test data on the
shared dev site, the checks to run on each page and the report. Don't test on a
local server. Vitest stays the tool for unit and backend tests.

## Writing docs

- Plain English. Short sentences. One idea per paragraph. Tables for
  comparisons.
- Label every design statement **Decided** (the user said so), **Proposed**
  (our recommendation, waiting for a yes) or **Open** (needs a decision).
- Only the user decides. Never move an item to Decided on your own.
- Docs describe only the current state. When something changes, rewrite its text in place. When something is removed, delete its text, its glossary terms and its decision rows. Never keep history notes such as was, undone, dropped, replaced, renamed or removed on: git keeps the history.
- When the user decides something, add it to `decisions.md` as the next
  `D<n>` with the date. Fix every doc that describes it. Rewrite or delete
  the old row instead of marking it.
- Define a term once, in `02-glossary.md`. Elsewhere, use it and link it.
- Factory is the project's name. Do not write it as something that acts or
  owns (not 'Factory sends', 'Factory's key'); name the part that acts: the
  web app, its server, the chat turn's workflow run, the supervisor, the runner
  or the harness.
- Cite sources with the date you read them, and add them to `references.md`.
  Vendor prices, limits and terms change: re-read them before relying on them.
- New doc: next free number (`18-...md`) and a row in the README reading
  order table.
- Diagrams: write Mermaid in `docs/design/images/src/<name>.mmd`, render
  it to `images/<name>.png` (command in the
  [docs README](docs/design/README.md#diagrams)), embed the PNG with a
  one-line caption, and look at the PNG before you call it done.
- Before you finish, check whether your change makes another doc wrong.

## Skills

Installed in `.agents/skills/` (Codex reads them there; `.claude/skills/`
links to them for Claude Code). Skills from other projects are pinned in
`skills-lock.json`; update them with `npx skills@latest update`. `e2e` is our
own and is not in the lock file.

| Skill             | Use                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `grill-with-docs` | The user starts it (`/grill-with-docs`). A long interview that stress-tests a plan and writes the results down. Loads the two below.    |
| `grilling`        | Asks the user rounds of numbered questions, each with a recommended answer.                                                             |
| `domain-modeling` | Sharpens terms and records decisions while you talk.                                                                                    |
| `council`         | The user says "council". Reviewers from different model makers score a plan or a change in rounds until each one is satisfied.          |
| `agent-browser`   | Vercel's short pointer to agent-browser, a browser CLI for agents. It loads the guide that ships with the installed CLI.                |
| `e2e`             | Ours. How to test Factory end to end on the dev site with agent-browser: waiting for the deploy, signing in, test data, checks, report. |

**Council members** (the user's choice; the skill's author asks for this
setting to live here). The council has two read-only reviewers, each at high
reasoning effort:

- **Fable**: Claude Fable 5.2 (`claude-fable-5-2`), run as a Claude Code
  subagent with the model `fable`.
- **Codex Astra**: GPT-6.3-Astra (`gpt-6.3-astra`), run through the Codex CLI:
  `codex exec -m gpt-6.3-astra -s read-only -c model_reasoning_effort='"high"' -C <folder> -o <answer file> - < <brief file>`.

Each reviewer gives a score out of 10 and says whether it agrees the work is
complete. Rounds go on until both agree.

**Where these skills write in this repo** (this overrides the skills'
defaults of a root `GLOSSARY.md` and `docs/adr/`):

- Glossary terms go in `docs/design/02-glossary.md`. Do not create a root
  `GLOSSARY.md`.
- Decisions go in `docs/design/decisions.md` as `D<n>` (Decided),
  `P<n>` (Proposed) or `O<n>` (Open), with the date and the doc that explains it.
  Do not create `docs/adr/` unless the user asks for ADRs.

## Architecture

**Decided (D61).** The user is reworking the architecture. Ask the user
before making architecture choices beyond the decisions in
[Current phase](#current-phase).

## Code from upstream (T3 Code)

**Decided (D1, D115).** Factory's design and the harness provider are our own. Use [T3 Code as a reference](docs/design/03-t3code-study.md).
The board uses copied T3 Code UI files under the rules below (D7, D52).

- `_references/` is read-only and git-ignored. Never edit, build in, or
  import from it. To rebuild it:
  `git clone https://github.com/pingdotgg/t3code.git _references/t3code`.
- Copy upstream UI file sets only with the sync script (D7, D52):
  `pnpm upstream <status|diff|deps|add|pull|check|drop>`. Never copy T3 Code
  files by hand.
- Each file set's pinned commit lives in `vendor/t3code/lock.json`. Only the
  script writes `lock.json`.
- To take more: add files to a file set (or a new one) in
  `vendor/t3code/manifest.jsonc`, run `deps <file-set>` until it reports no
  gaps or missing packages, then `add`. An upstream module you do not want to
  copy gets a stand-in in `packages/ui/src/lib/` and a `replacements` entry.
- Copy small file sets of individual files. Prefer pristine copies: wrap a vendored file
  instead of editing it. If you must edit one, say why in
  `vendor/t3code/NOTES.md`.
- Never copy T3 branding into the UI file sets: names, logos, icons, wordmark or app copy. The MIT
  license covers code only. Keep `vendor/t3code/LICENSE` and the header in
  each copied file. `pnpm upstream check` fails on brand words.
- Read before you sync: `diff`, then the upstream commit messages, then
  `pull`. If upstream's `vite-plus` changed, bump oxlint and oxfmt to the
  versions it pins, in the same change
  ([11](docs/design/11-upstream-vendoring.md#lint)). The script never commits. Commit as
  `chore(upstream): sync t3code <file-set> to <short-sha>`.
- When you take an idea but write your own code, link the source in a
  comment: `// After t3code@cba2f06 <path>`.
- Small helpers from other projects are rewritten with
  `// After <repo>@<sha> <path>` links (Decided, D59), but only when no
  package does the job (Decided, D70). Only code we expect to
  keep syncing becomes an upstream; today that is T3 Code only.
- Owned shadcn/ui and coss ui copies (Decided, D58) use no sync script. Record
  edits in `packages/ui/src/components/NOTES.md`.

## Safety

- Never write to `_references/`.
- Never commit secrets: `.env*`, `.envs/`, model provider API keys, tokens,
  subscription logins. The repo is public (D62): anything committed and pushed is
  published.
- New credentials go in `.envs/.env.production` when production or both sites use them, and in
  `.envs/.env.dev` when only the dev site uses them (Decided, D71, D162). Read one value without
  printing it; never copy a value into docs, code or logs.
- Code copied from another project keeps its license. Add it to
  `THIRD_PARTY_NOTICES.md`.
- Next.js, the UI libraries, hosting platforms and coding agent
  harnesses change fast. Check facts against current docs
  before you rely on them, and mark anything you could not check as unverified.
- Do not commit, push or open a PR unless the user asks.
- Keep scratch notes out of the repo. Design content goes in
  `docs/design/`.
