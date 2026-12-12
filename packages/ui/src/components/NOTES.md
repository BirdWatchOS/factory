# Owned component copies

These files were copied once from shadcn/ui and coss ui registries on 2026-12-06 (D58). They
are ours: edit them like any other code. There is no sync script and no upstream to follow. If
the registry changes and we want the change, read their diff and apply it by hand, then add a
row below.

Licenses: [LICENSES.md](./LICENSES.md) (MIT, shadcn/ui and coss ui). Each file starts with a
header naming its source URL, fetch date and the first 16 hex digits of the registry JSON's
sha256.

## Provenance

| Our file                     | Registry item                                                                                                                   | Source URL                                                     | sha256 (first 16)  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------ |
| `agent/message-scroller.tsx` | shadcn `message-scroller` (base-mira)                                                                                           | https://ui.shadcn.com/r/styles/base-mira/message-scroller.json | `86e4b045c051c313` |
| `toast.tsx`                  | coss ui `toast`                                                                                                                 | https://coss.com/ui/r/toast.json                               | `17f22852905be5e4` |
| `../styles/agent.css`        | npm `shadcn@4.24.1` `dist/tailwind.css` lines 97–637 (only the top and bottom fades are kept); coss `toast` `cssVars` and `css` | see the file's header                                          | in the header      |

### Deleted copies (2026-12-08, D93)

The ten agent copies the app never used were deleted on 2026-12-08 (D93), so no one builds on
a second component system: `agent/attachment.tsx`, `agent/bubble.tsx`, `agent/code-block.tsx`,
`agent/highlighter.tsx`, `agent/item.tsx`, `agent/marker.tsx`, `agent/message.tsx`,
`agent/questionnaire.tsx`, `agent/trace.tsx` and `agent/use-highlighted-code.ts`. Their rows
and edits were removed from this file, and the `shimmer` utilities that only `trace` and
`attachment` used were removed from `agent.css`. Their last versions are in git at commit
`281c6c0`.

## Edits since the copy

Made by the copy step, in every file:

- A four-line provenance header.
- Imports rewritten to our tree: `cn` and `@/registry/*/lib/utils` → `packages/ui/src/lib/utils`;
  the registry's `button` → the vendored T3 Code primitive in `vendor/t3code/components/ui/`.
- shadcn's `<IconPlaceholder lucide="X" />` → the `X` icon from `lucide-react`
  (`message-scroller`: `ArrowDownIcon`, removed with `MessageScrollerButton` on 2026-12-12).
- Formatted with oxfmt (D54).

Made by hand afterwards:

| File                         | Edit                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Why                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `toast.tsx`                  | `type`, `updateKey` and the four `portalProps` props are typed `… \| undefined`.                                                                                                                                                                                                                                                                                                                                                                      | `exactOptionalPropertyTypes`: Base UI passes `undefined` through.                      |
| `toast.tsx`                  | T3 Code's look (D73), after `t3code@cba2f06 apps/web/src/components/ui/toast.tsx`: default position `top-right`; viewport `z-100`, top toasts sit under the 52px header (`--toast-header-offset`); stacked and anchored toasts use `dropdown-glass` with `shadow-xl shadow-black/25` and no border; a round close button on the top-right corner ("Dismiss notification"), hidden on toasts stacked behind the front one; anchored toasts at `z-100`. | The board uses T3 Code's style and design (D73). That edit left the exports unchanged. |
| `toast.tsx`                  | Removed the last line, `export { Toast as ToastPrimitive }` (2026-12-12).                                                                                                                                                                                                                                                                                                                                                                             | Nothing imported it.                                                                   |
| `agent/message-scroller.tsx` | Removed `MessageScrollerButton`, its export and its `ArrowDownIcon` and `button` imports (2026-12-12).                                                                                                                                                                                                                                                                                                                                                | Nothing used it: the app's scroll-to-end control is T3 Code's `TimelineOverlays`.      |
| `../styles/agent.css`        | Kept only `scroll-fade-t`, `scroll-fade-b` and what they need (2026-12-12). Removed the start and end properties and keyframes, `scroll-fade`, `scroll-fade-x`, `scroll-fade-y`, `scroll-fade-l`, `scroll-fade-r`, `scroll-fade-s`, `scroll-fade-e`, the size utilities and `scroll-fade-none`.                                                                                                                                                       | Nothing used them.                                                                     |

## Our own components

Written for Factory, not copied: no registry and no sync script.

| Our file           | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `markdown.tsx`     | Board messages: Streamdown with the hardened config. Text with no Markdown or HTML syntax takes a fast path (`PlainMarkdown`, `isPlainText`) that renders the same markup without the parser; `apps/factory/src/components/message-text.test.tsx` checks both paths match. rehype-raw runs only for text with a `<`.                                                                                                                                                                             |
| `markdown-code.ts` | A Streamdown code highlighter with the shape of `@streamdown/code` that loads it (and Shiki) on the first highlight. `markdown.tsx` passes it only to text with a fenced code block. Its language list is Shiki 4.6's `bundledLanguages` keys; the same test checks it against the real plugin.                                                                                                                                                                                                  |
| `app-modal.tsx`    | `AppModal` and `AppModalClose`: the large modal for the Settings popup and the Channel settings popup, after `t3code@cba2f06 apps/web/src/components/AppRouteModal.tsx` (same viewport and popup classes, backdrop press that starts and ends outside, held-Esc repeats ignored, fields blurred before close, focus back to the opener only after a keyboard close). The caller owns `open`; there is no router, command palette, native titlebar or voice indicator. Sizes: `page` and `panel`. |

### Markdown chrome (2026-12-08)

`markdown.tsx` renders tables with Streamdown's `TableCopyDropdown` after the table, keeping
Copy without Download or Fullscreen. Tables have no height cap; the host `chat.css` removes
Streamdown's wrapper card and keeps horizontal overflow inside the table's scroll viewport.
The wrapper reserves a 28px gutter at the inline end for the 24px copy control, shown on hover
or focus, so it never covers cells or adds a blank row. Task-list inputs keep their native
read-only checkbox semantics and render T3's `CheckboxMark` for primary checked states and card
unchecked states. The host CSS sets an 8px block rhythm, with the paragraph, list and table
overrides described below. Table wrappers use `width: 100%`; tables fill the scroll viewport
beside the copy-control gutter.
`InlineMarkdown` renders references without paragraphs so Inbox titles can use mention chips
inside their existing thread link.

### App modal (2026-12-08)

`app-modal.tsx` centers the `page` popup at up to 80rem wide and 60rem tall,
with T3 AppRouteModal's responsive viewport padding: 24px at `sm`, 40px at `lg`.
Phones get the whole window. Settings alone uses the `content` size: up to 1120px
wide, automatic height, and a cap of `min(680px, 100dvh - 96px)`. Its top edge stays
where a full-height popup would start, so moving between sections changes only the bottom
edge. Its nav stretches to the popup height and its content column scrolls internally.
The popup follows T3 Code’s AppRouteModal look (D91): `bg-background`,
`sm:rounded-2xl`, `sm:border` and `sm:shadow-2xl/40`.
The `panel` size remains capped at 48rem by 44rem. Close rules, focus restoration and
nested popup behavior are unchanged; the close control is 28px.

### Toasts (2026-12-08)

`toast.tsx` follows T3 Code’s stock overlay look (D91). Stacked and anchored toasts
use `dropdown-glass` and `shadow-xl shadow-black/25`, without an added border.
Stacked and card-style anchored toasts use `rounded-lg`. Tooltip-style anchored
toasts keep `rounded-md`.

## Known differences from the registry

- The registry's `toast` was drawn against shadcn's own `button`. Ours uses T3 Code's
  vendored `buttonVariants`, which has the same variant and size names (it typechecks) but a
  different look.
- The components need the `scroll-fade-t` and `scroll-fade-b` utilities and the toast
  animations from [`../styles/agent.css`](../styles/agent.css), and the shadcn theme variables
  (P49):
  `--background`, `--foreground`, `--primary`, `--secondary`, `--muted`, `--popover`,
  `--radius-*`.
- `message-scroller` wraps a headless primitive from `@shadcn/react` (pinned `0.3.1`), a
  dependency, not a copy.

### Markdown chat polish (2026-12-08)

`markdown.tsx` now applies the same rhythm to parsed and plain messages: 8px paragraph
margins, 4px between list items, and 12px around tables, with first and last margins
removed. Prose stops at 640px; tables and code keep the lane width. These utilities
explicitly override the host's unlayered markdown margins. Table cell renderers leave
type, weight and padding to the host CSS, after `t3code@cba2f06 apps/web/src/index.css`:
14px tables, 600-weight foreground headers, 0.45rem vertical cell padding, 0.55rem vertical
header padding and 0.75rem horizontal padding, with the outer columns flush to the edges.
A pure quantity-column check aligns all-numeric body columns and their headers to the
right; mixed or empty columns keep their alignment. `isExternalMarkdownLink` is exported
so inline message links and parsed Markdown share the same origin-aware tab behavior.

### Chrome border polish (2026-12-08)

The toast close control in `toast.tsx` uses `border-input`, keeping structural borders
quieter than controls. This note also covered `agent/code-block.tsx`, deleted by D93.
