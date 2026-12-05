# 09 · Web app and clients

## Decided

- Phase 1 client is a **web app**, likely a static page.
- The web app is built with **TanStack Start** (user decision, 2026-12-05;
  [D14](./decisions.md)).
- Mobile and desktop come later.
- The web app only talks to our API. It never talks to a sandbox.
- A session can be opened from anywhere; closing the tab does not stop work.

![Clients, the Vercel control plane, sandboxes, storage and external services, with the main calls between them](images/containers.png)
*Figure: the web app is one client of `apps/server`. It never talks to a
sandbox.*

## Stack

**TanStack Start** is React 19 + Vite + TanStack Router, with optional server
rendering, server functions and server routes. It is stable: 1.0 shipped on
2026-10-13 (`@tanstack/react-start` 1.170 on npm on 2026-12-05). It needs
**Vite 8 or later** and **Node 22.12 or later**. Our repo already requires Node 24.

Using Start keeps us on T3 Code's own stack (`_references/t3code/apps/web`
uses Vite + React 19 + TanStack Router), so the UI we lift drops in with
little change. It also leaves room for server-rendered pages later (landing
page, public share links) without a second framework.

| Concern | T3 Code uses | Hatchery |
| --- | --- | --- |
| Framework / build | React 19, Vite (vite-plus), React Compiler | **TanStack Start** on Vite 8, React 19, React Compiler (Decided: Start) |
| Router | TanStack Router (generated route tree) | TanStack Router, file routes (comes with Start) |
| State | Effect atoms (`@effect/atom-react`) + Zustand | TanStack Query for snapshots + a small store for the live stream (Proposed. Open: Effect atoms) |
| Styling | Tailwind 4, `tailwind-merge`, `class-variance-authority` | Same (Proposed) |
| Primitives | `components/ui` on `@base-ui/react` | Vendored from T3 Code, rebranded (Proposed) |
| Composer | Tiptap 3 | Plain textarea in phase 1; Tiptap later (Proposed) |
| Markdown | `@pierre/words` (patched WASM build) + KaTeX | A standard pipeline first (remark/rehype or `streamdown`-style streaming markdown); revisit Pierre later (Proposed) |
| Code + diffs | `@pierre/diffs`, `@pierre/trees` | `@pierre/diffs` (public package) for the diff view (Proposed) |
| Long timelines | `@legendapp/list` | Same (Proposed) |
| Icons | `lucide-react` | Same (Proposed) |

### How we use Start (Proposed)

**Run Start in SPA mode, with no server functions and no server routes.**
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
3. **UI releases never touch the backend.** The runner endpoints, the inbox
   and the workflows keep their own deploys, timeouts and security rules.
4. Start's Vercel deploy path goes through Nitro, which is still a release
   candidate (`nitro` 3.0 RC on 2026-12-05). A static SPA does not need it.

The other layout is also officially supported: move the API into Start server
routes and run Vercel Workflow through `workflow/vite`. Workflow has supported
TanStack Start since 2026-06-16. We keep this as a fallback if one deployment
ever matters more than a separate API.

**Data flow on a session page (Proposed):**

1. The route loader fetches the session snapshot from the API, including
   `lastSeq`.
2. The page subscribes from `lastSeq` through client-core's fetch-based SSE
   reader (`subscribe(): AsyncIterable<StreamFrame>`, see
   [15](./15-realtime-transport.md#keep-the-door-open)).
3. Each event updates a small store, or `queryClient.setQueryData`. A gap in
   `seq` triggers a refetch.
4. Commands (send message, answer approval, interrupt) are `useMutation`
   calls with idempotency keys.

**Auth:** **Better Auth** (Decided, D19). Proposed: it lives in `apps/server`. The SPA uses
`createAuthClient` from `better-auth/react`, and a root `beforeLoad` checks
the session and redirects to sign-in. The web app and the API share one
parent domain (`app.` and `api.` with cross-subdomain cookies), or `/api`
is rewritten onto the web app's origin. That way Safari does not block the
cookie.

### Spike S8 (before building)

1. Deploy SPA mode to Vercel **as plain static files**: rewrite every path to
   `/_shell.html` in `vercel.json`, or set the shell output to `index.html`.
   Neither Vercel nor TanStack documents this path yet. The documented path
   goes through Nitro.
2. If that fails, deploy with Nitro as the docs describe. A small function
   then serves the shell.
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
│               │  ✓ Turn finished · saved                 │              │
│               │──────────────────────────────────────────│              │
│               │ Composer: [message…] [model] [mode] Send │              │
└───────────────┴──────────────────────────────────────────┴──────────────┘
```

| Screen | Shows |
| --- | --- |
| Sidebar | Projects → sessions with live status dots (running, waiting for you, sleeping, failed), unread markers. |
| Session | Header, timeline, composer, diff panel, members. |
| New session | Project, harness, model, permission mode, provider account. |
| Settings → Providers | The user's accounts, several per harness; status (`active` / `needs_login`); add, re-login, remove. See [provider accounts](./13-provider-accounts.md). |
| Settings → Projects | Repo, default branch, setup script, idle time. |

## Timeline items

Rendered from the item union in `packages/contracts` (see
[API and streaming](./08-api-and-streaming.md#contracts-package)).

| Item | Rendering | T3 Code reference |
| --- | --- | --- |
| User message | Bubble with author avatar (sessions are shared) and attachments | `chat/TimelineUserMessageRow.tsx` |
| Assistant text | Streaming markdown; only the growing message re-renders | `chat/TimelineAssistantRows.tsx`, `ChatMarkdown.tsx` |
| Reasoning | Collapsed by default | `TimelineWorkGroupRows.tsx` |
| Tool call / command | One-line summary; expand to fetch full output on demand | `TimelineWorkEntryRow.tsx`, `ShellCommandBlock.tsx`, `CommandOutputPanel.tsx` |
| File change | File list; opens the diff panel | `DiffPanel.tsx`, `diffs/StyledDiffCodeView.tsx` |
| Approval / question | Inline card with the harness's own options; shows who answered | `TimelinePendingApprovalRow.tsx`, `ComposerPendingUserInputPanel.tsx` |
| Plan / todo list | Card | `ProposedPlanCard.tsx` |
| Subagent | Row with its own collapsible timeline | `ProviderSubagentBar.tsx` |
| Turn status | "Running…", "Finished", then "Saved" (settlement); "Interrupted" after a member interrupts; "Lost — Retry" when the sandbox died mid-turn | — |
| Activation status | "Starting sandbox… / Restoring session…" | — |

(T3 Code paths are under `_references/t3code/apps/web/src/components/`.)

## What we lift from T3 Code, and how much work it is

| Piece | Plan | Work |
| --- | --- | --- |
| `components/ui` primitives (button, dialog, menu, popover, select, tooltip, toast, …; 65 files) | **Vendor** as a slice; rebrand theme tokens | Small |
| Banner slot pattern (`ComposerBanner.tsx`, `ComposerBannerStack.tsx`) | **Vendor / copy the pattern** | Small |
| Diff viewer wrapper (`diffs/StyledDiffCodeView.tsx`, `DiffFileTree.tsx`) | **Vendor**; feed it our diff API | Medium |
| Timeline virtualization, scroll anchoring, follow-output | **Adapt** the techniques around our row model | Medium |
| Approval, question, plan, subagent visuals | **Adapt**; wire to our commands | Medium |
| Markdown streaming with block caching | **Adapt later**; Pierre Words is a patched local tarball | Medium–large |
| `ChatView`, `ChatComposer`, `Sidebar`, `DiffPanel` controllers | **Rebuild**; tied to T3 Code environments, worktrees, relay | — |
| `client-runtime` connection and state | **Rebuild**, keeping its rules (one retry owner, apply-then-advance) | — |
| Branding, logos, wordmark, look-and-feel identity | **Never** | — |

All copying goes through the [vendoring script](./11-upstream-vendoring.md).

## Performance rules to keep

From T3 Code's `docs/internals/16_performance-regressions.md` and
`10_web-ui.md`. They matter more for us: every byte goes through serverless
Functions.

- Sidebar lists carry summaries, never transcripts.
- Tool output is loaded only when expanded.
- Diffs are loaded on demand, per turn.
- Only the streaming message re-renders while text grows.
- History is paged; a far-behind client takes a snapshot instead of replaying.
- Primitives own their look: pick a `variant`, do not restyle with
  `className`.

## Later clients

| Client | Plan |
| --- | --- |
| **Desktop** | Electron (or Tauri) shell around the same web app, like T3 Code's desktop. Adds native notifications. No local execution in our design. |
| **Mobile** | React Native (Expo), like T3 Code's mobile app. Separate UI; shares `packages/contracts` and `packages/client-core` (projection reducer, cursor and reconnect rules). Push notifications when a session needs input. |

To make that cheap later, keep from day one:

- All wire types in `packages/contracts`.
- All non-visual client logic (apply events to a snapshot, cursors, retry) in
  `packages/client-core`, with no DOM imports.
- No business rule that lives only in a React component.
