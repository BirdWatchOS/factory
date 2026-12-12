# 09 · Web app and clients

## Decided

- The first client is a **web app**, likely a static page (D2).
- The web app is built with **TanStack Start** (user decision, 2026-12-05;
  [D14](./decisions.md#d14)).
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

**Today (D67, D69):** `apps/factory` is the web app, and the board is all it
shows so far. It runs TanStack Start 1.170 on Vite 8 with Nitro, React 19 with
the React Compiler, and Tailwind 4. It reads and writes board data in the
[Convex deployment](./02-glossary.md#code-and-services) with reactive queries
over a WebSocket, so screens update without polling. Those queries run
through TanStack Query (D72). From `packages/ui` it uses the T3 Code
primitives (button, dialog, input, menu, tooltip and others), the owned toast,
and our `Markdown` component. It looks like T3 Code (D73): the CSS is in
`apps/factory/src/styles/` ([styling](../webapp/styling.md)). The
[code guide](../webapp/README.md) describes that code.

**TanStack Start** is React 19 + Vite + TanStack Router, with optional server
rendering, server functions and server routes. It is stable: 1.0 shipped on
2026-10-13 (`@tanstack/react-start` 1.170 on npm on 2026-12-05). It needs
**Vite 8 or later** and **Node 22.12 or later**. Our repo already requires Node 24.

Using Start keeps us on T3 Code's own stack (`_references/t3code/apps/web`
uses Vite + React 19 + TanStack Router), so the UI we lift drops in with
little change. It also leaves room for server-rendered pages later (landing
page, public share links) without a second framework.

| Concern           | T3 Code uses                                                 | Factory                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Framework / build | React 19, Vite (vite-plus), React Compiler                   | **TanStack Start** on Vite 8 with Nitro, React 19, React Compiler (Decided: Start, D14; built this way today)                                                                         |
| Router            | TanStack Router (generated route tree)                       | TanStack Router file routes in `apps/factory/src/routes/`; `tsr generate` writes the route tree (today)                                                                               |
| Backend and data  | A long-lived local Node server with SQLite, over a WebSocket | Convex: database, functions, scheduled functions and HTTP actions (Decided, D66); the code is in `packages/backend` (Decided, D67)                                                    |
| Sign-in           | —                                                            | Better Auth through `@convex-dev/better-auth` (Decided, D68); email and password only (Proposed, P86)                                                                                 |
| State             | Effect atoms (`@effect/atom-react`) + Zustand                | TanStack Query (`@tanstack/react-query`) paired with Convex through `@convex-dev/react-query`, for optimistic UI (Decided, D72)                                                       |
| Styling           | Tailwind 4, `tailwind-merge`, `class-variance-authority`     | Same, with T3 Code's look: palette, geometry, glass and fonts (Decided, D73), in `apps/factory/src/styles/theme.css` and `chat.css`                                                   |
| Primitives        | `components/ui` on `@base-ui/react`                          | Vendored from T3 Code into `packages/ui` (Decided, D51); shadcn theme variable names (Proposed, P49), defined in `apps/factory/src/styles/theme.css`                                  |
| Composer          | Tiptap 3                                                     | Tiptap 3 in the board's composer, styled by `.composer-tiptap` in `apps/factory/src/styles/chat.css`                                                                                  |
| Markdown          | `@pierre/words` (patched WASM build) + KaTeX                 | Streamdown with a hardened config and `@streamdown/code` (Shiki) (Decided, D58), in `packages/ui/src/components/markdown.tsx`; links, mentions and `#12` thread links (Proposed, P95) |
| Code + diffs      | `@pierre/diffs`, `@pierre/trees`                             | `@pierre/diffs` viewer (Proposed, P31), `@pierre/trees` file tree (Decided, D58). Not installed yet (removed on 2026-12-12, unused)                                                   |
| Long timelines    | `@legendapp/list`                                            | Legend List, unless a measurement shows Message Scroller is better (Proposed). The board uses neither yet                                                                             |
| Icons             | `lucide-react`                                               | Same (today)                                                                                                                                                                          |

**Proposed (P49):** use shadcn's CSS variable names: `--background`,
`--foreground`, `--muted`, `--muted-foreground`, `--border`, `--ring`,
`--radius` and `--primary`. Today `apps/factory/src/styles/app.css` defines
In `apps/factory/src/styles/theme.css` they carry T3 Code's default palette
(D73), together with the variables and utilities the T3 Code copies read
([styling](../webapp/styling.md)). The `scroll-fade-t` and `scroll-fade-b`
utilities come from `packages/ui/src/styles/agent.css` (D60); its `shimmer`
section was removed with the unused agent components (D93).

**Decided (D58):** Streamdown renders all markdown, with Shiki through
`@streamdown/code`. **Open:** whether diffs and markdown later share Pierre's
highlighter; defer that choice.

**Hardening (Decided, D58; settings Proposed):** agent markdown is untrusted,
and Streamdown's defaults are open. In 2.8.1 its `harden` step
(`rehype-harden`) allows every image URL, link, protocol and `data:` image
(read at runtime on 2026-12-06). We replace that one step: images only from
origins we allow, no `data:` images, and Streamdown's `raw` and `sanitize`
steps kept. Links open without a confirm step, and links to other sites open in
a new tab with `rel="noopener noreferrer"` (Proposed, P95). Tailwind's `@source` must reach Streamdown's files through pnpm's
layout. The typechecked config is in
[docs/webapp/libraries.md](../webapp/libraries.md#streamdown-markdown).

Today `packages/ui/src/components/markdown.tsx` (ours, not a copy) applies
these settings, with the app's own origin as the only image origin. It also
shows mentions written `@[actor]` as chips and turns `#12` into a link that
opens thread 12, never inside code or links. `apps/factory/src/styles/app.css`
points Tailwind's `@source` at Streamdown's files. A test fixture that tries
to leak data through an image URL is still to write.

### How we use Start (Proposed)

Two proposals disagree here, and the user picks one. The first version follows
P89.

**Today (Proposed, P89):** the web app renders on the server and has four
server pieces.

| Piece                     | File                                    | What it does                                                                                                                                                   |
| ------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/auth/*` route       | `apps/factory/src/routes/api/auth/$.ts` | Passes Better Auth's requests on to the Convex deployment, through `handler` from `convexBetterAuthReactStart` (`src/lib/auth-server.ts`).                     |
| `/api/v1/*` route         | `apps/factory/src/routes/api/v1/$.ts`   | Forwards the board's HTTP API to the Convex HTTP actions (P87). It passes on only the `Authorization`, `Content-Type`, `X-Board-Profile` and `Accept` headers. |
| `/mcp` route              | `apps/factory/src/routes/mcp.ts`        | The board's MCP server for coding agents (D77, P93). Its tools call the board's HTTP API with the caller's own token (`src/lib/mcp.ts`).                       |
| `getAuth` server function | `apps/factory/src/routes/__root.tsx`    | Reads the session token on the server before the first render, so a signed-in page renders signed in.                                                          |

Why: this is the setup in the TanStack Start guide for
`@convex-dev/better-auth` (read 2026-12-07, see
[references](./references.md#first-version-convex-better-auth-and-hosting-read-2026-12-07)).
A route on the app's own domain passes sign-in to Convex, so the session
cookie belongs to the app, and `getToken` reads it on the server. The
forwarder lets agents call `https://factory.birdwatch.com/api/v1/...` instead
of the Convex URL. The MCP server is here because the user set its address,
`factory.birdwatch.com/mcp` (D77).

**Not followed by the first version (Proposed, P27):** run Start in SPA mode,
with no server functions and no server routes. That builds one shell
(`/_shell.html`) plus JS and CSS, served as plain static files, or through
Nitro with a function that only serves the shell. It is the "static page" of
D2. Following it would need another home for the sign-in route, the API
forwarder and the MCP server.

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
  to `main` deploys production: the build pushes the backend to the
  production Convex deployment (with `CONVEX_DEPLOY_KEY`, a sensitive
  variable of the Vercel project `factory`), then builds the web app. A push
  to `dev` deploys the dev environment the same way. Each project's
  ignore-build command skips every other branch, so pull requests get no
  preview deployment.
- By hand, `vercel deploy --prod` from the repo root still works. The project link is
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
password reset mails go out the same way, through SendGrid (Decided, D76). At
first an owner added people in Settings, with a first password. `seed:setup` (`packages/backend/convex/seed.ts`) adds the
first owner and the board `main`, once, after the first deploy. Every page
under `/board` needs a signed-in person; anyone else goes to `/sign-in`.

Agents do not sign in. They call the board's HTTP API with a personal token or
a service key (P87; see the [board API](../board/api.md)).

## Board screens (today, D69)

The sidebar links Activity, Inbox, Tasks, the channels and Settings, with a search field
(Mod+K). Rebuilt on 2026-12-07 in T3 Code's look (Decided, D73); what each screen shows is in the
[viewer doc](../plans/board/08-viewer.md), and where its code is in
[screens](../webapp/screens.md#board-screens-built).

| Route                                 | Shows                                                                                           |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `/sign-in`                            | Email and password sign-in (P86), with "Forgot password?".                                      |
| `/invite/<token>`                     | Accept an invitation: name and password, then signed in (D76).                                  |
| `/forgot-password`, `/reset-password` | Ask for a reset link by email; set a new password (D76).                                        |
| `/board`                              | Goes to the last channel you opened, or `/board/main`.                                          |
| `/board/<board>`                      | Activity: what happened on the board, newest first, folded into short stories by day.           |
| `/board/<board>/tasks`                | Board tasks grouped by state, with views, filters and sort in the URL, New task and Claim next. |
| `/board/<board>/inbox`                | Needs you, mentions and assigned tasks, with unread items and Mark read.                        |
| `/board/<board>/c/<channel path>`     | One channel as a Slack-like timeline, newest at the bottom, with the composer.                  |
| `/board/<board>/settings/<page>`      | Account, personal tokens, people and invitations, service keys, and how to connect an agent.    |
| `?thread=<n>` on a board page         | Opens a thread or board task in the right panel (P88).                                          |

## Screens (phase 1)

**Proposed:** the session screens, for running coding agents. None is built
yet.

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

**Proposed:** how each item in a session's timeline renders.

| Item                | Rendering                                                                                                                                                                | T3 Code reference                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| User message        | Message and Bubble with author avatar, plus Attachment                                                                                                                   | `chat/TimelineUserMessageRow.tsx`                                             |
| Assistant text      | Message with Streamdown markdown; only the growing message re-renders                                                                                                    | `chat/TimelineAssistantRows.tsx`, `ChatMarkdown.tsx`                          |
| Reasoning           | Trace, collapsed by default                                                                                                                                              | `TimelineWorkGroupRows.tsx`                                                   |
| Tool call / command | Trace summary; expand to fetch full output in Code Block, also used for code snippets. `anser` (not installed yet) parses ANSI into React spans, never `innerHTML` (D58) | `TimelineWorkEntryRow.tsx`, `ShellCommandBlock.tsx`, `CommandOutputPanel.tsx` |
| File change         | File list; opens the diff panel                                                                                                                                          | `DiffPanel.tsx`, `diffs/StyledDiffCodeView.tsx`                               |
| Approval / question | Approval card; Questionnaire for questions                                                                                                                               | `TimelinePendingApprovalRow.tsx`, `ComposerPendingUserInputPanel.tsx`         |
| Plan / todo list    | Item card                                                                                                                                                                | `ProposedPlanCard.tsx`                                                        |
| Subagent            | Trace with its own collapsible timeline                                                                                                                                  | `ProviderSubagentBar.tsx`                                                     |

**Decided (D58, amended by D93):** the `base-mira` shadcn agent components
named above were copied, but the ten files the app never used (Trace, Code
Block and its highlighter, Message, Bubble, Attachment, Marker, Item,
Questionnaire) were deleted on 2026-12-08 (D93). Only Message Scroller remains
an owned copy in `packages/ui/src/components/agent/`. coss ui's toast is an
owned copy in `packages/ui/src/components/toast.tsx`. Provenance and edits are
recorded in `packages/ui/src/components/NOTES.md`.

**Proposed:** Legend List stays the default for long timelines. A measurement
against Message Scroller with about 2,000 tool rows, a streaming tail and paged
history picks one. Message Scroller handles anchoring, follow, prepend and
jump-to-message but renders every row. Legend List needs T3's first-frame
measurement patch, which is not in 3.9.2 (checked 2026-12-06). Exactly one
library owns scrolling; never stack them.

(T3 Code paths are under `_references/t3code/apps/web/src/components/`.)

## What we lift from T3 Code, and how much work it is

These file sets and adaptations follow the decided sync-script rule (D7).
The plans are Proposed unless marked. What the first copy took and left out:
[`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md).

| Piece                                                                                                 | Plan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Work             |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `components/ui` primitives (button, dialog, menu, popover, select, tooltip, …)                        | **Decided (D51):** vendored 46 of the 55 non-test files as `ui-primitives`, 6 helpers as `ui-helpers` (35 and 4 since 2026-12-12, when the unused ones were removed). Left out: toast, sidebar, calendar, QR code (app state, Effect, `@t3tools`) and the branded standalone page. coss toast is now an owned copy (D58). Our theme tokens (P49) and the custom utilities the T3 primitives expect are in `apps/factory/src/styles/theme.css` today; `scroll-fade-t`/`-b` and coss toast animations come from `agent.css` (D60). | Small; copy done |
| Banner slot pattern (`ComposerBanner.tsx`, `ComposerBannerStack.tsx`)                                 | **Decided (D60):** vendored in `composer-helpers`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Small            |
| Diff viewer wrapper (`diffs/StyledDiffCodeView.tsx`, `DiffFileTree.tsx`)                              | `DiffFileStatus.tsx` was vendored (D51) and removed on 2026-12-12, unused. **Proposed (P31):** vendor `StyledDiffCodeView.tsx` after our Pierre worker provider, theme hook and pnpm patch carrying T3 runtime fixes; `@pierre/trees` (D58) with our thin wrapper after `DiffFileTree.tsx`                                                                                                                                                                                                                                       | Medium           |
| Timeline virtualization, scroll anchoring, follow-output                                              | **Adapt** the techniques around our row model; Legend List or Message Scroller by measurement (Proposed)                                                                                                                                                                                                                                                                                                                                                                                                                         | Medium           |
| Approval, question, plan, subagent visuals                                                            | **Rebuild** on our items; the owned agent copies for these were deleted (D93)                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Medium           |
| Markdown streaming with block caching                                                                 | **Decided (D58):** replaced by Streamdown (`markdown.tsx`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Medium–large     |
| `ChatView`, `ChatComposer`, `Sidebar`, `DiffPanel`, `MessagesTimeline.tsx`, `WorkLog.tsx` controllers | **Rebuild** on our items; tied to T3 Code environments, worktrees, relay                                                                                                                                                                                                                                                                                                                                                                                                                                                         | —                |
| Branding: names, logos, wordmark, app copy, named themes                                              | **Never** (D73). The look and feel (palette, geometry, glass, fonts) is taken (D73)                                                                                                                                                                                                                                                                                                                                                                                                                                              | —                |

**Today (D60):** these additional T3 file sets are prepared (`diff-helpers` and
`shared-helpers` were removed on 2026-12-12, unused):

| File set                 | Files | Prepared pieces                                    |
| ------------------------ | ----- | -------------------------------------------------- |
| `timeline-helpers`       | 7     | Dividers, overlays and clocks                      |
| `composer-helpers`       | 10    | Banners, controls and focus                        |
| `generic-helpers`        | 7     | Error boundary, accessibility and layout helpers   |
| `client-runtime-helpers` | 2     | Clocks and delayed status, under `client-runtime/` |

**Proposed (P31):** `@pierre/diffs` is not installed today (removed on
2026-12-12, unused); add 1.7.2 when the viewer is built.
Before the viewer ships, carry T3's fixes for drag selection, font remeasure,
expanded-diff row caching and patch paths with spaces as a pnpm patch. The
file comparison on 2026-12-06 found these fixes absent from 1.7.2.
`StyledDiffCodeView` waits for that patch, our worker provider and theme hook.

Left out: the markdown streaming files (Streamdown replaces them, D58),
`MessagesTimeline.tsx` and `WorkLog.tsx` (rebuild on our items), and
`useLegendListRef` (the scroller is not chosen yet).

T3 Code copying goes through the [sync script](./11-upstream-vendoring.md)
(D7). The shadcn/coss owned copies are copy-once code (D58), outside that sync.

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
