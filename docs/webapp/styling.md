# Styling

The web app looks like T3 Code (Decided, [D73](../design/decisions.md#d73)): its default palette,
its geometry, its glass surfaces, its fonts and its chat typography. Branding never comes: no
names, logos, wordmark, app copy or named themes. The CSS is written as our own, with an
`After` link to `t3code@cba2f06 apps/web/src/index.css`.

`packages/ui` imports no CSS from its components. The app that uses it sets up Tailwind and
defines the theme. In `apps/factory/src/styles/` three files do that:

| File        | What it holds                                                                                                                                                                                |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.css`   | The entry. Imports the two fonts, Tailwind, `agent.css` from `packages/ui`, `theme.css` and `chat.css`, and points Tailwind's `@source` at `packages/ui`, Streamdown and `@streamdown/code`. |
| `theme.css` | The design tokens, the palette in light and dark, the glass utilities, scrollbars and the base rules.                                                                                        |
| `chat.css`  | The chat lanes, the message highlight, message text (`.chat-markdown`) and the composer's editor (`.composer-tiptap`).                                                                       |

## Setup

- **Tailwind 4** with class-based dark mode: `@custom-variant dark (&:is(.dark, .dark *));`.
  `theme.css` also defines `light`, `any-hover` (hover-only actions on devices that also have
  a mouse) and `wco` (a desktop window variant, kept so copied classes stay valid).
- **Scan the package and the libraries** with `@source`: `packages/ui/src`, and Streamdown's
  and `@streamdown/code`'s `dist/` files (see [libraries.md](./libraries.md#streamdown-markdown)).
  `@source not` lines in `app.css` leave out 18 files and folders of `packages/ui` that the app
  never imports (unused agent components, the diff and work-log code, and five primitives), which
  keeps the stylesheet smaller. `styles/sources.test.ts` fails if the app starts importing one of
  them; then delete that file's `@source not` line.
- **Container queries**: the channel column is an `@container`, so the timeline's side gutter and
  the composer's padding widen at the column's width (640px), not the window's.
- **Base rules**: `* { @apply border-border outline-ring/50; }` and `outline-offset: -2px`, so
  focus outlines stay inside controls at clipped edges. Lucide icons draw with a 1.75 stroke.
  The page background is `--app-chrome-background`, and the page does not bounce at its edges
  (`overscroll-behavior: none`).
- **Owned CSS**: `agent.css` adds `scroll-fade`, `shimmer` and the toast animations.
- **React Compiler**: on in the app's build. T3 Code builds with it, and its copies assume it.

## Fonts (Proposed, P105)

Both fonts ship with the app, so no font service is called. They are under the SIL Open Font
License.

| Token          | Stack                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------- |
| `--font-sans`  | `-apple-system`, `BlinkMacSystemFont`, Inter Variable, Segoe UI, `system-ui`, then the emoji fonts and Factory Emoji |
| `--font-mono`  | `ui-monospace`, SF Mono, Menlo, Consolas, Liberation Mono                                                            |
| `--font-emoji` | Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, Factory Emoji (the emoji picker and reactions use it)           |

Apple devices keep their system font, as in T3 Code. Everyone else gets Inter Variable
(`@fontsource-variable/inter`); its Latin file is preloaded from the page head. Noto Color Emoji's
files (`@fontsource/noto-color-emoji`) draw emoji where the system has no color emoji font.
`styles/emoji-font.css` declares them under our own family name, "Factory Emoji", so a system
that has Noto Color Emoji installed uses it (`local()` first) and never downloads it; each
range downloads only when a page shows a character in it. The `font-emoji` utility also sets
`font-variant-emoji: emoji`.

## Palette (D73)

| Part    | Light                                     | Dark                                   |
| ------- | ----------------------------------------- | -------------------------------------- |
| Page    | `--background`: zinc 25 (near white)      | `--background`: `#000` (true black)    |
| Primary | Blue, `oklch(0.488 0.217 264)`            | Blue, `oklch(0.571 0.21 264)`          |
| Greys   | Tailwind's zinc and neutral scales        | The same scales, with soft white fills |
| Corners | `--radius: 0.5rem`, `--radius-sm` … `3xl` | the same                               |
| Texture | A faint grain (`surface-grain`)           | the same                               |

- **The sidebar** keeps its own quiet palette. The shell sets `data-app-sidebar` on the
  sidebar element, and `theme.css` overrides the tokens inside it.
- **Contrast aliases** (`--contrast-foreground`, `--contrast-muted-foreground`,
  `--contrast-accent`, `--contrast-placeholder`) are plain aliases of the palette. The copied
  T3 primitives read them.
- **Status colors**: `success`, `info`, `warning` and `error`, each with `-foreground`, and
  `warning-surface` and `error-surface` for banners.

## Theme variables (P49, Proposed)

Our tokens use shadcn's CSS variable names. T3 Code's stylesheet uses the same names, so the
copied primitives, the owned copies and Streamdown all pick up one theme with no overrides.

| Group                  | Variables                                                                                                                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| shadcn core            | `--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive` (each with `-foreground`), `--border`, `--input`, `--ring`, `--radius`                                                       |
| Extra colors (T3)      | `success`, `info`, `warning` (each with `-foreground`), `warning-surface`, `error`, `error-foreground`, `error-surface`, `code`, `placeholder`, `secondary-label`, `icon-muted`, `surface-raised`, the `message*` and `sidebar*` colors                |
| Sizes                  | `--radius-sm` … `--radius-3xl`, `--text-2xs` … `--text-5xs` (each with its `--text-*--line-height`), `--control-radius`, `--font-size-code` (13px)                                                                                                     |
| Layout                 | `--workspace-topbar-height` (52px), `--workspace-gutter` (0.75rem, 1.25rem from `sm`), `--chat-content-max-width` (46rem), `--chat-composer-drawer-inset`, `--thread-details-panel-width` (17.5rem), `--panel-animation-duration` (180ms), `--z-sheet` |
| Read raw by T3 copies  | `--contrast-*`, `--command-shell-inset`, `--command-content-inset`, `--app-scrollbar-*`, `--glass-blur`, `--glass-opacity`, `--glass-saturation`, `--alert-glass-tint`                                                                                 |
| Read by the D60 copies | `--chat-content-max-width`, `--chat-composer-drawer-inset`, `--surface-raised`, `--workspace-topbar-height`, `--error` and `--warning` as raw variables; `--chat-composer-glass-surface` and `--chat-composer-outline` have fallbacks                  |

`cn` in `packages/ui/src/lib/utils.ts` must know every custom `--text-*` size (today `2xs`
to `5xs`). Keep the two in step.

## Utilities and global rules

| Needed by          | What                                                                                                                                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T3 Code primitives | `surface-glass`, `alert-glass`, `dialog-glass`, `dialog-backdrop`, `dropdown-glass`, `topbar-scroll-fade`, `virtualized-scroll-fade`, `visible-animate-spin`, `scrollbar-gutter-stable`, `animate-skeleton` (with keyframes)                                      |
| Phones             | `pt-safe`, `pb-safe`, `pl-safe`, `pr-safe`: padding for the screen's safe areas                                                                                                                                                                                   |
| Status dots        | `animate-status-pulse` and `animate-status-ping`                                                                                                                                                                                                                  |
| T3 composer copies | Theme tokens `--shadow-composer`, `--shadow-composer-dark` and `--background-image-composer-seam-above` (in `@theme inline`: the seam reads `--chat-composer-attached-tint` and `--chat-composer-attachment-overlap`, which `ComposerBanner` sets on the element) |
| Owned copies       | `scroll-fade`, `shimmer`, toast keyframes: all in `agent.css`                                                                                                                                                                                                     |
| Base UI            | Suppress focus rings on menu, select and popover popups; stack modal backdrops (`[data-base-ui-inert]:has(+ [data-slot$="-positioner"])`)                                                                                                                         |
| Theme switching    | `.no-transitions` turns transitions off while the theme changes, so colors do not fade                                                                                                                                                                            |

## Chat text and the composer

`chat.css` is after `t3code@cba2f06 apps/web/src/index.css` (its `.chat-markdown`,
`.composer-tiptap` and chat lane rules).

- **Lanes**: `.chat-content-lane` centers the timeline at `--chat-content-max-width`;
  `.chat-composer-lane`, `.chat-banner-lane` and `.chat-scroll-to-bottom` line up with it.
- **Message text**: the `Markdown` component adds `.chat-markdown`. It styles headings, lists
  (nested lists change their markers), task lists, links, quotes, inline code, Streamdown's code
  blocks and tables.
- **The composer's editor**: `.composer-tiptap` styles Tiptap's paragraphs, lists and code,
  the placeholder (`.is-editor-empty` with `data-placeholder`) and the mention chip
  (`[data-type="mention"]` or `.composer-mention`).
- **Jump to a message**: `animate-message-flash` (2.5 s) lights the row in the warning color
  and fades out.

## Avatars (Proposed, P96)

`components/avatar.tsx` draws the first letter of the actor's name on one of 12 tones. The tone
comes from a hash of the actor ID, so an actor has the same tone everywhere. People are round;
agents and services are rounded squares, and agents carry a small bot badge.

## Old names

Every variable, utility and class the first version's CSS defined still exists, so screens
written before D73 keep working.

## Avoid

- T3 Code's named themes and its theme selectors (`data-theme-id=…`): branding. The one
  copy that had them was edited ([vendor notes](../../vendor/t3code/NOTES.md#local-edits)).
- T3 Code's stage art, wordmark and desktop-only rules: left out of `theme.css`.

The full inventory, taken from the vendored files, is in
[`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md#what-the-host-app-must-provide).
