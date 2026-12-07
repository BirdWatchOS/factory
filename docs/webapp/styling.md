# What the host app's CSS must provide

`packages/ui` imports no CSS from its components. The app that uses it must set up Tailwind and
define the theme. This page lists everything the prepared code expects. Write our own values;
never copy T3 Code's palette or branding. Today `apps/factory/src/styles/app.css` does this for
the web app, with our own colors.

## Setup

- **Tailwind 4** with class-based dark mode:
  `@custom-variant dark (&:is(.dark, .dark *));`
- **Scan the package and the libraries** with `@source`: `packages/ui/src`, and Streamdown's
  and `@streamdown/code`'s `dist/` files (see [libraries.md](./libraries.md#streamdown-markdown)).
- **Base rules**: `* { @apply border-border outline-ring/50; }`. T3 Code also sets
  `outline-offset: -2px` on `*, ::before, ::after`, so focus outlines stay inside controls at
  clipped edges.
- **Owned CSS**: `@import "@birdwatch/factory-ui/src/styles/agent.css";` after Tailwind. It adds
  `scroll-fade`, `shimmer` and the toast animations.
- **React Compiler**: turn it on in the app's build. T3 Code builds with it, and its copies
  assume it.

## Theme variables (P49, Proposed)

Name our tokens with shadcn's CSS variables. T3 Code's stylesheet already uses these names, so
the vendored primitives, the owned copies and Streamdown all pick up one theme with no
overrides.

| Group                  | Variables                                                                                                                                                                                                                                                                                                    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| shadcn core            | `--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--secondary`, `--muted`, `--accent`, `--destructive` (each with `-foreground`), `--border`, `--input`, `--ring`, `--radius`                                                                                                             |
| Extra colors (T3)      | `success`, `info`, `warning` (each with `-foreground`), `warning-surface`, `error`, `error-foreground`, `error-surface`, `placeholder`, `secondary-label`, `icon-muted`, `sidebar-foreground`, `sidebar-muted-foreground`, `sidebar-border`, `sidebar-control-surface`                                       |
| Sizes                  | `--radius-sm` … `--radius-2xl`, `--text-2xs` and `--text-3xs` (each with its `--text-*--line-height`), `--control-radius`                                                                                                                                                                                    |
| Read raw by T3 copies  | `--contrast-foreground`, `--contrast-muted-foreground`, `--contrast-accent`, `--command-shell-inset`, `--command-content-inset`, `--app-scrollbar-thumb`, `--app-scrollbar-thumb-hover`, `--z-sheet`, `--glass-blur`, `--glass-opacity`, `--glass-saturation`, `--alert-glass-tint`, `--app-scrollbar-width` |
| Read by the D60 copies | `--chat-content-max-width`, `--chat-composer-drawer-inset`, `--surface-raised`, `--workspace-topbar-height`, `--error` and `--warning` as raw variables; `--chat-composer-glass-surface` and `--chat-composer-outline` have fallbacks                                                                        |

`cn` in `packages/ui/src/lib/utils.ts` must know every custom `--text-*` size. Keep the two in
step.

## Utilities and global rules

| Needed by          | What                                                                                                                                                                                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T3 Code primitives | `surface-glass`, `alert-glass`, `dialog-glass`, `dialog-backdrop`, `dropdown-glass`, `virtualized-scroll-fade`, `visible-animate-spin`, `scrollbar-gutter-stable`, `animate-skeleton` (with keyframes)                                                            |
| T3 composer copies | Theme tokens `--shadow-composer`, `--shadow-composer-dark` and `--background-image-composer-seam-above` (in `@theme inline`: the seam reads `--chat-composer-attached-tint` and `--chat-composer-attachment-overlap`, which `ComposerBanner` sets on the element) |
| Owned copies       | `scroll-fade`, `shimmer`, toast keyframes: all in `agent.css`                                                                                                                                                                                                     |
| Base UI            | Suppress focus rings on menu, select and popover popups; stack modal backdrops (`[data-base-ui-inert]:has(+ [data-slot$="-positioner"])`)                                                                                                                         |

T3 Code's `apps/web/src/index.css` shows how each was built. Write our own, and link it:
`/* After t3code@cba2f06 apps/web/src/index.css */`.

## Avoid

- `Popover variant="panel"`: it sizes itself from `--thread-details-panel-width`, T3's own
  panel, with no fallback.
- T3 Chat's theme selectors (`data-theme-id=t3-chat`): branding. The one copy that had them
  was edited ([vendor notes](../../vendor/t3code/NOTES.md#local-edits)).

The full inventory, taken from the vendored files, is in
[`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md#what-the-host-app-must-provide).
