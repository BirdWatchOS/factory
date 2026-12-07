# `packages/ui` inventory

Everything in `packages/ui` on 2026-12-06, plus `src/components/markdown.tsx` and the `app-shell`
file set (2026-12-07).
`apps/factory` imports it. The package has no `exports` field, so an app imports files by path:
`@birdwatch/factory-ui/src/...`.

## `src/vendor/t3code/`: copied from T3 Code

116 files in 10 file sets, all pinned at `cba2f06`. They were copied by the sync script and are
formatted and linted like upstream. Change them only with `pnpm upstream` (see
[11](../design/11-upstream-vendoring.md)). The why, the left-out files and the two local edits
are in [`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md).

| File set                 | Files | Use it for                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------ | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ui-primitives`          | 46    | `components/ui/*`: buttons, dialogs, menus, popovers, selects, tooltips, combobox, command palette, sheet, inputs, table, toggles and more, on `@base-ui/react`.                                                                                                                                                                                                                                                                                                                                                 |
| `app-shell`              | 10    | `components/ui/sidebar` and `sidebarState` (the resizable, collapsible sidebar), `threadSidebarWidth`, `WorkspacePageHeader`, `WorkspaceBreadcrumb`, `WorkspacePageContainer`, `workspaceTitlebar`, `RightPanelSheet` (the right panel as a sheet on narrow screens), `CommandPaletteContent` (the quick switcher's list), `settings/SettingsGroup`. Rules for using the sidebar with server rendering are in `vendor/t3code/NOTES.md`.                                                                          |
| `ui-helpers`             | 6     | `AnimatedHeight.tsx`, `useCommitOnBlur`, and `lib/{color,observeResize,safePolygon,visibleAnimation}`.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `diff-viewer`            | 1     | `DiffFileStatus.tsx`: the added / modified / deleted / renamed badge.                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `timeline-helpers`       | 9     | `ThreadDetailsSection` (a titled section in a side panel), `ThreadStatusLine` (the "Working for 12s" line), `TimelineSystemDivider`, `TimelineOverlays` (`ScrollToEndButton`, a file-drop overlay), `timelineScrollTarget` (tells a user scroll from our own), and the clock hooks `useNowSecond`, `useNowMinute`, `useDeadline` (`useDeadlinePassed`, `useNowAfter`), `useDelayedStatus` (show a status only after a delay).                                                                                    |
| `composer-helpers`       | 14    | `ComposerSurface` (the composer card; one recorded local edit), `ComposerCommandMenuLayer` and `composerMenuHighlight` (the `@` and `:` menus), `ReadOnlyComposerBar` (shown instead of the composer when you may not post), `ComposerBanner` and `ComposerBannerStack` (notices above the composer), `ComposerControl` (the small controls row), `ComposerPromptLengthValidation`, type-to-focus (`composerFocusRedirect`), the typing guard, `pendingDraftWork`, `useComposerMenuState`, `surfaceShortcutKey`. |
| `diff-helpers`           | 8     | `DiffPanelShell` (panel frame, header skeleton, loading state), `DiffStatLabel` (`+12 −3`), `DiffFileLoadingBoundary`, header click rules, file reveal and scroll restore for the code view, `diffCollapse` (fold all / new files folded), `turnDiffTree` (`buildTurnDiffTree`: a turn's files as a folder tree).                                                                                                                                                                                                |
| `generic-helpers`        | 14    | `RenderErrorBoundary`, `StartTruncatedPath` (cuts long paths from the start), `useTallEnoughToFold`, `useLiveRegion` and `announce` (screen-reader announcements), `useMediaQuery`, `useResizeDrag`, `useStableCallback`, `documentActivity`, `editableFocus`, `LRUCache`, `observeIntersection`, `preserveReadingPosition`, `sidebarTree`.                                                                                                                                                                      |
| `client-runtime-helpers` | 5     | In `client-runtime/`: `clock` (server clock offset, second and minute ticks, deadlines), `delayedStatus`, `diffFileOrder` (order files for review), `state/pendingUserInput` (answer state for multi-question prompts), `work-log/scrollAnchor`.                                                                                                                                                                                                                                                                 |
| `shared-helpers`         | 3     | In `shared/`: `chatList` (anchored end space for a chat list), `proposedPlanText` (plan title and display markdown, uses `unified` + `remark-parse`), `textDirection` (RTL detection).                                                                                                                                                                                                                                                                                                                           |

Things to know when you use them:

- They expect T3 Code's CSS variables and utilities. See [styling.md](./styling.md).
- User-facing text goes through the English-only `i18n.ts` stand-in. Their copy is T3's
  wording; read it before you ship it.
- `DiffPanelShell` uses T3's `drag-region` utility and `wco:` variant for desktop window
  controls. Without them those classes do nothing, which is right for a browser tab.
- T3 Code builds with the React Compiler and its lint rules ban manual `useMemo` and
  `useCallback`. The copies work without the compiler but re-render more.

## `src/components/`: owned copies (D58)

Copied once on 2026-12-06 from the shadcn/ui registry (style `base-mira`) and coss ui. They are
ours to edit. [`NOTES.md`](../../packages/ui/src/components/NOTES.md) holds each file's source
URL, fetch date and hash, and every edit since the copy. [`LICENSES.md`](../../packages/ui/src/components/LICENSES.md)
holds the MIT texts.

| File                                                     | What it is                                                                                                                                                                                                                                  | Depends on                                                            |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `agent/trace.tsx`                                        | A row for tool calls and work steps: line, icon, title, description, and a collapsible body (`Trace`, `TraceCollapsible`, …). The title can shimmer while running.                                                                          | T3 `collapsible`, `shimmer` utility                                   |
| `agent/code-block.tsx`                                   | A code or output block: header, title, actions, copy button, content with optional line numbers, footer, and a fade at scroll edges. It does not highlight: call `useHighlightedCode` and render each line it returns in a `CodeBlockLine`. | T3 `button`, `scroll-fade` utility                                    |
| `agent/highlighter.tsx`, `agent/use-highlighted-code.ts` | Shiki on its JavaScript regex engine. Loads languages on demand. Highlights line by line and can continue from a grammar state, so a growing block need not be re-highlighted from the start.                                               | `shiki/core`, `shiki/engine/javascript`                               |
| `agent/message.tsx`                                      | Message layout: group, avatar, header, content, footer.                                                                                                                                                                                     | `cn`                                                                  |
| `agent/bubble.tsx`                                       | A chat bubble with variants, grouping and reactions.                                                                                                                                                                                        | `@base-ui/react` `useRender`                                          |
| `agent/attachment.tsx`                                   | An attachment card with media, title, description and actions, and a `state` (`uploading`, `processing`, `error`, `done`); the title shimmers while uploading or processing.                                                                | T3 `button`, `shimmer`                                                |
| `agent/marker.tsx`                                       | A small inline marker (icon and content) in the timeline.                                                                                                                                                                                   | `@base-ui/react` `useRender`                                          |
| `agent/item.tsx`                                         | A generic list item: media, title, description, actions, header, footer, separators.                                                                                                                                                        | T3 `separator`                                                        |
| `agent/questionnaire.tsx`                                | One or more questions with options, free text, order, validation and keyboard handling.                                                                                                                                                     | `@shadcn/react/questionnaire`, T3 `button`                            |
| `agent/message-scroller.tsx`                             | A scroll container that follows new output, keeps its anchor on prepend, and jumps to a message. Renders every row (no virtualization).                                                                                                     | `@shadcn/react/message-scroller`, T3 `button`                         |
| `toast.tsx`                                              | coss ui's toast on Base UI (`ToastProvider`, `AnchoredToastProvider`): stacked, swipe to dismiss, success and error animations.                                                                                                             | `@base-ui/react/toast`, T3 `buttonVariants`, keyframes in `agent.css` |

The registry versions were drawn against shadcn's own button. Ours use T3 Code's vendored
button, which has the variant and size names they use (they typecheck) but a different look.
Check spacing on the first screen that uses them.

## `src/components/markdown.tsx`: ours

Written for Factory on 2026-12-07, not copied: no `NOTES.md` row, because it is not an owned
copy. `Markdown` renders board messages with Streamdown and the hardened config in
[libraries.md](./libraries.md#streamdown-markdown) (D58). Props: `children` (the text), `origin`
(the app's own origin, the only origin images may load from), `renderMention` (draws a chip for
an actor ID written `@[actor]`), an optional `renderThreadLink` (draws `#12` as a link; the app
passes one that uses its router) and an optional `className`. Mentions and `#n` links are never
made inside code or links. The app calls it through `MessageText`
(`apps/factory/src/components/message-text.tsx`). It also exports `RichMarkdown` (the Streamdown
path), `PlainMarkdown` and `isPlainText` (the fast path for text with no Markdown); see
[libraries.md](./libraries.md#streamdown-markdown). `markdown-code.ts` is the code highlighter
that loads `@streamdown/code` on its first use.

## `src/components/app-modal.tsx`: ours

A large popup after T3 Code's route popup (`AppRouteModal`), written on 2026-12-07 with an
`After` link, because the original imports five modules of T3 Code's app. `AppModal({ label,
open, onOpenChange, onOpenChangeComplete?, size?: "page" | "panel", children })` and
`AppModalClose()`. It closes only on a press that starts and ends on the backdrop, ignores a
held Esc, and returns focus to the opener after a keyboard close. Settings uses the `page` size
and channel settings the `panel` size.

## `src/styles/agent.css`: owned CSS

The Tailwind utilities the owned copies need: shadcn's `scroll-fade` and `shimmer` (copied from
the npm package `shadcn@4.24.1`, `dist/tailwind.css`) and coss's toast keyframes. We copied
these sections instead of importing `shadcn/tailwind.css`, because that package is the shadcn
CLI and would bring its 32 dependencies. Import it once in the app's CSS, after Tailwind:

```css
@import "@birdwatch/factory-ui/src/styles/agent.css";
```

## `src/lib/`: stand-ins

Our small modules that stand in for upstream modules we did not copy. The sync script rewrites
the vendored files' imports to them (`replacements` and `importMap` in
[`manifest.jsonc`](../../vendor/t3code/manifest.jsonc)).

| File                       | Stands in for                      | What it does                                                                            |
| -------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------- |
| `utils.ts`                 | `apps/web/src/lib/utils.ts`        | `cn` (`clsx` + `tailwind-merge`, told about the custom text sizes).                     |
| `native-titlebar.ts`       | `~/lib/windowControlsOverlay`      | Always 0: a browser tab has no native titlebar.                                         |
| `i18n.ts`                  | `gt-react`                         | English only: returns the source text.                                                  |
| `env.ts`                   | `~/env`                            | `isElectron = false`.                                                                   |
| `contracts.ts`             | `@t3tools/contracts`               | `EnvironmentId = string`.                                                               |
| `turn-diff-types.ts`       | `~/types`                          | `TurnDiffFileChange`: path, kind, additions, deletions.                                 |
| `local-storage.ts`         | `~/hooks/useLocalStorage`          | Read and write JSON in `localStorage` in upstream's format; does nothing on the server. |
| `client-settings.ts`       | `~/hooks/useSettings`              | Fixed settings: panel animation 180 ms, interface font 16 px.                           |
| `schema.ts`                | `effect/Schema`                    | `Boolean`, `Finite` and `Codec`, the little the sidebar uses.                           |
| `sidebar-announcements.ts` | `~/lib/accessibilityAnnouncements` | Tells screen readers "Sidebar shown" or "Sidebar hidden".                               |

## Adding more

| You want                         | Do this                                                                                                                                         |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Another T3 Code file             | Add it to a file set in `vendor/t3code/manifest.jsonc`, run `pnpm upstream deps <set> --at cba2f06` until it reports no gaps, then `add`.       |
| Another shadcn or coss component | Copy it once, add the four-line header, map its imports to ours, add a row to `src/components/NOTES.md`, and keep `LICENSES.md` complete (D58). |
| An idea from any other project   | Write our own and link it: `// After <repo>@<sha> <path>` (D59).                                                                                |
