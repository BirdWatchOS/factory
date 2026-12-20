# T3 Code vendoring notes

Why we took each file set, what we left out, and what the copies need from us.
How the copying works: [docs/design/11-upstream-vendoring.md](../../docs/design/11-upstream-vendoring.md).

- Upstream: `github.com/pingdotgg/t3code`, MIT ([LICENSE](./LICENSE)).
- Pinned commit: `cba2f06` (2026-12-04), for every file set, so the copies match the analysis
  and the `// After t3code@cba2f06` links. The pinned commit per file set is in
  [lock.json](./lock.json).
- Where the copies live: `packages/ui/src/vendor/t3code/`, at the same paths below
  `apps/web/src/` as upstream, so relative imports keep their shape. Files from
  `packages/client-runtime/src` go to `client-runtime/` in that folder.
- Local edits to vendored files: **two**, the same edit in `ComposerBanner.tsx` and
  `ComposerSurface.tsx` (see [Local edits](#local-edits)). Every other file is pristine.
- Only files the app uses are copied. Each section below lists what its file sets leave out,
  and why.

## File sets

| File set                 | Files | What                                                                                                                                                                                                                                                        |
| ------------------------ | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ui-primitives`          | 35    | `components/ui/*`: button, dialog, menu, popover, select, tooltip, combobox, command, sheet, input, …                                                                                                                                                       |
| `ui-helpers`             | 4     | `hooks/useCommitOnBlur.ts`, `lib/{observeResize,safePolygon,visibleAnimation}.ts`                                                                                                                                                                           |
| `timeline-helpers`       | 8     | `components/chat/{ThreadDetailsSection,TimelineOverlays,TimelineSystemDivider}.tsx`, `workspaceFileDrop.ts`; `hooks/{useDeadline,useDelayedStatus,useNowMinute,useNowSecond}.ts`                                                                            |
| `composer-helpers`       | 10    | `components/chat/{ComposerBanner,ComposerBannerStack,ComposerCommandMenuLayer,ComposerControl,ComposerPromptLengthValidation,ComposerSurface,ReadOnlyComposerBar}.tsx`, `composerFocusRedirect.ts`, `composerMenuHighlight.ts`; `lib/surfaceShortcutKey.ts` |
| `generic-helpers`        | 7     | `components/RenderErrorBoundary.tsx`, `hooks/{useMediaQuery,useResizeDrag,useStableCallback}.ts`, `lib/{announce,documentActivity,sidebarTree}.ts`                                                                                                          |
| `client-runtime-helpers` | 2     | From `packages/client-runtime/src`: `clock.ts`, `delayedStatus.ts`                                                                                                                                                                                          |
| `media-helpers`          | 2     | `components/composerInlineChip.ts` (`middleTruncateAttachmentName`), `lib/videoFirstFrame.ts` (`prepareVideoFirstFrame`)                                                                                                                                    |
| `app-shell`              | 9     | `components/ui/{sidebar.tsx,sidebarState.ts}`, `components/{CommandPaletteContent,WorkspaceBreadcrumb,WorkspacePageContainer,WorkspacePageHeader}.tsx`, `components/threadSidebarWidth.ts`, `components/settings/SettingsGroup.tsx`, `workspaceTitlebar.ts` |

Eight file sets, 77 files. `timeline-helpers`, `composer-helpers`, `generic-helpers`,
`media-helpers` and `client-runtime-helpers` are the code preparation file sets (D60).

The file lists are explicit, not globs. A new upstream file comes in only when someone adds
it to `manifest.jsonc` on purpose. To copy one more file into a file set, add it to the set's
`include` and run `pnpm upstream add <file-set>`: it copies what the set selects but does not
have, at the pinned commit.

### `ui-primitives` and `ui-helpers`: what we left out

`ui-primitives` holds the files in `apps/web/src/components/ui/` that the app uses and whose
imports stay clear of app state, Effect, `@t3tools/*` packages and branding. `ui-helpers` holds
the small helpers they import. Not copied, at `cba2f06`:

| File                                                                                                                                                                                                                       | Why                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `toast.tsx`, `toast.logic.ts`, `toastHelpers.ts`, `anchoredCopyToast.ts`                                                                                                                                                   | Thread routes, the composer store, `@t3tools/contracts`, app i18n. |
| `calendar.tsx`                                                                                                                                                                                                             | App i18n provider and `@daypicker/react`.                          |
| `qr-code.tsx`                                                                                                                                                                                                              | `@t3tools/shared/qrCode`.                                          |
| `standalone-page.tsx`                                                                                                                                                                                                      | T3 wordmark and product name. Branding.                            |
| `collapsible.tsx`, `color-picker.tsx`, `discovery-list.tsx`, `draft-input.tsx`, `group.tsx`, `middle-truncate.tsx`, `number-field.tsx`, `panel-tab-close-button.tsx`, `preview-card.tsx`, `refresh-icon.tsx`, `wizard.tsx` | The app does not use them.                                         |
| `apps/web/src/components/AnimatedHeight.tsx`, `apps/web/src/lib/color.ts`                                                                                                                                                  | The app does not use them.                                         |

The app's toast is coss ui's toast, copied once into `packages/ui/src/components/toast.tsx`
(D58).

`sidebar.tsx` and `sidebarState.ts` are in `app-shell`, not in this set, because the sidebar
imports settings and local-storage hooks, `effect/Schema` and an announcement helper. They are
copied unchanged, with stand-ins for those four imports (see below).

### `app-shell`: the app frame, and the sidebar decision

**Decided (D73):** copy T3 Code's `components/ui/sidebar.tsx` unchanged, with stand-ins,
instead of rebuilding it by hand. An unchanged copy syncs with no thought; a hand rewrite of its
1,046 lines would drift.

- Its app coupling is four imports, each a [stand-in](#stand-ins): `~/hooks/useSettings`,
  `~/hooks/useLocalStorage`, `effect/Schema` and `~/lib/accessibilityAnnouncements`. Its
  `gt-react` import uses the same stand-in as the other copies. `pnpm upstream deps app-shell`
  reports no gaps.
- **How the app uses it.** The signed-in pages render in the browser (Decided, D141).
  - The browser reads the sidebar's open state and width from cookies. Pass the open state to
    `SidebarProvider` as `defaultOpen` and set `--sidebar-width` through its `style`.
  - Save the open state through `SidebarCookieSync` and the width from `resizable.onResize`.
    Leave `storageKey` unset on `SidebarProvider` and in `resizable` so cookies are the source.
  - On phones, the sidebar opens in a sheet.
- `threadSidebarWidth.ts`: `clampThreadSidebarWidth(width, min, max)` takes three numbers.
  `resolveThreadSidebarMaximumWidth(viewportWidth)` takes the browser window's width.
- The rest of the set is markup with no app state: `WorkspacePageHeader` (the 52px titlebar;
  it takes `COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS` from `workspaceTitlebar.ts`),
  `WorkspaceBreadcrumb`, `WorkspacePageContainer`, `CommandPaletteContent` (the body of the
  quick switcher) and `SettingsGroup`.
- Not copied: `components/RightPanelSheet.tsx`. The app does not use it: the board's right
  panel is its own `apps/factory/src/shell/right-panel.tsx`, on `ui/sheet`.

### Code preparation file sets (D60): what we left out

The five code preparation file sets hold only files the app uses whose imports stay clear of
app state, Effect, routes and branding. Not copied, at `cba2f06`:

| Files                                                                                                                                                                                                                                                                                                                                                                                                   | Why                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `components/chat/MessagesTimeline.tsx`, `WorkLog.tsx` and the timeline row components                                                                                                                                                                                                                                                                                                                   | App state, Effect and T3's thread model. Rebuild on our items, after these files. |
| Markdown streaming: `components/chat/{markdownStreamBlocks,markdownFragments,markdownHast.logic,markdownFindContext,markdownTextDirection,MarkdownCodeBlock.logic}.ts`, `HighlightedCodeLines.tsx`, `MarkdownDetails.tsx`, `lib/incrementalHighlighting.ts`, `apps/web/src/textDirection.ts`; from `packages/shared/src`: `markdownGithubAlerts.ts`, `markdownOrderedListNumbers.ts`, `markdownHast.ts` | Streamdown renders markdown (**Decided, D58**).                                   |
| `hooks/useLegendListRef.ts`                                                                                                                                                                                                                                                                                                                                                                             | Legend List is not installed.                                                     |
| `packages/shared/src/keybindingMatching.ts`                                                                                                                                                                                                                                                                                                                                                             | Tied to T3's keybinding model.                                                    |
| The diff panel: `components/DiffPanelShell.tsx`, `components/chat/DiffStatLabel.tsx`, `components/diffs/{DiffFileLoadingBoundary.tsx,DiffFileStatus.tsx,diffHeaderClick.ts,useCodeViewFileReveal.ts,useCodeViewScrollRestore.ts}`, `lib/{diffCollapse,turnDiffTree}.ts`                                                                                                                                 | The app has no diff panel. See [the diff viewer](#the-diff-viewer-why-it-waits).  |
| `components/diffs/StyledDiffCodeView.tsx`                                                                                                                                                                                                                                                                                                                                                               | Waits on our worker provider and the `@pierre/diffs` patch (**Proposed, P31**).   |
| `components/StartTruncatedPath.tsx`, `components/chat/{ThreadStatusLine.tsx,timelineScrollTarget.ts,useTallEnoughToFold.ts,composerTypingGuard.ts,pendingDraftWork.ts,useComposerMenuState.ts,useComposerTypingGuard.ts}`, `hooks/useLiveRegion.ts`, `lib/{editableFocus,lruCache,observeIntersection,preserveReadingPosition}.ts`                                                                      | The app does not use them.                                                        |
| From `packages/client-runtime/src`: `diffFileOrder.ts`, `state/pendingUserInput.ts`, `work-log/scrollAnchor.ts`. From `packages/shared/src`: `chatList.ts`, `proposedPlanText.ts`, `textDirection.ts`                                                                                                                                                                                                   | The app does not use them.                                                        |

`components/chat/composerMenuHighlight.ts` (in `composer-helpers`) is a pure function: which
menu item stays highlighted while the query changes. The composer's `@` and `:` menus use it.
`ComposerSurface.tsx` (one [local edit](#local-edits)), `ComposerCommandMenuLayer.tsx`,
`ReadOnlyComposerBar.tsx` and `ThreadDetailsSection.tsx` each import only copied files and
`cn`.

The `@t3tools/client-runtime/*` subpaths are kebab-case aliases of camelCase files, so
`manifest.jsonc` maps the two the files use by exact prefix (`/clock`, `/delayed-status`).

### The diff viewer: why it waits

The app has no diff panel, so the diff viewer and the panel's shell and helpers are not copied
(see the table above). Copy them when the diff panel is built, in two file sets
(**Proposed, P31**): `diff-viewer` (`DiffFileStatus.tsx`) and `diff-helpers` (the panel's shell
and helpers). Add each to `manifest.jsonc`, run `pnpm upstream deps <file-set> --at cba2f06`
until it reports no gaps, then run `pnpm upstream add <file-set> --at cba2f06`, so the set is
pinned with the others. Besides copied files and existing stand-ins, they need:

- A stand-in for `~/env` (`isElectron`, imported by `DiffPanelShell.tsx`) and one for
  `~/types` (`TurnDiffFileChange`, imported by `lib/turnDiffTree.ts`).
- `lib/observeIntersection.ts`, which `DiffFileLoadingBoundary.tsx` imports. No file set
  copies it.
- `@pierre/diffs`, which `useCodeViewFileReveal.ts` and `useCodeViewScrollRestore.ts` import
  (see below).

`StyledDiffCodeView.tsx` and `DiffFileTree.tsx` are not pristine-copyable yet:

- The viewer needs `DiffWorkerPoolProvider` (Pierre worker pool, theme, Effect), the surface
  CSS in `lib/diffRendering.ts`, and `hooks/useTheme.ts`. **Proposed (P31):** we need our own worker provider
  first (about 90–150 lines). Then the viewer can be vendored with stand-ins.
- The tree and `diffFileTree.logic.ts` carry `T3_PIERRE_ICONS` and theme coupling. **Proposed (P31):** write
  our own, linking the upstream files as `// After t3code@<sha> <path>` comments.
- **Decided (D58):** `@pierre/trees` draws the file tree, with our own thin wrapper
  (**Proposed, P31**). It is not installed: add it to `packages/ui` when the tree is built.
- `@pierre/diffs` is not installed either. **Proposed (P31):** add it at `1.7.2` when the
  viewer is built. Upstream is `1.7.0-beta.4` **with a local patch**
  (`patches/@pierre__diffs@1.7.0-beta.4.patch`). It adds subpath exports (`./types`,
  `./utils/getFiletypeFromFileName`, `./utils/parsePatchFiles`) and also fixes runtime
  behavior: drag selection in the editor, font remeasurement, row caching while scrolling
  expanded diffs, and patch parsing for file paths with spaces (upstream commits
  `37e14f5c81`, `2b348c0a18`, `bf478ca81e`). Weigh those fixes, not only the exports,
  before we depend on `@pierre/diffs`. Those fixes are not in `1.7.2`: carry them as a pnpm
  patch before the viewer ships (**Proposed, P31**).

## Stand-ins

Upstream files we do not copy. The sync script points their imports at our own modules
(`replacements` and `importMap` in [manifest.jsonc](./manifest.jsonc)).

| Upstream import                                                                                    | Our module                                     | Why                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `~/lib/utils` (`cn`)                                                                               | `packages/ui/src/lib/utils.ts`                 | Upstream's file imports the composer store, contracts, Effect and i18n. Only `cn` is used.                                                                                                                       |
| `~/lib/windowControlsOverlay`                                                                      | `packages/ui/src/lib/native-titlebar.ts`       | Reads T3's desktop bridge. A browser tab has no native titlebar: returns 0.                                                                                                                                      |
| `gt-react`                                                                                         | `packages/ui/src/lib/i18n.ts`                  | Their translation library. English-only stand-in: source text out.                                                                                                                                               |
| `@t3tools/contracts` (`EnvironmentId`)                                                             | `packages/ui/src/lib/contracts.ts`             | A plain string.                                                                                                                                                                                                  |
| `~/hooks/useLocalStorage` (`getLocalStorageItem`, `setLocalStorageItem`, `writeLocalStorageValue`) | `packages/ui/src/lib/local-storage.ts`         | Upstream is built on Effect. Same calls, JSON format and error handling. On the server, reads return null and writes do nothing. The app never passes the sidebar a `storageKey`, so in practice they never run. |
| `~/hooks/useSettings` (`useClientSettings`)                                                        | `packages/ui/src/lib/client-settings.ts`       | Upstream's settings store runs on Effect atoms and their server API. Fixed values: `panelAnimationDurationMs: 180` (keep in step with `--panel-animation-duration`) and `fontSizeInterface: 16`.                 |
| `effect/Schema` (`Boolean`, `Finite`, type `Codec`)                                                | `packages/ui/src/lib/schema.ts`                | Effect is not installed. Two small codecs for the local-storage stand-in. The `importMap` key matches the exact specifier.                                                                                       |
| `~/lib/accessibilityAnnouncements` (`announceSidebarVisibility`)                                   | `packages/ui/src/lib/sidebar-announcements.ts` | Upstream keeps its own live regions and reads its text from their message catalog. Ours says "Sidebar shown" or "Sidebar hidden" through the copied `lib/announce.ts`.                                           |

## Brand check

`check` fails on T3 names in vendored files. Two literal texts are cut out of a line before the
check. The second, `data-theme-id=t3-chat`, lets `ComposerBanner.tsx` and `ComposerSurface.tsx`
through the copy step only: their T3 Chat theme selectors are then removed by hand (see
[Local edits](#local-edits)).
The first (P30, Proposed): the literal text
`oxlint-disable-next-line t3code/` is cut out of a line before the check, so
`// oxlint-disable-next-line t3code/<rule>` comments pass and the rest of the line is still
checked. They name upstream's lint plugin; they are not product names or copy, and removing
them would make the files non-pristine. The
only real branding in the folder (`standalone-page.tsx`, the wordmark) is left out.

## Format and lint

**Decided (D54):** the copies are formatted with oxfmt at the version T3 Code pins, with its settings, so
each copy matches upstream except for the header and the rewritten import lines. `pnpm lint`
lints them with T3 Code's rules, without the unused-directive report (**Proposed, P32**): their
`t3code/<rule>` directives name T3 Code's lint plugin, which we do not load. All 74 pass, all in `packages/ui`.

## Local edits

| File                                  | Edit                                                                                                                                                                                                                              | Why                                                                                                                                                              |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `components/chat/ComposerBanner.tsx`  | Removed the `dark:[html[data-theme-id=t3-chat]_&]` line, and changed `dark:[html[data-theme-id]:not([data-theme-id=t3-chat])_&]` to `dark:[html[data-theme-id]_&]`.                                                               | The two selectors style T3 Chat's own theme (branding). `pnpm upstream status` lists the file as modified by us; on `pull`, keep this edit in the 3-way merge.   |
| `components/chat/ComposerSurface.tsx` | The same edit: removed the `dark:[html[data-theme-id=t3-chat]_&]` line in `Shell`, and changed both `dark:[html[data-theme-id]:not([data-theme-id=t3-chat])_&]` selectors on the line above it to `dark:[html[data-theme-id]_&]`. | Same as `ComposerBanner.tsx`. The file has no `t3-chat` text left. Upstream has changed this file since `cba2f06`; on `pull`, keep this edit in the 3-way merge. |

## What the host app must provide

The primitives import no CSS. Their class names expect the host stylesheet (upstream:
`apps/web/src/index.css`) to define these. **Decided (D73):** the app uses T3
Code's look and feel, palette and geometry included, but never its branding: no named themes
(such as T3 Chat's), stage art, wordmark or product copy. Our values live in
`apps/factory/src/styles/theme.css` and `chat.css`, written after `index.css` (see
[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)).

This list comes from the vendored files: their class names and their `var(--…)` and
`(--…)` references.

- **React Compiler.** Upstream builds `apps/web` with it (`@vitejs/plugin-react` with
  `compiler: true`), and its lint rules ban manual `useMemo` and `useCallback`. The copies
  work without it but re-render more. `apps/factory` turns it on.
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
  `--chat-content-max-width` (`ComposerSurface`), `--chat-composer-drawer-inset`,
  `--surface-raised`, `--chat-composer-glass-surface` and `--chat-composer-outline` (both
  fall back), `--app-theme-input` and `--app-theme-toolbar-border` (only under
  `html[data-theme-id]`), `--error` and `--warning` as raw variables, and the theme tokens `--shadow-composer`, `--shadow-composer-dark`
  and `--background-image-composer-seam-above` (`ComposerBanner`; the seam token goes in
  `@theme inline` because it reads variables the banner sets on itself).
- **Read by the `app-shell` copies, `ComposerSurface` and `ReadOnlyComposerBar`**:
  - Colors (`@theme`): `sidebar`, `sidebar-row-hover`, `sidebar-row-active`,
    `sidebar-row-selected`, besides the sidebar colors above.
  - Raw variables: `--sidebar-content-inset`, `--sidebar-control-gap`,
    `--sidebar-row-content-inset`, `--sidebar-icon-color`, `--panel-animation-duration`,
    `--workspace-topbar-height`, `--workspace-gutter-start`, `--workspace-gutter-end`,
    `--workspace-controls-left`, `--workspace-titlebar-control-size` and
    `--workspace-titlebar-control-gap`. `ComposerSurface` also reads `--card`,
    `--surface-raised`, `--chat-composer-highlight` (dark only) and the `--glass-*` variables,
    and uses the `shadow-composer` token. `--workspace-native-controls-inset` is read only with
    `reserveNativeControls` (desktop window controls); leave it unset.
  - Custom utilities: `surface-grain` (upstream `index.css` 1143-1147, built from
    `--surface-grain` and `--surface-grain-size`; with neither set it draws nothing), and
    `pt-safe`, `pb-safe`, `pl-safe`, `pr-safe` (`index.css` 1127-1138, safe-area padding for
    the mobile sidebar sheet). `WorkspacePageHeader` also uses T3's `drag-region` utility and
    `wco:` variant for desktop window controls; without them those classes do nothing.
  - An attribute: `data-panel-animations="true"` on an ancestor turns on the sidebar's and the
    page header's width and padding transitions. Upstream sets it on the layout wrapper
    (`AppSidebarLayout.tsx` 479). Without it, panels snap open and shut.
  - Set by the components themselves: `--sidebar-width`, `--sidebar-width-icon` and
    `--workspace-titlebar-content-left` (`SidebarProvider`; the app may override
    `--sidebar-width` through its `style`), and `--chat-composer-drawer-inset`,
    `--chat-composer-glass-surface` and `--chat-composer-outline` (`ComposerSurface.Shell`).
    `ReadOnlyComposerBar` sizes itself with the `composer-surface` container query, so it must
    sit inside `ComposerSurface.Shell`.
- **T3-specific, avoid**: `Popover variant="panel"` sizes itself from
  `--thread-details-panel-width` (T3's thread details panel, upstream `17.5rem`) with no
  fallback. Do not use that variant, or define the variable.
- **Nothing to do**: Base UI sets `--anchor-width`, `--available-*`, `--popup-width`,
  `--positioner-*`, `--transform-origin`, `--scroll-area-overflow-*` and `--nested-dialogs`
  at runtime. The components set
  `--thumb-size`, `--fade-size`, `--viewport-inline-padding`, `--command-titlebar-height`,
  `--media-dialog-titlebar-height`, `--control-icon-color` and `--inline-button-*`
  themselves.

`cn` in `packages/ui/src/lib/utils.ts` must know the custom text sizes. Keep it in step with
the `--text-*` tokens.
