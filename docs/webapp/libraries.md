# Web libraries

The npm libraries pinned in `packages/ui/package.json` on 2026-12-06. Versions are exact pins, except
`@base-ui/react`, which keeps its existing `^1.9.0` range (1.9.0 installed);
licenses were read from each installed `package.json`. The choices are D58; where a setting
below is our recommendation, it is labeled Proposed.

| Library                   | Version        | License    | For                                                                                   |
| ------------------------- | -------------- | ---------- | ------------------------------------------------------------------------------------- |
| `streamdown`              | 2.8.1          | Apache-2.0 | All markdown: board messages today; later assistant text, plans, question text (D58). |
| `@streamdown/code`        | 2.0.1          | Apache-2.0 | Code highlighting inside Streamdown, on Shiki.                                        |
| `rehype-harden`           | 1.1.9          | MIT        | The URL rules in our hardened Streamdown config. Streamdown uses the same version.    |
| `shiki`                   | 4.6.0          | MIT        | Highlighting in the owned `code-block` and inside `@pierre/diffs`.                    |
| `@pierre/diffs`           | 1.7.2          | Apache-2.0 | The diff viewer (P31).                                                                |
| `@pierre/trees`           | 1.1.1          | Apache-2.0 | The diff panel's file tree (D58, P31).                                                |
| `anser`                   | 2.3.6          | MIT        | ANSI escape codes in command output (D58).                                            |
| `@shadcn/react`           | 0.3.1          | MIT        | Headless Message Scroller and Questionnaire under the owned copies.                   |
| `unified`, `remark-parse` | 11.0.5, 11.0.0 | MIT        | Needed by the vendored `shared/proposedPlanText.ts`.                                  |
| `@base-ui/react`          | ^1.9.0         | MIT        | Under every T3 Code primitive and the owned copies (already there).                   |

One Shiki (4.6.0) is installed. `@streamdown/code`, `@pierre/diffs` and the owned highlighter
share it.

## In the web app

`apps/factory/package.json` pins these for the look and the shared components (versions and
licenses read from the installed `package.json` files on 2026-12-07):

| Library                        | Version      | License | For                                                                      |
| ------------------------------ | ------------ | ------- | ------------------------------------------------------------------------ |
| `@fontsource-variable/inter`   | 5.3.1        | OFL-1.1 | Inter Variable, self-hosted (P105).                                      |
| `@fontsource/noto-color-emoji` | 5.3.4        | OFL-1.1 | Color emoji where the system has none (P105).                            |
| `frimousse`                    | 0.4.0        | MIT     | The emoji picker (P94).                                                  |
| `emojibase-data`               | 18.0.0       | MIT     | The picker's emoji list, served from our own origin (P94).               |
| `vite-plugin-static-copy`      | 4.1.1        | MIT     | Copies the two `emojibase-data` files into the build (dev dependency).   |
| `match-sorter`                 | 8.3.2        | MIT     | Ranks matches in the pickers (people, tasks, channels, labels).          |
| `date-fns`, `@date-fns/tz`     | 4.4.0, 1.5.0 | MIT     | Times in the reader's time zone, through `apps/factory/src/lib/time.ts`. |

The two fonts are under the SIL Open Font License, and they ship inside the build, so they
belong in `THIRD_PARTY_NOTICES.md`.

## Emoji picker (frimousse)

`apps/factory/src/components/emoji-picker.tsx` wraps frimousse's `EmojiPicker` parts in our
popover: search, the emoji grid (8 columns), the hovered emoji's name and the skin tone choice.
It hands back the emoji character.

- frimousse fetches `<emojibaseUrl>/en/data.json` and `messages.json`. Its default
  `emojibaseUrl` is a public CDN; ours is `/emojibase`, so no CDN is called at run time.
- `apps/factory/vite.config.ts` copies
  `node_modules/emojibase-data/en/{data,messages}.json` to `emojibase/en/` in the build with
  `vite-plugin-static-copy`. After `pnpm build` they are in
  `apps/factory/.output/public/emojibase/en/`.
- frimousse 0.4.0 lists `emojibase-data` ^16 as its own dependency; we serve 18.0.0, which has
  the same file shape (emoji with `label`, `emoji`, `group`, `tags`, `version` and `skins`, and
  a `messages.json` with `groups` and `skinTones`, the fields frimousse reads). Re-check when
  either package changes.
- Emoji buttons need the `font-emoji` utility (`--font-emoji` in `theme.css`), so the color
  emoji font draws them.

## Streamdown (markdown)

Streamdown renders streaming markdown: it closes unfinished syntax while text is still
arriving, splits the text into blocks and re-renders only the growing one.

**Its defaults are open.** In 2.8.1 the default `harden` step allows every image URL, every
link prefix, every protocol, and `data:` images (we read `defaultRehypePlugins.harden` at
runtime on 2026-12-06). Harness output is untrusted, so an image URL in it could send data to
any server the moment it renders. D58 requires a hardened config. The settings below are
Proposed (P95 for links). `packages/ui/src/components/markdown.tsx` (ours, not a copy) uses
them, with the app's own origin as the only image origin. In short:

```tsx
import { code } from "@streamdown/code";
import { harden } from "rehype-harden";
import { Streamdown, defaultRehypePlugins } from "streamdown";
import type { PluggableList } from "unified";

// Keep Streamdown's raw-HTML parsing and sanitizing; replace only its open harden step.
// markdown.tsx throws if one of the three default steps is missing.
const { raw, sanitize, undoubleClobberPrefix } = defaultRehypePlugins;
const rehypePlugins: PluggableList = [
  raw,
  sanitize,
  undoubleClobberPrefix,
  [
    harden,
    {
      allowedImagePrefixes: [origin], // images only from the app's own origin
      allowDataImages: false,
      allowedLinkPrefixes: ["*"], // any link; links to other sites open in a new tab
      allowedProtocols: ["https", "http", "mailto"],
      defaultOrigin: origin,
    },
  ],
  rehypeBoardReferences, // ours: @[actor] mentions and #12 thread links, after the sanitizer
];

<Streamdown
  className="chat-markdown"
  mode="static"
  plugins={{ code }}
  rehypePlugins={rehypePlugins}
  components={{ a: MarkdownLink, "board-mention": MentionElement, "board-thread": ThreadElement }}
>
  {text}
</Streamdown>;
```

`markdown.tsx` typechecks in `packages/ui` (checked 2026-12-07). The rehype list is built once
per origin, so Streamdown sees the same plugins on every render.

Three things keep messages fast (added 2026-12-07):

- **Plain text skips the parser.** Text with no Markdown or HTML syntax (`isPlainText`) renders
  through `PlainMarkdown`, which writes the same markup Streamdown would, mention chips and `#12`
  links included. A test renders both paths and checks they match. Text without a `<` also skips
  the raw-HTML step.
- **The code highlighter loads on demand.** `markdown-code.ts` stands in for `@streamdown/code`
  (the `code` plugin above) and loads it, with Shiki, on its first highlight. Streamdown gets it
  only when the text has a code fence, so Shiki is not in the message chunk.
- **Previews never parse.** `MessageText`'s `preview` prop, used by Activity and the inbox,
  drops Markdown symbols and joins lines instead of rendering Markdown.

A single newline in a message shows as a line break (`white-space: pre-line` on paragraphs).

- `defaultRehypePlugins` has four keys in 2.8.1: `raw`, `sanitize`, `undoubleClobberPrefix`,
  `harden`. Passing `rehypePlugins` replaces the whole list, so list every step you keep. The
  check above throws if a key disappears in a later version.
- **Links (Proposed, P95).** Our `a` renderer replaces Streamdown's, so there is no confirm step
  before leaving the app. Links to other sites open in a new tab with
  `rel="noopener noreferrer"`.
- **Mentions and thread links.** A rehype step of ours runs last, after the sanitizer and
  `harden`, so message text cannot produce the two elements it adds. It turns `@[actor]` into a
  `board-mention` element and `#12` into a `board-thread` element, but never inside code,
  `pre` or links, and not when `#12` is part of a word, path or entity (`C#12`, `/docs#12`).
  The app renders them: `renderMention` draws the chip, and `renderThreadLink` draws a router
  link that opens the thread in the panel. `packages/ui` never imports the router.
- **The origin.** The app passes its own origin. `components/message-text.tsx` reads it from
  the request on the server (honoring `X-Forwarded-Host` and `X-Forwarded-Proto`) and from
  `window.location` in the browser, so the server's HTML matches the browser's.
- Add a test fixture that tries to leak data through an image URL and a `data:` image. Not
  written yet.
- Tailwind must scan Streamdown's files, or its classes are missing. With pnpm the files live
  under `packages/ui/node_modules/streamdown/dist/` (a link into `node_modules/.pnpm`). Point an
  `@source` at that path from the app's CSS, and at `@streamdown/code/dist/`.
  `apps/factory/src/styles/app.css` does this.
- The server build tries to bundle Shiki's WebAssembly engine (`shiki/wasm`) and fails, though
  `@streamdown/code` uses the JavaScript engine. `apps/factory/vite.config.ts` points
  `shiki/wasm` at a stand-in that throws (`apps/factory/src/lib/shiki-wasm-stub.ts`).
- Mermaid, math and CJK are separate plugins. We did not install them.
- One highlighter engine for markdown and diffs (Pierre's) is a later choice. For now we use
  `@streamdown/code`.

## Shiki and the owned highlighter

`components/agent/highlighter.tsx` builds a Shiki core highlighter on the JavaScript regex
engine (no WASM) and loads each language on first use. `use-highlighted-code.ts` wraps it for
React. It can highlight a block line by line and continue from the last grammar state, so a
growing command output need not be highlighted again from the start. Use it for Code Block;
Streamdown has its own through `@streamdown/code`.

## `@pierre/diffs` (diff viewer)

- T3 Code runs `1.7.0-beta.4` with a local patch. The patch also fixes runtime bugs: drag
  selection in the editor, font remeasurement, row caching while scrolling expanded diffs, and
  patch paths with spaces. **These fixes are not in 1.7.2**: the patched files are
  byte-identical to unpatched beta.4. Carry them as a pnpm patch on 1.7.2 before the viewer
  ships (P31, Proposed).
- The patch also added subpath exports (`./types`, `./utils/...`). 1.7.2's root export already
  re-exports what we need, so import from the root.
- Exports: `.`, `./react`, `./ssr`, `./worker`, `./edit`. The viewer needs a worker pool
  provider of our own (about 90–150 lines) before T3's `StyledDiffCodeView.tsx` can be
  vendored (P31).

## `@pierre/trees` (file tree)

`@pierre/trees/react` exports `FileTree`, `useFileTree`, `useFileTreeSearch`,
`useFileTreeSelection` and `useFileTreeSelector`. Write a thin wrapper of our own after T3's
`DiffFileTree.tsx` (`// After t3code@cba2f06 apps/web/src/components/diffs/DiffFileTree.tsx`).
Leave out T3's `T3_PIERRE_ICONS` and theme coupling. It bundles `preact` 11.0.0-beta.0; check
the bundle cost when the diff panel is built. T3 pins 1.0, so check the API changes up to 1.1.

## `anser` (command output)

Parse with `Anser.ansiToJson(text, { json: true, remove_empty: true })` and render each entry as
a React `<span>` with classes or styles for its colors. Never use `ansiToHtml` with
`innerHTML`. An escape code split across two chunks does not matter, because the full output
is fetched when a row is expanded (09). Render it inside the owned Code Block.

## `@shadcn/react`

Two headless primitives: `@shadcn/react/message-scroller` and `@shadcn/react/questionnaire`.
The owned copies style them. The Questionnaire logic handles order, validation and keyboard
input. The package is 0.x; it is pinned exactly.

## Legend List or Message Scroller

Proposed in [09](../design/09-webapp.md): `@legendapp/list` (what T3 uses) stays the default
for long timelines, and a measurement against Message Scroller with a fake session of about
2,000 tool rows, a streaming tail and paged history picks one. Legend List virtualizes, but T3 carries a first-frame measurement patch that is not in 3.9.2,
and T3's anchoring and follow code is spread over many files. Message Scroller handles follow,
anchoring on prepend and jump-to-message, but renders every row. Exactly one of them owns
scrolling; never stack them. Legend List is not installed yet.

## Considered and not taken

| Option                                          | Why not                                                                                                        |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Our own markdown pipeline, or T3's Pierre Words | Streamdown does streaming, block caching and safety for one dependency. Pierre Words is a patched local build. |
| Importing `shadcn/tailwind.css`                 | The `shadcn` package is the CLI, with 32 dependencies. We copied the two utilities we use.                     |
| A registry source in the sync script            | Registry JSON has no commit to pin, and we will edit these components anyway (D58).                            |
| T3 Code's `terminalOutput` module               | It lives in `@t3tools/shared` and cannot be copied; `anser` does the job.                                      |
