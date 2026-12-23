# `packages/ui` inventory

`apps/factory` imports UI from this package. The package has no `exports` field, so an app imports files by path:
`@birdwatch/factory-ui/src/...`.

## `src/vendor/t3code/`: copied from T3 Code

**Decided (D7, D51, D52, D54).** The sync script manages 77 T3 Code files in 8 file sets, all
pinned at `cba2f06`. They use upstream's formatting and lint rules. Use `pnpm upstream` to
sync them. See [11](../design/11-upstream-vendoring.md) and the
[vendor notes](../../vendor/t3code/NOTES.md) for the local edits and source paths.

| File set                 | Files | Use it for                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------ | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ui-primitives`          | 35    | `components/ui/*`: buttons, dialogs, menus, popovers, selects, tooltips, combobox, command palette, sheet, inputs, table, toggles and more, on `@base-ui/react`.                                                                                                                                                                                                                                                                                   |
| `app-shell`              | 9     | `components/ui/sidebar` and `sidebarState` (the resizable, collapsible sidebar), `threadSidebarWidth`, `WorkspacePageHeader`, `WorkspaceBreadcrumb`, `WorkspacePageContainer`, `workspaceTitlebar`, `CommandPaletteContent` (the quick switcher's list), `settings/SettingsGroup`. Rules for using the sidebar with server rendering are in `vendor/t3code/NOTES.md`.                                                                              |
| `ui-helpers`             | 4     | `useCommitOnBlur` and `lib/{observeResize,safePolygon,visibleAnimation}`.                                                                                                                                                                                                                                                                                                                                                                          |
| `timeline-helpers`       | 8     | `ThreadDetailsSection` (a titled section in a side panel), `TimelineSystemDivider`, `TimelineOverlays` (`ScrollToEndButton`, a file-drop overlay), `workspaceFileDrop` (file-drag handlers that skip folders), and the clock hooks `useNowSecond`, `useNowMinute`, `useDeadline` (`useDeadlinePassed`, `useNowAfter`), `useDelayedStatus` (show a status only after a delay).                                                                      |
| `composer-helpers`       | 10    | `ComposerSurface` (the composer card; one recorded local edit), `ComposerCommandMenuLayer` and `composerMenuHighlight` (the `@` and `:` menus), `ReadOnlyComposerBar` (shown instead of the composer when you may not post), `ComposerBanner` and `ComposerBannerStack` (notices above the composer), `ComposerControl` (the small controls row), `ComposerPromptLengthValidation`, type-to-focus (`composerFocusRedirect`), `surfaceShortcutKey`. |
| `generic-helpers`        | 7     | `RenderErrorBoundary`, `announce` (screen-reader announcements), `useMediaQuery`, `useResizeDrag`, `useStableCallback`, `documentActivity`, `sidebarTree`.                                                                                                                                                                                                                                                                                         |
| `media-helpers`          | 2     | `middleTruncateAttachmentName` (`composerInlineChip`: a long file name cut in the middle, keeping its end) and `prepareVideoFirstFrame` (`videoFirstFrame`: seek a paused video a little, so it shows its first frame). Used by the files components in `apps/factory/src/features/files/`.                                                                                                                                                        |
| `client-runtime-helpers` | 2     | In `client-runtime/`: `clock` (server clock offset, second and minute ticks, deadlines), `delayedStatus`.                                                                                                                                                                                                                                                                                                                                          |

Things to know when you use them:

- They expect T3 Code's CSS variables and utilities. See [styling.md](./styling.md).
- User-facing text goes through the English-only `i18n.ts` stand-in. Their copy is T3's
  wording; read it before you ship it.
- `WorkspacePageHeader` uses T3's `drag-region` utility and `wco:` variant for desktop window
  controls. Without them those classes do nothing, which is right for a browser tab.
- T3 Code builds with the React Compiler and its lint rules ban manual `useMemo` and
  `useCallback`. The copies work without the compiler but re-render more.

## `src/components/`: owned copies (D58)

**Decided (D58).** We maintain these owned copies from the shadcn/ui registry (style `base-mira`)
and coss ui. Keep only the copies the app uses. Edit them directly and record each edit in
[`NOTES.md`](../../packages/ui/src/components/NOTES.md). The notes hold each file's source
URL, fetch date and hash. [`LICENSES.md`](../../packages/ui/src/components/LICENSES.md)
holds the MIT texts.

| File                         | What it is                                                                                                                              | Depends on                                                            |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `agent/message-scroller.tsx` | A scroll container that follows new output, keeps its anchor on prepend, and jumps to a message. Renders every row (no virtualization). | `@shadcn/react/message-scroller`                                      |
| `toast.tsx`                  | coss ui's toast on Base UI (`ToastProvider`, `AnchoredToastProvider`): stacked, swipe to dismiss, success and error animations.         | `@base-ui/react/toast`, T3 `buttonVariants`, keyframes in `agent.css` |

`toast` uses the vendored T3 Code `buttonVariants`. Its variant and size names match the
ones the registry toast expects.

## `src/components/markdown.tsx`: ours

**Decided (D58).** The `Markdown` component renders board messages with Streamdown and the hardened
config in [libraries.md](./libraries.md#streamdown-markdown). Its props are `children` (the text), `origin`
(the app's own origin, the only origin images may load from), `renderMention` (draws a chip for
an actor ID written `@[actor]`), an optional `renderThreadLink` (draws `#12` as a link; the app
passes one that uses its router) and an optional `className`. Mentions and `#n` links are never
made inside code or links. The app calls it through `MessageText`
(`apps/factory/src/components/message-text.tsx`). It also exports `RichMarkdown` (the Streamdown
path), `PlainMarkdown` and `isPlainText` (the fast path for text with no Markdown); see
[libraries.md](./libraries.md#streamdown-markdown). `markdown-code.ts` is the code highlighter
that loads `@streamdown/code` on its first use, and waits offline. `code-block-frame.tsx` draws
Streamdown's code block frame (the language row, Download and Copy, line numbers in the code's
font) for the task description editor's code blocks, so they match the read-only view. A wide
line scrolls only the code: in the read-only view the block's body scrolls and each line number
sticks to its start edge (`chat.css`); in the editor the code's `pre` scrolls beside the column of
numbers and reaches the block's end border, and the body around them clips instead of scrolling.
In dark mode the block's colour is nearly clear, so what lies under it shows through. The strip
behind its line numbers is solid and paints the block's colour over the row's (`--row-bg`) and
over what lies under the row (`--code-block-under` in `chat.css`): the page's grain by default,
the page colour alone in the thread panel and the description history window, which have no
grain.
A code block's Copy tells screen readers it worked: `RichMarkdown` keeps a polite status line
(`role="status"`) after text with code, which says "Copied" for 2 seconds after each copy.
Streamdown's own "Copied" region appears together with its text, right after the Copy button,
and most screen readers do not read a region that appears that way. `chat.css` hides that region
with `display: none`, which takes it out of the accessibility tree, so no screen reader says
"Copied" twice. `markdown-copy.test.tsx` clicks Copy in a DOM (jsdom) and checks that the status
line says "Copied" and is the only "Copied" left in the accessibility tree, so a Streamdown
upgrade that drops `onCopy` or moves its own region fails a test.
`scroll-region.ts` makes a code block that scrolls sideways reachable by keyboard: while its lines
are wider than the block, the element that scrolls gets `tabindex="0"`, the region role and a name
such as "Code, ts", and it loses them once the lines fit. Where two texts show side by side
(`data-code-place`, as in the description history), the name says which one and counts blocks of
one language there: "Code, ts, Before". `RichMarkdown` marks Streamdown's code
blocks this way when they come within half a screen of view, checking the blocks a change touched
once per frame, so blocks the browser skips drawing far off screen are not measured. Streamdown
draws a block's body again once its highlighter's code has loaded; the new body takes the old
one's scroll position and keyboard focus. The description editor marks its own code blocks, with
the tab stop only while the editor does not have focus: in the editor the caret is how the
keyboard scrolls a code block. When the editor takes over from the read-only view, its code
blocks keep the read-only blocks' scroll. A block whose code had keyboard focus gets the caret
where its code shows: at its visible left edge, on the first line from the top of what shows
that reaches it. When no line that shows reaches that edge, the caret goes to the block's start
and the code scrolls back to it. A block whose Download or Copy button had focus gives focus to the editor's
same button (`code-carry.ts`). While the caret moves in a code block, the block scrolls
sideways to keep it in view (`editor-code-carry.ts`).

## `src/components/app-modal.tsx`: ours

**Decided (D91).** `AppModal` follows T3 Code's `AppRouteModal`. The file cites it with an
`After` comment. It exports `AppModal({ label,
open, onOpenChange, onOpenChangeComplete?, size?: "page" | "content" | "panel", children })` and
`AppModalClose()`. It closes only on a press that starts and ends on the backdrop, ignores a
held Esc, and returns focus to the opener after a keyboard close. Settings uses the `content` size
and channel settings the `panel` size.

## `src/styles/agent.css`: owned CSS

The stylesheet supplies shadcn's `scroll-fade-t` and `scroll-fade-b` utilities and the coss ui
toast keyframes. The fade utilities come from `dist/tailwind.css` in `shadcn@4.24.1`.
See the [source notes](../../packages/ui/src/components/NOTES.md#provenance) (read 2026-12-06).
The owned CSS keeps the shadcn CLI and its dependencies out of the app. Import it once in
the app's CSS, after Tailwind:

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
| `contracts.ts`             | `@t3tools/contracts`               | `EnvironmentId = string`.                                                               |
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
