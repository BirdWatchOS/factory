# Code: T3 Code inside Factory

**Decided (D95, 2026-12-10).** Factory runs T3 Code's web app at
`https://factory.birdwatch.com/code`, and T3 Code's server on Google Compute Engine
machines that people add from Factory's settings. The app at `/code` can switch between
those servers. This page is about the copy of T3 Code. The servers and cloud accounts are in
[servers.md](./servers.md).

## Words

- **The copy**: the folder `code/`. It is T3 Code's repository at one pinned commit, with only
  the parts we run, plus our small changes. A script writes it; nobody edits it by hand
  without saving the change as a patch.
- **Code server**: a VM running T3 Code's server for one person ([servers.md](./servers.md)).
- **Pairing**: T3 Code's own way to let a browser use a server: a one-time token that the
  browser trades for its own credential.

## Why a verbatim copy

**Decided (D96).** The user: "we can just literally bringing verbatim and fix what is
necessary", and "t3 will have more good stuffs coming in the future, I want to leverage what
people build and continue to keep upstream with less effort". So the copy is T3 Code's code as
it is. Our changes are few and small, and each is kept apart from T3's code so that taking a
new T3 version is one command. This is a second way of using T3 Code next to the UI copies in
`packages/ui` (D7, D52); it amends D1 (rebuild, not port) for `/code`.

**Decided (D97).** The app keeps T3 Code's name and look. The user: "we can keep the t3code
name" and "branding is not very important". This overrides D73 for `/code` only; the board
keeps its own look.

## What is copied

The manifest [vendor/t3code/code.jsonc](../../vendor/t3code/code.jsonc) lists it. In short:

| Taken                                                         | Why                                              |
| ------------------------------------------------------------- | ------------------------------------------------ |
| `apps/server`                                                 | T3 Code's server, which runs on each code server |
| `apps/web`                                                    | The web app served at `/code`                    |
| `packages/*`                                                  | Shared code both of them import                  |
| Root files, `scripts/lib`, `patches`, `assets/prod`, licenses | What the install and the builds need             |

Left out: the desktop and mobile apps, T3's own cloud services (`infra/`), docs, tests and
test fixtures. About 107 MB and 4,000 files are copied.

## Our changes

Three kinds, applied in this order by the script:

1. **Overlay files** in [vendor/t3code/code-overlay](../../vendor/t3code/code-overlay/): whole
   new files that T3 does not have. Today seven, all in `apps/web/src/factory/` (table below).
2. **Renames**: none. The user keeps T3 Code's name (D97).
3. **Patches** in [vendor/t3code/code-patches](../../vendor/t3code/code-patches/), applied with
   `git apply` in name order. Each one is small (table below).

| Overlay file            | What it does                                                                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `basePath.ts`           | Lets T3's router live under `/code`.                                                                                                                                                                         |
| `openNote.ts`           | The rules for the note Factory leaves in the browser tab: its shape, how old it may be, and which saved server it names. It has no React, so it can be tested alone.                                         |
| `savedServers.ts`       | Reads the servers this browser has saved, for those rules.                                                                                                                                                   |
| `pairFromFactory.tsx`   | For the pairing page. With a fresh note it presses **Add backend** by itself, once, follows the pairing, and says "Could not connect this browser to `<server>`." when it fails.                             |
| `openFromFactory.tsx`   | For the home page. It starts the new session in the project the note names, and keeps it on that server. It says "Opening …" while it waits, and "Could not open `<project>` on `<server>`." when it cannot. |
| `FactoryEmptyState.tsx` | The screen for a browser with no saved server. It links to Factory's Servers page.                                                                                                                           |
| `signInInFactory.tsx`   | For a session whose Claude Code or Codex is not signed in. It says to sign in on Factory's Servers page and links there, in place of T3's own advice.                                                        |

| Patch                            | What it changes                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0001-build-server-and-web-only` | Lets the install skip the patches for the apps we do not copy, turns off T3's remote build cache (its code is in `infra/`), and drops the desktop app's license list from the web build.                                                                                                                                                                                                       |
| `0002-serve-under-a-path`        | Uses `basePath.ts` in the router, and sends the pairing page back to `/code/` instead of `/`.                                                                                                                                                                                                                                                                                                  |
| `0003-open-from-factory`         | Calls three overlay files, one from each of three T3 files: `openFromFactory.tsx` from the home page (`routes/_chat.index.tsx`), `pairFromFactory.tsx` from the pairing page (`components/auth/PairingRouteSurface.tsx`) and `FactoryEmptyState.tsx` from the empty screen (`components/HostedEmptyState.tsx`). Two more, `openNote.ts` and `savedServers.ts`, are used only by overlay files. |
| `0004-sign-in-in-factory`        | Calls `signInInFactory.tsx` from three T3 files in `components/chat/`: the message box (`ChatComposer.tsx` and `ComposerControlsBar.tsx`) and the banner above a session (`ProviderStatusBanner.tsx`).                                                                                                                                                                                         |

Rule of thumb: put logic in an overlay file and keep the patch to the one line that calls it.

**Proposed (P137).** Patch `0003` and its overlay files let Factory open a project in T3 Code:
New session on Factory's Servers page leaves a note, and T3 Code pairs and opens that project
without a question ([servers.md: Opening a server in Code](./servers.md#opening-a-server-in-code)).
Patch `0004` and its overlay file send a person whose Claude Code or Codex is not signed in to
that same page. Five things to know when changing them:

- Without a note from Factory, T3 Code behaves as it does upstream. Only the empty screen, and
  the advice for a Claude Code or Codex that is not signed in, always differ.
- After the automatic press, T3's pairing page stays. It shows T3's own "Pairing backend" until
  the app loads again at its home page. So a click that works loads the app twice. When T3's page
  says that the pairing failed, ours says "Opening …" in its place for up to a second, until it
  knows how the pairing ended (below), and then "Could not connect …" if it did fail.
- The page stays because the press runs in a layout effect, before T3's router starts to listen
  for address changes. Keep the press there. After a press by hand, the router leaves for the home
  page at once, and the overlay does not follow that pairing. The home page's own screens for a
  pairing that runs or failed are only a safety net, in case a later T3 version listens sooner.
- How a pairing ended is worked out, not reported: it worked when this browser has saved a
  server at the note's address within a second after T3's handler returned. In a browser that had
  saved that server before, a pairing that failed therefore counts as one that worked.
- The new texts are plain English strings, not entries in T3's translation files. In
  `HostedEmptyState.tsx` the code the removed block used is left in place, unused, to keep the
  patch small.

## Commands

`pnpm code <command>` runs [scripts/code/sync.ts](../../scripts/code/sync.ts). It reads T3 Code
from `_references/t3code` (a clone; see [AGENTS.md](../../AGENTS.md)).

| Command                 | What it does                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pnpm code status`      | How many T3 commits since the pinned one touch what we copy.                                                |
| `pnpm code pull [sha]`  | Rebuilds `code/` from T3 at the pinned commit (or a new one, which it then pins), and updates the lockfile. |
| `pnpm code check`       | Fails if `code/` differs from what the manifest, overlay and patches give. Read-only.                       |
| `pnpm code diff`        | Shows how `code/` differs from that.                                                                        |
| `pnpm code save <name>` | Saves your edits in `code/` as a patch, for example `0005-fix-something`.                                   |

### Taking a new T3 Code version

1. `git -C _references/t3code pull`, then `pnpm code status` and read T3's commit messages.
2. `pnpm code pull <sha>`. If a patch no longer applies, the script stops and names it. Make
   the change again by hand in `code/`, then `pnpm code save` with the same patch name.
3. `pnpm code check`, then build the web app (below) and try it on the dev environment.
4. Commit as `chore(code): sync t3code to <short-sha>`.

### Changing T3 Code's code

Edit the file in `code/`, then `pnpm code save 0005-what-it-does`. A new whole file goes in
the overlay instead. `pnpm code check` keeps everyone honest.

The copy has no tests, and everything in the overlay folder is copied. So tests of overlay files
live next to it, in [vendor/t3code/code-tests](../../vendor/t3code/code-tests/). Today they cover
the rules in `openNote.ts`. `pnpm test` runs them last. To run only these, from the repo root:

```bash
node --test "vendor/t3code/code-tests/*.test.ts"
```

To change a patch that exists, edit the files in `code/` and save with that patch's name. The new
patch file then holds the old change and the new one.

T3 Code's own type check covers the overlay files too. Its task is `effect-tsgo tsrs --noEmit`
(`code/apps/web/vite.config.ts`). On 2026-12-10 it exited 0 in about 10 seconds, run from
`code/apps/web` after an install in `code/`. It prints "suggestion" lines about T3's own files;
those are not errors.

```bash
../../node_modules/.bin/effect-tsgo tsrs --noEmit --tsBuildInfoFile <a path outside the repo>
```

The last option keeps the build-info file out of `code/`.

## Build and serving

- [scripts/code/build-web.ts](../../scripts/code/build-web.ts) installs only the web app's
  packages in `code/`, builds it with `--base=/code/` and T3's "hosted" setting
  (`VITE_HOSTED_APP_URL`), and copies the result to `apps/factory/public/code` (git-ignored).
  `apps/factory`'s `build` script runs it first, so Vercel builds it on every deploy. Set
  `FACTORY_SKIP_CODE_BUILD=1` to skip it.
- The page itself goes through Factory's route `/code/$`
  ([apps/factory/src/routes/code.$.ts](../../apps/factory/src/routes/code.$.ts)). A person who
  is not signed in to Factory is sent to the sign-in page first (Decided, D99). The
  scripts, styles and fonts under `/code/assets` are public files, as on T3's own site.
- In hosted mode the app keeps its list of servers in the browser and talks to each server
  directly. Factory never sees that traffic. Factory only hands the browser a pairing link, and
  a note that says which project to open
  ([servers.md: Opening a server](./servers.md#opening-a-server-in-code)).

## The name and T3's trademark

T3 Code's [TRADEMARK.md](https://github.com/pingdotgg/t3code/blob/main/TRADEMARK.md) (read
2026-12-10 at `cba2f06`) says the MIT license covers only the code, not the name, logos or
icons. It asks anyone who publishes a fork, build or website to use their own branding, and to
make it "unmistakably clear" that the project is unofficial and not affiliated with T3 Tools.
Keeping the name (D97) goes against the first part. `/code` sits behind Factory's sign-in, but
the repo is public and `code/assets/prod` holds T3's icons. What to do about it (an
"unofficial" notice, our own name and icons in an overlay, or both) is Open (O53).
