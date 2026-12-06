# T3 Code vendoring notes

Why we took each file set, what we left out, and what the copies need from us.
How the copying works: [docs/design/11-upstream-vendoring.md](../../docs/design/11-upstream-vendoring.md).

- Upstream: `github.com/pingdotgg/t3code`, MIT ([LICENSE](./LICENSE)).
- First copy: `cba2f06` (2026-12-04), on 2026-12-06. Every file set is pinned there, the seven
  added for code preparation (D60) too, so the copies match the analysis and the
  `// After t3code@cba2f06` links. The pinned commit per file set is in [lock.json](./lock.json).
- Where the copies live: `packages/ui/src/vendor/t3code/`, at the same paths below
  `apps/web/src/` as upstream, so relative imports keep their shape. Two exceptions: files from
  `packages/client-runtime/src` and `packages/shared/src` go to `client-runtime/` and `shared/`
  in that folder, and `runner-helpers` goes to `packages/runner/src/vendor/t3code/`.
- Local edits to vendored files: **one**, in `ComposerBanner.tsx` (see
  [Local edits](#local-edits)). Every other file is pristine.

## File sets

| File set                 | Files | What                                                                                                                                                                                                                                                                                               |
| ------------------------ | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ui-primitives`          | 46    | `components/ui/*`: button, dialog, menu, popover, select, tooltip, combobox, command, sheet, input, …                                                                                                                                                                                              |
| `ui-helpers`             | 6     | `components/AnimatedHeight.tsx`, `hooks/useCommitOnBlur.ts`, `lib/{color,observeResize,safePolygon,visibleAnimation}.ts`                                                                                                                                                                           |
| `diff-viewer`            | 1     | `components/diffs/DiffFileStatus.tsx`                                                                                                                                                                                                                                                              |
| `timeline-helpers`       | 8     | `components/chat/{ThreadStatusLine,TimelineOverlays,TimelineSystemDivider}.tsx`, `timelineScrollTarget.ts`; `hooks/{useDeadline,useDelayedStatus,useNowMinute,useNowSecond}.ts`                                                                                                                    |
| `composer-helpers`       | 10    | `components/chat/{ComposerBanner,ComposerBannerStack,ComposerControl,ComposerPromptLengthValidation}.tsx`, `composerFocusRedirect.ts`, `composerTypingGuard.ts`, `pendingDraftWork.ts`, `useComposerMenuState.ts`, `useComposerTypingGuard.ts`; `lib/surfaceShortcutKey.ts`                        |
| `diff-helpers`           | 8     | `components/DiffPanelShell.tsx`, `components/chat/DiffStatLabel.tsx`, `components/diffs/{DiffFileLoadingBoundary.tsx,diffHeaderClick.ts,useCodeViewFileReveal.ts,useCodeViewScrollRestore.ts}`, `lib/{diffCollapse,turnDiffTree}.ts`                                                               |
| `generic-helpers`        | 14    | `components/{RenderErrorBoundary,StartTruncatedPath}.tsx`, `components/chat/useTallEnoughToFold.ts`, `hooks/{useLiveRegion,useMediaQuery,useResizeDrag,useStableCallback}.ts`, `lib/{announce,documentActivity,editableFocus,lruCache,observeIntersection,preserveReadingPosition,sidebarTree}.ts` |
| `client-runtime-helpers` | 5     | From `packages/client-runtime/src`: `clock.ts`, `delayedStatus.ts`, `diffFileOrder.ts`, `state/pendingUserInput.ts`, `work-log/scrollAnchor.ts`                                                                                                                                                    |
| `shared-helpers`         | 3     | From `packages/shared/src`: `chatList.ts`, `proposedPlanText.ts`, `textDirection.ts`                                                                                                                                                                                                               |
| `runner-helpers`         | 1     | From `apps/server/src`: `checkpointing/Diffs.ts` (parses `git diff --numstat -z` output into per-file stats), into `packages/runner`                                                                                                                                                               |

The file lists are explicit, not globs. A new upstream file comes in only when someone adds
it to `manifest.jsonc` on purpose.

### `ui-primitives`: what we left out

We took every file in `apps/web/src/components/ui/` whose imports stay clear of app state,
Effect, `@t3tools/*` packages and branding. Left out, at `cba2f06`:

| File                                                                     | Why                                                                |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `sidebar.tsx`                                                            | Settings and local-storage hooks, `effect/Schema`, app i18n.       |
| `sidebarState.ts`                                                        | Only the sidebar uses it.                                          |
| `toast.tsx`, `toast.logic.ts`, `toastHelpers.ts`, `anchoredCopyToast.ts` | Thread routes, the composer store, `@t3tools/contracts`, app i18n. |
| `calendar.tsx`                                                           | App i18n provider and `@daypicker/react`.                          |
| `qr-code.tsx`                                                            | `@t3tools/shared/qrCode`.                                          |
| `standalone-page.tsx`                                                    | T3 wordmark and product name. Branding.                            |

Toast and sidebar are worth rebuilding ourselves, with the upstream files as references. Toast
is now coss ui's toast, copied once into `packages/ui/src/components/toast.tsx` (D58).

### Code preparation file sets (D60): what we left out

The seven sets added on 2026-12-06 take only files whose imports stay clear of app state,
Effect, routes and branding. Deliberately left out, at `cba2f06`:

| Files                                                                                                                                                                                                                                                                                                                                                                                                   | Why                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `components/chat/MessagesTimeline.tsx`, `WorkLog.tsx` and the timeline row components                                                                                                                                                                                                                                                                                                                   | App state, Effect and T3's thread model. Rebuild on our items, after these files. |
| Markdown streaming: `components/chat/{markdownStreamBlocks,markdownFragments,markdownHast.logic,markdownFindContext,markdownTextDirection,MarkdownCodeBlock.logic}.ts`, `HighlightedCodeLines.tsx`, `MarkdownDetails.tsx`, `lib/incrementalHighlighting.ts`, `apps/web/src/textDirection.ts`; from `packages/shared/src`: `markdownGithubAlerts.ts`, `markdownOrderedListNumbers.ts`, `markdownHast.ts` | Streamdown renders markdown (D58).                                                |
| `hooks/useLegendListRef.ts`                                                                                                                                                                                                                                                                                                                                                                             | Legend List waits on a measurement of our timeline (09).                          |
| `components/diffs/StyledDiffCodeView.tsx`                                                                                                                                                                                                                                                                                                                                                               | Waits on our worker provider and the `@pierre/diffs` patch (P31).                 |
| `components/chat/composerMenuHighlight.ts`, `packages/shared/src/keybindingMatching.ts`                                                                                                                                                                                                                                                                                                                 | Tied to T3's command and keybinding model.                                        |

The `@t3tools/client-runtime/*` subpaths are kebab-case aliases of camelCase files, so
`manifest.jsonc` maps the two the files use by exact prefix (`/clock`, `/delayed-status`).

### `diff-viewer`: why only one file

`StyledDiffCodeView.tsx` and `DiffFileTree.tsx` are not pristine-copyable yet:

- The viewer needs `DiffWorkerPoolProvider` (Pierre worker pool, theme, Effect), the surface
  CSS in `lib/diffRendering.ts`, and `hooks/useTheme.ts`. We need our own worker provider
  first (about 90–150 lines). Then the viewer can be vendored with stand-ins.
- The tree and `diffFileTree.logic.ts` carry `T3_PIERRE_ICONS` and theme coupling. Write
  our own, linking the upstream files as `// After t3code@<sha> <path>` comments.
- `@pierre/trees` draws the file tree (D58), with our own thin wrapper.
- We pin `@pierre/diffs` `1.7.2` in `packages/ui`, unpatched. Upstream is `1.7.0-beta.4` **with a local patch**
  (`patches/@pierre__diffs@1.7.0-beta.4.patch`). It adds subpath exports (`./types`,
  `./utils/getFiletypeFromFileName`, `./utils/parsePatchFiles`) and also fixes runtime
  behavior: drag selection in the editor, font remeasurement, row caching while scrolling
  expanded diffs, and patch parsing for file paths with spaces (upstream commits
  `37e14f5c81`, `2b348c0a18`, `bf478ca81e`). Weigh those fixes, not only the exports,
  before we depend on `@pierre/diffs`. Those fixes are not in `1.7.2`: carry them as a pnpm
  patch before the viewer ships (P31).

## Stand-ins

Upstream files we do not copy. The sync script points their imports at our own modules
(`replacements` and `importMap` in [manifest.jsonc](./manifest.jsonc)).

| Upstream import                        | Our module                               | Why                                                                                        |
| -------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------ |
| `~/lib/utils` (`cn`)                   | `packages/ui/src/lib/utils.ts`           | Upstream's file imports the composer store, contracts, Effect and i18n. Only `cn` is used. |
| `~/lib/windowControlsOverlay`          | `packages/ui/src/lib/native-titlebar.ts` | Reads T3's desktop bridge. A browser tab has no native titlebar: returns 0.                |
| `gt-react`                             | `packages/ui/src/lib/i18n.ts`            | Their translation library. English-only stand-in: source text out.                         |
| `~/env` (`isElectron`)                 | `packages/ui/src/lib/env.ts`             | Desktop-shell flag. Always `false` in the web app.                                         |
| `~/types` (`TurnDiffFileChange`)       | `packages/ui/src/lib/turn-diff-types.ts` | Upstream's file re-exports app state types. We need one shape.                             |
| `@t3tools/contracts` (`EnvironmentId`) | `packages/ui/src/lib/contracts.ts`       | A plain string until `packages/contracts` exists; then re-export from there.               |

## Brand check

`check` fails on T3 names in vendored files. Two literal texts are cut out of a line before the
check. The second, `data-theme-id=t3-chat`, lets `ComposerBanner.tsx` through the copy step
only: its T3 Chat theme selectors are then removed by hand (see [Local edits](#local-edits)).
The first (P30, Proposed): the literal text
`oxlint-disable-next-line t3code/` is cut out of a line before the check, so
`// oxlint-disable-next-line t3code/<rule>` comments pass and the rest of the line is still
checked. They name upstream's lint plugin; they are not product names or copy, and removing
them would make the files non-pristine. The
only real branding in the folder (`standalone-page.tsx`, the wordmark) is left out.

## Format and lint

The copies are formatted with oxfmt at the version T3 Code pins, with its settings (D54), so
each copy matches upstream except for the header and the rewritten import lines. `pnpm lint`
lints them with T3 Code's rules, without the unused-directive report (P32): their
`t3code/<rule>` directives name T3 Code's lint plugin, which we do not load. All 102 pass
(101 in `packages/ui`, 1 in `packages/runner`).

## Local edits

| File                                 | Edit                                                                                                                                                                | Why                                                                                                                                                            |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/chat/ComposerBanner.tsx` | Removed the `dark:[html[data-theme-id=t3-chat]_&]` line, and changed `dark:[html[data-theme-id]:not([data-theme-id=t3-chat])_&]` to `dark:[html[data-theme-id]_&]`. | The two selectors style T3 Chat's own theme (branding). `pnpm upstream status` lists the file as modified by us; on `pull`, keep this edit in the 3-way merge. |

## What the host app must provide

The primitives import no CSS. Their class names expect the host stylesheet (upstream:
`apps/web/src/index.css`) to define these. Write our own values; do not copy upstream's
palette or branding.

Inventory taken from the vendored files on 2026-12-06 (class names and `var(--…)` /
`(--…)` references).

- **React Compiler.** Upstream builds `apps/web` with it (`@vitejs/plugin-react` with
  `compiler: true`), and its lint rules ban manual `useMemo` and `useCallback`. The copies
  work without it but re-render more. Turn it on in our web app.
- **Tailwind 4**, class-based dark mode: `@custom-variant dark (&:is(.dark, .dark *));`.
  Tailwind must scan `packages/ui/src` (`@source`).
- **Base rules**: `* { @apply border-border outline-ring/50; }`. Components use bare
  `border` and `outline` classes and expect the theme's border and ring colors. Upstream
  also sets `outline-offset: -2px` on `*, ::before, ::after`, so 2px focus outlines stay
  inside controls at clipped and scroll edges.
- **Semantic colors** (`@theme`, used as `bg-*`, `text-*`, `border-*`, …): background,
  foreground, card, popover, primary, secondary, muted, accent, destructive, success, info,
  warning (each with `-foreground`), `warning-surface`, `error`, `error-foreground`,
  `error-surface`, border, input, ring, placeholder, `secondary-label`, `icon-muted`,
  `sidebar-foreground`, `sidebar-muted-foreground`, `sidebar-border`,
  `sidebar-control-surface` (alert and collapsible section header use the sidebar ones).
- **Theme tokens**: `--radius-sm` … `--radius-2xl`, `--text-2xs` and `--text-3xs` (each with its line height),
  `animate-skeleton` (with keyframes).
- **Raw variables read directly** (defining only the `@theme` color is not enough):
  `--background`, `--radius`, `--control-radius`, `--contrast-foreground`,
  `--contrast-muted-foreground`, `--contrast-accent`, `--command-shell-inset`,
  `--command-content-inset`, `--app-scrollbar-thumb`, `--app-scrollbar-thumb-hover`,
  `--z-sheet`.
- **Custom utilities**: `surface-glass`, `alert-glass`, `dialog-glass`, `dialog-backdrop`,
  `dropdown-glass`, `virtualized-scroll-fade`, `visible-animate-spin`,
  `scrollbar-gutter-stable`. Upstream builds them from `--glass-blur`, `--glass-opacity`,
  `--glass-saturation`, `--alert-glass-tint` and `--app-scrollbar-width`.
- **Global rules**: suppress focus rings on menu, select and popover popups; stack Base UI
  modal backdrops (`[data-base-ui-inert]:has(+ [data-slot$="-positioner"])`).
- **Set by the caller**: `--label` for `Badge variant="label"`.
- **Read by the code preparation copies** (D60), each with no fallback unless noted:
  `--chat-content-max-width` (`ThreadStatusLine`), `--chat-composer-drawer-inset`,
  `--surface-raised`, `--chat-composer-glass-surface` and `--chat-composer-outline` (both
  fall back), `--app-theme-input` and `--app-theme-toolbar-border` (only under
  `html[data-theme-id]`), `--workspace-topbar-height` (`DiffPanelShell`), `--error` and
  `--warning` as raw variables, and the theme tokens `--shadow-composer`, `--shadow-composer-dark`
  and `--background-image-composer-seam-above` (`ComposerBanner`; the seam token goes in
  `@theme inline` because it reads variables the banner sets on itself). `DiffPanelShell` also uses
  T3's `drag-region` utility and `wco:` variant for desktop window controls; without them those
  classes do nothing.
- **T3-specific, avoid**: `Popover variant="panel"` sizes itself from
  `--thread-details-panel-width` (T3's thread details panel, upstream `17.5rem`) with no
  fallback. Do not use that variant, or define the variable.
- **Nothing to do**: Base UI sets `--anchor-width`, `--available-*`, `--popup-width`,
  `--positioner-*`, `--transform-origin`, `--collapsible-panel-height`,
  `--scroll-area-overflow-*` and `--nested-dialogs` at runtime. The components set
  `--thumb-size`, `--fade-size`, `--viewport-inline-padding`, `--command-titlebar-height`,
  `--media-dialog-titlebar-height`, `--control-icon-color` and `--inline-button-*`
  themselves.

`cn` in `packages/ui/src/lib/utils.ts` must know the custom text sizes. Keep it in step with
the `--text-*` tokens.
