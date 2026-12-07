# Web app code guide

What is ready for the web app, where it lives, how `apps/factory` uses it, and what we still
have to write. Prepared on 2026-12-06 under D60; the board, the first version, was built on it on
2026-12-07 (D69). The design is in [09 · Web app and clients](../design/09-webapp.md); this
folder describes the code as it is today.

## Where things stand

| Part           | Today                                                                                                                                                                                                                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/factory` | The TanStack Start web app (D14, D67), where new screens go. It uses the T3 Code primitives (button, badge, dialog, empty, input, kbd, label, menu, skeleton, textarea, toggle group, tooltip), `useNowSecond`, the owned toast, `cn` and `markdown.tsx`. Its theme and host CSS are in `apps/factory/src/styles/app.css`. |
| `packages/ui`  | All shared UI code: copies from T3 Code, owned copies of shadcn/ui and coss ui components, our `Markdown` component (`src/components/markdown.tsx`), stand-ins, one stylesheet, and the UI libraries, pinned.                                                                                                              |

`pnpm typecheck` and `pnpm check` cover `packages/ui` and `apps/factory`. The board's screens
render these pieces at `https://factory.birdwatch.com/board` (checked live on 2026-12-07). The
agent components (Trace, Code Block, Message and the rest), the diff helpers and most timeline
and composer helpers are not used by a screen yet.

## Pages

| Page                               | What it covers                                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [packages-ui.md](./packages-ui.md) | Every folder and file group in `packages/ui`: where it came from, who may edit it, how to change it.  |
| [libraries.md](./libraries.md)     | The npm libraries we pinned for the web app, their licenses, how to use them, and the traps we found. |
| [styling.md](./styling.md)         | What the host app's CSS must provide: Tailwind setup, theme variables, utilities, React Compiler.     |
| [screens.md](./screens.md)         | Each screen and timeline row: which prepared pieces it uses, and what we still write.                 |

## Three kinds of code in `packages/ui`

| Kind                                            | Where                                                           | How it changes                                                          | Rule                                                                                             |
| ----------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Vendored** from T3 Code (D7, D51, D60)        | `src/vendor/t3code/`                                            | Only through `pnpm upstream`. Pull upstream changes with a 3-way merge. | Do not hand-edit. Wrap instead. A needed edit is recorded in `vendor/t3code/NOTES.md`.           |
| **Owned copy** from shadcn/ui and coss ui (D58) | `src/components/`, `src/styles/`                                | Copied once. Ours from then on. No sync.                                | Edit freely. Record each edit in `src/components/NOTES.md`. Keep the header and `LICENSES.md`.   |
| **Ours**                                        | `src/lib/` (stand-ins), `src/components/markdown.tsx`, new code | Normal code.                                                            | Code we write after an idea from another project links it: `// After <repo>@<sha> <path>` (D59). |

## What is written, and what we still write

Written for the board (2026-12-07):

- The TanStack Start app shell in `apps/factory` (Decided, D14, D67). It renders on the server
  (Proposed, P89), not as the static SPA of P27.
- The theme: our own palette with shadcn's variable names (P49, Proposed), plus the variables
  the T3 Code copies read, in `apps/factory/src/styles/app.css`. See [styling.md](./styling.md).
- `packages/ui/src/components/markdown.tsx`: Streamdown with the hardened config (Decided, D58).
  See [libraries.md](./libraries.md#streamdown-markdown).

Still to write for the session screens, in rough order:

1. The timeline rows on our items, using Trace, Code Block, Message, Bubble, Questionnaire and
   the T3 Code helpers. See [screens.md](./screens.md).
2. The timeline scroller. Legend List is the Proposed default; a measurement against shadcn's
   Message Scroller picks one (09). Exactly one of them owns scrolling. See
   [libraries.md](./libraries.md#legend-list-or-message-scroller).
3. The diff panel: our Pierre worker provider, the `@pierre/diffs` patch (P31), and a thin
   `@pierre/trees` wrapper.
4. The session sidebar, composer, new-session form and settings screens.
