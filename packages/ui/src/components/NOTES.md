# Owned component copies

These files were copied once from shadcn/ui and coss ui registries on 2026-12-06 (D58). They
are ours: edit them like any other code. There is no sync script and no upstream to follow. If
the registry changes and we want the change, read their diff and apply it by hand, then add a
row below.

Licenses: [LICENSES.md](./LICENSES.md) (MIT, shadcn/ui and coss ui). Each file starts with a
header naming its source URL, fetch date and the first 16 hex digits of the registry JSON's
sha256.

## Provenance

| Our file                        | Registry item                                                                          | Source URL                                                         | sha256 (first 16)  |
| ------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------ |
| `agent/attachment.tsx`          | shadcn `attachment` (base-mira)                                                        | https://ui.shadcn.com/r/styles/base-mira/attachment.json           | `3bc922560275f0f0` |
| `agent/bubble.tsx`              | shadcn `bubble` (base-mira)                                                            | https://ui.shadcn.com/r/styles/base-mira/bubble.json               | `5d16b6dcdafe7e53` |
| `agent/code-block.tsx`          | shadcn `code-block` (base-mira)                                                        | https://ui.shadcn.com/r/styles/base-mira/code-block.json           | `948ad2e0b21ccfe2` |
| `agent/use-highlighted-code.ts` | shadcn `use-highlighted-code` (base-mira)                                              | https://ui.shadcn.com/r/styles/base-mira/use-highlighted-code.json | `2112a9cd285d71e9` |
| `agent/highlighter.tsx`         | the same item, file `lib/highlighter.tsx`                                              | https://ui.shadcn.com/r/styles/base-mira/use-highlighted-code.json | `2112a9cd285d71e9` |
| `agent/item.tsx`                | shadcn `item` (base-mira)                                                              | https://ui.shadcn.com/r/styles/base-mira/item.json                 | `3beb7be0d50598f9` |
| `agent/marker.tsx`              | shadcn `marker` (base-mira)                                                            | https://ui.shadcn.com/r/styles/base-mira/marker.json               | `67b85330eb8bf557` |
| `agent/message.tsx`             | shadcn `message` (base-mira)                                                           | https://ui.shadcn.com/r/styles/base-mira/message.json              | `f167d470562257f1` |
| `agent/message-scroller.tsx`    | shadcn `message-scroller` (base-mira)                                                  | https://ui.shadcn.com/r/styles/base-mira/message-scroller.json     | `86e4b045c051c313` |
| `agent/questionnaire.tsx`       | shadcn `questionnaire` (base-mira)                                                     | https://ui.shadcn.com/r/styles/base-mira/questionnaire.json        | `67a89bad4b934b67` |
| `agent/trace.tsx`               | shadcn `trace` (base-mira)                                                             | https://ui.shadcn.com/r/styles/base-mira/trace.json                | `eb0e8089f77df088` |
| `toast.tsx`                     | coss ui `toast`                                                                        | https://coss.com/ui/r/toast.json                                   | `17f22852905be5e4` |
| `../styles/agent.css`           | npm `shadcn@4.24.1` `dist/tailwind.css` lines 97–637; coss `toast` `cssVars` and `css` | see the file's header                                              | in the header      |

## Edits since the copy

Made by the copy step, in every file:

- A four-line provenance header.
- Imports rewritten to our tree: `cn` and `@/registry/*/lib/utils` → `packages/ui/src/lib/utils`;
  the registry's `button`, `collapsible` and `separator` → the vendored T3 Code primitives in
  `vendor/t3code/components/ui/`; `highlighter` and `use-highlighted-code` → the local files.
- shadcn's `<IconPlaceholder lucide="X" />` → the `X` icon from `lucide-react` (`code-block`:
  `CheckIcon`, `CopyIcon`; `message-scroller`: `ArrowDownIcon`; `questionnaire`: `CheckIcon`;
  `trace`: `ChevronRightIcon`).
- Formatted with oxfmt (D54).

Made by hand afterwards:

| File                    | Edit                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Why                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `agent/highlighter.tsx` | Passes `grammarState` only when it is defined.                                                                                                                                                                                                                                                                                                                                                                                                        | `exactOptionalPropertyTypes` (set in `packages/ui/tsconfig.json`).                 |
| `agent/highlighter.tsx` | Token spans are keyed by `token.offset`, not the array index.                                                                                                                                                                                                                                                                                                                                                                                         | oxlint `react/no-array-index-key`; offsets are unique within a line.               |
| `agent/code-block.tsx`  | An `oxlint-disable-next-line react/no-array-index-key` comment, with the reason, on the line-number map.                                                                                                                                                                                                                                                                                                                                              | The lines of a static code string never reorder; the index is the line's identity. |
| `toast.tsx`             | `type`, `updateKey` and the four `portalProps` props are typed `… \| undefined`.                                                                                                                                                                                                                                                                                                                                                                      | `exactOptionalPropertyTypes`: Base UI passes `undefined` through.                  |
| `toast.tsx`             | T3 Code's look (D73), after `t3code@cba2f06 apps/web/src/components/ui/toast.tsx`: default position `top-right`; viewport `z-100`, top toasts sit under the 52px header (`--toast-header-offset`); stacked and anchored toasts use `dropdown-glass` with `shadow-xl shadow-black/25` and no border; a round close button on the top-right corner ("Dismiss notification"), hidden on toasts stacked behind the front one; anchored toasts at `z-100`. | The board uses T3 Code's style and design (D73). The exports are unchanged.        |

## Our own components

Written for Factory, not copied: no registry and no sync script.

| Our file           | What it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `markdown.tsx`     | Board messages: Streamdown with the hardened config. Text with no Markdown or HTML syntax takes a fast path (`PlainMarkdown`, `isPlainText`) that renders the same markup without the parser; `apps/factory/src/components/message-text.test.tsx` checks both paths match. rehype-raw runs only for text with a `<`.                                                                                                                                                                             |
| `markdown-code.ts` | A Streamdown code highlighter with the shape of `@streamdown/code` that loads it (and Shiki) on the first highlight. `markdown.tsx` passes it only to text with a fenced code block. Its language list is Shiki 4.6's `bundledLanguages` keys; the same test checks it against the real plugin.                                                                                                                                                                                                  |
| `app-modal.tsx`    | `AppModal` and `AppModalClose`: the large modal for the Settings popup and the Channel settings popup, after `t3code@cba2f06 apps/web/src/components/AppRouteModal.tsx` (same viewport and popup classes, backdrop press that starts and ends outside, held-Esc repeats ignored, fields blurred before close, focus back to the opener only after a keyboard close). The caller owns `open`; there is no router, command palette, native titlebar or voice indicator. Sizes: `page` and `panel`. |

## Known differences from the registry

- The registry's components were drawn against shadcn's own `button`. Ours use T3 Code's
  vendored button, which has the same variant and size names the copies use (they typecheck)
  but a different look. Check spacing when the first screen uses them.
- The components need two CSS utilities and the toast animations from
  [`../styles/agent.css`](../styles/agent.css), and the shadcn theme variables (P49):
  `--background`, `--foreground`, `--primary`, `--secondary`, `--muted`, `--popover`,
  `--radius-*`.
- `message-scroller` and `questionnaire` wrap headless primitives from `@shadcn/react`
  (pinned `0.3.1`), a dependency, not a copy.
