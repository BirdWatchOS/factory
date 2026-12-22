# Owned component copies

**Decided (D58).** Factory owns and edits these copies from the shadcn/ui and coss ui
registries. To take a registry change, read its diff, apply it by hand and record the edit below.

Licenses: [LICENSES.md](./LICENSES.md) (MIT, shadcn/ui and coss ui). Each file starts with a
header naming its source URL, fetch date and the first 16 hex digits of the registry JSON's
sha256.

## Provenance

| Our file                     | Registry item                                                                                                                   | Source URL                                                     | sha256 (first 16)  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------ |
| `agent/message-scroller.tsx` | shadcn `message-scroller` (base-mira)                                                                                           | https://ui.shadcn.com/r/styles/base-mira/message-scroller.json | `86e4b045c051c313` |
| `toast.tsx`                  | coss ui `toast`                                                                                                                 | https://coss.com/ui/r/toast.json                               | `17f22852905be5e4` |
| `../styles/agent.css`        | npm `shadcn@4.24.1` `dist/tailwind.css` lines 97–637 (only the top and bottom fades are kept); coss `toast` `cssVars` and `css` | see the file's header                                          | in the header      |

## Edits to owned copies

The copies have four-line provenance headers and use Factory's import paths. For example,
`cn` comes from `packages/ui/src/lib/utils`. They use oxfmt (Decided, D54).

| File                         | Edit                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Why                                                                                                                                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toast.tsx`                  | `type`, `updateKey` and the four `portalProps` props are typed `… \| undefined`.                                                                                                                                                                                                                                                                                                                                                                      | `exactOptionalPropertyTypes`: Base UI passes `undefined` through.                                                                                                                                                                                                |
| `toast.tsx`                  | T3 Code's look (D73), after `t3code@cba2f06 apps/web/src/components/ui/toast.tsx`: default position `top-right`; viewport `z-100`, top toasts sit under the 52px header (`--toast-header-offset`); stacked and anchored toasts use `dropdown-glass` with `shadow-xl shadow-black/25` and no border; a round close button on the top-right corner ("Dismiss notification"), hidden on toasts stacked behind the front one; anchored toasts at `z-100`. | The board uses T3 Code's style and design (D73).                                                                                                                                                                                                                 |
| `toast.tsx`                  | Top toasts sit at `--toast-top` from the top of the window, and right-corner toasts at `--toast-right` from its right edge, when a page sets them on the root element (2026-12-21).                                                                                                                                                                                                                                                                   | The Tasks page puts its toasts in the top bar beside its buttons when they fit there, else at the bottom right of the page, left of the right panel, so they cover no group's + button, toolbar button or panel control (`apps/factory/src/lib/toast-place.ts`). |
| `toast.tsx`                  | The anchored toasts' viewport is labelled "Nearby notifications" (2026-12-20).                                                                                                                                                                                                                                                                                                                                                                        | Base UI names every toast viewport "Notifications", and two regions with one name fail axe's landmark-unique rule.                                                                                                                                               |
| `toast.tsx`                  | Removed the last line, `export { Toast as ToastPrimitive }` (2026-12-12).                                                                                                                                                                                                                                                                                                                                                                             | Nothing imported it.                                                                                                                                                                                                                                             |
| `agent/message-scroller.tsx` | Removed `MessageScrollerButton`, its export and its `ArrowDownIcon` and `button` imports (2026-12-12).                                                                                                                                                                                                                                                                                                                                                | Nothing used it: the app's scroll-to-end control is T3 Code's `TimelineOverlays`.                                                                                                                                                                                |
| `../styles/agent.css`        | Kept only `scroll-fade-t`, `scroll-fade-b` and what they need (2026-12-12). Removed the start and end properties and keyframes, `scroll-fade`, `scroll-fade-x`, `scroll-fade-y`, `scroll-fade-l`, `scroll-fade-r`, `scroll-fade-s`, `scroll-fade-e`, the size utilities and `scroll-fade-none`.                                                                                                                                                       | Nothing used them.                                                                                                                                                                                                                                               |

## Our own components

Factory maintains these components directly.

| Our file               | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `markdown.tsx`         | Board messages: Streamdown with the hardened config. Text with no Markdown or HTML syntax takes a fast path (`PlainMarkdown`, `isPlainText`) that renders the same markup without the parser; `apps/factory/src/components/message-text.test.tsx` checks both paths match. rehype-raw runs only for text with a `<`. An image of the app's own files (`/api/files/...`) renders as a plain link with its alt text (files belong in a message's attachments), except files in `inlineFiles` (a task description's own files), which render inline with `renderFileImage`; `message-text.test.tsx` checks both.                                                                                                                                                                                                                                                                                   |
| `markdown-code.ts`     | A Streamdown code highlighter with the shape of `@streamdown/code` that loads Shiki on the first highlight. `markdown.tsx` passes it only to text with a fenced code block. It highlights as the plugin does (a test compares the tokens), in Shiki's synchronous core, so once a language and the themes have loaded, new code in it is highlighted at once (`highlightNow`); `warmCodeHighlighter` loads that code early: a task's panel passes it the languages of its description's code blocks (`fencedLanguages`) and waits for it briefly (`apps/factory/src/features/tasks/description/code-wait.tsx`). Its language list is Shiki 4.6's `bundledLanguages` keys; the same test checks it against the real plugin. It waits offline and forgets a failed load, because the plugin keeps one until a reload; `apps/factory/src/components/code-highlighter-offline.test.ts` checks both. |
| `code-block-frame.tsx` | Streamdown's code block frame (its container, language row, Download and Copy buttons, and numbered lines, with Streamdown 2.8.1's class names) for code Streamdown does not draw: the task description editor's code blocks (`apps/factory/src/features/tasks/description/code-block-view.tsx`), and `MarkdownCodeBlock`, which `markdown.tsx` passes to Streamdown as the renderer of every language the highlighter knows, so a block paints in its colours on its first frame when the highlighter has them (Streamdown's own block draws plain code first). The host CSS (`chat.css`) styles them alike, so the editor swaps in for the read-only view without the block changing height. Check the class names when Streamdown changes; `message-text.test.tsx` checks `MarkdownCodeBlock` draws Streamdown's markup.                                                                     |
| `app-modal.tsx`        | `AppModal` and `AppModalClose`: the large modal for the Channel settings popup, after `t3code@cba2f06 apps/web/src/components/AppRouteModal.tsx` (same viewport and popup classes, backdrop press that starts and ends outside, held-Esc repeats ignored, fields blurred before close, focus back to the opener only after a keyboard close). The caller owns `open`; there is no router, command palette, native titlebar or voice indicator. Sizes include `page` and `panel`.                                                                                                                                                                                                                                                                                                                                                                                                                |

### Markdown chrome (2026-12-08)

`markdown.tsx` renders tables with Streamdown's `TableCopyDropdown` after the table, keeping
Copy without Download or Fullscreen. Tables have no height cap; the host `chat.css` removes
Streamdown's wrapper card and keeps horizontal overflow inside the table's scroll viewport.
The wrapper reserves a 28px gutter at the inline end for the 24px copy control, shown on hover
or focus, so it never covers cells or adds a blank row. Task-list inputs keep their native
read-only checkbox semantics, each named after its item's own text (without nested items; a
rehype step after the sanitizer sets it), or "Checklist item" when the item has no text, so a
read-only box is no unnamed control,
and render T3's `CheckboxMark` for primary checked states and card unchecked states. The host CSS sets an 8px block rhythm, with the paragraph, list and table
overrides described below. Table wrappers use `width: 100%`; tables fill the scroll viewport
beside the copy-control gutter.
`InlineMarkdown` renders references without paragraphs so Inbox titles can use mention chips
inside their existing thread link.

### App modal (2026-12-08)

`app-modal.tsx` centers the `page` popup at up to 80rem wide and 60rem tall,
with T3 AppRouteModal's responsive viewport padding: 24px at `sm`, 40px at `lg`.
Phones get the whole window.
The popup follows T3 Code’s AppRouteModal look (D91): `bg-background`,
`sm:rounded-2xl`, `sm:border` and `sm:shadow-2xl/40`.
The `panel` size is capped at 48rem by 44rem. The close control is 28px.

### Toasts (2026-12-08)

`toast.tsx` follows T3 Code’s stock overlay look (D91). Stacked and anchored toasts
use `dropdown-glass` and `shadow-xl shadow-black/25`, without an added border.
Stacked and card-style anchored toasts use `rounded-lg`. Tooltip-style anchored
toasts use `rounded-md`.

## Known differences from the registry

- `toast` uses the vendored T3 Code `buttonVariants`. Its variant and size names match
  the names the registry toast expects.
- The components need the `scroll-fade-t` and `scroll-fade-b` utilities and the toast
  animations from [`../styles/agent.css`](../styles/agent.css), and the shadcn theme variables
  (P49):
  `--background`, `--foreground`, `--primary`, `--secondary`, `--muted`, `--popover`,
  `--radius-*`.
- `message-scroller` wraps the headless primitive from `@shadcn/react` (pinned `0.3.1`).

### Markdown chat polish (2026-12-08)

`markdown.tsx` applies the same spacing to parsed and plain messages: 8px paragraph
margins, 4px between list items, and 12px around tables. The first and last blocks
have no outer margins. Prose stops at 640px; tables and code keep the lane width. These utilities
explicitly override the host's unlayered markdown margins. Table cell renderers leave
type, weight and padding to the host CSS, after `t3code@cba2f06 apps/web/src/index.css`:
14px tables, 600-weight foreground headers, 0.45rem vertical cell padding, 0.55rem vertical
header padding and 0.75rem horizontal padding, with the outer columns flush to the edges.
A pure quantity-column check aligns all-numeric body columns and their headers to the
right; mixed or empty columns keep their alignment. `isExternalMarkdownLink` is exported
so inline message links and parsed Markdown share the same origin-aware tab behavior.

### Chrome border polish (2026-12-08)

The toast close control in `toast.tsx` uses `border-input`, keeping structural borders
quieter than controls.
