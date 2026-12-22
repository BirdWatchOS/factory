# 09 · Web app and clients

## Decided

- The first client is a **web app** (D2).
- The web app uses **Next.js**. Its pages are static and load data in the browser
  from the app's API ([D141](./decisions.md#d141)).
- The web app is `apps/factory` (`@birdwatch/factory-app`). The backend
  workspace is `packages/backend` (`@birdwatch/factory-backend`) (D67).
- The backend stores data in Postgres on Neon (D126). It uses
  node-postgres (`pg`) and hand-written SQL (D128).
- People sign in with Better Auth (D68).
- The first version is the board, at `https://factory.birdwatch.com/board`,
  built with the copied T3 Code UI and our owned UI copies (D69).
- Board data goes through TanStack Query and the web app's data layer, so
  changes show on screen at once (D72).
- The web app receives [live updates](./02-glossary.md#code-and-services)
  through Upstash Realtime (D127).
- The web app uses T3 Code's style and design, never its branding (D73).
- The chat is as good as Slack's, in an app of enterprise quality, with
  full-text search (D74).
- A dev environment at `https://dev.factory.birdwatch.com` runs beside
  production (D75).
- Owners invite people by email, sent through SendGrid (D76).
- Mobile and desktop come later (D2).

## Stack

**Decided (D67, D69, D141).** `apps/factory` runs the board on Next.js
16.5.2 with the App Router in `src/app/`. It uses Turbopack, React 19.3 and
Tailwind 4. In `next.config.ts`, `reactCompiler: true` turns on the React
Compiler through `babel-plugin-react-compiler`.

**Decided (D72).** The app reads and writes board data through TanStack Query
and the data layer in `apps/factory/src/data`.

| File under `apps/factory`                                | What it does                                                                                                                                                                               |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/lib/api.ts`                                         | Gives typed references to public backend functions, such as `api.board.thread`.                                                                                                            |
| `src/data/board-query.ts`                                | Builds TanStack Query options. Prefetches and reads share a cache entry for each function and its arguments.                                                                               |
| `src/data/call.ts`                                       | Sends one POST to `/api/rpc` for each board read or write, with the tab's build. It sends writes from the tab one at a time, in order.                                                     |
| `src/data/writes.ts` and `src/data/local-store.ts`       | Apply optimistic changes to the cache at once and undo them if a write fails. After the last pending write answers, active backend queries fetch again and the rest fetch when next shown. |
| `src/data/live-updates.tsx` and `src/data/connection.ts` | Listen for live updates and report when the stream is reconnecting or the browser is offline (D127, P127).                                                                                 |

**Proposed (P127).** After a write commits, the backend publishes a
`factory.changed` event through Upstash Realtime on the channels the write
affects. The event carries the originating tab ID when there is one. It
carries no board or chat content.

| Channel                                 | Changes it covers                                                                |
| --------------------------------------- | -------------------------------------------------------------------------------- |
| `factory:<site host>:board:<board key>` | Board content, channels, members and read marks.                                 |
| `factory:<site host>:people`            | People, roles, invitations, tokens, the list of boards and chat session records. |

The site host comes from `SITE_URL` and keeps the channels of dev and
production apart on the shared Upstash Redis database. The chat also uses
that database for its events. `GET /api/realtime` checks for a signed-in
person with an enabled account before opening a stream. It allows that
site's people channel and the channels of boards that exist. A board page
listens to its board channel and the people channel. A chat page listens to
the people channel for session records.

The tab that made a write skips its own event. Other tabs fetch their active
backend queries again, grouping events that arrive close together into one
refresh. After a gap of at least 2 seconds, the app shows a reconnecting
status. When the stream connects after that gap, the app refreshes active
backend queries once and marks the rest for a fetch when next shown. See the
[Postgres, live updates and scheduled jobs sources](./references.md#postgres-live-updates-and-scheduled-jobs-read-2026-12-15)
(read 2026-12-15).

**Decided (D58, D69, D73).** From `packages/ui` the app uses the T3 Code
primitives (button, dialog, input, menu, tooltip and others), the owned toast,
and the owned `Markdown` component. The CSS for T3 Code's look is in
`apps/factory/src/styles/`. See the [styling guide](../webapp/styling.md). The
[code guide](../webapp/README.md) describes that code.

The web app uses Node 24. It shares React 19 and the React Compiler with
T3 Code's web app (`_references/t3code/apps/web`).

| Concern           | T3 Code uses                                                 | Factory                                                                                                                                                                                     |
| ----------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Framework / build | React 19, Vite (vite-plus), React Compiler                   | Next.js 16 on Turbopack, React 19 and React Compiler (Decided, D141)                                                                                                                        |
| Router            | TanStack Router (generated route tree)                       | Next.js App Router in `apps/factory/src/app/` (Decided, D141).                                                                                                                              |
| Backend and data  | A long-lived local Node server with SQLite, over a WebSocket | Postgres on Neon and hand-written SQL through node-postgres (Decided, D126, D128). The backend workspace is `packages/backend` (Decided, D67). It runs inside the web app (Proposed, P126). |
| Sign-in           | —                                                            | Better Auth (Decided, D68) in the web app, with its tables in Postgres (D126). Email and password only (Proposed, P86).                                                                     |
| State             | Effect atoms (`@effect/atom-react`) + Zustand                | TanStack Query and optimistic updates (Decided, D72). Upstash Realtime delivers live updates (Decided, D127).                                                                               |
| Styling           | Tailwind 4, `tailwind-merge`, `class-variance-authority`     | Same, with T3 Code's look: palette, geometry, glass and fonts (Decided, D73), in `apps/factory/src/styles/theme.css` and `chat.css`                                                         |
| Primitives        | `components/ui` on `@base-ui/react`                          | Vendored from T3 Code into `packages/ui` (Decided, D51); shadcn theme variable names (Proposed, P49), defined in `apps/factory/src/styles/theme.css`                                        |
| Composer          | Tiptap 3                                                     | Tiptap 3 in the board's composer, styled by `.composer-tiptap` in `apps/factory/src/styles/chat.css`                                                                                        |
| Markdown          | `@pierre/words` (patched WASM build) + KaTeX                 | Streamdown with a hardened config and `@streamdown/code` (Shiki) (Decided, D58), in `packages/ui/src/components/markdown.tsx`; links, mentions and `#12` thread links (Proposed, P95)       |
| Code + diffs      | `@pierre/diffs`, `@pierre/trees`                             | `@pierre/diffs` viewer (Proposed, P31) and `@pierre/trees` file tree (Decided, D58). Install both when the diff viewer is built.                                                            |
| Long timelines    | `@legendapp/list`                                            | Legend List by default for session timelines, with a comparison against Message Scroller before choosing (Proposed).                                                                        |
| Icons             | `lucide-react`                                               | Same (today)                                                                                                                                                                                |

**Proposed (P49).** Use shadcn's CSS variable names, including `--background`,
`--foreground`, `--muted`, `--muted-foreground`, `--border`, `--ring`,
`--radius` and `--primary`. In `apps/factory/src/styles/theme.css` these
variables carry T3 Code's default palette (Decided, D73). The stylesheet
also defines the utilities the T3 Code copies use. See the
[styling guide](../webapp/styling.md).

The `scroll-fade-t` and `scroll-fade-b` utilities come from
`packages/ui/src/styles/agent.css` (D60).

**Decided (D58).** Streamdown renders Markdown, with Shiki through
`@streamdown/code`.

**Open.** Should diffs and Markdown share Pierre's highlighter later?

**Decided (D58).** The Markdown component hardens agent Markdown. Streamdown 2.8.1's default
`harden` step (`rehype-harden`) allows every image URL, link, protocol and `data:` image
(read at runtime on 2026-12-06).

**Proposed (P95).** The Markdown config allows images only from the app's own origin,
blocks `data:` images and keeps Streamdown's `raw` and `sanitize` steps.
See the [Markdown config](../webapp/libraries.md#streamdown-markdown).
Links open without a confirmation step. Links to other sites open in a new tab
with `rel="noopener noreferrer"`. The component in `packages/ui/src/components/markdown.tsx`
also shows `@[actor]` mentions as chips and turns
`#12` into a link to thread 12 outside of code and links.
A test that tries to leak data through an image URL is still to write.

Tailwind's `@source` must reach Streamdown's files through pnpm's layout.
The paths are in `apps/factory/src/styles/app.css`.

### Pages and API

**Decided (D141).** The app builds static pages and serves them as files.
`next.config.ts` enables Cache Components and Partial Prefetching.
The root layout (`src/app/layout.tsx`) exports `ensureStatic = "navigation"`.
The build fails if a page starts rendering per request.

For routes with a board, channel, chat, invitation or file parameter,
`generateStaticParams` supplies one placeholder for the build. The app
builds other paths on their first visit and keeps the result.

The signed-in layout serves a blank frame. `src/app/(signed-in)/signed-in.tsx`
uses `use(browser())` so the signed-in area renders only in the browser.
Pages load their data from the app's API. Board pages start queries with
TanStack Query's `usePrefetchQuery` and read results with `useSuspenseQuery`.

`src/lib/session.ts` requests `GET /api/session` for sign-in status, the live
update namespace, whether Send to agent is on in this deployment, and the
session's file tag, which every file address carries (`src/lib/file-tag.ts`),
so a new session never reuses a file the tab kept for the last one. The browser reads the sidebar state, panel widths, theme
and time zone from UI cookies. The root layout includes the inline script
from `src/lib/theme-script.ts` so the browser sets the theme before the first
paint.

`src/lib/router.tsx` wraps `next/link` and `next/navigation`. It provides
`Link`, `useNavigate`, `useSearch`, `useParams` and pending navigation state.
It keeps TanStack Router's search encoding so existing links still work.
`next.config.ts` redirects `/` to `/board` and uses
`src/features/settings/paths.ts` for the Settings redirects below.

The app root, board, Settings, chat and the file page each have an `error.tsx` screen.

**Proposed (P126).** The backend runs in the web app's process.

Next.js route handlers serve the API. Paths in the table are relative to
`apps/factory/src/`.

| Route                                 | File                                                          | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/rpc`                       | `app/api/rpc/route.ts`                                        | Receives calls from `data/call.ts`. `server/rpc.ts` reads the session cookie and runs the public backend function by name as the signed-in person (D141, P126). Each answer has a `Server-Timing` header naming the function. Each call counts toward the person's or client IP's rate limits; signed-in people are only logged for now (Proposed, [12](../plans/board/12-completeness.md)). The function gets the client's IP address and browser for the audit log ([05](../plans/board/05-identity-access.md#audit-log)). A call from a tab of another build answers `409 stale_client` (Proposed, [P164](./decisions.md#p164)). |
| `GET /api/session`                    | `app/api/session/route.ts`                                    | Calls `server/session.ts` for the Better Auth session status, the live update namespace, whether Send to agent is on (`TASK_RUNS_ENABLED`) and, when signed in, the session's file tag (a hash of the session's ID) that file addresses carry (D141).                                                                                                                                                                                                                                                                                                                                                                               |
| `GET /api/files/<id>`                 | `app/api/files/[id]/route.ts`                                 | The session file route: `server/files-api.ts` checks the read rule on the file's own board and answers a `302` to a 5-minute S3 link, `?download=1`, `?link=1` (JSON) or `?preview=1` (the WebP preview with an `ETag`). It ignores the web app's `?s=` file tag. Missing, deleted and hidden files answer `404` (Proposed, [12](../plans/board/12-completeness.md#access-and-download-links)).                                                                                                                                                                                                                                     |
| `/api/auth/*`                         | `app/api/auth/[[...all]]/route.ts`                            | Serves Better Auth's sign-in, sign-out and password reset requests (D68, P86) through `server/auth-route.ts`. A successful sign-in or sign-out answers `Clear-Site-Data: "cache"`, so the next person on a shared browser sees no cached previews (Proposed, [12](../plans/board/12-completeness.md#access-and-download-links)).                                                                                                                                                                                                                                                                                                    |
| `/api/v1/*`                           | `app/api/v1/[[...path]]/route.ts`                             | Serves the board's HTTP API through `handleBoardApi` in `packages/backend/src/http.ts` (P87).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `/mcp`                                | `app/mcp/route.ts`                                            | Serves the board's MCP tools (D77, P93). The tools call `handleBoardApi` with the caller's token (`lib/mcp.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `/api/chat/*`                         | `app/api/chat/[[...path]]/route.ts`                           | Passes chat requests to `server/chat-api.ts` (D123). A request from a tab of another build answers `409 stale_client`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `/api/machines/*`                     | `app/api/machines/[[...path]]/route.ts`                       | Passes machine and subscription sign-in requests to `server/machines-api.ts` (P140).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `/api/realtime`                       | `app/api/realtime/route.ts`                                   | Checks access and opens the live update stream (D127, P127).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `/api/cron/minute`, `/api/cron/daily` | `app/api/cron/minute/route.ts`, `app/api/cron/daily/route.ts` | Run scheduled jobs through `server/scheduled-job.ts` (P129).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

**Proposed (P126).** `packages/backend/src/functions.ts` defines public and
internal [server functions](./02-glossary.md#code-and-services) for queries,
mutations and actions. Zod checks their arguments. Each query reads a single
read-only `REPEATABLE READ` snapshot.
Each mutation runs in one `SERIALIZABLE` transaction. A board write runs
`READ COMMITTED` instead and locks its board's row first, so writes to one
board wait in line and each reads what the last one stored. On a serialization
conflict, a deadlock or a unique-key clash, the transaction can run again, up
to 8 attempts total.
Mutation handlers do database work. Email and other outside work runs after
the commit through `ctx.after` or in an action. An action can call queries
and mutations, each in its own transaction.

**Decided (D128).** The backend uses the `sql` tag in
`packages/backend/src/db/sql.ts` to send hand-written SQL and its parameters
through node-postgres.

**Proposed (P131).** `pnpm --filter @birdwatch/factory-backend test` runs
Vitest against PGlite, Postgres in memory. Each test that uses the database
gets its own copy of a migrated database (`packages/backend/src/test/setup.ts`). The tests run
without a server.

**Decided (D123).** The chat API creates chats, sends messages, stops chat
turns and serves events. Each chat turn runs as a Vercel Workflow run.
`withWorkflow` from `workflow/next` in `apps/factory/next.config.ts`
builds the workflows in `src/workflows/` and serves them at
`/.well-known/workflow/`. See [16](./16-harness-sandbox.md#the-flow-of-a-chat-turn).

Agents can call the board's HTTP API at `https://factory.birdwatch.com/api/v1/...` (P87).
The MCP server uses `https://factory.birdwatch.com/mcp` (Decided, D77).

### Hosting (Proposed, P85)

**Decided (D75, D126).** The Vercel project `factory-dev` serves the dev
environment at `https://dev.factory.birdwatch.com` from the `dev` branch.
Dev and production each have their own Postgres database named `factory`
on Neon in AWS `us-east-2` (Ohio).

- The `factory` and `factory-dev` projects build from `apps/factory`.
  Both use the Next.js framework preset (`apps/factory/vercel.json`)
  and Node 24 (`apps/factory/package.json`). The build output is `.next/`.
- DNS: a CNAME record `factory.birdwatch.com` → `cname.vercel-dns.com`, in
  the `birdwatch.com` zone on Route 53 (Amazon's DNS service).
- **Merging deploys (Decided, D80).** Vercel watches the GitHub repo. A push
  or merge to `main` deploys production. A push or merge to `dev` deploys
  the dev environment. Each project skips builds for other branches.
- **Proposed (P128).** The build command in `apps/factory/vercel.json`
  runs `pnpm --filter @birdwatch/factory-backend run migrate` before building
  the web app. The command uses the project's `DATABASE_URL`. It applies
  `packages/backend/migrations/NNNN_name.sql` files in name order and records
  them in `schema_migrations`. Each file runs in its own transaction under
  an advisory lock.
- **Proposed (P129).** Vercel Schedules runs `minute-jobs` every minute.
  `GET /api/cron/minute` removes the stored files of deleted files, retries
  file previews and runs the machines' backstop job. The `daily-cleanup` job calls
  `GET /api/cron/daily` at 04:00 UTC to delete idempotency keys older than 7
  days, per-email sign-in and reset limits untouched for a day, and audit log
  rows older than 365 days. Both
  routes return `401` unless the request sends the project's `CRON_SECRET`
  as a bearer token.
- **Proposed (P130).** `apps/factory/vercel.json` runs functions in `cle1`
  (Cleveland), near the Neon databases, because a request makes several
  database round trips. See the [Postgres, live updates and scheduled jobs
  sources](./references.md#postgres-live-updates-and-scheduled-jobs-read-2026-12-15)
  (read 2026-12-15).
- To deploy by hand, run `vercel deploy --prod` from the repo root. The project link is
  in `.vercel/` (git-ignored). `.vercelignore` keeps `.envs/`, `.env*`,
  `_references/`, `.agents/`, `.claude/`, `node_modules` and build output
  out of the upload.
- Each Vercel project sets `DATABASE_URL`, `BETTER_AUTH_SECRET`, `SITE_URL`,
  `SENDGRID_API_KEY`, `EMAIL_FROM`, `CRON_SECRET`, `UPSTASH_REDIS_REST_URL`,
  `UPSTASH_REDIS_REST_TOKEN` and `ANTHROPIC_API_KEY`.
- **Proposed (P144, P145).** File uploads also need `AWS_ROLE_ARN`, `FILES_BUCKET` and
  `FILES_REGION` in each project. None is secret: the server gets short-lived AWS
  credentials for the role through Vercel's OIDC federation. Without all three, uploads are
  off: the file functions answer `503 files_not_set_up` and the file jobs do nothing
  (`packages/backend/src/lib/s3.ts`).
- `.envs/.env.production` holds the production site's values, such as `CRON_SECRET`,
  and the accounts both sites share. `.envs/.env.dev` holds the dev site's values
  under the names its Vercel project uses, such as its `DATABASE_URL` and `CRON_SECRET`
  (D71, D162). For `pnpm dev` (`next dev` in
  `apps/factory`), use the dev database's `DATABASE_URL` and set
  `BETTER_AUTH_SECRET`, `SITE_URL`,
  `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Uploads stay off unless the
  three file settings are set too.

## Sign-in

**Decided (D68, D126).** Better Auth 1.7 runs inside the web app at
`/api/auth/*`. Its configuration is in `packages/backend/src/auth.ts` and its
tables are in Postgres. The session cookie belongs to the web app's domain.
See the [Better Auth route handler](../../apps/factory/src/app/api/auth/%5B...all%5D/route.ts).

**Proposed (P86).** People sign in with email and a password of at least 12
characters. Owners invite new people by email. Invitations and
password reset emails go through SendGrid (Decided, D76).
Every page under `/board` or `/chat` needs a signed-in person. The app sends
signed-out visitors to `/sign-in`.

Run the seed script once for a new database to add the first owner and the
board `main` (`packages/backend/scripts/seed.ts`). Set `SEED_PASSWORD`,
`DATABASE_URL`, `BETTER_AUTH_SECRET` and `SITE_URL` for that deployment.

```sh
pnpm --filter @birdwatch/factory-backend run seed --email you@example.com --name "Your Name"
```

**Proposed (P100).** Better Auth limits sign-in by client address using
Vercel's `x-real-ip` and `x-forwarded-for` headers. The backend also limits
sign-in attempts and password reset emails per email address.

Agents do not sign in. They call the board's HTTP API with a personal token or
a service key (P87; see the [board API](../board/api.md)).

## Board screens (today, D69)

The sidebar links Activity, Inbox, Tasks, the channels and Settings. Mod+K
opens search. The screens use T3 Code's look (Decided, D73). See the
[viewer doc](../plans/board/08-viewer.md) and the
[screen code guide](../webapp/screens.md#board-screens-built).

| Route                                 | Shows                                                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `/sign-in`                            | Email and password sign-in (P86), with "Forgot password?".                                                  |
| `/invite/<token>`                     | Accept an invitation: name and password, then signed in (D76).                                              |
| `/forgot-password`, `/reset-password` | Ask for a reset link by email; set a new password (D76).                                                    |
| `/board`                              | Goes to the last channel you opened, or `/board/main`.                                                      |
| `/board/<board>`                      | Activity: what happened on the board, newest first, folded into short stories by day.                       |
| `/board/<board>/tasks`                | Board tasks grouped by status or priority, with views, filters, sort and grouping in the URL, and New task. |
| `/board/<board>/inbox`                | Mentions and assigned tasks, with unread items and Mark read.                                               |
| `/board/<board>/c/<channel path>`     | Channel timeline of topic cards, newest at the bottom. **New thread** opens a popup (Decided, D86).         |
| `?thread=<n>` on a board page         | Opens a thread or board task in the right panel (P88).                                                      |

## Settings (today, D138)

**Decided (D138).** Settings is a page of its own, not a popup over the board. It serves the
whole app, so it lives at `/settings/<section>`. Its Machines section manages machines
([17](./17-harness-machines.md#managing-machines)).

**Proposed ([P104](./decisions.md#p104)).** A left column holds a Back link and the section
groups. Back goes to the page Settings was opened from: **Back to board** or **Back to chat**. The
shared top bar reads "Settings / <section>". See the
[viewer doc](../plans/board/08-viewer.md#settings) and the
[screen code guide](../webapp/screens.md#board-screens-built).

| Route                         | Shows                                                                                |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| `/settings`                   | Goes to `/settings/account`.                                                         |
| `/settings/<section>`         | One section: `account`, `tokens`, `machines`, `people`, `service-keys` or `connect`. |
| `/board/<board>/settings/...` | Goes to the same section under `/settings`, for old links.                           |

## Chat screens (today, D123)

**Decided (D123, D131).** A simple chat at `/chat` runs Claude Code for each chat on a
[host](./02-glossary.md#harnesses): a sandbox of its own, with the API key, or the person's own
machine. It uses the board's look. Machines are built (Proposed), but none has run a chat yet. See
[16](./16-harness-sandbox.md), [17](./17-harness-machines.md) and the
[screen code guide](../webapp/screens.md#chat-screens-built).

| Route               | Shows                                                                                                                                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/chat`             | Your chats, last used first, and a new chat: pick where it runs, the model and, on a machine, the auth method, then type a message to start one.                                                                      |
| `/chat/<sessionId>` | One chat: your messages, Claude Code's replies and tool calls, **Stop** while a chat turn runs, the composer's **Auto-continue** menu for the continue limit, and a line with the chat's host, model and auth method. |

## Screens (phase 1)

**Proposed.** These screens are for future coding sessions.

```text
┌───────────────┬──────────────────────────────────────────┬──────────────┐
│ Projects      │ Session header                           │ Diff panel   │
│  ▸ birdwatch  │  title · model · status                  │ (toggle)     │
│    ● Fix auth │                                          │              │
│    ○ Add test │──────────────────────────────────────────│  file tree   │
│  ▸ factory    │ Timeline                                 │  + diff per  │
│               │  you: add a test for the parser          │    chat turn │
│ + New session │  agent: I'll look at parser.ts…          │              │
│               │  ▸ Read src/parser.ts                    │              │
│               │  ▸ Ran `pnpm test` (exit 0)  [expand]    │              │
│               │  ⚠ Approval: run `git push`? [Allow][Deny]│             │
│               │──────────────────────────────────────────│              │
│               │ Composer: [message…] [model] Send        │              │
└───────────────┴──────────────────────────────────────────┴──────────────┘
```

| Screen              | Shows                                                    |
| ------------------- | -------------------------------------------------------- |
| Sidebar             | Projects → sessions with status dots and unread markers. |
| Session             | Header, timeline, composer, diff panel.                  |
| New session         | Project, coding agent, model.                            |
| Settings → Projects | Repo, default branch, setup script.                      |

## Timeline items

**Proposed.** The session timeline gives each kind of item its own display.

| Item                | Rendering                                                                                                                                                    | T3 Code reference                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| User message        | Chat bubble with the author's avatar and any attachments                                                                                                     | `chat/TimelineUserMessageRow.tsx`                                             |
| Assistant text      | Streamdown Markdown. Only the growing message re-renders.                                                                                                    | `chat/TimelineAssistantRows.tsx`, `ChatMarkdown.tsx`                          |
| Reasoning           | Collapsed by default                                                                                                                                         | `TimelineWorkGroupRows.tsx`                                                   |
| Tool call / command | Summary that expands to load command output. `anser` parses ANSI into React spans, without `innerHTML` (Decided, D58). Install it when this screen is built. | `TimelineWorkEntryRow.tsx`, `ShellCommandBlock.tsx`, `CommandOutputPanel.tsx` |
| File change         | File list; opens the diff panel                                                                                                                              | `DiffPanel.tsx`, `diffs/StyledDiffCodeView.tsx`                               |
| Approval / question | An approval card or a form to answer a question                                                                                                              | `TimelinePendingApprovalRow.tsx`, `ComposerPendingUserInputPanel.tsx`         |
| Plan / todo list    | A card showing the plan or to-do list                                                                                                                        | `ProposedPlanCard.tsx`                                                        |
| Subagent            | A collapsible timeline                                                                                                                                       | `ProviderSubagentBar.tsx`                                                     |

**Decided (D58).** The shadcn/ui Message Scroller (style `base-mira`) and
the coss ui toast are owned copies in `packages/ui/src/components/`.
Their sources and edits are in
[`NOTES.md`](../../packages/ui/src/components/NOTES.md).

**Proposed.** Use Legend List as the default for long session timelines.
Compare it with Message Scroller using about 2,000 tool rows, a streaming
tail and paged history before choosing. Message Scroller handles anchoring,
follow, prepend and jump-to-message. It renders every row. Legend List
needs T3's first-frame measurement patch, which is absent from 3.9.2
(checked 2026-12-06). Use one library for scrolling.

(T3 Code paths are under `_references/t3code/apps/web/src/components/`.)

## What we lift from T3 Code, and how much work it is

**Decided (D7).** Use the [sync script](./11-upstream-vendoring.md) for
T3 Code copies. Upstream paths and edits are in
[`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md). The plans below
are Proposed unless marked Decided.

| Piece                                                                                                 | Plan                                                                                                                                                                                                                                                                        | Work           |
| ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `components/ui` primitives (button, dialog, menu, popover, select, tooltip, …)                        | **Decided (D51, D87).** `ui-primitives` contains 35 files and `ui-helpers` contains 4. The board uses the T3 Code tokens and utilities in `apps/factory/src/styles/theme.css`. The owned coss ui toast (D58) and scroll fades use `packages/ui/src/styles/agent.css` (D60). | Small. In use. |
| Banner slot pattern (`ComposerBanner.tsx`, `ComposerBannerStack.tsx`)                                 | **Decided (D60):** vendored in `composer-helpers`                                                                                                                                                                                                                           | Small          |
| Diff viewer wrapper (`diffs/StyledDiffCodeView.tsx`, `DiffFileTree.tsx`)                              | **Proposed (P31).** Vendor `StyledDiffCodeView.tsx` once the worker provider, theme hook and pnpm patch are in place. Wrap `@pierre/trees` (D58) after `DiffFileTree.tsx`.                                                                                                  | Medium         |
| Timeline virtualization, scroll anchoring, follow-output                                              | **Adapt** the techniques around our row model; Legend List or Message Scroller by measurement (Proposed)                                                                                                                                                                    | Medium         |
| Approval, question, plan, subagent visuals                                                            | **Proposed.** Build these visuals around the web app's timeline items.                                                                                                                                                                                                      | Medium         |
| Markdown streaming with block caching                                                                 | **Decided (D58).** Streamdown renders Markdown through `markdown.tsx`.                                                                                                                                                                                                      | In use.        |
| `ChatView`, `ChatComposer`, `Sidebar`, `DiffPanel`, `MessagesTimeline.tsx`, `WorkLog.tsx` controllers | **Rebuild** on our items; tied to T3 Code environments, worktrees, relay                                                                                                                                                                                                    | —              |
| Branding: names, logos, wordmark, app copy, named themes                                              | **Never** (D73). The look and feel (palette, geometry, glass, fonts) is taken (D73)                                                                                                                                                                                         | —              |

**Decided (D60, D73).** The UI package also contains these T3 Code file sets.

| File set                 | Files | Prepared pieces                                                                      |
| ------------------------ | ----- | ------------------------------------------------------------------------------------ |
| `app-shell`              | 9     | Sidebar, page header, breadcrumb, page container, command palette and settings group |
| `timeline-helpers`       | 8     | Dividers, overlays and clocks                                                        |
| `composer-helpers`       | 10    | Banners, controls and focus                                                          |
| `generic-helpers`        | 7     | Error boundary, accessibility and layout helpers                                     |
| `client-runtime-helpers` | 2     | Clocks and delayed status, under `client-runtime/`                                   |

**Proposed (P31).** When building the viewer, add `@pierre/diffs` 1.7.2
with a pnpm patch for T3 Code's fixes. The fixes cover drag selection, font
remeasurement, expanded-diff row caching and patch paths with spaces. The
source comparison found them absent from 1.7.2 (read 2026-12-06).

Add the `diff-viewer` and `diff-helpers` file sets when building the viewer.
Add `StyledDiffCodeView` once the patch, worker provider and theme hook are
in place.

**Decided (D58).** The shadcn/ui and coss ui components are owned copies
outside the upstream sync.

## Performance rules to keep

**Proposed:** keep these rules from T3 Code's
`docs/internals/16_performance-regressions.md` and `10_web-ui.md`.

- Sidebar lists carry summaries, never transcripts.
- Tool output is loaded only when expanded.
- Diffs are loaded on demand, per chat turn.
- Only the streaming message re-renders while text grows.
- History is paged.
- Primitives own their look: pick a `variant`, do not restyle with
  `className`.

## Later clients

**Decided (D2):** mobile and desktop come after the web app.

**Proposed:**

| Client      | Plan                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Desktop** | Electron (or Tauri) shell around the same web app, like T3 Code's desktop. Adds system notifications. No local execution. |
| **Mobile**  | React Native (Expo), like T3 Code's mobile app. Separate UI. Push notifications when a session needs input.               |

To make that cheap later, no business rule lives only in a React component.
