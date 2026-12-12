# 11 · Upstream vendoring

How we copy code from T3 Code into Factory, and how
we pull its later changes without losing ours.

## Status

- **Decided (D7):** whatever we take from T3 Code is copied **by a script**, which copies only that part. We
  **store the T3 Code commit** we copied from, so we can see what changed
  upstream later and bring it over.
- **Decided (D52):** copies are grouped in [file sets](./02-glossary.md#copying-from-upstream),
  with a hand-written `manifest.jsonc` and a script-written `lock.json` per
  upstream, and a 3-way merge on sync.
- **Decided (D51):** the script and the first copy are built, as an exception
  to the docs-only phase (D8). The first copy is three file sets from T3 Code
  `cba2f06`, in `packages/ui`. What we took and why:
  [`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md).
- **Decided (D60):** code preparation adds six more UI file sets and owned UI
  copies (D58), without product features. D51 and D60 are exceptions to D8.
- **Decided (2026-12-07):** the board rebuild adds the `app-shell` file set
  (T3 Code's sidebar, page header, breadcrumb, page container, command
  palette body and settings group) and five composer and timeline files. The
  owner agreed to copying T3 Code's sidebar unchanged (D73), with four new
  stand-ins, instead of rebuilding it by hand. Why and
  how the app must use it: [`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md#app-shell-the-app-frame-and-the-sidebar-decision).
- **Decided (D59):** small helpers from other projects are rewritten with
  `// After <repo>@<sha> <path>` links. A project becomes an upstream only
  for code we expect to keep syncing. Today the only upstream is T3 Code.
- **Decided (D54):** the repo lints and formats like T3 Code: oxlint and
  oxfmt at the versions T3 Code pins, with its settings and rules. oxfmt is
  the formatter step of every copy.
- **Proposed:** the brand-check exception for lint directives (P30),
  linting vendored files without the unused-directive report (P32), and
  holding back most of the diff viewer (P31, see
  [09](./09-webapp.md#what-we-lift-from-t3-code-and-how-much-work-it-is)).

## The whole-app copy at `/code`

**Decided (D96).** A second way to use T3 Code is the verbatim copy of its server,
web app and shared packages in `code/`, at a pinned commit. It has its own manifest
(`vendor/t3code/code.jsonc`), overlay (`vendor/t3code/code-overlay/`) and small
patches (`vendor/t3code/code-patches/`).

`pnpm code <status|pull [sha]|check|diff|save <name>>` runs `scripts/code/sync.ts`.
See [docs/code](../code/README.md). The UI file sets still use `pnpm upstream`
and `vendor/t3code/lock.json`; the rest of this page describes them.

## Two kinds of UI copies

| Kind               | Where                            | How it changes                                   | Who may edit                                                            | Checks                                 |
| ------------------ | -------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------- | -------------------------------------- |
| Vendored (D7, D52) | `packages/ui/src/vendor/t3code/` | Sync script and pinned file sets                 | We may edit, recording why in `vendor/t3code/NOTES.md`; prefer wrappers | `pnpm upstream check`, lint, typecheck |
| Owned copy (D58)   | `packages/ui/src/components/`    | Copy once; apply wanted registry changes by hand | Ours to edit; record every edit in `NOTES.md` beside the files          | Lint, typecheck; provenance review     |

**Decided (D58):** shadcn/ui agent components and coss ui's toast are owned
copies from their registries, outside the sync script. Source URLs, fetch
dates, hashes and every edit are recorded in
[`packages/ui/src/components/NOTES.md`](../../packages/ui/src/components/NOTES.md).
MIT texts are in [`LICENSES.md`](../../packages/ui/src/components/LICENSES.md)
beside it. If we want a later registry change, read it and apply it by hand.

The rest of this page describes the vendoring script as built.

## The idea in one picture

![Vendoring flow: manifest and lock in vendor/t3code, first copy with transforms at commit A, later per-file sync with base, theirs and ours, git merge-file, lock update, human review and brand check](images/vendoring-sync.png)
_Figure: copy a file set once at a pinned commit. Later, sync each file with a 3-way
merge, have a person review the diff, and let `check` block any T3 branding._

Three versions of each file meet at a sync:

- **base**: the upstream file at the **pinned** commit (what we copied).
- **theirs**: the upstream file at the **new** commit.
- **ours**: our copy now, with any local edits.

If we never edited a file, the sync simply replaces it. If we did, git's
3-way merge keeps both our edits and upstream's, and marks real conflicts.
This only works because we know the exact base: **that is why the commit is
stored.**

## Files

```text
vendor/
└── t3code/
    ├── manifest.jsonc     what we take (hand-written)
    ├── lock.json          what we took, from which commit (written by the script)
    ├── LICENSE            T3 Code's MIT license, copied as-is
    └── NOTES.md           why each file set was taken, what was left out, what the copies need
scripts/
├── upstream/sync.ts       the sync script (Node 24; TypeScript and oxfmt from the root devDependencies)
└── tsconfig.json          type-checks it (`pnpm typecheck`)
packages/ui/src/
├── vendor/t3code/         web copies plus client-runtime/ helpers
└── lib/                   our stand-ins for upstream modules we do not copy
```

The copies live where the code is used, not in `vendor/`. `vendor/` holds only
the bookkeeping. Inside `packages/ui/src/vendor/t3code/` the copies keep their
upstream paths (`components/ui/button.tsx`, `lib/safePolygon.ts`), so relative
imports between them keep their shape.

### Current file sets

Checked against `vendor/t3code/manifest.jsonc` and `vendor/t3code/lock.json`
on 2026-12-12: 7 file sets, 74 files, all at `cba2f06` and all in
`packages/ui` (D51, D60, and `app-shell` with the composer and timeline
additions of 2026-12-07). Unused copies (three whole sets and 30 files) were
removed on 2026-12-12; see
[`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md#removed-as-unused-2026-12-12).

The D60 sets and `app-shell` used `deps` and `add` with `--at cba2f06`:
for an unpinned set their default is `origin/HEAD`. Files added to a set
already in the lock are copied at its pinned commit by `add`, with no
`--at`. For the exact files, reasons and local edits, see
[`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md).
`ComposerBanner.tsx` and `ComposerSurface.tsx` have the two recorded local
edits, the same one in each: removal of T3 Chat theme selectors. Preserve them
during a merge.

### `manifest.jsonc`: what we take

Hand-written JSON with comments. The real file is
[`vendor/t3code/manifest.jsonc`](../../vendor/t3code/manifest.jsonc); trimmed:

```jsonc
{
  "upstream": {
    "name": "t3code",
    "repo": "https://github.com/pingdotgg/t3code.git",
    "checkout": "_references/t3code", // local clone with full history
    "license": "MIT",
    "copyright": "Copyright (c) 2026 T3 Tools Inc.",
  },
  "aliases": { "apps/web/": { "~/": "apps/web/src/" } },
  "importMap": {
    "gt-react": "/packages/ui/src/lib/i18n.ts",
    "effect/Schema": "/packages/ui/src/lib/schema.ts", // an exact subpath specifier
  },
  "replacements": {
    "apps/web/src/lib/utils.ts": "/packages/ui/src/lib/utils.ts",
    "apps/web/src/lib/windowControlsOverlay.ts": "/packages/ui/src/lib/native-titlebar.ts",
  },
  "format": ["node_modules/.bin/oxfmt", "--stdin-filepath={file}"],
  "brandCheck": {
    "words": [
      "T3 Code",
      "t3code",
      "t3-code",
      "t3_code",
      "T3 Chat",
      "t3chat",
      "t3-chat",
      "t3_chat",
      "T3 Connect",
      "t3connect",
      "t3-connect",
      "t3_connect",
      "T3 Tools",
      "t3.codes",
      "T3Wordmark",
      "@t3tools",
    ],
    "allow": ["oxlint-disable-next-line t3code/", "data-theme-id=t3-chat"],
  },
  "fileSets": {
    "ui-primitives": {
      "from": "apps/web/src/components/ui",
      "to": "packages/ui/src/vendor/t3code/components/ui",
      "include": ["alert-dialog.tsx", "alert.tsx", "button.tsx", "…"],
      "why": "Base UI primitives with variants: the look we start from. …",
    },
  },
}
```

| Key            | Meaning                                                                                                                                                                                             |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upstream`     | The repo, its local checkout, and the license and copyright for the header.                                                                                                                         |
| `aliases`      | Import aliases upstream uses, per upstream folder. `~/x` in a file under `apps/web/` means `apps/web/src/x`.                                                                                        |
| `importMap`    | Packages we do not install. Exact specifier, or a prefix ending in `/`. A value starting with `/` is a file in our repo; anything else is a package name.                                           |
| `replacements` | Upstream files we do not copy. Imports of them point at our **stand-in** instead: a value starting with `/` is a file in our repo, anything else a package name.                                    |
| `format`       | Formatter command: reads stdin, writes stdout. `{file}` becomes the target path.                                                                                                                    |
| `brandCheck`   | Words that must never appear in a vendored file (case-insensitive substrings; the lines of an exact vendored header are skipped), and literal fragments that are cut out of a line before matching. |
| `fileSets`     | `from` (upstream folder), `to` (our folder), `include` and `exclude` patterns, `why`.                                                                                                               |

The manifest also maps exact prefixes for
`@t3tools/client-runtime/clock` and `@t3tools/client-runtime/delayed-status`
to `packages/client-runtime/src/clock` and `packages/client-runtime/src/delayedStatus`.
These subpaths need explicit aliases; kebab-case package subpaths do not
necessarily match camelCase source files.

Patterns in `include` and `exclude`: a name with no glob characters is an
exact path below `from` (`button.tsx`, `lib/safePolygon.ts`). A glob **without** `/`
matches the file name at any depth (`*.test.*`); a glob **with** `/` matches
the path below `from`. With no `include`, every file is included. Prefer
explicit file names: then a `pull` never brings in a new upstream file that no
one chose. Only `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`
and `.css` files can be vendored.

Narrowing the patterns does not remove copies already in the lock (`status`
lists them as no longer selected), and changing `to` does not move them. For
either, `drop` the file set and `add` it again.

The [stand-ins](./02-glossary.md#copying-from-upstream) today: `cn` (upstream
`lib/utils.ts` drags in app state), `useNativeTitlebarHeight` (upstream reads
T3's desktop bridge), an English-only `gt-react` and `contracts.ts`
(`EnvironmentId = string`). The sidebar added four on 2026-12-07:
`local-storage.ts` (upstream's storage helpers without Effect, safe on the
server), `client-settings.ts` (`useClientSettings` over fixed values),
`schema.ts` (`Boolean` and `Finite` for `effect/Schema`) and
`sidebar-announcements.ts` (`announceSidebarVisibility`, through the copied
`announce`). All are in `packages/ui/src/lib/`. Stand-ins are our code: the
script never writes them.

### `lock.json`: what we took

Written only by the script. Never edited by hand.

```jsonc
{
  "upstream": "t3code",
  "fileSets": {
    "ui-primitives": {
      "commit": "cba2f06bc7fcaf14eb6a43754a03415ba9652c5f", // each file set has its own
      "commitDate": "2026-12-04",
      "syncedAt": "2026-12-05T17:47:11.401Z",
      "files": {
        "apps/web/src/components/ui/button.tsx": {
          "to": "packages/ui/src/vendor/t3code/components/ui/button.tsx",
          "upstreamBlob": "9f2c…", // git blob id at the pinned commit
          "copiedHash": "sha256:…", // the transformed upstream file, as copied
        },
      },
    },
  },
}
```

- `commit` per file set, so one file set can be synced without moving the others.
- `upstreamBlob` is the blob id of the file as we last copied it: at the
  pinned commit, except for a kept deletion (below). It shows an upstream
  change without diffing text.
- `copiedHash` is the sha256 of the transformed upstream file. After a merge it
  is still the hash of the pristine copy, not of our merged file.
- `deletedUpstream` (only when set) marks a file upstream deleted while we had
  edited it. We keep the file; `status` lists it. If upstream brings the file
  back, the mark is cleared. If we delete our copy, the next `pull` removes
  the entry.

Whether a file is [pristine](./02-glossary.md#copying-from-upstream) or modified is **not stored**. The script works it
out on each run:

- **Pristine:** our file's hash equals `copiedHash`, **or** our file equals the
  upstream file at the pinned commit run through today's transforms. The
  second test keeps files pristine after a formatter upgrade or a manifest change
  that reformats them.
- **Modified:** on disk, and not pristine. We edited it.
- **Missing:** in the lock, not on disk. A sync restores it.

## The script

`node scripts/upstream/sync.ts <command> [file-set] [options]`, or
`pnpm upstream <command> …`.

| Command             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `status [file-set]` | For each file set: pinned commit, upstream commits since (all, and those touching the file set), files changed upstream, new upstream files matching the patterns, files deleted upstream, files we modified; and, when there are any, files selected but not copied, files no longer selected, and files missing on disk. Also lists `// After t3code@<sha> <path>` links whose upstream file changed. Read-only, unless `--fetch`.                                                                                              |
| `diff [file-set]`   | The upstream commits and diff for the file set's files: `git log` and `git diff <pinned>..<target> -- <paths>`, so we read **why** things changed. `--stat` for a summary. Read-only.                                                                                                                                                                                                                                                                                                                                             |
| `deps <file-set>`   | What the file set imports, at `--at`, else the pinned commit, else `origin/HEAD`: npm packages (ours vs upstream's version, `catalog:` resolved), stand-ins (and any that do not exist), import-map entries, **gaps** (upstream files imported but neither vendored nor replaced) and brand words. Read-only. Exit 1 if anything is missing.                                                                                                                                                                                      |
| `add <file-set>`    | First copy at upstream `origin/HEAD` (or `--at <commit>`). For a file set already in the lock, syncs it at its pinned commit and copies the files it selects but does not have yet (added to the manifest, or blocked during a `pull`); `--at` must then name that commit, and `pull --to` moves it. Refuses, writing nothing, if a target file exists, a file is already in another file set, a brand word is found, or `deps` finds gaps, missing packages or missing stand-ins (`--force` copies anyway). Exit 1 on conflicts. |
| `pull [file-set]`   | The sync, below. Runs `git fetch` in the checkout first (`--no-fetch` to skip). Target: `origin/HEAD` (the checkout's `HEAD` if it has none), or `--to <commit>`; an older or unrelated commit is allowed, with a note. Exit 1 on conflicts, blocked new files or brand words, and on gaps, missing npm packages or missing stand-ins in the files it wrote.                                                                                                                                                                      |
| `check`             | For CI, and needs no upstream checkout. Every file set in the lock is in the manifest; every vendored file exists, sits inside its file set's folder, starts with its exact three-line header and has no conflict markers; every file with a header under a file set's folder is in the lock; no brand words; the LICENSE is present.                                                                                                                                                                                             |
| `drop <file-set>`   | Delete a file set's files and its lock entry. Refuses if a file has local edits, unless `--force` (which needs no checkout). Files in other file sets that import the dropped files are not rewritten: `pnpm typecheck` finds them.                                                                                                                                                                                                                                                                                               |

Name the file set after the command, or with `--file-set <name>`; without one,
`status`, `diff` and `pull` take every file set. Other options:
`--upstream <name>` (default `t3code`), `--to`, `--at`, `--fetch` /
`--no-fetch`, `--stat`, `--force`. `help` prints the usage. Exit codes: 0
done, 1 a problem found or a refusal, 2 a usage error (extra arguments
included). The script never commits.

### What `pull` does, per file

```text
refuse to start if any vendored file still has conflict markers

base   = transform( upstream file at the pinned commit, with the files vendored before )
theirs = transform( upstream file at the target commit, with the files vendored after )
ours   = our file

our file is missing                         → write theirs (restored)
ours is pristine (see above)                → write theirs, if it differs
ours is modified, base equals theirs        → keep ours
ours is modified, base differs from theirs  → git merge-file --diff3 ours base theirs
                                               clean    → write the result
                                               conflict → write it with markers, list it
new upstream file matching the patterns     → copy it; if a file is already there, leave
                                               both alone and report it BLOCKED
file deleted upstream                       → pristine: delete it; modified: keep it, mark deletedUpstream
symlink upstream                            → never copied; a file that becomes one counts as deleted
```

Every transform and merge runs **before** anything is written. A formatter
error or a brand word stops the run with the tree and the lock untouched.
Then the script writes the files, and last `lock.json` (to a temporary file,
renamed into place). If a write fails midway, for example on a full disk, the
lock is still saved, with an entry for each file written so far: `check`
passes and a rerun finishes the job. It prints a summary; we review the diff and commit it
ourselves as `chore(upstream): sync t3code ui-primitives to <short-sha>`.

**Files that import a file that came or went follow it.** "The files vendored
before" and "after" differ when a sync copies a new file or deletes one. Then
imports of that file change in every file set. So `pull` and `add` also
re-plan every other file set in the lock, at its own pinned commit: a missing
file is restored, a pristine importer is rewritten, an edited one is merged,
and a gap this creates is reported. They never gain new files that way.

**A BLOCKED file** does not hold the file set back: the file set moves to the
target, and `status` lists the file as selected but not copied. Move the local
file away and run `pull` or `add` again.

**Why transform both base and theirs before merging?** Our copy has
already been through the import rewrite, the header and the formatter.
Applying the same transforms to both upstream versions makes the 3-way merge
compare like with like, so none of them shows up as a conflict.

### Transforms

Applied in this order, the same way every time. Same input, same output.

1. **Import rewrite.** TypeScript's scanner (`ts.preProcessFile`) finds each
   specifier: static and dynamic `import`, `export … from`, `require` and
   `import x = require`. Comments and strings are skipped. In CSS files, each
   quoted `@import`, found by a regular expression (so it can also match one
   in a CSS comment). Each specifier is resolved:
   - A relative or alias import names an upstream file (extensions and
     `index` files are tried in turn). If that file is vendored, the import
     becomes the relative path between the two copies. If it is in
     `replacements`, it becomes the relative path to our stand-in. Otherwise it
     is a **gap**: left unchanged and reported.
   - A package import is looked up in `importMap`. Otherwise it stays, and
     `deps` checks it is declared in the nearest `package.json` above `to`.
   - The rewritten import keeps the upstream specifier's shape: `./x` stays
     extensionless, `./x.js` keeps `.js` (TypeScript's runtime extension for
     a `.ts` file), `./x.ts` keeps `.ts`, and a folder import stays a folder
     import.
   - Query suffixes such as `?worker` are kept. A specifier that starts with
     `#` is a package subpath import, not a hash.
2. **Header**, prepended (after a shebang, if there is one):

   ```ts
   // Vendored from t3code: apps/web/src/components/ui/button.tsx
   // MIT License, Copyright (c) 2026 T3 Tools Inc. See vendor/t3code/LICENSE.
   // Edit freely. The upstream commit is in vendor/t3code/lock.json; `node scripts/upstream/sync.ts status` shows upstream changes.
   ```

   CSS files get the same three lines as `/* … */` comments. `check`
   compares all three lines exactly. The header has **no commit**. A line that changed with every upstream
   commit would differ in base, theirs and ours, and conflict on every merge of
   an edited file. The commit is in `lock.json`.

3. **Formatter:** oxfmt (D54), through `format` in the manifest, from stdin
   with the target path, so the repo's `.oxfmtrc.json` applies. It is the
   version T3 Code pins, with T3 Code's settings, and upstream files are
   already formatted with it. So a copy's text equals upstream's except for
   the header and the rewritten import lines: on the first copy, no other
   line differs. Base and theirs are formatted the same way, so formatting
   never causes a conflict, and pristine copies stay unchanged when
   `pnpm format` runs. A merged file is not reformatted: run `pnpm format`
   if `pnpm check` asks. oxfmt returns the input unchanged, with exit code 0
   and no warning, when its config ignores the path. So the script first
   formats a small probe text at each path and fails if it comes back
   unchanged.

Limits worth knowing:

- Changing `aliases`, `importMap` or `replacements`, or upgrading oxfmt,
  changes the transform output. Pristine files stay pristine (they are
  compared with today's transforms), and the next `add` or `pull` rewrites
  them. An edited file keeps its old import lines and formatting: fix those by
  hand. (A file that is newly vendored or removed is different: it reaches
  edited files through the merge, above.)
- The script never writes or deletes through a symlink, and refuses a `to`
  folder outside the repo or inside `_references/`, `.git/` or
  `node_modules/`.

### Lint

**Decided (D54):** the repo lints and formats like T3 Code, so code we copy
passes unchanged and code we write follows the same rules.

|                 | T3 Code (`cba2f06`)                                                                                                           | Factory                                                                                                                                                                                                                                                                                                                                                                     |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tools           | oxlint 1.94.0 and oxfmt 0.79.0, through `vite-plus` 1.8.0 (`vp lint`, `vp fmt`)                                               | The same two versions, installed on their own                                                                                                                                                                                                                                                                                                                               |
| Config          | `lint` and `fmt` blocks in the root `vite.config.ts`                                                                          | `.oxlintrc.json`, `.oxfmtrc.json`                                                                                                                                                                                                                                                                                                                                           |
| Format settings | oxfmt's defaults, plus `package.json` sorting                                                                                 | The same. Markdown is formatted too                                                                                                                                                                                                                                                                                                                                         |
| Lint rules      | Plugins `eslint`, `oxc`, `react`, `unicorn`, `typescript`; three categories as warnings; React Compiler rules for the web app | The same, without T3 Code's own lint plugin, the `@shadcn/lint` rules other than `no-restyle` (a warning here, D92, without its `CollapsibleTrigger` contract), and the import bans that name T3 Code's modules. React Compiler rules for `apps/factory/src` and `packages/ui/src`. Generated files (`routeTree.gen.ts`, `convex/_generated/`) and build output are ignored |

Why oxfmt and not Biome (measured 2026-12-06): oxfmt 0.79.0 with its
defaults leaves all 3,824 `.ts`, `.tsx` and `.css` files under T3 Code's
`apps/web/src` and `packages/` unchanged, apart from the generated files T3
Code itself does not format. Biome 2.6.10 with the same settings reformats
107 of them, `ChatView.tsx` among them, so those copies would differ from
upstream in lines nobody changed.

`pnpm lint` runs oxlint twice:

1. Every file outside vendored folders (`**/src/vendor/**`), with unused
   disable directives as errors, like T3 Code.
2. The vendored folders (`packages/*/src/vendor`), without that report
   (**Proposed, P32**). Their `// oxlint-disable-next-line t3code/<rule>`
   comments name T3 Code's lint plugin, which we do not load, so oxlint would
   call them unused. Every other rule applies. The current inventory is 74
   vendored files in `packages/ui`.

Keep both tools at the versions T3 Code pins. When a sync moves to an
upstream commit with a newer `vite-plus` (the catalog in T3 Code's
`pnpm-workspace.yaml`), look up the oxlint and oxfmt versions it pins
(`npm view vite-plus@<version> dependencies`) and bump ours in the same
change. Otherwise our formatting can drift from upstream's.

### Dependencies of a file set

A copied file imports other files. `deps` (and `add`, before it writes
anything) lists every import the file set needs that is not inside it. `pull`
reports the same problems in the files it wrote (gaps as `GAP` lines), after
writing them, and exits 1:

- An npm package that our `package.json` lacks: add it to the target package.
  `deps` prints upstream's version from T3 Code's `package.json` and its
  `pnpm-workspace.yaml` catalog. Some T3 Code dependencies are patched
  (`@pierre/diffs`) or local tarballs (`@pierre/words`); those need a
  decision, not a copy. `packages/ui` does not install `@pierre/diffs` today
  (removed on 2026-12-12, unused); when the viewer is built, pin 1.7.2. T3
  Code's runtime fixes are not in that release; carry them as a pnpm patch
  before the viewer ships (**Proposed, P31**; source comparison
  read 2026-12-06, recorded in `vendor/t3code/NOTES.md`).
- An upstream file: add it to a file set, or write a stand-in and list it in
  `replacements`.
- A stand-in the manifest points at that does not exist: write it.
- `@t3tools/shared/*`, `@t3tools/client-runtime/*`: avoid. Those packages are
  large (200+ subpath exports each) and built on Effect. Copy the one small
  file you need into a file set, or rewrite it.

Add file sets in dependency order. For the first copy: `ui-helpers`, then
`ui-primitives`, then `diff-viewer` (removed on 2026-12-12). The current sets
are listed above.

## Rules

1. **Copy small, on purpose.** Small file sets of individual files, never
   whole packages. T3 Code's `client-runtime` and `shared` packages are large
   and tightly bound to Effect, and its three production adapter files run
   to ~27k lines.
2. **Prefer pristine.** Wrap or extend a vendored component in our own file
   instead of editing it. Pristine files sync with no thought. Edit only when
   wrapping is not possible, and note why in `NOTES.md`.
3. **Never vendor branding.** No T3 names, logos, icons, wordmark, or app copy.
   `add` and `pull` fail on brand words in any file they write; `check` fails
   on them in any vendored file. The check matches words, not images: logos
   and icons need a person's review. An allowed fragment is literal text, cut
   out of the line before matching; the rest of the line is still checked.
   (T3 Code's MIT license covers code only; `TRADEMARK.md` reserves the
   marks.) **Proposed (P30):** one exception,
   upstream lint directives that name T3 Code's lint plugin
   (`// oxlint-disable-next-line t3code/<rule>`). They are comments, not product
   names or copy, and removing them would make the files non-pristine.
   The manifest's second allow entry, `data-theme-id=t3-chat`, is for the
   copy step only: remove the T3 Chat theme selectors from `ComposerBanner.tsx`
   and `ComposerSurface.tsx` afterwards and record the edit in
   `vendor/t3code/NOTES.md`.
4. **Keep the license.** `vendor/t3code/LICENSE` and the header in each file
   satisfy MIT's notice rule.
5. **Read before you sync.** `diff` first, read the upstream commit messages,
   then `pull`. A green merge can still be a wrong merge.
6. **Sync on a schedule, not on a whim.** Proposed: check `status` monthly, and
   whenever upstream fixes a bug we have.
7. **Ideas are not vendored.** When we take an idea but write our own code,
   we link the T3 Code file in a code comment with the commit,
   e.g. `// After t3code@cba2f06 <path>`.
   `status` lists these links when their upstream file has changed since.

## The reference checkout

- `_references/t3code` is a full clone of `github.com/pingdotgg/t3code`
  (16,642 commits at `cba2f06`, not shallow), and is git-ignored.
- The script reads upstream files from git objects (`git ls-tree`,
  `git cat-file`), never from the checkout's working tree. The default target
  is `origin/HEAD` as last fetched; only a checkout without it falls back to
  its own `HEAD`.
- `pull` runs `git fetch` there first. `check` reads only this repo, so CI
  needs no checkout. If a pinned commit is missing (for example after a
  shallow re-clone), `status` warns and skips that file set; the other
  commands fail clearly, as they do when the checkout is missing.
- Anyone can rebuild it: `git clone https://github.com/pingdotgg/t3code.git _references/t3code`.

## Other projects

The script supports `--upstream <name>` with `vendor/<name>/manifest.jsonc`,
`lock.json` and `LICENSE`. **Decided (D59):** use that layout only for code
we expect to keep syncing. Today T3 Code is the only upstream. Rewrite
small helpers from other projects and link them with
`// After <repo>@<sha> <path>` comments.

## Alternatives considered

| Option                                                                                     | Why not                                                                                                                                                 |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Depend on T3 Code packages from npm                                                        | Not published as libraries; huge Effect graph; T3 Code-specific.                                                                                        |
| git submodule / subtree of the whole repo                                                  | Pulls all of T3 Code; edits are awkward; branding comes along.                                                                                          |
| Patch stack (store our edits as `.patch` files over pristine copies, like `patch-package`) | Works, but two places to look for every file. The 3-way merge gives the same result with one file.                                                      |
| Copy by hand, no lock                                                                      | What the user wants to avoid: no way to know what changed upstream.                                                                                     |
| Commit in each file's header                                                               | Conflicts on every merge of an edited file. The lock holds the commit.                                                                                  |
| Store pristine or modified in the lock                                                     | Goes stale on every edit and every reformat. Computed on each run instead.                                                                              |
| Registry adapter in the sync script                                                        | Rejected: registry JSON has no commit to pin; about 1,500 lines of owned components will be edited anyway (D58). Read and apply wanted changes by hand. |
