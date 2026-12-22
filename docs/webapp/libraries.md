# Web libraries

**Decided (D58).** These are the shared UI libraries for the web app. The versions below
are exact pins except for `@base-ui/react`, which uses `^1.9.0`.
See the [installed package sources](../design/references.md#web-ui-libraries-and-owned-copies-read-2026-12-06)
(read 2026-12-06) for versions and licenses.

| Library            | Version | License    | For                                                                                |
| ------------------ | ------- | ---------- | ---------------------------------------------------------------------------------- |
| `streamdown`       | 2.8.1   | Apache-2.0 | Board Markdown and Markdown for the proposed session screens (D58).                |
| `@streamdown/code` | 2.0.1   | Apache-2.0 | The code highlighting `markdown-code.ts` matches token for token (its tests).      |
| `shiki`            | 4.6.0   | MIT        | The highlighter itself: `markdown-code.ts` highlights through Shiki's core.        |
| `rehype-harden`    | 1.1.9   | MIT        | The URL rules in our hardened Streamdown config. Streamdown uses the same version. |
| `@shadcn/react`    | 0.3.1   | MIT        | The headless Message Scroller under the owned copy.                                |
| `unified`          | 11.0.5  | MIT        | Types for `markdown.tsx`'s plugin list.                                            |
| `@base-ui/react`   | ^1.9.0  | MIT        | Under every T3 Code primitive and the owned copies.                                |

`shiki` is pinned to the version `@streamdown/code` uses (read 2026-12-22 from its installed
`package.json`), so both import the same module.

## In the web app

`apps/factory/package.json` pins these build and UI libraries. Versions and licenses
come from the workspace and installed `package.json` files (read 2026-12-16; `thumbhash` and
`react-zoom-pan-pinch` read 2026-12-20 with `npm view`; the description editor's packages read
2026-12-21 from their installed `package.json` files).

| Library                                                                              | Version      | License      | For                                                                                                                         |
| ------------------------------------------------------------------------------------ | ------------ | ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `next`                                                                               | 16.5.2       | MIT          | App Router and build (D141).                                                                                                |
| `@tailwindcss/turbopack`                                                             | 4.3.5        | MIT          | Runs Tailwind 4 in Turbopack (dev dependency).                                                                              |
| `babel-plugin-react-compiler`                                                        | 1.0.0        | MIT          | React Compiler, with `reactCompiler: true` in `next.config.ts` (dev dependency).                                            |
| `@fontsource-variable/inter`                                                         | 5.3.1        | OFL-1.1      | Inter Variable, self-hosted (P105).                                                                                         |
| `@fontsource/noto-color-emoji`                                                       | 5.3.4        | OFL-1.1      | Color emoji where the system has none (P105).                                                                               |
| `frimousse`                                                                          | 0.4.0        | MIT          | The emoji picker (P94).                                                                                                     |
| `emojibase-data`                                                                     | 18.0.0       | MIT          | The picker's emoji list, served from our own origin (P94).                                                                  |
| `match-sorter`                                                                       | 8.3.2        | MIT          | Ranks matches in the pickers (people, tasks, channels, labels).                                                             |
| `date-fns`, `@date-fns/tz`                                                           | 4.4.0, 1.5.0 | MIT          | Times in the reader's time zone, through `apps/factory/src/lib/time.ts`.                                                    |
| `thumbhash`                                                                          | 0.1.1        | MIT          | Decodes an image's stored placeholder in the browser (`features/files/placeholder.ts`).                                     |
| `react-zoom-pan-pinch`                                                               | 4.4.0        | MIT          | Zoom, pan and pinch in the image viewer (`features/files/media-viewer.tsx`).                                                |
| `@tiptap/extension-list`, `@tiptap/extension-image`, `@tiptap/extension-bubble-menu` | 3.35.2       | MIT          | The task description editor's checklists, inline images and the toolbar over selected text (`features/tasks/description/`). |
| `node-diff3`                                                                         | 4.0.0        | MIT          | The three-way merge of two edits of a task description (`features/tasks/description/merge.ts`).                             |
| `diff` (jsdiff)                                                                      | 9.0.0        | BSD-3-Clause | Words added and removed in the description's Compare view, and the blocks added and removed in its History.                 |

The two fonts are under the SIL Open Font License, and they ship inside the build, so they
belong in `THIRD_PARTY_NOTICES.md`.

## Emoji picker (frimousse)

`apps/factory/src/components/emoji-picker.tsx` wraps frimousse's `EmojiPicker` parts in our
popover: search, the emoji grid (8 columns), the hovered emoji's name and the skin tone choice.
It hands back the emoji character.

- frimousse fetches `<emojibaseUrl>/en/data.json` and `messages.json`. Its default
  `emojibaseUrl` is a public CDN; ours is `/emojibase`, so no CDN is called at run time.
- Before `next build`, `apps/factory/scripts/copy-emojibase.ts` copies `data.json` and
  `messages.json` from `emojibase-data/en/` to `apps/factory/public/emojibase/en/`.
- frimousse 0.4.0 lists `emojibase-data` ^16 as its own dependency; we serve 18.0.0, which has
  the same file shape (emoji with `label`, `emoji`, `group`, `tags`, `version` and `skins`, and
  a `messages.json` with `groups` and `skinTones`, the fields frimousse reads). Re-check when
  either package changes.
- Emoji buttons need the `font-emoji` utility (`--font-emoji` in `theme.css`), so the color
  emoji font draws them.

## Streamdown (markdown)

Streamdown renders streaming markdown: it closes unfinished syntax while text is still
arriving, splits the text into blocks and re-renders only the growing one.

**Decided (D58).** The Markdown component hardens Streamdown. In 2.8.1 the default `harden` step allows every image URL, every
link prefix, every protocol, and `data:` images (we read `defaultRehypePlugins.harden` at
runtime on 2026-12-06). Harness output is untrusted, so an image URL in it could send data to
any server the moment it renders.

**Proposed (P95).** The settings below govern links and images. `packages/ui/src/components/markdown.tsx`
uses them, with the app's own origin as the only image origin.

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

`markdown.tsx` builds the rehype list once per origin, so Streamdown sees the same plugins
on every render.

Three things keep messages fast:

- **Plain text skips the parser.** Text with no Markdown or HTML syntax (`isPlainText`) renders
  through `PlainMarkdown`, which writes the same markup Streamdown would, mention chips and `#12`
  links included. A test renders both paths and checks they match. Text without a `<` also skips
  the raw-HTML step.
- **The code highlighter loads on demand.** `markdown-code.ts` stands in for `@streamdown/code`
  (the `code` plugin above) and loads Shiki on its first highlight. Streamdown gets it only when
  the text has a code fence, so Shiki is not in the message chunk. It highlights as the plugin
  does (Shiki's tokens for two themes, through Shiki's JavaScript regex engine; a test compares
  the two token for token), but in Shiki's synchronous core: once a language's grammar and the
  two themes have loaded, new code in that language is highlighted at once. Offline it waits for
  the network, and a failed load is forgotten, so the next block tries again; the plugin would
  keep a failed load until a reload. Until then the block shows plain code. It highlights with
  GitHub's `github-light-high-contrast` and `github-dark-default` themes, whose token colours all
  reach 4.5:1 on the code block (the plugin's own `github-light` and `github-dark` do not). The
  task description editor highlights its code blocks through it too (`code-highlight.ts`), and a
  task's panel starts loading it while the task loads (`shell/right-panel.tsx`).
- **Code paints in its colours on its first frame.** Streamdown's own code block draws plain code
  first and asks for the colours after that frame, so a block flashed from one colour to its
  colours. `markdown.tsx` passes Streamdown a renderer for every language the highlighter knows,
  `MarkdownCodeBlock` in `code-block-frame.tsx`, which draws Streamdown's markup with the colours
  in its first frame whenever the highlighter has the language and themes. A test checks that it
  draws the same markup as Streamdown before then.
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
- **The origin.** `components/message-text.tsx` reads the origin from the browser's
  `location` and passes it to the Markdown component. Messages render in the browser.
- Add a test fixture that tries to leak data through an image URL and a `data:` image. Not
  written yet.
- Tailwind must scan Streamdown's files, or its classes are missing. With pnpm the files live
  under `packages/ui/node_modules/streamdown/dist/` (a link into `node_modules/.pnpm`). Point an
  `@source` at that path from the app's CSS, and at `@streamdown/code/dist/`.
  `apps/factory/src/styles/app.css` does this.
- `markdown-code.ts` uses Shiki's JavaScript engine, as `@streamdown/code` does. The Turbopack alias in
  `apps/factory/next.config.ts` points `shiki/wasm` at a stand-in that throws
  (`apps/factory/src/lib/shiki-wasm-stub.ts`). This keeps WebAssembly out of the build.
- Mermaid, math and CJK are separate plugins. The app uses Streamdown without them.
- **Open.** Should Markdown and diffs share Pierre's highlighter? See [09](../design/09-webapp.md#stack).

## `@pierre/diffs` (diff viewer)

**Proposed (P31).** Add `@pierre/diffs` 1.7.2 when building the diff panel. Apply a pnpm
patch for T3 Code's runtime fixes before the viewer ships. The fixes cover drag selection,
font remeasurement, row caching while scrolling expanded diffs, and patch paths with spaces.
Version 1.7.2 lacks these fixes (comparison read 2026-12-06). See
[09](../design/09-webapp.md#what-we-lift-from-t3-code-and-how-much-work-it-is).

- Import shared types and utilities from the root export. The subpath exports are
  `./react`, `./ssr`, `./worker` and `./edit`.
- Write the worker pool provider and theme hook before copying T3's `StyledDiffCodeView.tsx`.

## `@pierre/trees` (file tree)

**Decided (D58).** Install `@pierre/trees` when building the diff panel.

`@pierre/trees/react` exports `FileTree`, `useFileTree`, `useFileTreeSearch`,
`useFileTreeSelection` and `useFileTreeSelector`. Write a thin wrapper of our own after T3's
`DiffFileTree.tsx` (`// After t3code@cba2f06 apps/web/src/components/diffs/DiffFileTree.tsx`).
Leave out T3's `T3_PIERRE_ICONS` and theme coupling. It bundles `preact` 11.0.0-beta.0; check
the bundle cost when the diff panel is built. T3 pins 1.0, so check the API changes up to 1.1.

## `anser` (command output)

**Decided (D58).** Install `anser` when building command output.

Parse with `Anser.ansiToJson(text, { json: true, remove_empty: true })` and render each entry as
a React `<span>` with classes or styles for its colors. Never use `ansiToHtml` with
`innerHTML`. Parse the full output after fetching it when a row expands. This keeps escape
codes together. See [09](../design/09-webapp.md#timeline-items).

## `@shadcn/react`

The owned Message Scroller styles `@shadcn/react/message-scroller`. The package is 0.x and
uses an exact pin.

## Legend List or Message Scroller

**Proposed.** `@legendapp/list` (what T3 uses) is the default
for long timelines, and a measurement against Message Scroller with a fake session of about
2,000 tool rows, a streaming tail and paged history picks one. Legend List virtualizes, but T3 carries a first-frame measurement patch that is not in 3.9.2,
and T3's anchoring and follow code is spread over many files. Message Scroller handles follow,
anchoring on prepend and jump-to-message, but renders every row. Exactly one of them owns
scrolling. Keep them separate. See [09](../design/09-webapp.md#timeline-items) (patch checked
2026-12-06).
