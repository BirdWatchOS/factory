# Styling

The web app looks like T3 Code (Decided, [D73](../design/decisions.md#d73)): its default palette,
its geometry, its glass surfaces, its fonts and its chat typography. Branding never comes: no
names, logos, wordmark, app copy or named themes. The CSS is written as our own, with an
`After` link to `t3code@cba2f06 apps/web/src/index.css`.

T3 Code's tokens and UI components are the base (Decided, [D87](../design/decisions.md#d87)),
so T3 Code's coding features can be brought over later and fit. Keep T3's token names and
values, and list every value that differs in "Where we differ from T3" below. Build screens
from the copied T3 components in `packages/ui/src/vendor/t3code` before an owned copy or
hand-written code.

`packages/ui` imports no CSS from its components. The app that uses it sets up Tailwind and
defines the theme. In `apps/factory/src/styles/` three files do that:

| File        | What it holds                                                                                                                                                                                |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.css`   | The entry. Imports the two fonts, Tailwind, `agent.css` from `packages/ui`, `theme.css` and `chat.css`, and points Tailwind's `@source` at `packages/ui`, Streamdown and `@streamdown/code`. |
| `theme.css` | The design tokens, the palette in light and dark, the glass utilities, scrollbars and the base rules.                                                                                        |
| `chat.css`  | The chat lanes, the message highlight, message text (`.chat-markdown`) and the composer's editor (`.composer-tiptap`).                                                                       |

## Setup

- **Tailwind 4** runs through `@tailwindcss/turbopack` in `apps/factory/next.config.ts`.
  Dark mode uses `@custom-variant dark (&:is(.dark, .dark *));`. The root layout puts
  `src/lib/theme-script.ts` inline so the browser applies the theme before the first paint.
  `theme.css` also defines `light`, `any-hover` (hover-only actions on devices that also have
  a mouse), `pointer-hover` (hovered by any pointer but a finger, `not (pointer: coarse)`: a
  message row's hover color and what shows on its hover. It differs from `hover:` only in a
  browser that reports no hover ability at all, such as a headless test browser, where `hover:`
  never matches: there the row shows its color but the toolbar's buttons and links do not. A
  desktop browser with a mouse shows both) and `wco` (a desktop window variant, kept so copied classes stay valid).
- **Scan the package and the libraries** with `@source`: `packages/ui/src`, and Streamdown's
  and `@streamdown/code`'s `dist/` files (see [libraries.md](./libraries.md#streamdown-markdown)).
  The scan covers all of `packages/ui/src`. To exclude a file, add an `@source not` line.
  `styles/sources.test.ts` fails if the app imports an excluded file.
- **Container queries** size chat gutters and composer padding to the width of their lanes.
  **Decided ([D86](../design/decisions.md#d86)).** The channel column shows a Slack-style timeline
  of topic cards, oldest first. Replies never move a card.
  **Proposed ([P109](../design/decisions.md#p109)).** Composers belong to thread and task panels
  and the create popups.
- **Base rules**: `* { @apply border-border outline-ring/50; }` and `outline-offset: -2px`, so
  focus outlines stay inside controls at clipped edges. Lucide icons draw with a 1.75 stroke.
  The page background is `--app-chrome-background`, and the page does not bounce at its edges
  (`overscroll-behavior: none`).
- **Owned CSS** in `agent.css` supplies `scroll-fade-t`, `scroll-fade-b` and the toast animations.
- **React Compiler** runs through `babel-plugin-react-compiler` with `reactCompiler: true`
  in `apps/factory/next.config.ts`. T3 Code builds with it, and its copies assume it.

## Fonts (Proposed, P105)

Both fonts ship with the app, so no font service is called. They are under the SIL Open Font
License.

| Token          | Stack                                                                                                                |
| -------------- | -------------------------------------------------------------------------------------------------------------------- |
| `--font-sans`  | `-apple-system`, `BlinkMacSystemFont`, Inter Variable, Segoe UI, `system-ui`, then the emoji fonts and Factory Emoji |
| `--font-mono`  | `ui-monospace`, SF Mono, Menlo, Consolas, Liberation Mono                                                            |
| `--font-emoji` | Apple Color Emoji, Segoe UI Emoji, Noto Color Emoji, Factory Emoji (the emoji picker and reactions use it)           |

Apple devices keep their system font, as in T3 Code. Everyone else gets Inter Variable
(`@fontsource-variable/inter`), imported in `app.css`. Noto Color Emoji's files
(`@fontsource/noto-color-emoji`) draw emoji where the system has no color emoji font.
`styles/emoji-font.css` declares them under our own family name, "Factory Emoji", so a system
that has Noto Color Emoji installed uses it (`local()` first) and never downloads it; each
range downloads only when a page shows a character in it. The `font-emoji` utility also sets
`font-variant-emoji: emoji`.

## Palette (D73)

| Part    | Light                                     | Dark                                                      |
| ------- | ----------------------------------------- | --------------------------------------------------------- |
| Page    | `--background`: zinc 25 (near white)      | `--background`: `#000` (true black)                       |
| Primary | Blue, `oklch(0.488 0.217 264)`            | Blue, `oklch(0.571 0.21 264)`                             |
| Greys   | Tailwind's zinc and neutral scales        | Tailwind's neutral scale on black, with white-alpha fills |
| Corners | `--radius: 0.5rem`, `--radius-sm` … `3xl` | the same                                                  |
| Texture | A faint grain (`surface-grain`)           | the same                                                  |

- **The sidebar** keeps its own quiet palette. The shell sets `data-app-sidebar` on the
  sidebar element, and `theme.css` overrides the tokens inside it.
- **Dark surfaces** follow T3 (Decided, [D88](../design/decisions.md#d88)). The canvas and sidebar
  are `#000`. Cards, popovers and the raised surface mix neutral-950 with 3% white. Secondary
  and muted fills are white at 3%; accent is 4%, border 8% and input 11%. Sidebar rows use
  white-alpha fills at 8% on hover, 11% when pressed and 7% when selected. Row metadata is
  `#8f8f8f`. Alpha fills stack on any surface.
- **Contrast aliases** (`--contrast-foreground`, `--contrast-muted-foreground`,
  `--contrast-accent`, `--contrast-placeholder`) are computed as T3 does from
  `--appearance-contrast-*`: base 100%, text and border boosts 0%. At these defaults they
  equal the palette. The copied T3 primitives read them.
- **Status colors**: `success`, `info`, `warning` and `error`, each with `-foreground`, and
  `warning-surface` and `error-surface` for banners.

## Theme variables (P49, Proposed)

Our tokens use shadcn's CSS variable names. T3 Code's stylesheet uses the same names, so the
copied primitives, the owned copies and Streamdown all pick up one theme. No global CSS
restyles the copied primitives. Screens reach a look through their variant and size props
(Decided, [D87](../design/decisions.md#d87), [D89](../design/decisions.md#d89)).

| Group                  | Variables                                                                                                                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| shadcn core            | `--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive` (each with `-foreground`), `--border`, `--input`, `--ring`, `--radius`                                                       |
| Extra colors (T3)      | `success`, `info`, `warning` (each with `-foreground`), `warning-surface`, `error`, `error-foreground`, `error-surface`, `code`, `placeholder`, `secondary-label`, `icon-muted`, the `message*` and `sidebar*` colors                                  |
| Sizes                  | `--radius-sm` … `--radius-3xl`, `--text-2xs` … `--text-5xs` (each with its `--text-*--line-height`), `--control-radius`, `--font-size-code` (13px)                                                                                                     |
| Layout                 | `--workspace-topbar-height` (52px), `--workspace-gutter` (0.75rem, 1.25rem from `sm`), `--chat-content-max-width` (46rem), `--chat-composer-drawer-inset`, `--thread-details-panel-width` (17.5rem), `--panel-animation-duration` (180ms), `--z-sheet` |
| Read raw by T3 copies  | `--contrast-*`, `--command-shell-inset`, `--command-content-inset`, `--app-scrollbar-*`, `--glass-blur`, `--glass-opacity`, `--glass-saturation`, `--alert-glass-tint`                                                                                 |
| Read by the D60 copies | `--chat-content-max-width`, `--chat-composer-drawer-inset`, `--surface-raised`, `--error` and `--warning` as raw variables; `--chat-composer-glass-surface` and `--chat-composer-outline` have fallbacks                                               |

`cn` in `packages/ui/src/lib/utils.ts` must know every custom `--text-*` size (today `2xs`
to `5xs`). Keep the two in step.

## Type scale (D89)

Decided ([D89](../design/decisions.md#d89)): use T3's registered type scale and stock control sizes.

| Text class | Size | Role                          |
| ---------- | ---- | ----------------------------- |
| `text-sm`  | 14px | Body and control text         |
| `text-xs`  | 12px | Metadata and compact controls |
| `text-2xs` | 11px | Small badges and counters     |
| `text-3xs` | 10px | Small badges and counters     |

Buttons use `compact` (28px), `sm` (28px on desktop), `xs` (24px on desktop), `icon-sm`
(28px on desktop) and `icon-xs` (24px on desktop). As in T3, the button's base `sm:text-sm`
wins over `compact`'s `text-xs`: a compact button shows 12px text on phones and 14px from
`sm` up. Use the size props for each copied control.
Do not add `text-[Npx]` classes or force heights on copied components.

## Utilities and global rules

| Needed by          | What                                                                                                                                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T3 Code primitives | `surface-glass`, `alert-glass`, `dialog-glass`, `dialog-backdrop`, `dropdown-glass`, `topbar-scroll-fade`, `virtualized-scroll-fade`, `visible-animate-spin`, `scrollbar-gutter-stable`, `animate-skeleton` (with keyframes)                                      |
| Phones             | `pt-safe`, `pb-safe`, `pl-safe`, `pr-safe`: padding for the screen's safe areas                                                                                                                                                                                   |
| Status dots        | `animate-status-pulse` and `animate-status-ping`                                                                                                                                                                                                                  |
| T3 composer copies | Theme tokens `--shadow-composer`, `--shadow-composer-dark` and `--background-image-composer-seam-above` (in `@theme inline`: the seam reads `--chat-composer-attached-tint` and `--chat-composer-attachment-overlap`, which `ComposerBanner` sets on the element) |
| Owned copies       | `scroll-fade-t`, `scroll-fade-b`, toast keyframes: all in `agent.css`                                                                                                                                                                                             |
| Base UI            | Suppress focus rings on menu, select and popover popups; stack modal backdrops (`[data-base-ui-inert]:has(+ [data-slot$="-positioner"])`)                                                                                                                         |
| Theme switching    | `.no-transitions` turns transitions off while the theme changes, so colors do not fade                                                                                                                                                                            |

## Selectors that restyle the whole page

**Proposed.** No structural pseudo-class (`:first-child`, `:last-child`, `:only-child`,
`:nth-child()` and the other `:nth-*()`, `:first-of-type` and the other `:*-of-type`) before a
combinator, in a selector that can match the app's high containers. Such a selector tests an
element's place among its siblings on an element other than the one the rule styles, such as
`.a > :last-child > .b`. Chrome then restyles a container and all it holds when its siblings
change. A test of the styled element itself (`.a > :last-child`) is fine.

The app's root is the body's last child, so an element added to the body (a tooltip, a menu, a
toast) changes the root's siblings. On dev, on a 600-reply thread, adding a `<div>` to the body
costs 0.2 ms of style work. With any one of the three corner rules of the copied `ComposerBanner`
that `app.css` leaves out, it costs 108-143 ms, and long scrolls drop frames each time a tooltip
opens or closes. With one empty element after the app, it costs 0.1 ms even with the rule.

- `app.css` leaves those three rules out with `@source not inline(...)`. They match nothing in the
  app, so that costs nothing.
- `styles/selectors.test.ts` builds `app.css` with Tailwind and fails on a selector of that shape,
  unless its list of selectors checked to match only low in the page names it, with the reason.
- That list holds two more corner rules of `ComposerBanner`. Their `:first-child` tests only a
  banner row and the banner's own first child. On a 21,700-element test page with the built CSS
  and the app as the body's last child, opened as a file in headless Chrome, adding an element at
  the body's end or start, or at a list's start, costs the same with them as without (0-0.1 ms).
  On the same page, one of the left-out rules makes adding at the body's end cost 15-39 ms.

## Chat text and the composer

`chat.css` is after `t3code@cba2f06 apps/web/src/index.css` (its `.chat-markdown`,
`.composer-tiptap` and chat lane rules).

- **Lanes**: `.chat-content-lane` centers thread and task chat replies at `--chat-content-max-width`;
  `.chat-composer-lane`, `.chat-banner-lane` and `.chat-scroll-to-bottom` line up with it.
- **Message text**: the `Markdown` component adds `.chat-markdown`. It styles headings, lists
  (nested lists change their markers), task lists, links, quotes, inline code, Streamdown's code
  blocks and tables.
- **The composer's editor**: `.composer-tiptap` styles Tiptap's paragraphs, lists and code,
  the placeholder (`.is-editor-empty` with `data-placeholder`) and the mention chip
  (`[data-type="mention"]` or `.composer-mention`).
- **The task description editor**: it also has `.composer-tiptap`; `.description-editor` adds
  checklists with tickable boxes, inline images of the task's files, the upload placeholder,
  the `#12` look, and `.description-raw` (blocks) and `.description-raw-inline` for Markdown the
  editor keeps as written.
- **Jump to a message**: `animate-message-flash` (4 s) lights the row in the warning color,
  holds it for the first 40% and fades out, as Slack's jump does.

## Avatars (Proposed, P96)

`components/avatar.tsx` draws people as round initials on one of 12 tones, hashed from the
actor ID. Agents and services share a bot icon on a rounded-square tile (8px radius at 32px).
Their name selects a stable tint from lime through fuchsia, avoiding error-like red and amber.

A person's initial is the first letter of their display name ("Q" for QA Tester), not of their
handle. On board pages the names come from the board's people (the board layout fills
`AvatarNamesContext`), and until they load the circle shows no letter. Elsewhere (Settings, the
chat, file pages) an avatar takes the name its caller passes (`displayName`: Settings → People,
Account and the user menu do), or else the handle's first letter at once. Initials use weight 600,
line-height 1 and cap-height trimming where supported. The 16, 20,
24, 32 and 40px avatars use 10, 10, 11, 12 and 14px text. Stacks overlap by 6px, with a 2px
ring matching `--row-bg` or the page background. They show up to three faces by default,
then a neutral +N disc of the same size that touches the last face without overlapping it, so
the "+" stays readable. Set `showOverflow={false}` when a caller supplies its own count.

## Where we differ from T3

These are the values in the web app that differ from T3. The reference is
`t3code@cba2f06 apps/web/src/index.css`, read on 2026-12-08. Owned files use
kebab-case names. Copied and ported T3 files keep T3's names and exports
(Decided, [D90](../design/decisions.md#d90)).

| Token or rule                                                                                                         | T3 value                                                                             | Factory value                                                                                         | Reason                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `--font-sans`                                                                                                         | `-apple-system`, BlinkMacSystemFont, Inter Variable, Segoe UI, system-ui, sans-serif | The same, then Apple Color Emoji, Segoe UI Emoji, Segoe UI Symbol, Noto Color Emoji and Factory Emoji | Emoji draw in color on systems without a color emoji font ([P105](../design/decisions.md#p105)).                       |
| `--font-emoji` (ours)                                                                                                 | None                                                                                 | Apple, Segoe and Noto Color Emoji, Factory Emoji                                                      | Reactions and the emoji picker never fall back to a text font's symbols.                                               |
| `--muted-foreground`, light, in the root and sidebar (`--sidebar-muted-foreground` follows)                           | zinc-500, `#71717b`                                                                  | `#6b6b73`                                                                                             | Muted text clears 4.5:1 on the canvas, the sidebar and the accent.                                                     |
| `--placeholder`                                                                                                       | `var(--muted-foreground)`                                                            | `#8a8a90` light, `#8a8a8f` dark                                                                       | Muted text is darker here for contrast, so placeholders keep their own lighter value and still look empty.             |
| `--selection-surface` (ours)                                                                                          | None                                                                                 | Primary at 6% over the background (16% over the card in dark, so it lifts instead of darkening)       | Selected task, message, topic and activity rows. T3 has selection tokens only for the sidebar.                         |
| `--animate-message-flash` (ours, `chat.css`)                                                                          | None                                                                                 | `message-flash 2.5s ease-out`                                                                         | Lights up a message you jump to.                                                                                       |
| `.header-scroll-fade` (ours; T3's `topbar-scroll-fade` stays too)                                                     | `topbar-scroll-fade` mask                                                            | An eased top fade, combined with the message scroller's bottom fade                                   | A glyph at the header edge fades out instead of being cut, and the scrollbar lane stays opaque.                        |
| `--panel-animation-duration`, `--font-size-code`, `--workspace-titlebar-content-left`, `--chat-composer-drawer-inset` | Set at run time from settings or by the component                                    | Fixed in `theme.css`: 180ms, 13px, the computed default and 0px                                       | The web app has no client settings yet (the stand-in is `client-settings.ts`). The names match, so T3 code reads them. |
| Avatar tones (`components/avatar.tsx`)                                                                                | No avatar component                                                                  | 12 hashed tones: palette 100 and 700 in light; palette 400 at 22% over the background in dark         | People and agents on the board have no pictures ([P96](../design/decisions.md#p96)), and T3 has no avatar to follow.   |
| `chat.css` inline code                                                                                                | `0.85em` text, `0.35em` padding                                                      | 12px text, 3px padding                                                                                | Tuned for the board's chat ([D74](../design/decisions.md#d74)); review against T3 when its chat is ported.             |
| `chat.css` strong text                                                                                                | Weight 700                                                                           | Weight 600                                                                                            | Tuned for the board's chat ([D74](../design/decisions.md#d74)); review against T3 when its chat is ported.             |
| `chat.css` block spacing                                                                                              | `0.65rem` margins                                                                    | 8px between blocks                                                                                    | Tuned for the board's chat ([D74](../design/decisions.md#d74)); review against T3 when its chat is ported.             |
| Markdown table controls                                                                                               | T3's table wrapper and plain table                                                   | Streamdown's table controls                                                                           | Tuned for the board's chat ([D74](../design/decisions.md#d74)); review against T3 when its chat is ported.             |
| Markdown task-list items                                                                                              | Plain input                                                                          | T3's Checkbox                                                                                         | Tuned for the board's chat ([D74](../design/decisions.md#d74)); review against T3 when its chat is ported.             |

**Left out on purpose:**

- Branding: the named themes and the `data-theme-id` rules, the stage art (`--stage-*`,
  `--sidebar-stage-fade`) and the ultrathink spectrum.
- Desktop client rules for Electron and WCO (`--desktop-window-right-resize-inset`,
  `--native-titlebar-height`, `--workspace-controls-right` and the `.wco` geometry).
- Tokens for diffs, terminal output, agent timelines, guest views, updates and settings sliders.
  Use T3 Code's token values when adding the corresponding feature (Decided, D87).

## Restyle guard (D92)

`pnpm lint` runs T3 Code's `shadcn/no-restyle` rule from `@shadcn/lint` 0.1.5 as a warning
(Decided, [D92](../design/decisions.md#d92)). A call site may add only layout classes, such as
`mt-4`, `w-full` or `shrink-0`, to a copied T3 Code primitive (an import from
`packages/ui/src/vendor/t3code/components/ui`). Color, type, spacing, shape, effects and motion
stay in the primitive and its variants. The rule covers `apps/factory/src` and the owned code
in `packages/ui/src`. Its settings are in `.oxlintrc.json`, after
`t3code@cba2f06 vite.config.ts` without its `CollapsibleTrigger` contract.

## Avoid

- Keep T3 Code's themed selectors (`data-theme-id=…`), named themes, stage art and wordmark
  out of the web app's CSS (Decided, D73).
- Keep desktop-only rules out of `theme.css`.

The full inventory, taken from the vendored files, is in
[`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md#what-the-host-app-must-provide).
