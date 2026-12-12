# Code: T3 Code inside Factory

**Decided (D95, 2026-12-10).** Factory runs T3 Code's web app at
`https://factory.birdwatch.com/code`, and T3 Code's server on Google Compute Engine
machines that people add from Factory's settings. The app at `/code` can switch between
those servers. This page is about the copy of T3 Code. The servers and cloud accounts are in
[servers.md](./servers.md), and how Factory reaches Google Cloud is in
[gcp-access.md](./gcp-access.md).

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

| Taken                                                                                              | Why                                              |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `apps/server`                                                                                      | T3 Code's server, which runs on each code server |
| `apps/web`                                                                                         | The web app served at `/code`                    |
| `packages/*`                                                                                       | Shared code both of them import                  |
| Root files, the build helpers from `scripts/lib`, `patches`, one icon from `assets/prod`, licenses | What the install and the builds need             |

Left out: the desktop and mobile apps, T3's own cloud services (`infra/`) and docs. Also left
out: tests, with the test kits, test helpers and fixtures only they use; T3's dev, debug,
fixture-recording, code generation and maintenance scripts (in `apps/server`, `apps/web` and
three packages); the GraphQL files only `generate` reads; T3's own Vercel and shadcn settings;
and T3's READMEs (`apps/web/deps/README.md` stays, because `.pnpmfile.cjs` points to it). About
89 MB and 3,500 files are copied (counted on 2026-12-12).

## Our changes

Two kinds, applied in this order by the script:

1. **Overlay files** in [vendor/t3code/code-overlay](../../vendor/t3code/code-overlay/): whole
   new files that T3 does not have. Today 19, all in `apps/web/src/factory/` (table below).
2. **Patches** in [vendor/t3code/code-patches](../../vendor/t3code/code-patches/), applied with
   `git apply` in name order. Each one is small (table below).

| Overlay file              | What it does                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `basePath.ts`             | Lets T3's router live under `/code`.                                                                                                                                                                                                                                                                                                                                         |
| `openNote.ts`             | The rules for the note Factory leaves in the browser tab: its shape, how old it may be, and which saved server it names. Also the addresses of Factory's home and Servers page. It has no React, so it can be tested alone.                                                                                                                                                  |
| `savedServers.ts`         | Reads the servers this browser has saved, for those rules.                                                                                                                                                                                                                                                                                                                   |
| `pairFromFactory.tsx`     | For the pairing page. With a fresh note it presses **Add backend** by itself, once, follows the pairing, and says "Could not connect this browser to `<server>`." when it fails. It also has the button to Factory's Servers page on that screen and next to T3's **Cancel**.                                                                                                |
| `openFromFactory.tsx`     | For the home page. For New session it starts the session in the project the note names; for Open Code, in the most recent project on the server the note names. It keeps the session on that server. It says "Opening …" while it waits, and "Could not open `<project>` on `<server>`.", "Could not reach `<server>`." or "`<server>` has no projects yet." when it cannot. |
| `FactoryEmptyState.tsx`   | The screen for a browser with no saved server. It links to Factory's Servers page.                                                                                                                                                                                                                                                                                           |
| `FactoryNoProjects.tsx`   | The home page when no saved server has a project: "No projects yet", with **Open Servers in Factory** first and T3's own choices after it.                                                                                                                                                                                                                                   |
| `signInRules.ts`          | When Claude Code, Codex or GitHub should be signed in on Factory's Servers page, and the texts that say so. It has no React, so it can be tested alone.                                                                                                                                                                                                                      |
| `signInInFactory.tsx`     | The links for those texts: in the message box, the banner above a session, the Providers page and the Welcome page. It passes on the rules from `signInRules.ts`.                                                                                                                                                                                                            |
| `githubInFactory.tsx`     | GitHub in Source control settings: Factory's advice and link, T3's account settings when GitHub has an account, and T3's token form only when a token is saved.                                                                                                                                                                                                              |
| `paletteInFactory.tsx`    | The command palette's **Back to Factory** and **Open Servers in Factory**, and the Add project entries that lead to Factory.                                                                                                                                                                                                                                                 |
| `backToFactory.tsx`       | The Factory icon in the sidebar, **Back to Factory** on the crash page, and **Open Servers in Factory** for the offline banner and other screens.                                                                                                                                                                                                                            |
| `settingsInFactory.tsx`   | Links from Settings to Factory's Servers page: in the header, in place of Projects' import row, in an empty Environments list, and in place of the update button of a server that Factory made.                                                                                                                                                                              |
| `ownServers.ts`           | The rules for the list of the person's own servers that Factory's Servers page leaves in the browser, by which the update button knows a server that Factory made. It has no React, so it can be tested alone.                                                                                                                                                               |
| `hiddenSettings.ts`       | The Settings pages Factory leaves out: today only SnapShots. It has no React, so it can be tested alone.                                                                                                                                                                                                                                                                     |
| `forgetOtherPerson.ts`    | Deletes T3 Code's data in the browser when another person opens `/code`, and makes open tabs load again. Also the rules for Factory's notes about deleted servers. No React and no app imports, so it can be tested alone.                                                                                                                                                   |
| `forgetDeleted.ts`        | Removes the servers that Factory's notes name from the browser's saved servers.                                                                                                                                                                                                                                                                                              |
| `reachableOpenTargets.ts` | Drops the server's `.local` name from VS Code's ways to open it over SSH. It has no React, so it can be tested alone.                                                                                                                                                                                                                                                        |
| `devServers.ts`           | Keeps the person's own browser from opening a server's `localhost`, and says why.                                                                                                                                                                                                                                                                                            |

| Patch                            | What it changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0001-build-server-and-web-only` | Lets the install skip the patches for the apps we do not copy, turns off T3's remote build cache (its code is in `infra/`), and drops the desktop app's license list from the web build.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `0002-serve-under-a-path`        | Uses `basePath.ts` in the router, and sends the pairing page back to `/code/` instead of `/`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `0003-open-from-factory`         | Calls four overlay files from three T3 files: `openFromFactory.tsx` and `FactoryNoProjects.tsx` from the home page (`routes/_chat.index.tsx`), `pairFromFactory.tsx` from the pairing page (`components/auth/PairingRouteSurface.tsx`), also for its button next to **Cancel**, and `FactoryEmptyState.tsx` from the empty screen (`components/HostedEmptyState.tsx`). Two more, `openNote.ts` and `savedServers.ts`, are used only by overlay files.                                                                                                                                                                                 |
| `0004-sign-in-in-factory`        | Calls `signInInFactory.tsx`, `signInRules.ts`, `githubInFactory.tsx` and `paletteInFactory.tsx` from nine T3 files in `components/`: the message box (`chat/ChatComposer.tsx`, `chat/ComposerControlsBar.tsx`), the banner above a session (`chat/ProviderStatusBanner.tsx`), the model picker (`chat/ModelPickerSidebar.tsx`), the Providers page (`settings/providerStatus.ts`, `settings/ProviderSettingsPanel.tsx`), Source control (`settings/SourceControlSettings.tsx`), the Welcome page (`onboarding/WelcomePage.tsx`) and the command palette (`CommandPalette.tsx`).                                                       |
| `0005-back-to-factory`           | Calls `backToFactory.tsx` from the sidebar (`components/sidebar/SidebarChrome.tsx`), the crash page (`routes/__root.tsx`), the offline banner (`components/chat/useSystemComposerBanners.tsx`) and "Thread unavailable" (`components/ThreadRouteView.tsx`).                                                                                                                                                                                                                                                                                                                                                                           |
| `0006-settings-in-factory`       | Calls `hiddenSettings.ts` from the settings route (`routes/_chat.settings.tsx`), menu (`SettingsSidebarNav.tsx`) and search (`settingsSearch.ts`), `settingsInFactory.tsx` from the Settings header, `ProjectsSettings.tsx`, `SavedEnvironmentRows.tsx` and `components/ServerUpdateAction.tsx`, and `backToFactory.tsx` from `ConnectionsSettings.tsx` (**Open Servers in Factory** in place of T3's **Add environment**). Without T3 Connect it hides Guest links and Mobile app, with their search entries (`LabsSettingsPanel.tsx`, `SettingsPanels.tsx`, `settingsSearch.ts`). The settings files are in `components/settings/`. |
| `0007-links-under-code`          | Keeps `/code` in copied links, one line in each of `packages/shared/src/threadLinks.ts`, `packages/shared/src/promptLinks.ts` and `apps/web/src/hostedPairing.ts`. No overlay file.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `0008-one-person-per-browser`    | Calls `forgetOtherPerson.ts` before the app starts, and `forgetDeleted.ts` right after it (`main.tsx`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `0009-server-only-addresses`     | Calls `reachableOpenTargets.ts` from `remoteOpen.ts`, and `devServers.ts` from the session's Servers list (`components/chat/ThreadServersPanel.tsx`) and the browser panel's **Open in browser** (`components/preview/PreviewView.tsx`).                                                                                                                                                                                                                                                                                                                                                                                              |
| `0010-no-star-prompt`            | Removes the two lines that count sent prompts for T3's prompt to star its repo on GitHub (`components/chat/useComposerSend.ts`), so the prompt never shows. No overlay file.                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Rule of thumb: put logic in an overlay file and keep the patch to the one line that calls it.

**Proposed (P137).** Patch `0003` and its overlay files let Factory open a project in T3 Code:
New session on Factory's Servers page leaves a note, and T3 Code pairs and opens that project
without a question ([servers.md: Opening a server in Code](./servers.md#opening-a-server-in-code)).
Patch `0004` and its overlay files send a person whose Claude Code or Codex is not signed in to
that same page. Five things to know when changing them:

- Without a note from Factory, the home page and the pairing page behave as upstream's. The
  screens for a browser with no server and with no projects, the button next to **Cancel** on the
  pairing page, and the advice for a Claude Code or Codex that is not signed in always differ.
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

**Proposed (P138–P147).** Patches `0005` to `0010`, the new parts of `0003` and `0004`, and
their overlay files build the way back to Factory (D111) and the settings that Factory covers
(D112), with the smaller fixes found on the way
([servers.md: Moving between Factory and T3 Code](./servers.md#moving-between-factory-and-t3-code)).
Things to know when changing them:

- Every link to Factory is a plain link (`<a href>` or `window.location.assign`), never T3's
  router: Factory is outside it. The addresses are `FACTORY_HOME_URL` and `FACTORY_SERVERS_URL`
  in `openNote.ts`. The words are fixed too: "Factory's Servers page" for the page,
  **Open Servers in Factory** for a button to it, and **Back to Factory** for the way home.
- To keep a patch small, T3's code is wrapped in a condition, not removed. Projects' import row
  sits behind `FACTORY_ADDS_PROJECTS` in `settingsInFactory.tsx`: false brings it back. T3's
  **Add environment** dialog is mounted only while it is open.
- The update button treats a server as Factory's when the server reports neither a way to update
  itself nor how it was installed, which is how a server that Factory made reports itself, and its
  address is on the list of the person's own servers. Factory's Servers page writes that list to
  localStorage, under `factory:code:servers` (`apps/factory/src/features/settings/code-servers.ts`),
  each time it lists the servers. A T3 server installed with npm, or one run from a git checkout
  on a laptop, keeps T3's command.
- `0008` makes `main.tsx` wait, with a top-level `await`, until `forgetOtherPerson.ts` has
  decided. When T3 Code's data in the browser is another person's, the page deletes it and loads
  again instead of starting: T3's modules read localStorage as they load, before `main.tsx` runs.
  Before it deletes, it waits for the other `/code` pages to unload, through a Web Lock that every
  page shares while it runs, so that none of them writes the old data back.
  The cookie comes from Factory's route for `/code` (below), and the localStorage keys from
  `apps/factory/src/features/settings/code-servers.ts`. A test checks that the names match.
- `0010` is the only patch that takes something out of T3 Code's look. D97 keeps that look, so it
  waits for the user's yes (P147).

## Commands

`pnpm code <command>` runs [scripts/code/sync.ts](../../scripts/code/sync.ts). It reads T3 Code
from `_references/t3code` (a clone; see [AGENTS.md](../../AGENTS.md)).

| Command                 | What it does                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `pnpm code status`      | How many T3 commits since the pinned one touch what we copy.                                                |
| `pnpm code pull [sha]`  | Rebuilds `code/` from T3 at the pinned commit (or a new one, which it then pins), and updates the lockfile. |
| `pnpm code check`       | Fails if `code/` differs from what the manifest, overlay and patches give. Read-only.                       |
| `pnpm code diff`        | Shows how `code/` differs from that.                                                                        |
| `pnpm code save <name>` | Saves your edits in `code/` as a patch, for example `0011-fix-something`.                                   |

### Taking a new T3 Code version

1. `git -C _references/t3code pull`, then `pnpm code status` and read T3's commit messages.
2. `pnpm code pull <sha>`. If a patch no longer applies, the script stops and names it. Make
   the change again by hand in `code/`, then `pnpm code save` with the same patch name.
3. `pnpm code check`, then build the web app (below) and try it on the dev environment.
4. Commit as `chore(code): sync t3code to <short-sha>`.

### Changing T3 Code's code

Edit the file in `code/`, then `pnpm code save 0011-what-it-does`. A new whole file goes in
the overlay instead. `pnpm code check` keeps everyone honest.

The copy has no tests, and everything in the overlay folder is copied. So tests of overlay files
live next to it, in [vendor/t3code/code-tests](../../vendor/t3code/code-tests/). Today they cover
the overlay files with no React: `openNote.ts`, `signInRules.ts`, `hiddenSettings.ts`,
`reachableOpenTargets.ts`, `forgetOtherPerson.ts` and `ownServers.ts`. `pnpm test` runs them last. To run only these, from the repo root:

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
  `FACTORY_SKIP_CODE_BUILD=1` to skip it. It then rewrites the app's `manifest.webmanifest` to use
  `/code` paths, so Add to Home Screen opens `/code/` with T3 Code's icons (Proposed, P144).
- The page itself goes through Factory's route `/code/$`
  ([apps/factory/src/routes/code.$.ts](../../apps/factory/src/routes/code.$.ts)), which serves it
  from [lib/code-page.ts](../../apps/factory/src/lib/code-page.ts). A person who
  is not signed in to Factory is sent to the sign-in page first (Decided, D99). The page also
  sets the cookie `factory_code_person`, which names the signed-in person (Proposed, P145). The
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
the repo is public, and T3's icons are in it: `code/assets/prod/t3-black-web-apple-touch-180.png`
and the favicons and icons in `code/apps/web/public`. What to do about it (an "unofficial"
notice, our own name and icons in an overlay, or both) is Open (O53).
