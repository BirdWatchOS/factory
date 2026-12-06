# Web app code guide

What is ready for the web app, where it lives, and what we still have to write. Prepared on
2026-12-06 under D60. The design is in [09 · Web app and clients](../design/09-webapp.md); this
folder describes the code as it is today.

## Where things stand

| Part                                         | Today                                                                                                                                                                      |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/webapp`                                | Still the `create-next-app` scaffold (Next.js 16.5). The move to TanStack Start (D14) has not started and needs the user's go-ahead (D60). Uses no `packages/ui` code yet. |
| `packages/ui`                                | All prepared UI code: copies from T3 Code, owned copies of shadcn/ui and coss ui components, stand-ins, one stylesheet, and the UI libraries, pinned.                      |
| `packages/contracts`, `packages/client-core` | Planned. Not created.                                                                                                                                                      |

`pnpm typecheck` and `pnpm check` cover `packages/ui`. Nothing renders it yet, so no screen has
been seen in a browser.

## Pages

| Page                               | What it covers                                                                                        |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------- |
| [packages-ui.md](./packages-ui.md) | Every folder and file group in `packages/ui`: where it came from, who may edit it, how to change it.  |
| [libraries.md](./libraries.md)     | The npm libraries we pinned for the web app, their licenses, how to use them, and the traps we found. |
| [styling.md](./styling.md)         | What the host app's CSS must provide: Tailwind setup, theme variables, utilities, React Compiler.     |
| [screens.md](./screens.md)         | Each phase-1 screen and timeline row: which prepared pieces it uses, and what we still write.         |

## Three kinds of code in `packages/ui`

| Kind                                            | Where                            | How it changes                                                          | Rule                                                                                             |
| ----------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Vendored** from T3 Code (D7, D51, D60)        | `src/vendor/t3code/`             | Only through `pnpm upstream`. Pull upstream changes with a 3-way merge. | Do not hand-edit. Wrap instead. A needed edit is recorded in `vendor/t3code/NOTES.md`.           |
| **Owned copy** from shadcn/ui and coss ui (D58) | `src/components/`, `src/styles/` | Copied once. Ours from then on. No sync.                                | Edit freely. Record each edit in `src/components/NOTES.md`. Keep the header and `LICENSES.md`.   |
| **Ours**                                        | `src/lib/` (stand-ins), new code | Normal code.                                                            | Code we write after an idea from another project links it: `// After <repo>@<sha> <path>` (D59). |

## What we still write

The prepared code is building blocks. None of the product exists yet. In rough order:

1. The TanStack Start app shell, when the user asks for the migration (D14, P27, risk test R8).
2. The theme: our own palette with shadcn's variable names (P49, Proposed), plus the variables
   the T3 Code copies read. See [styling.md](./styling.md).
3. `packages/contracts` and `packages/client-core`: wire types, the SSE reader with one retry
   owner, the session projection. See [08](../design/08-api-and-streaming.md).
4. A `Markdown` component on Streamdown with the hardened config in
   [libraries.md](./libraries.md#streamdown-markdown).
5. The timeline rows on our items, using Trace, Code Block, Message, Bubble, Questionnaire and
   the T3 Code helpers. See [screens.md](./screens.md).
6. The timeline scroller. Legend List is the Proposed default; the phase-1 web spike measures it
   against shadcn's Message Scroller (09). Exactly one of them owns scrolling.
7. The diff panel: our Pierre worker provider, the `@pierre/diffs` patch (P31), and a thin
   `@pierre/trees` wrapper.
8. Sidebar, composer, new-session form and settings screens.
