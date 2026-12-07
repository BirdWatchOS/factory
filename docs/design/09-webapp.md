# 09 · Web app and clients

## Decided

- The first client is a **web app**, likely a static page (D2).
- The web app is built with **TanStack Start** (user decision, 2026-12-05;
  [D14](./decisions.md)).
- Mobile and desktop come later (D2).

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

| Concern           | T3 Code uses                                             | Factory                                                                                               |
| ----------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Framework / build | React 19, Vite (vite-plus), React Compiler               | **TanStack Start** on Vite 8, React 19, React Compiler (Decided: Start, D14; Proposed: build details) |
| Router            | TanStack Router (generated route tree)                   | TanStack Router, file routes (comes with Start; Proposed)                                             |
| State             | Effect atoms (`@effect/atom-react`) + Zustand            | TanStack Query for session state + a small store for live updates (Proposed)                          |
| Styling           | Tailwind 4, `tailwind-merge`, `class-variance-authority` | Same (Proposed)                                                                                       |
| Primitives        | `components/ui` on `@base-ui/react`                      | Vendored from T3 Code into `packages/ui` (Decided, D51); shadcn theme variable names (Proposed, P49)  |
| Composer          | Tiptap 3                                                 | Plain textarea first; Tiptap later (Proposed)                                                         |
| Markdown          | `@pierre/words` (patched WASM build) + KaTeX             | Streamdown with a hardened config and `@streamdown/code` (Shiki) (Decided, D58)                       |
| Code + diffs      | `@pierre/diffs`, `@pierre/trees`                         | `@pierre/diffs` viewer (Proposed, P31), `@pierre/trees` file tree (Decided, D58)                      |
| Long timelines    | `@legendapp/list`                                        | Legend List, unless a measurement shows Message Scroller is better (Proposed)                         |
| Icons             | `lucide-react`                                           | Same (Proposed)                                                                                       |

**Proposed (P49):** use shadcn's CSS variable names: `--background`,
`--foreground`, `--muted`, `--muted-foreground`, `--border`, `--ring`,
`--radius` and `--primary`. The `shimmer` and `scroll-fade` utilities are
already prepared in `packages/ui/src/styles/agent.css` (D60).

**Decided (D58):** Streamdown renders all markdown, with Shiki through
`@streamdown/code`. **Open:** whether diffs and markdown later share Pierre's
highlighter; defer that choice.

**Hardening (Decided, D58; settings Proposed):** agent markdown is untrusted,
and Streamdown's defaults are open. In 2.8.1 its `harden` step
(`rehype-harden`) allows every image URL, link, protocol and `data:` image
(read at runtime on 2026-12-06). We replace that one step: images only from
origins we allow, no `data:` images, and Streamdown's `raw` and `sanitize`
steps kept. Link safety (a confirm before leaving the app) is on by default and
stays on. A test fixture tries to leak data through an image URL. Tailwind's
`@source` must reach Streamdown's files through pnpm's layout. The typechecked
config is in [docs/webapp/libraries.md](../webapp/libraries.md#streamdown-markdown).

### How we use Start (Proposed)

**Run Start in SPA mode, with no server functions and no server routes (P27).**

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
2. Start's Vercel deploy path goes through Nitro, which is still a release
   candidate (`nitro` 3.0 RC on 2026-12-05). A static SPA does not need it.

### Static hosting check (before building)

1. Deploy SPA mode to Vercel **as plain static files** (P27): static assets
   first, then `/* → /_shell.html` in `vercel.json`, or set the shell output
   to `index.html`. TanStack documents
   static-shell hosting with that rewrite order (Netlify example, read
   2026-12-05; see [references](./references.md)). Vercel does not document
   this path. Its documented path goes through Nitro.
2. If that fails, deploy with Nitro as the docs describe. A small function
   then serves only the shell; still no server functions or server routes
   (P27).
3. Lift one T3 Code component (the diff panel) into the Start app to check
   the stack fit. Watch which Vite version T3's `vite-plus` pins.

Notes for later:

- Any `VITE_*` variable is bundled into the client. Never put a secret there.
- In a Turborepo, Vercel may not detect the framework. If so, set
  `"framework": "tanstack-start"` in `vercel.json`.

## Screens (phase 1)

**Proposed:** the first web app's screens.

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

| Item                | Rendering                                                                                                                                            | T3 Code reference                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| User message        | Message and Bubble with author avatar, plus Attachment                                                                                               | `chat/TimelineUserMessageRow.tsx`                                             |
| Assistant text      | Message with Streamdown markdown; only the growing message re-renders                                                                                | `chat/TimelineAssistantRows.tsx`, `ChatMarkdown.tsx`                          |
| Reasoning           | Trace, collapsed by default                                                                                                                          | `TimelineWorkGroupRows.tsx`                                                   |
| Tool call / command | Trace summary; expand to fetch full output in Code Block, also used for code snippets. `anser` parses ANSI into React spans, never `innerHTML` (D58) | `TimelineWorkEntryRow.tsx`, `ShellCommandBlock.tsx`, `CommandOutputPanel.tsx` |
| File change         | File list; opens the diff panel                                                                                                                      | `DiffPanel.tsx`, `diffs/StyledDiffCodeView.tsx`                               |
| Approval / question | Approval card; Questionnaire for questions                                                                                                           | `TimelinePendingApprovalRow.tsx`, `ComposerPendingUserInputPanel.tsx`         |
| Plan / todo list    | Item card                                                                                                                                            | `ProposedPlanCard.tsx`                                                        |
| Subagent            | Trace with its own collapsible timeline                                                                                                              | `ProviderSubagentBar.tsx`                                                     |

**Decided (D58):** the `base-mira` shadcn agent components named above and
Message Scroller are owned copies in `packages/ui/src/components/agent/`.
coss ui's toast is an owned copy in `packages/ui/src/components/toast.tsx`.
Provenance and edits are recorded in `packages/ui/src/components/NOTES.md`.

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

| Piece                                                                                                 | Plan                                                                                                                                                                                                                                                                                                                                                                                                                                         | Work             |
| ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `components/ui` primitives (button, dialog, menu, popover, select, tooltip, …)                        | **Decided (D51):** vendored 46 of the 55 non-test files as `ui-primitives`, 6 helpers as `ui-helpers`. Left out: toast, sidebar, calendar, QR code (app state, Effect, `@t3tools`) and the branded standalone page. coss toast is now an owned copy (D58). Still to do: wire our theme tokens (P49) and implement the custom utilities the T3 primitives expect. Only `shimmer`, `scroll-fade` and coss toast animations are prepared (D60). | Small; copy done |
| Banner slot pattern (`ComposerBanner.tsx`, `ComposerBannerStack.tsx`)                                 | **Decided (D60):** vendored in `composer-helpers`                                                                                                                                                                                                                                                                                                                                                                                            | Small            |
| Diff viewer wrapper (`diffs/StyledDiffCodeView.tsx`, `DiffFileTree.tsx`)                              | `DiffFileStatus.tsx` vendored (D51). **Proposed (P31):** vendor `StyledDiffCodeView.tsx` after our Pierre worker provider, theme hook and pnpm patch carrying T3 runtime fixes; `@pierre/trees` (D58) with our thin wrapper after `DiffFileTree.tsx`                                                                                                                                                                                         | Medium           |
| Timeline virtualization, scroll anchoring, follow-output                                              | **Adapt** the techniques around our row model; Legend List or Message Scroller by measurement (Proposed)                                                                                                                                                                                                                                                                                                                                     | Medium           |
| Approval, question, plan, subagent visuals                                                            | **Rebuild** on our items with the owned agent components (D58)                                                                                                                                                                                                                                                                                                                                                                               | Medium           |
| Markdown streaming with block caching                                                                 | **Decided (D58):** replaced by Streamdown                                                                                                                                                                                                                                                                                                                                                                                                    | Medium–large     |
| `ChatView`, `ChatComposer`, `Sidebar`, `DiffPanel`, `MessagesTimeline.tsx`, `WorkLog.tsx` controllers | **Rebuild** on our items; tied to T3 Code environments, worktrees, relay                                                                                                                                                                                                                                                                                                                                                                     | —                |
| Branding, logos, wordmark, look-and-feel identity                                                     | **Never**                                                                                                                                                                                                                                                                                                                                                                                                                                    | —                |

**Today (D60):** these additional T3 file sets are prepared:

| File set                 | Files | Prepared pieces                                                              |
| ------------------------ | ----- | ---------------------------------------------------------------------------- |
| `timeline-helpers`       | 8     | Status, dividers, overlays and clocks                                        |
| `composer-helpers`       | 10    | Banners, controls, focus and typing guards                                   |
| `diff-helpers`           | 8     | Panel shell, stats, reveal, scroll restore and tree helpers                  |
| `generic-helpers`        | 14    | Error boundary, accessibility, layout and cache helpers                      |
| `client-runtime-helpers` | 5     | Clocks, diff order, draft answers and scroll anchor, under `client-runtime/` |
| `shared-helpers`         | 3     | Chat anchor, plan text and text direction, under `shared/`                   |

**Proposed (P31):** `@pierre/diffs` is pinned at 1.7.2, unpatched today.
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
