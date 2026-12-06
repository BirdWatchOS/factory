# 09 · Web app and clients

## Decided

- Phase 1 client is a **web app**, likely a static page.
- The web app is built with **TanStack Start** (user decision, 2026-12-05;
  [D14](./decisions.md)).
- Mobile and desktop come later.
- The web app sends every command and read, including the live stream, to
  our API (`apps/server`). It never connects to a sandbox, Redis or Postgres.
  File bytes go straight to private Blob through short-lived URLs the API
  issues, and sign-in pages are browser navigation ([D21](./decisions.md)).
- A session can be opened from anywhere; closing the tab does not stop work.

![Clients, the Vercel control plane, sandboxes, storage and external services, with the main calls between them](images/containers.png)
_Figure: the web app is one client of `apps/server`. It never talks to a
sandbox, Redis or Postgres; file bytes go to private Blob through short-lived
URLs the API issues (D21); the [control plane](./01-architecture.md#the-pieces)
manages the sandbox (Decided, D34)._

## Stack

**Today (D51, D60, exceptions to D8):** `apps/webapp` is still the Next.js
scaffold. The prepared UI code in `packages/ui` is not used by an app yet.
The TanStack Start migration (D14) needs a separate ask. The
[UI inventory](../webapp/README.md) describes the prepared code.

**TanStack Start** is React 19 + Vite + TanStack Router, with optional server
rendering, server functions and server routes. It is stable: 1.0 shipped on
2026-10-13 (`@tanstack/react-start` 1.170 on npm on 2026-12-05). It needs
**Vite 8 or later** and **Node 22.12 or later**. Our repo already requires Node 24.

Using Start keeps us on T3 Code's own stack (`_references/t3code/apps/web`
uses Vite + React 19 + TanStack Router), so the UI we lift drops in with
little change. It also leaves room for server-rendered pages later (landing
page, public share links) without a second framework.

| Concern           | T3 Code uses                                             | Hatchery                                                                                                  |
| ----------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Framework / build | React 19, Vite (vite-plus), React Compiler               | **TanStack Start** on Vite 8, React 19, React Compiler (Decided: Start, D14; Proposed: build details)     |
| Router            | TanStack Router (generated route tree)                   | TanStack Router, file routes (comes with Start; Proposed)                                                 |
| State             | Effect atoms (`@effect/atom-react`) + Zustand            | TanStack Query for session state + a small store for the live stream (Proposed); no Effect (Decided, D56) |
| Styling           | Tailwind 4, `tailwind-merge`, `class-variance-authority` | Same (Proposed)                                                                                           |
| Primitives        | `components/ui` on `@base-ui/react`                      | Vendored from T3 Code into `packages/ui` (Decided, D51); shadcn theme variable names (Proposed, P49)      |
| Composer          | Tiptap 3                                                 | Plain textarea in phase 1; Tiptap later (Proposed)                                                        |
| Markdown          | `@pierre/words` (patched WASM build) + KaTeX             | Streamdown with a hardened config and `@streamdown/code` (Shiki) (Decided, D58)                           |
| Code + diffs      | `@pierre/diffs`, `@pierre/trees`                         | `@pierre/diffs` viewer (Proposed, P31), `@pierre/trees` file tree (Decided, D58)                          |
| Long timelines    | `@legendapp/list`                                        | Legend List, unless the phase-1 web spike measures Message Scroller as better (Proposed)                  |
| Icons             | `lucide-react`                                           | Same (Proposed)                                                                                           |

**Proposed (P49):** use shadcn's CSS variable names: `--background`,
`--foreground`, `--muted`, `--muted-foreground`, `--border`, `--ring`,
`--radius` and `--primary`. The `shimmer` and `scroll-fade` utilities are
already prepared in `packages/ui/src/styles/agent.css` (D60).

**Decided (D58):** Streamdown renders all markdown. Phase 1 uses Shiki through
`@streamdown/code`. **Open:** whether diffs and markdown later share Pierre's
highlighter; defer that choice.

**Hardening (Decided, D58; settings Proposed):** harness markdown is
untrusted, and Streamdown's defaults are open. In 2.8.1 its `harden` step
(`rehype-harden`) allows every image URL, link, protocol and `data:` image
(read at runtime on 2026-12-06). We replace that one step: images only from our
API and Blob origins, no `data:` images, and Streamdown's `raw` and `sanitize`
steps kept. Link safety (a confirm before leaving the app) is on by default and
stays on. A test fixture tries to leak data through an image URL. Tailwind's
`@source` must reach Streamdown's files through pnpm's layout. The typechecked
config is in [docs/webapp/libraries.md](../webapp/libraries.md#streamdown-markdown).

### How we use Start (Proposed)

**Run Start in SPA mode, with no server functions and no server routes (P27).**
`apps/server` stays the only backend.

```ts
// apps/webapp/vite.config.ts (sketch)
export default defineConfig({
  plugins: [
    tanstackStart({ spa: { enabled: true } }),
    viteReact({ babel: { plugins: ["babel-plugin-react-compiler"] } }),
    tailwindcss(),
  ],
});
```

Why:

1. **It is the "static page" you asked for.** SPA mode builds one shell
   (`/_shell.html`) plus JS and CSS that any CDN can serve.
2. **One API for every client.** Mobile and desktop need a plain HTTP + SSE
   contract ([08](./08-api-and-streaming.md)). Start's server functions are a
   private RPC under `/_serverFn/*`, not a public API.
3. **UI releases never touch the backend.** The runner endpoints, harness input
   and the workflows keep their own deploys, timeouts and security rules.
4. Start's Vercel deploy path goes through Nitro, which is still a release
   candidate (`nitro` 3.0 RC on 2026-12-05). A static SPA does not need it.

The other layout is also officially supported: move the API into Start server
routes and run Vercel Workflow through `workflow/vite`. Workflow has supported
TanStack Start since 2026-06-16. Proposed (P27): phase 1 does not use it (no
server functions or server routes). We keep it as a fallback if one deployment
ever matters more than a separate API.

**Data flow on a session page (Proposed):**

1. The route loader fetches the session state from the API, including
   `lastSeq`.
2. The page subscribes from `lastSeq` through client-core's fetch-based SSE
   reader (`subscribe(): AsyncIterable<StreamFrame>`, see
   [15](./15-realtime-transport.md#keep-the-door-open)).
   **Proposed:** `eventsource-parser` is a candidate under our own fetch
   reader in the planned `packages/client-core`. It is not installed; our
   loop remains the single retry owner.
3. Each event updates a small store, or `queryClient.setQueryData`. A gap in
   `seq` triggers a refetch.
4. Commands (send message, answer approval, interrupt) are `useMutation`
   calls with one `clientId` per command, reused on retry under the
   [receipt rules](./08-api-and-streaming.md#commands) (Proposed, P28).

**Auth:** **Better Auth** (Decided, D19). Proposed: it lives in `apps/server`.
The SPA uses `createAuthClient` from `better-auth/react`, and a root
`beforeLoad` checks the sign-in session and redirects to sign-in. Root-route
code also runs when the shell is prerendered at build time. The auth check skips the shell
(`router.isShell()`) and never reads a sign-in session there (P27).

Proposed: the web app and the API share one parent domain (`app.` and `api.`
with cross-subdomain cookies), or `/api`
is rewritten onto the web app's origin. That way Safari does not block the
cookie.

### Risk test R8 (before building)

1. Deploy SPA mode to Vercel **as plain static files** (P27): static assets
   first, `/api` before the catch-all, then `/* → /_shell.html` in
   `vercel.json`, or set the shell output to `index.html`. TanStack documents
   static-shell hosting with that rewrite order (Netlify example, read
   2026-12-05; see [references](./references.md)). Vercel does not document
   this path. Its documented path goes through Nitro.
2. If that fails, deploy with Nitro as the docs describe. A small function
   then serves only the shell; still no server functions or server routes
   (P27).
3. Confirm the auth cookie works across `app.` and `api.`, or with the
   `/api` rewrite.
4. Lift one T3 Code component (the diff panel) into the Start app to check
   the stack fit. Watch which Vite version T3's `vite-plus` pins.

Notes for later:

- Any `VITE_*` variable is bundled into the client. Never put a secret there.
- In a Turborepo, Vercel may not detect the framework. If so, set
  `"framework": "tanstack-start"` in `vercel.json`.
- Start 1.0 renamed `.inputValidator()` to `.validator()`. Some examples
  (including Better Auth's) still use the old name.

## Screens (phase 1)

**Proposed:** these screens present the decided access, credential and turn
rules ([access](./10-security.md#user-sign-in-and-access), D27;
[credential switches](./13-provider-credentials.md#choosing-a-credential-for-a-session), D29;
[turn milestones](./07-data-model.md#turns-and-the-timeline), D25; D30, D32).

```text
┌───────────────┬──────────────────────────────────────────┬──────────────┐
│ Projects      │ Session header                           │ Diff panel   │
│  ▸ birdwatch  │  title · harness · model · "Runs on:     │ (toggle)     │
│    ● Fix auth │  Work Anthropic" · status · members      │              │
│    ○ Add test │──────────────────────────────────────────│  file tree   │
│  ▸ hatchery   │ Timeline                                 │  + per-turn  │
│               │  you: add a test for the parser          │    diff      │
│ + New session │  agent: I'll look at parser.ts…          │              │
│               │  ▸ Read src/parser.ts                    │              │
│               │  ▸ Ran `pnpm test` (exit 0)  [expand]    │              │
│               │  ⚠ Approval: run `git push`? [Allow][Deny]│             │
│               │  ✓ Turn completed · saved                │              │
│               │──────────────────────────────────────────│              │
│               │ Composer: [message…] [model] [mode] Send │              │
└───────────────┴──────────────────────────────────────────┴──────────────┘
```

| Screen               | Shows                                                                                                                                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Sidebar              | Projects → sessions with live status dots (new, starting, ready, running, waiting for you, stopped, failed, archived), unread markers.                                                                                                                                         |
| Session              | Header, timeline, composer, diff panel, members. "Runs on" shows the provider credential, with switches governed by the [D29 rules](./13-provider-credentials.md#choosing-a-credential-for-a-session).                                                                         |
| New session          | Project, harness (default Pi, D40), model, permission mode (offered modes only, each labelled with who enforces it: "<harness>'s own mode" for `native`, for example "Claude Code's own mode", or "Hatchery's harness policy" for `harness-policy`; D48), provider credential. |
| Settings → Providers | The user's provider credentials, several per harness; status (`active` / `invalid` / `revoked`) and `invalid_reason`; add, sign in again or enter a new key, remove. See [provider credentials](./13-provider-credentials.md).                                                 |
| Settings → Projects  | Repo, default branch, setup script, idle timeout (`idleTtl`).                                                                                                                                                                                                                  |

## Timeline items

**Proposed:** rendered from the item union in `packages/contracts` (see
[API and streaming](./08-api-and-streaming.md#contracts-package)).

| Item                | Rendering                                                                                                                                                                                                                                                                                                              | T3 Code reference                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| User message        | Message and Bubble with author avatar (sessions are shared), plus Attachment                                                                                                                                                                                                                                           | `chat/TimelineUserMessageRow.tsx`                                             |
| Assistant text      | Message with Streamdown markdown; only the growing message re-renders                                                                                                                                                                                                                                                  | `chat/TimelineAssistantRows.tsx`, `ChatMarkdown.tsx`                          |
| Reasoning           | Trace, collapsed by default                                                                                                                                                                                                                                                                                            | `TimelineWorkGroupRows.tsx`                                                   |
| Tool call / command | Trace summary; expand to fetch full output in Code Block, also used for code snippets. `anser` parses ANSI into React spans, never `innerHTML` (D58)                                                                                                                                                                   | `TimelineWorkEntryRow.tsx`, `ShellCommandBlock.tsx`, `CommandOutputPanel.tsx` |
| File change         | File list; opens the diff panel                                                                                                                                                                                                                                                                                        | `DiffPanel.tsx`, `diffs/StyledDiffCodeView.tsx`                               |
| Approval / question | Approval card with the harness's own options; Questionnaire for Pi extension dialogs and Claude Code / Codex questions; shows who answered                                                                                                                                                                             | `TimelinePendingApprovalRow.tsx`, `ComposerPendingUserInputPanel.tsx`         |
| Plan / todo list    | Item card                                                                                                                                                                                                                                                                                                              | `ProposedPlanCard.tsx`                                                        |
| Subagent            | Trace with its own collapsible timeline                                                                                                                                                                                                                                                                                | `ProviderSubagentBar.tsx`                                                     |
| Turn status         | Marker: "Running…", "Completed", "Interrupted", "Failed", "Cancelled", "Lost — Retry", then "Saved", following the [turn milestones](./07-data-model.md#turns-and-the-timeline) (Decided, D25), [interrupt route](./08-api-and-streaming.md#commands) (D33) and [retry rules](./06-orchestration.md#lost-turns) (D22). | —                                                                             |
| Activation status   | Marker: "Starting sandbox… / Restoring session…" and readiness or failure under the [harness lifetime rules](./05-harness-adapters.md#the-runner) (Decided, D24).                                                                                                                                                      | —                                                                             |

**Decided (D58):** the `base-mira` shadcn agent components named above and
Message Scroller are owned copies in `packages/ui/src/components/agent/`.
coss ui's toast is an owned copy in `packages/ui/src/components/toast.tsx`.
Provenance and edits are recorded in `packages/ui/src/components/NOTES.md`.

**Proposed:** Legend List stays the default for long timelines. The phase-1
web spike measures it against Message Scroller with about 2,000 tool rows, a
streaming tail and paged history, and picks one. Message Scroller handles
anchoring, follow, prepend and jump-to-message but renders every row. Legend
List needs T3's first-frame measurement patch, which is not in 3.9.2
(checked 2026-12-06). Exactly one library owns scrolling; never stack them.

(T3 Code paths are under `_references/t3code/apps/web/src/components/`.)

## What we lift from T3 Code, and how much work it is

These file sets and adaptations follow the decided sync-script rule (D7).
The plans are Proposed unless marked. What the first copy took and left out:
[`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md).

| Piece                                                                                                 | Plan                                                                                                                                                                                                                                                                                                                                                                                                                                 | Work             |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| `components/ui` primitives (button, dialog, menu, popover, select, tooltip, …)                        | **Vendored** (D51): 46 of the 55 non-test files as `ui-primitives`, 6 helpers as `ui-helpers`. Left out: toast, sidebar, calendar, QR code (app state, Effect, `@t3tools`) and the branded standalone page. coss toast is now an owned copy (D58). Still to do: wire our theme tokens (P49) and implement the custom utilities the T3 primitives expect. Only `shimmer`, `scroll-fade` and coss toast animations are prepared (D60). | Small; copy done |
| Banner slot pattern (`ComposerBanner.tsx`, `ComposerBannerStack.tsx`)                                 | **Vendored (D60)** in `composer-helpers`                                                                                                                                                                                                                                                                                                                                                                                             | Small            |
| Diff viewer wrapper (`diffs/StyledDiffCodeView.tsx`, `DiffFileTree.tsx`)                              | `DiffFileStatus.tsx` vendored (D51). **Proposed (P31):** vendor `StyledDiffCodeView.tsx` after our Pierre worker provider, theme hook and pnpm patch carrying T3 runtime fixes; `@pierre/trees` (D58) with our thin wrapper after `DiffFileTree.tsx`. Feed both our diff API                                                                                                                                                         | Medium           |
| Timeline virtualization, scroll anchoring, follow-output                                              | **Adapt** the techniques around our row model; Legend List or Message Scroller by measurement (Proposed)                                                                                                                                                                                                                                                                                                                             | Medium           |
| Approval, question, plan, subagent visuals                                                            | **Rebuild** on our items with the owned agent components (D58); wire to our commands                                                                                                                                                                                                                                                                                                                                                 | Medium           |
| Markdown streaming with block caching                                                                 | **Replaced by Streamdown** (D58)                                                                                                                                                                                                                                                                                                                                                                                                     | Medium–large     |
| `ChatView`, `ChatComposer`, `Sidebar`, `DiffPanel`, `MessagesTimeline.tsx`, `WorkLog.tsx` controllers | **Rebuild** on our items; tied to T3 Code environments, worktrees, relay                                                                                                                                                                                                                                                                                                                                                             | —                |
| `client-runtime` connection and state                                                                 | **Rebuild**, keeping its rules (one retry owner, apply-then-advance)                                                                                                                                                                                                                                                                                                                                                                 | —                |
| Branding, logos, wordmark, look-and-feel identity                                                     | **Never**                                                                                                                                                                                                                                                                                                                                                                                                                            | —                |

**Today (D60):** these additional T3 file sets are prepared:

| File set                 | Files | Prepared pieces                                                              |
| ------------------------ | ----- | ---------------------------------------------------------------------------- |
| `timeline-helpers`       | 8     | Status, dividers, overlays and clocks                                        |
| `composer-helpers`       | 10    | Banners, controls, focus and typing guards                                   |
| `diff-helpers`           | 8     | Panel shell, stats, reveal, scroll restore and tree helpers                  |
| `generic-helpers`        | 14    | Error boundary, accessibility, layout and cache helpers                      |
| `client-runtime-helpers` | 5     | Clocks, diff order, draft answers and scroll anchor, under `client-runtime/` |
| `shared-helpers`         | 3     | Chat anchor, plan text and text direction, under `shared/`                   |
| `runner-helpers`         | 1     | Diff stats in `packages/runner/src/vendor/t3code/checkpointing/Diffs.ts`     |

**Proposed (P31):** `@pierre/diffs` is pinned at 1.7.2, unpatched today.
Before the viewer ships, carry T3's fixes for drag selection, font remeasure,
expanded-diff row caching and patch paths with spaces as a pnpm patch. The
file comparison on 2026-12-06 found these fixes absent from 1.7.2.
`StyledDiffCodeView` waits for that patch, our worker provider and theme hook.

Left out: the markdown streaming files (Streamdown replaces them, D58),
`MessagesTimeline.tsx` and `WorkLog.tsx` (rebuild on our items), and
`useLegendListRef` (scrolling remains Open).

T3 Code copying goes through the [sync script](./11-upstream-vendoring.md)
(D7). The shadcn/coss owned copies are copy-once code (D58), outside that sync.

## Performance rules to keep

**Proposed:** keep these rules from T3 Code's
`docs/internals/16_performance-regressions.md` and `10_web-ui.md`. They
matter more for us: every session read goes through serverless Functions
(only file bytes skip them, through Blob URLs, D21).

- Sidebar lists carry summaries, never transcripts.
- Tool output is loaded only when expanded.
- Diffs are loaded on demand, per turn.
- Only the streaming message re-renders while text grows.
- History is paged; a far-behind client fetches session state instead of replaying.
- Primitives own their look: pick a `variant`, do not restyle with
  `className`.

## Later clients

**Proposed:** both follow the web app's API boundary (D21).

| Client      | Plan                                                                                                                                                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Desktop** | Electron (or Tauri) shell around the same web app, like T3 Code's desktop. Adds system notifications. No local execution in our design.                                                                              |
| **Mobile**  | React Native (Expo), like T3 Code's mobile app. Separate UI; shares `packages/contracts` and `packages/client-core` (projection reducer, cursor and reconnect rules). Push notifications when a session needs input. |

To make that cheap later, keep from day one:

- All wire types in `packages/contracts`.
- All non-visual client logic (apply events to session state, cursors, retry) in
  `packages/client-core`, with no DOM imports.
- No business rule that lives only in a React component.
