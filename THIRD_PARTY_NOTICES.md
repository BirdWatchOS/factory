# Third-party notices

Factory is under the [MIT license](LICENSE). These parts were copied from other
projects and keep their own licenses.

| What                                                            | Where in this repo                                                                                            | Source                                                    | License                                                    |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------- |
| T3 Code UI files                                                | `packages/ui/src/vendor/t3code/` (see [T3 Code](#t3-code) below)                                              | [pingdotgg/t3code](https://github.com/pingdotgg/t3code)   | MIT: [vendor/t3code/LICENSE](vendor/t3code/LICENSE)        |
| T3 Code stylesheet, adapted                                     | `apps/factory-new/src/styles/theme.css` and `chat.css`, imported by `app.css` (see [T3 Code](#t3-code) below) | [pingdotgg/t3code](https://github.com/pingdotgg/t3code)   | MIT: [vendor/t3code/LICENSE](vendor/t3code/LICENSE)        |
| shadcn/ui and coss ui components                                | `packages/ui/src/components/`, `packages/ui/src/styles/agent.css`                                             | [shadcn-ui/ui](https://github.com/shadcn-ui/ui), coss ui  | MIT: [LICENSES.md](packages/ui/src/components/LICENSES.md) |
| Agent skills (`grill-with-docs`, `grilling`, `domain-modeling`) | `.agents/skills/`                                                                                             | [mattpocock/skills](https://github.com/mattpocock/skills) | MIT: below                                                 |

The pinned commit of each copy is in `vendor/t3code/lock.json`,
`packages/ui/src/components/NOTES.md` and `skills-lock.json`.

Packages that pnpm installs are not part of this repo. Each one ships with its
own license.

## T3 Code

Copyright (c) 2026 T3 Tools Inc. MIT license: [vendor/t3code/LICENSE](vendor/t3code/LICENSE).
The UI file sets exclude T3 Code's names, logos, wordmark and product copy
(its `TRADEMARK.md` reserves them).

**Copied files.** 74 files in `packages/ui/src/vendor/t3code/`, copied by the sync
script from T3 Code at commit `cba2f06`. Each starts with a header that names its
upstream path and the license. `vendor/t3code/lock.json` lists every file with its
upstream path; `vendor/t3code/NOTES.md` says why each was taken and records the two
files we edited (`ComposerBanner.tsx` and `ComposerSurface.tsx`). Added on
2026-12-07, all from `apps/web/src/`:

- `components/ui/sidebar.tsx`, `components/ui/sidebarState.ts`
- `components/threadSidebarWidth.ts`, `workspaceTitlebar.ts`
- `components/WorkspacePageHeader.tsx`, `components/WorkspaceBreadcrumb.tsx`,
  `components/WorkspacePageContainer.tsx`, `components/CommandPaletteContent.tsx`,
  `components/settings/SettingsGroup.tsx`
- `components/chat/ComposerSurface.tsx` (edited), `components/chat/ComposerCommandMenuLayer.tsx`,
  `components/chat/composerMenuHighlight.ts`, `components/chat/ReadOnlyComposerBar.tsx`,
  `components/chat/ThreadDetailsSection.tsx`

**Adapted stylesheet.** `apps/factory-new/src/styles/theme.css` (base rules, tokens,
palette, geometry, glass surfaces, scrollbars and utilities) and
`apps/factory-new/src/styles/chat.css` (chat Markdown, the chat lane, the composer
editor and the message highlight) are our own CSS, adapted from T3 Code's
`apps/web/src/index.css` at `cba2f06`, with T3 Code's look, palette and geometry
(D73). Both files have an "After" comment at the top. The app loads them through
`apps/factory-new/src/styles/app.css`. T3 Code's named themes and its branded selectors are left out.

**Code written after T3 Code.** Our stand-ins in `packages/ui/src/lib/` and any file
with a `// After t3code@cba2f06 <path>` comment are our own code, written after the
named T3 Code file. Where one follows that file closely (for example
`packages/ui/src/lib/local-storage.ts`, after `apps/web/src/hooks/useLocalStorage.ts`),
those parts keep T3 Code's MIT license.

## mattpocock/skills

```text
MIT License

Copyright (c) 2026 Matt Pocock

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
