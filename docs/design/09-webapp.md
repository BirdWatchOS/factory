# 09 · Web app and clients

## Decided

- The first client is a **web app** (D2).
- The web app uses **TanStack Start** ([D14](./decisions.md#d14)).
- The web app is `apps/factory` (`@birdwatch/factory-app`). Its backend and
  its database are Convex, and the Convex code lives in `packages/backend`
  (D66, D67).
- People sign in with Better Auth, through the `@convex-dev/better-auth`
  component (D68).
- The first version is the board, at `https://factory.birdwatch.com/board`,
  built with the copied T3 Code UI and our owned UI copies (D69).
- Board data goes through TanStack Query paired with Convex, so changes show
  on screen at once (D72).
- The web app uses T3 Code's style and design, never its branding (D73).
- The chat is as good as Slack's, in an app of enterprise quality, with
  full-text search (D74).
- A dev environment at `https://dev.factory.birdwatch.com` runs beside
  production (D75).
- Owners invite people by email, sent through SendGrid (D76).
- Mobile and desktop come later (D2).

## Stack

**Decided (D67, D69).** `apps/factory` is the web app. It runs the board
on TanStack Start 1.170, Vite 8 with Nitro, React 19 with the React Compiler,
and Tailwind 4.

**Decided (D72).** The app reads and writes board data through TanStack
Query and the [Convex deployment](./02-glossary.md#code-and-services).
Reactive queries update screens over a WebSocket without polling.

**Decided (D58, D69, D73).** From `packages/ui` the app uses the T3 Code
primitives (button, dialog, input, menu, tooltip and others), the owned toast,
and Factory's `Markdown` component. The CSS for T3 Code's look is in
`apps/factory/src/styles/`. See the [styling guide](../webapp/styling.md). The
[code guide](../webapp/README.md) describes that code.

**TanStack Start** uses React, Vite and TanStack Router. It supports server
rendering, server functions and server routes. Factory uses Node 24. See the
[TanStack Start sources](./references.md#web-app-tanstack-start-read-2026-12-05)
(read 2026-12-05).

Factory shares Vite, React 19 and TanStack Router with T3 Code's web app
(`_references/t3code/apps/web`). This keeps the copied UI close to upstream.

| Concern           | T3 Code uses                                                 | Factory                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Framework / build | React 19, Vite (vite-plus), React Compiler                   | **TanStack Start** on Vite 8 with Nitro, React 19 and React Compiler (Decided, D14)                                                                                                   |
| Router            | TanStack Router (generated route tree)                       | TanStack Router file routes in `apps/factory/src/routes/`; `tsr generate` writes the route tree (today)                                                                               |
| Backend and data  | A long-lived local Node server with SQLite, over a WebSocket | Convex: database, functions, scheduled functions and HTTP actions (Decided, D66); the code is in `packages/backend` (Decided, D67)                                                    |
| Sign-in           | —                                                            | Better Auth through `@convex-dev/better-auth` (Decided, D68); email and password only (Proposed, P86)                                                                                 |
| State             | Effect atoms (`@effect/atom-react`) + Zustand                | TanStack Query (`@tanstack/react-query`) paired with Convex through `@convex-dev/react-query`, for optimistic UI (Decided, D72)                                                       |
| Styling           | Tailwind 4, `tailwind-merge`, `class-variance-authority`     | Same, with T3 Code's look: palette, geometry, glass and fonts (Decided, D73), in `apps/factory/src/styles/theme.css` and `chat.css`                                                   |
| Primitives        | `components/ui` on `@base-ui/react`                          | Vendored from T3 Code into `packages/ui` (Decided, D51); shadcn theme variable names (Proposed, P49), defined in `apps/factory/src/styles/theme.css`                                  |
| Composer          | Tiptap 3                                                     | Tiptap 3 in the board's composer, styled by `.composer-tiptap` in `apps/factory/src/styles/chat.css`                                                                                  |
| Markdown          | `@pierre/words` (patched WASM build) + KaTeX                 | Streamdown with a hardened config and `@streamdown/code` (Shiki) (Decided, D58), in `packages/ui/src/components/markdown.tsx`; links, mentions and `#12` thread links (Proposed, P95) |
| Code + diffs      | `@pierre/diffs`, `@pierre/trees`                             | `@pierre/diffs` viewer (Proposed, P31) and `@pierre/trees` file tree (Decided, D58). Install both when the diff viewer is built.                                                      |
| Long timelines    | `@legendapp/list`                                            | Legend List by default for session timelines, with a comparison against Message Scroller before choosing (Proposed).                                                                  |
| Icons             | `lucide-react`                                               | Same (today)                                                                                                                                                                          |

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

**Decided (D58).** Factory hardens agent Markdown. Streamdown 2.8.1's default
`harden` step (`rehype-harden`) allows every image URL, link, protocol and `data:` image
(read at runtime on 2026-12-06).

**Proposed (P95).** Factory's config allows images only from the app's own origin,
blocks `data:` images and keeps Streamdown's `raw` and `sanitize` steps.
See the [Markdown config](../webapp/libraries.md#streamdown-markdown).
Links open without a confirmation step. Links to other sites open in a new tab
with `rel="noopener noreferrer"`. Factory's `packages/ui/src/components/markdown.tsx`
also shows `@[actor]` mentions as chips and turns
`#12` into a link to thread 12 outside of code and links.
A test that tries to leak data through an image URL is still to write.

Tailwind's `@source` must reach Streamdown's files through pnpm's layout.
The paths are in `apps/factory/src/styles/app.css`.

### How we use Start (Proposed)

**Proposed (P89).** The web app renders on the server and has four
server pieces.

| Piece                     | File                                    | What it does                                                                                                                                                   |
| ------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/auth/*` route       | `apps/factory/src/routes/api/auth/$.ts` | Passes Better Auth's requests on to the Convex deployment, through `handler` from `convexBetterAuthReactStart` (`src/lib/auth-server.ts`).                     |
| `/api/v1/*` route         | `apps/factory/src/routes/api/v1/$.ts`   | Forwards the board's HTTP API to the Convex HTTP actions (P87). It passes on only the `Authorization`, `Content-Type`, `X-Board-Profile` and `Accept` headers. |
| `/mcp` route              | `apps/factory/src/routes/mcp.ts`        | The board's MCP server for coding agents (D77, P93). Its tools call the board's HTTP API with the caller's own token (`src/lib/mcp.ts`).                       |
| `getAuth` server function | `apps/factory/src/routes/__root.tsx`    | Reads the session token on the server before the first render, so a signed-in page renders signed in.                                                          |

**Decided (D123).** The chat adds one more server route: `/api/chat/*`
(`apps/factory/src/routes/api/chat/$.ts`). It creates chats, sends messages, stops turns and
serves events. Each turn runs as a Vercel Workflow run, which the `workflow()` plugin in
`apps/factory/vite.config.ts` builds. See [16](./16-harness-sandbox.md#the-flow-of-a-turn).

A route on the app's own domain passes sign-in to Convex, so the session
cookie belongs to the app, and `getToken` reads it on the server. See the
[`@convex-dev/better-auth` guide for TanStack Start](./references.md#first-version-convex-better-auth-and-hosting-read-2026-12-07)
(read 2026-12-07).

Agents can call the forwarder at `https://factory.birdwatch.com/api/v1/...`.
The MCP server uses `https://factory.birdwatch.com/mcp` (Decided, D77).

### Hosting (Proposed, P85)

**Decided (D75):** a dev environment runs beside production:
`https://dev.factory.birdwatch.com`, served by the Vercel project
`factory-dev` from the git branch `dev`, with its own Convex dev deployment
and its own data.

- Vercel project `factory`, root directory `apps/factory`, framework
  `tanstack-start` (in `apps/factory/vercel.json`), Node 24 (`engines` in
  `apps/factory/package.json`). Nitro writes Vercel's build output when the
  app builds on Vercel.
- DNS: a CNAME record `factory.birdwatch.com` → `cname.vercel-dns.com`, in
  the `birdwatch.com` zone on Route 53 (Amazon's DNS service).
- **Merging deploys (Decided, D80).** Vercel watches the GitHub repo. A push
  or merge to `main` deploys production. The build pushes the backend to the
  production Convex deployment (with `CONVEX_DEPLOY_KEY`, a sensitive
  variable of the Vercel project `factory`), then builds the web app. A push
  or merge to `dev` deploys the dev environment the same way. Each project's
  ignore-build command skips every other branch, so pull requests get no
  preview deployment.
- To deploy by hand, run `vercel deploy --prod` from the repo root. The project link is
  in `.vercel/` (git-ignored). `.vercelignore` keeps `.envs/`, `.env*`,
  `_references/`, `.agents/`, `.claude/`, `node_modules` and build output
  out of the upload.
- The Vercel project sets `VITE_CONVEX_URL` (the deployment's
  `.convex.cloud` URL) and `VITE_CONVEX_SITE_URL` (its `.convex.site` URL,
  where HTTP actions run). Any `VITE_*` variable is bundled into the client:
  never put a secret there. `BETTER_AUTH_SECRET` and `SITE_URL` are
  environment variables of the Convex deployment, as the Better Auth guide
  sets them.

## Sign-in

**Decided (D68):** Better Auth signs people in, through the
`@convex-dev/better-auth` component. Its tables live in Convex.

**Proposed (P86):** email and password only, with passwords of at least 12
characters. Public sign-up is off. An owner invites people by email, and
password reset mails go out the same way, through SendGrid (Decided, D76).
`seed:setup` (`packages/backend/convex/seed.ts`) adds the
first owner and the board `main`, once, after the first deploy. Every page
under `/board` or `/chat` needs a signed-in person; anyone else goes to `/sign-in`.

Agents do not sign in. They call the board's HTTP API with a personal token or
a service key (P87; see the [board API](../board/api.md)).

## Board screens (today, D69)

The sidebar links Activity, Inbox, Tasks, the channels and Settings. Mod+K
opens search. The screens use T3 Code's look (Decided, D73). See the
[viewer doc](../plans/board/08-viewer.md) and the
[screen code guide](../webapp/screens.md#board-screens-built).

| Route                                 | Shows                                                                                               |
| ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `/sign-in`                            | Email and password sign-in (P86), with "Forgot password?".                                          |
| `/invite/<token>`                     | Accept an invitation: name and password, then signed in (D76).                                      |
| `/forgot-password`, `/reset-password` | Ask for a reset link by email; set a new password (D76).                                            |
| `/board`                              | Goes to the last channel you opened, or `/board/main`.                                              |
| `/board/<board>`                      | Activity: what happened on the board, newest first, folded into short stories by day.               |
| `/board/<board>/tasks`                | Board tasks grouped by state, with views, filters and sort in the URL, New task and Claim next.     |
| `/board/<board>/inbox`                | Needs you, mentions and assigned tasks, with unread items and Mark read.                            |
| `/board/<board>/c/<channel path>`     | Channel timeline of topic cards, newest at the bottom. **New thread** opens a popup (Decided, D86). |
| `/board/<board>/settings/<page>`      | Account, personal tokens, people and invitations, service keys, and how to connect an agent.        |
| `?thread=<n>` on a board page         | Opens a thread or board task in the right panel (P88).                                              |

## Chat screens (today, D123)

**Decided (D123).** A simple chat at `/chat` runs Claude Code in a sandbox of its own for each
chat. It uses the board's look. See [16](./16-harness-sandbox.md) and the
[screen code guide](../webapp/screens.md#chat-screens-built).

| Route               | Shows                                                                                          |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| `/chat`             | Your chats, last used first, and a new chat: type a message to start one.                      |
| `/chat/<sessionId>` | One chat: your messages, Claude Code's replies and tool calls, and **Stop** while a turn runs. |

## Screens (phase 1)

**Proposed.** These screens are for future coding sessions.

```text
┌───────────────┬──────────────────────────────────────────┬──────────────┐
│ Projects      │ Session header                           │ Diff panel   │
│  ▸ birdwatch  │  title · model · status                  │ (toggle)     │
│    ● Fix auth │                                          │              │
│    ○ Add test │──────────────────────────────────────────│  file tree   │
│  ▸ factory    │ Timeline                                 │  + per-turn  │
│               │  you: add a test for the parser          │    diff      │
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
| Approval, question, plan, subagent visuals                                                            | **Proposed.** Build these visuals around Factory's timeline items.                                                                                                                                                                                                          | Medium         |
| Markdown streaming with block caching                                                                 | **Decided (D58).** Streamdown renders Markdown through `markdown.tsx`.                                                                                                                                                                                                      | In use.        |
| `ChatView`, `ChatComposer`, `Sidebar`, `DiffPanel`, `MessagesTimeline.tsx`, `WorkLog.tsx` controllers | **Rebuild** on our items; tied to T3 Code environments, worktrees, relay                                                                                                                                                                                                    | —              |
| Branding: names, logos, wordmark, app copy, named themes                                              | **Never** (D73). The look and feel (palette, geometry, glass, fonts) is taken (D73)                                                                                                                                                                                         | —              |

**Decided (D60, D73).** The UI package also contains these T3 Code file sets.

| File set                 | Files | Prepared pieces                                                                      |
| ------------------------ | ----- | ------------------------------------------------------------------------------------ |
| `app-shell`              | 9     | Sidebar, page header, breadcrumb, page container, command palette and settings group |
| `timeline-helpers`       | 7     | Dividers, overlays and clocks                                                        |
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
- Diffs are loaded on demand, per turn.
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
