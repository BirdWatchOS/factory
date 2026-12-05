# 11 · Upstream vendoring

How we copy code from T3 Code (and any other upstream) into Hatchery, and how
we pull its later changes without losing ours.

## Decided by the user

- **Decided (D7):** whatever we take from T3 Code (UI, the harness
  abstraction, …) is copied **by a script**, which copies only that part.
- We **store the T3 Code commit** we copied from. When we copy newer files
  later, we look at that commit, see what changed upstream, and know how to
  bring it over.

Everything else here is **Proposed (P18)** unless marked Open. Nothing is
built yet.

## The idea in one picture

![Vendoring flow: manifest and lock in vendor/t3code, first copy with transforms at commit A, later per-file sync with base, theirs and ours, git merge-file, lock update, human review and brand check](images/vendoring-sync.png)
*Figure: copy a file set once at a pinned commit. Later, sync each file with a 3-way
merge, have a person review the diff, and let CI's brand check block any T3
branding.*

Three versions of each file meet at a sync:

- **base** — the upstream file at the **pinned** commit (what we copied).
- **theirs** — the upstream file at the **new** commit.
- **ours** — our copy now, with any local edits.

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
    └── NOTES.md           why each file set was taken; local changes worth knowing
scripts/
└── upstream/
    └── sync.ts            the copy/sync script
```

The copied files live where the code is used (for example
`packages/ui/src/vendor/t3code/…`), not in `vendor/`. `vendor/` holds only the
bookkeeping.

### `manifest.jsonc` — what we take

Copies are grouped into [file sets](./02-glossary.md#copying-from-upstream),
which we can add, sync or drop as a unit.

```jsonc
{
  "upstream": {
    "name": "t3code",
    "repo": "https://github.com/pingdotgg/t3code.git",
    "checkout": "_references/t3code",   // local clone with full history
    "license": "MIT",
    "copyright": "Copyright (c) 2026 T3 Tools Inc."
  },
  "importMap": {                         // applied to every copied file
    "@t3tools/contracts": "@hatchery/contracts",
    "@t3tools/shared/": "@hatchery/shared/vendor/t3code/"
  },
  "brandCheck": ["T3 Code", "t3code", "T3 Tools", "t3.codes", "T3Wordmark"],
  "fileSets": {
    "ui-primitives": {
      "from": "apps/web/src/components/ui",
      "to": "packages/ui/src/vendor/t3code/ui",
      "include": ["*.tsx", "*.ts"],
      "exclude": ["*.test.*", "*.browser.test.*", "qr-code.tsx"],
      "why": "Base UI primitives with variants; the look we want to start from."
    },
    "diff-viewer": {
      "from": "apps/web/src/components/diffs",
      "to": "packages/ui/src/vendor/t3code/diffs",
      "include": ["StyledDiffCodeView.tsx", "DiffFileTree.tsx", "diffFileTree.logic.ts", "DiffFileStatus.tsx"],
      "why": "Pierre diffs wrapper and file tree."
    },
    "codex-app-server-protocol": {
      "from": "packages/effect-codex-app-server/src",
      "to": "packages/runner/src/vendor/t3code/codex-app-server",
      "exclude": ["*.test.*"],
      "why": "Typed Codex app-server JSON-RPC. Only if we adopt Effect in the runner (Open)."
    }
  }
}
```

### `lock.json` — what we took

Written only by the script. Never edited by hand.

```jsonc
{
  "upstream": "t3code",
  "commit": "cba2f06bc7fcaf14eb6a43754a03415ba9652c5f",
  "commitDate": "2026-12-04",
  "syncedAt": "2026-12-05T10:00:00Z",
  "fileSets": {
    "ui-primitives": {
      "commit": "cba2f06bc7fcaf14eb6a43754a03415ba9652c5f",   // file sets can lag behind
      "files": {
        "apps/web/src/components/ui/button.tsx": {
          "to": "packages/ui/src/vendor/t3code/ui/button.tsx",
          "upstreamBlob": "9f2c…",     // git blob id at the pinned commit
          "copiedHash": "sha256:…",    // our file right after copy + transforms
          "state": "pristine"          // pristine | modified (computed at each run)
        }
      }
    }
  }
}
```

- `commit` per file set, so one file set can be synced without moving the others.
- `upstreamBlob` is `git rev-parse <commit>:<path>`. It lets the script see
  upstream changes per file without diffing text.
- `copiedHash` lets the script tell **pristine** (we never touched it) from
  **modified** (we edited it) without guessing.

## The script

`node scripts/upstream/sync.ts <command> [--upstream t3code] [--file-set name]`

| Command | What it does |
| --- | --- |
| `status` | For each file set: pinned commit, how many upstream commits since, files changed upstream, files we modified, new upstream files matching the file set's globs, files deleted upstream. Read-only. |
| `diff [--to <commit>]` | Show the upstream diff for the file set's paths only: `git -C _references/t3code diff <pinned>..<to> -- <paths>`. Plus the list of commits touching them (`git log --oneline <pinned>..<to> -- <paths>`), so we read **why** things changed. Read-only. |
| `add <file-set>` | First copy of a new file set at the current upstream `HEAD` (or `--at <commit>`). Applies transforms, writes headers, writes the lock. Fails if any target file already exists. |
| `pull [--to <commit>]` | The sync. See below. Default target: upstream `HEAD` after a `git fetch`. |
| `check` | For CI. Every vendored file has its header; the lock matches the files on disk (or the file is marked modified); no brand words outside an allow-list; the LICENSE is present. |
| `drop <file-set>` | Remove a file set's files and its lock entry. |

### What `pull` does, per file

```text
base   = transform( git show <pinned>:<path> )
theirs = transform( git show <target>:<path> )
ours   = the file in our tree

if upstream did not change the file      → skip
if ours == base   (pristine)             → write theirs
if ours != base   (we edited it)         → git merge-file ours base theirs
                                            clean  → write result, state = modified
                                            conflict → write with markers, list it
new upstream file in the file set's globs   → copy it (state = pristine)
file deleted upstream                    → if pristine: delete; if modified: keep and warn
```

Then: update `lock.json` (new commit, new blob ids, new hashes), print a
summary, and exit non-zero if there are conflicts. The script never commits;
we review the diff and commit it ourselves as `chore(upstream): sync t3code
ui-primitives to <short-sha>`.

**Why transform both base and theirs before merging?** Our copy has
already been through the import rewrite and the header. Applying the same
transform to both upstream versions makes the 3-way merge compare like with
like, so the import rewrite never shows up as a conflict.

### Transforms

Applied in this order, the same way every time:

1. **Import rewrite** from `importMap` (`@t3tools/contracts` → `@hatchery/contracts`).
2. **Header** prepended:

   ```ts
   // Vendored from t3code @ cba2f06 — apps/web/src/components/ui/button.tsx
   // MIT License, Copyright (c) 2026 T3 Tools Inc. See vendor/t3code/LICENSE.
   // Edit freely; run `scripts/upstream/sync.ts status` to see upstream changes.
   ```

3. **Formatter** (our own formatter config), so formatting never causes a
   conflict.

Transforms must be **deterministic**: same input, same output.

### Dependencies of a file set

A copied file imports other files. Before `add`, the script lists every
import the file set needs that is **not** inside the file set and not in our
`package.json`:

- An npm package → add it to the target package (the script prints the
  upstream version from T3 Code's `package.json` / `pnpm-workspace.yaml`
  catalog). Note: some T3 Code dependencies are **patched local tarballs**
  (`@pierre/words` is `file:deps/pierre-words-…-t3.4-….tgz`); those need a
  decision, not a copy.
- Another T3 Code file → add it to the file set, or stub it on our side.
- `@t3tools/shared/*`, `@t3tools/client-runtime/*` → avoid. Those packages are
  large (200+ subpath exports each) and built on Effect. Copy the one small
  file you need into a file set, or rewrite it.

## Rules

1. **Copy small, on purpose.** Small file sets of individual files, never whole packages.
   Reasons: T3 Code's `client-runtime` and `shared` packages are large and
   tightly bound to Effect, and the adapters run to ~117k lines.
2. **Prefer pristine.** Wrap or extend a vendored component in our own file
   instead of editing it. Pristine files sync with no thought. Edit only when
   wrapping is not possible, and note why in `NOTES.md`.
3. **Never vendor branding.** No T3 names, logos, icons, wordmark, or app copy.
   `check` fails on brand words. (T3 Code's MIT license covers code only;
   `TRADEMARK.md` reserves the marks.)
4. **Keep the license.** `vendor/t3code/LICENSE` and the header in each file
   satisfy MIT's notice rule.
5. **Read before you sync.** `diff` first, read the upstream commit messages,
   then `pull`. A green merge can still be a wrong merge.
6. **Sync on a schedule, not on a whim.** Proposed: check `status` monthly, and
   whenever upstream fixes a bug we have.
7. **Ideas are not vendored.** When we take an idea but write our own code
   (most of the orchestration), we link the T3 Code file in a code comment
   with the commit, e.g. `// After t3code@cba2f06 apps/server/src/orchestration-v2/EffectOutbox.ts`.
   `status` can list these too, so we see when the source of an idea changed.

## The reference checkout

- `_references/t3code` is a full clone of `github.com/pingdotgg/t3code`
  (16,642 commits at `cba2f06`, not shallow), and is git-ignored.
- The script runs `git fetch` there before `pull`, and fails clearly if the
  pinned commit is missing (for example after a shallow re-clone).
- Anyone can rebuild it: `git clone https://github.com/pingdotgg/t3code.git _references/t3code`.

## More than one upstream

The same layout works for any upstream: `vendor/<name>/manifest.jsonc`,
`lock.json`, `LICENSE`. The script takes `--upstream <name>`. Candidates:
T3 Code now; Sandcastle (`mattpocock/sandcastle`, MIT) is **Open (O8)** for
sandbox and agent-runner pieces. See the
[Sandcastle study](./14-sandcastle-study.md) and [references](./references.md)
for what we found there.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Depend on T3 Code packages from npm | Not published as libraries; huge Effect graph; T3 Code-specific. |
| git submodule / subtree of the whole repo | Pulls all of T3 Code; edits are awkward; branding comes along. |
| Patch stack (store our edits as `.patch` files over pristine copies, like `patch-package`) | Works, but two places to look for every file. The 3-way merge gives the same result with one file. |
| Copy by hand, no lock | What the user wants to avoid: no way to know what changed upstream. |
