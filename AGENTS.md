# Factory

Factory is our open-source software factory. A person opens a web app, picks
a project and a coding agent, and gives it a task. The person watches it work
live, answers approvals, and takes the result as a diff, branch or PR. It was
called Hatchery until 2026-12-07 (D62). The repo is public at
<https://github.com/BirdWatchOS/factory>, under the MIT license.

- Start here: [docs/design/README.md](docs/design/README.md)
- Words: [docs/design/02-glossary.md](docs/design/02-glossary.md)
- Every decision: [docs/design/decisions.md](docs/design/decisions.md)

These are good defaults, not laws. The user's instructions win. If a rule
here fights the task in front of you, say so and get the user's sign-off
before you break it.

## Words in this file

- **you**: the coding agent reading this file.
- **user**: the person you are working with in this repo.

## Current phase: the first version (the board)

- **The first version is built (Decided, D69).** It is the board, at
  `https://factory.birdwatch.com/board`, built on 2026-12-07 with the copied
  T3 Code UI and our owned UI copies in `packages/ui` (D58, D60). The
  docs-only phase (D8) is over for these parts. Apart from T3 Code at `/code`
  (D95), the rest of Factory, running coding agents in sessions, is still
  design only.
- **The board was rebuilt the same day (Decided, D72–D76, D78 and D79).** It takes T3
  Code's look and feel but never its branding (D73), has chat as good as
  Slack's in an app of enterprise quality (D74), and reads and writes through
  TanStack Query with Convex for optimistic UI (D72). Changes are checked on
  the dev environment before production (D75), and a merge to `dev` or
  `main` deploys that environment (D80). Owners invite people by email
  through SendGrid (D76). Channels have members, managed in a popup (D78),
  and every page has T3 Code's top bar (D79). Proposed while rebuilding:
  P94–P105; Open: O45–O46.
- **Threads got topics and tasks left channels (Decided, D81–D86, 2026-12-08).**
  Each thread has a topic and opens as a chat in the right panel (D81, D85).
  A channel is a Slack-style timeline of topic cards, oldest at the top;
  replies never move a card (D86).
  Tasks stand alone on the board, outside channels, each with its own chat
  (D82); tasks and threads link many to many (D83); existing tasks move out
  of their channels, linked to their old threads (D84). Proposed for them:
  P106–P109. The migration ran on dev and production on 2026-12-08.
- Decided for it on 2026-12-07: Convex is the backend and the database (D66);
  `apps/factory` is the TanStack Start web app, and `packages/backend` holds
  only the Convex code (D67); Better Auth signs people in (D68).
- Proposed while building, waiting for the user's yes: hosting on Vercel
  (P85), email and password with closed sign-up (P86), the HTTP API as Convex
  HTTP actions (P87), what the first version leaves out of the board plan
  (P88), and server rendering with four server pieces (P89, which differs
  from P27).
- Decided on 2026-12-07 after the first version: coding agents reach the board
  through a hosted MCP server at `https://factory.birdwatch.com/mcp`, packed with
  the board skill as the Factory plugin for Claude Code and Codex (D77). How it
  works is Proposed (P93). Setup: [docs/board/agents.md](docs/board/agents.md).
- **The architecture is being reworked (Decided, D61).** The user removed the
  architecture docs, the server and runner code, and the architecture
  decisions on 2026-12-07; they are in git at commit `f78ff77`. D66–D68 set
  the first version's stack; the rest of the rework is the user's. Do not
  restore removed docs or code, and do not design architecture beyond the
  board, unless the user asks.
- Do not build features or add workspaces unless the user asks. When a
  package does the job, use it instead of hand-written code (Decided, D70:
  "for anything that has package, use it").
- **T3 Code runs at `/code` (Decided, D95–D110, 2026-12-10).** The front end is
  part of Factory, and T3 Code's backend runs on each server (D99). Anyone
  signed in adds a Google Compute Engine server in Settings → Code → Servers
  with one click (D98, D100); it has 8 GB of memory (D103), and cost is set
  aside for now (D101). Cloud accounts holds the Google Cloud keys used to
  create them, and only owners see it (Proposed, P127). The app can switch
  servers. A verbatim copy in `code/` has our overlay and small patches (D96)
  and stays in the repo (D104), and `/code` keeps T3 Code's name and look
  (D97). Servers run T3 Code's server under systemd (D105), get their HTTPS
  certificates automatically (D102), and Factory's secrets are encrypted in
  the database (D106). Other details are Proposed (P119, P120, P122, P124,
  P126, P127); the trademark question is Open (O53) and set aside by the
  user. See [docs/code](docs/code/README.md).
- **A code server has sign-ins and projects (Decided, D107–D110, 2026-12-10).**
  Each person signs their own server in to GitHub (D108) and to Claude Code or
  Codex (D109), on the server's card in Settings → Code → Servers. They add
  GitHub repos to it as projects, any repo their GitHub account can reach
  (D107, D110), and **New session** on a project opens T3 Code with a new
  session in that repo (D107). How it is built is Proposed (P128–P137): the
  helper, a small program on each server, runs the sign-ins and the clones,
  and Factory stores no sign-in token and no copy of a server's sign-ins or
  projects. Open: O54–O57. A server made before this must be stopped and
  started once. See [servers](docs/code/servers.md).
- **T3 Code leads back to Factory (Decided, D111–D112, 2026-12-10).** T3 Code
  at `/code` has a way back to Factory (D111), and its settings that Factory
  already covers can be hidden (D112). How it
  is built is Proposed (P138–P147): a Factory icon at the foot of T3 Code's
  sidebar, **Open Servers in Factory** where T3 Code gave its own sign-in or
  server advice, Open Code that stays on its server, copied links that keep
  `/code`, one person's data per browser, and deleted servers forgotten. Open:
  O58–O61. See [Moving between Factory and T3 Code](docs/code/servers.md#moving-between-factory-and-t3-code).
- Decided so far: TanStack Start for the web app (D14), the web UI libraries
  (D58), lint and format like T3 Code (D54), Convex (D66), the workspaces
  (D67), Better Auth (D68), the board as the first version (D69), packages
  instead of hand-written helpers (D70), new credentials in
  `.envs/.env.production` (D71), TanStack Query with Convex (D72), T3 Code's
  look (D73), Slack-grade chat (D74), the dev environment (D75), email
  invitations (D76), the board's MCP server and plugin for coding agents (D77),
  channel members (D78), T3 Code's top bar (D79), deploying on merge (D80),
  titled threads (D81), standalone tasks (D82), links (D83), moving tasks
  out of channels (D84), where a thread opens (D85), topic cards (D86) and
  T3 Code's tokens and UI components as the base (D87), with true black dark
  mode (D88), T3's type scale (D89), our conventions for owned code (D90), T3's
  stock overlays (D91), a restyle lint guard (D92), the unused agent copies
  deleted (D93), Google Cloud access with a key in `.envs/` (D94), T3 Code at
  `/code` with servers added from Settings (D95), the verbatim copy with patches
  (D96), T3 Code's name and look at `/code` (D97), adding a server with one
  click (D98), the front end as part of Factory (D99), anyone signed in adding
  a server (D100), cost set aside (D101), automatic certificates (D102), 8 GB
  servers (D103), the copy kept in the repo (D104), systemd on code servers
  (D105), encrypted secrets (D106), projects on a code server, with each session
  started in one (D107), each person's own GitHub sign-in on their server (D108),
  each person's own coding agent accounts (D109), any repo the person's GitHub
  account can reach as a project (D110), a way back to Factory from `/code`
  (D111) and T3 Code settings that Factory covers hidden (D112).
  See `decisions.md` for
  the rest.
- The docs describe the target. The code describes today. When they disagree,
  say which one you mean.
- Fight scope creep. Find the real constraint, then the smallest model that
  makes the correct behavior obvious.

## Repo map

What exists today:

```text
apps/factory/                The web app (@birdwatch/factory-app, D67): TanStack Start 1.170 on
                             Vite 8 with Nitro, React 19 + React Compiler, Tailwind 4 (port 3000
                             in dev). src/routes/: the board under /board (D69), the public pages
                             /sign-in, /invite/<token>, /forgot-password and /reset-password, and
                             server routes: /api/auth/* (Better Auth), /api/v1/* (forwards
                             the board's HTTP API to Convex) and /mcp (the board's MCP server
                             for coding agents, src/lib/mcp.ts, D77), and /code/* (code.$.ts,
                             behind Factory's sign-in, D99, P119; built app in public/code).
                             Settings has a Code group: Servers, where each of your servers is a
                             card with its sign-ins and projects (D95, D107–D110), and Cloud
                             accounts for owners (P127).
                             src/shell/: the board's frame (sidebar, top bar, right panel, Mod+K).
                             src/features/: chat, channels, links, tasks, activity, inbox, search,
                             settings, auth. src/data/:
                             the data layer (TanStack Query with Convex, optimistic updates, D72).
                             src/styles/: T3 Code's look (D73). vitest tests sit next to the code.
                             Hosted on Vercel (Proposed, P85): production at
                             factory.birdwatch.com, dev at dev.factory.birdwatch.com (D75).
packages/backend/            Convex code only (@birdwatch/factory-backend, D66, D67). convex/
                             holds the schema, the board functions, links, migrations.ts (moving tasks
                             out of channels, D84), the HTTP API (http.ts),
                             Better Auth (auth.ts), people and tokens, invitations (invites.ts),
                             email through SendGrid (emails.ts, D76), seed.ts, timers.ts (lease
                             expiry, old idempotency keys) and crons.ts (the daily cleanup job).
                             codeServers.ts and codeServersNode.ts are the code servers'
                             control plane (Proposed, P126). codeServerRemote.ts asks the helper
                             on a server for pairing tokens, sign-ins and projects (Proposed,
                             P128); it never loads Google's library, so those clicks stay quick.
                             convex-test tests in convex/*.test.ts. Pushed to the Convex dev
                             deployment first, then to production.
packages/typescript-config/  Shared tsconfig: base.json (NodeNext, strict,
                             noUncheckedIndexedAccess), used by packages/ui and scripts.
                             nextjs.json is left over from the removed Next.js apps.
packages/ui/                 src/vendor/t3code/ holds 116 copied T3 Code files in 10 file sets.
                             src/components/ holds owned shadcn/coss copies and markdown.tsx
                             (ours: hardened Streamdown); src/styles/agent.css holds their CSS;
                             src/lib/ holds stand-ins. UI libraries installed (D58). Used by
                             apps/factory.
scripts/upstream/sync.ts     The sync script: copies and syncs upstream code (D51).
scripts/code/                sync.ts writes code/ (pnpm code, D96); build-web.ts builds /code.
code/                        Verbatim T3 Code server, web app and shared packages, with our patches
                             and overlay (D96). Written by pnpm code at a pinned commit.
infra/code-server/           VM setup (Decided, D105): bootstrap.sh, setup.sh, Caddyfile, two
                             systemd units and README.md. pair-helper.mjs and helper/ are the
                             helper: pairing tokens, sign-ins and projects (Proposed, P128).
                             Its node:test tests sit in helper/ and, against stub tools, test/.
vendor/t3code/               manifest.jsonc, lock.json, LICENSE, NOTES.md for the UI file sets.
                             code.jsonc, code-overlay/ (18 files), code-patches/ (ten patches)
                             and code-tests/ (tests of the overlay files with no React: the
                             note, sign-ins, settings, SSH targets, one person per browser)
                             for code/ (D96, P137–P147).
.oxlintrc.json               oxlint 1.94.0 with T3 Code's lint rules (D54): lints the repo.
.oxfmtrc.json                oxfmt 0.79.0 with T3 Code's settings (D54): formats the repo,
                             Markdown too, and every copied file.
.vercelignore                Keeps .envs/, .env*, _references/, .agents/, .claude/ and build
                             output out of what `vercel deploy` uploads.
.envs/                       Git-ignored. .env.production holds deploy keys, secrets and the
                             admin account; gcp-factory-admin.json is the Google Cloud service
                             account key (D94). Never print, copy or commit their values.
docs/design/                 The design docs: 00, 02, 03, 09, 11, decisions.md,
                             references.md, images/ (PNG diagrams, Mermaid sources in
                             images/src/). The architecture docs were removed (D61).
docs/webapp/                 Guide to the UI code in packages/ui, and how apps/factory uses it
                             (D60).
docs/board/api.md            The board's HTTP API as built (Proposed, P87).
docs/board/agents.md         How coding agents connect to the board: the setup guide a person hands
                             to their agent, and how to change the plugin (D77).
docs/code/                   T3 Code at /code (D95–D110): the copy, servers with their sign-ins
                             and projects, and cloud accounts.
plugins/factory/             The Factory plugin for Claude Code and Codex (D77): one manifest and
                             one MCP settings file each, and the shared board skill
                             (skills/board/SKILL.md). Bump the version in both manifests on any
                             change here.
.claude-plugin/              marketplace.json: the plugin marketplace for Claude Code (birdwatch).
.agents/plugins/             marketplace.json: the plugin marketplace for Codex (birdwatch).
docs/plans/board/            The board plan (D64): our own message board for people and coding
                             agents, after Vercel Board. Its storage is Convex (D66); its first
                             version is built (D69) and rebuilt (D72–D76); the rest is Proposed
                             (P50–P89) and Open (O26–O45).
docs/plans/agent-machines/   The agent machines plan: one cloud machine per person on Google
                             Compute Engine, with idle stop and wake. Docker is Proposed (P114);
                             built code servers use systemd instead (Decided, D105).
                             Proposed (P110–P118) or Open (O48–O52), except T3's server with
                             patches (D96) and Google Cloud access: birdwatch-ai and a key in
                             .envs/ (D94), used as 04-gcp-access.md says.
docs/factory-deprecated/     Deprecated (D63). OpenRig study: factory methods and the factory
                             layer; images/ (PNG diagrams, Mermaid sources in images/src/).
                             Kept for reference; do not build on it unless the user asks.
.agents/skills/              Agent skills (see "Skills" below). .claude/skills/ links here.
_references/t3code/          Git-ignored, read-only clone of T3 Code at cba2f06.
README.md, LICENSE           The public front page and the MIT license (D62).
CONTRIBUTING.md, SECURITY.md How to contribute, and how to report a security problem.
THIRD_PARTY_NOTICES.md       What was copied from other projects, and its licenses.
```

The Next.js scaffolds `apps/webapp` and `apps/server` were removed (D67).
Code guide (D60): [docs/webapp](docs/webapp/README.md).

## Read first

| Area                 | Doc                                                                                                                                            |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| What we are building | [00](docs/design/00-vision.md)                                                                                                                 |
| How T3 Code works    | [03](docs/design/03-t3code-study.md)                                                                                                           |
| Web app and clients  | [09](docs/design/09-webapp.md)                                                                                                                 |
| Copying from T3 Code | [11](docs/design/11-upstream-vendoring.md)                                                                                                     |
| Web UI code          | [docs/webapp](docs/webapp/README.md)                                                                                                           |
| The board            | [board plan](docs/plans/board/README.md), [HTTP API](docs/board/api.md), [agents guide](docs/board/agents.md)                                  |
| Code                 | [the copy](docs/code/README.md), [servers and cloud accounts](docs/code/servers.md)                                                            |
| Agent machines       | [agent machines plan](docs/plans/agent-machines/README.md) (Proposed), [Google Cloud access](docs/plans/agent-machines/04-gcp-access.md) (D94) |

## Commands

pnpm 10.33.0 (`packageManager`), Node 24 or later (`engines`), Turborepo 2,
TypeScript 5.9. Workspaces: `apps/*`, `packages/*`.

| Command                                                                                                     | What it does today                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                                                                                              | Install all workspaces (`corepack pnpm install` when pnpm is not on the PATH).                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `pnpm dev`                                                                                                  | `turbo run dev`: the web app on :3000 (`vite dev` in `apps/factory`). It needs `VITE_CONVEX_URL` and `VITE_CONVEX_SITE_URL`; point them at the Convex dev deployment (the values of `DEV_CONVEX_URL` and `DEV_CONVEX_SITE_URL`), never at production. Start it only when the user asks: changes are checked on the dev environment instead.                                                                                                                                                    |
| `pnpm build`                                                                                                | First builds T3 Code's web app for `/code` with `scripts/code/build-web.ts`, into `apps/factory/public/code`, then runs `vite build` in `apps/factory`. `FACTORY_SKIP_CODE_BUILD=1` skips the `/code` build. Nitro writes Vercel's build output when it builds on Vercel.                                                                                                                                                                                                                      |
| `pnpm lint`                                                                                                 | oxlint with T3 Code's rules over every file outside vendored folders, then over vendored folders without the unused-directive report (P32). It also bans `useQuery` and `useMutation` from `convex/react` in `apps/factory` outside `src/data/`, so reads and writes go through TanStack Query (D72).                                                                                                                                                                                          |
| `pnpm format`                                                                                               | oxfmt: formats the whole repo, Markdown included (not `_references/`, `.agents/`, `.claude/`, `pnpm-lock.yaml`, generated route trees and Convex files, or build output).                                                                                                                                                                                                                                                                                                                      |
| `pnpm check`                                                                                                | `oxfmt --check`, then `pnpm lint`. CI-safe, read-only.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm typecheck`                                                                                            | `tsr generate && tsc --noEmit` in `apps/factory`, `tsc --noEmit -p convex` in `packages/backend`, `tsc --noEmit` in `packages/ui`, then `tsc -p scripts`.                                                                                                                                                                                                                                                                                                                                      |
| `pnpm --filter @birdwatch/factory-backend run deploy`                                                       | `convex deploy`: pushes `packages/backend/convex/` to the production Convex deployment. Needs `CONVEX_DEPLOY_KEY` (in `.envs/.env.production`) in the environment. Keep `run`: `pnpm deploy` is pnpm's own command. Deploy only when the user asks, after the change was checked on dev.                                                                                                                                                                                                       |
| A push or merge to `main` (or `dev`) on GitHub                                                              | Deploys production (or the dev environment) on its own (Decided, D80). The Vercel project `factory` (or `factory-dev`) builds, pushes the backend to its Convex deployment, then builds the web app. Builds for other branches are skipped, so pull requests get no preview. Push or merge only when the user asks.                                                                                                                                                                            |
| `vercel deploy --prod`                                                                                      | Deploys the web app to production (Vercel project `factory`) from the repo root. `.vercel/` (git-ignored) links the project, whose root directory is `apps/factory` (P85); `.vercelignore` keeps secrets out of the upload. Deploy only when the user asks.                                                                                                                                                                                                                                    |
| `CONVEX_DEPLOY_KEY=<DEV_CONVEX_DEPLOY_KEY> pnpm --filter @birdwatch/factory-backend exec convex dev --once` | Pushes `packages/backend/convex/` to the Convex dev deployment (`shiny-beagle-980`, D75) and regenerates `convex/_generated`. Put the value of `DEV_CONVEX_DEPLOY_KEY` from `.envs/.env.production` in the environment without printing it. The dev deployment has its own data (the admin account and the board `main`) and its own variables: `SITE_URL`, `BETTER_AUTH_SECRET`, `SENDGRID_API_KEY` and `EMAIL_FROM`.                                                                         |
| `VERCEL_ORG_ID=<VERCEL_TEAM_ID> VERCEL_PROJECT_ID=<DEV_VERCEL_PROJECT_ID> vercel deploy --prod`             | Deploys the web app from the repo root to the dev environment: the Vercel project `factory-dev`, at `https://dev.factory.birdwatch.com` (D75). Its build first pushes the backend to the Convex dev deployment (the project holds the dev deploy key), then builds the app against it. Check a change here before production.                                                                                                                                                                  |
| `pnpm upstream <command>`                                                                                   | The sync script: `status`, `diff`, `deps`, `add`, `pull`, `check`, `drop`. See below.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `pnpm code <command>`                                                                                       | The whole-app copy script (`scripts/code/sync.ts`): `status`, `pull [sha]`, `check`, `diff`, `save <name>`. Writes or checks `code/` from its pinned manifest, overlay and patches (D96). See [docs/code](docs/code/README.md).                                                                                                                                                                                                                                                                |
| `pnpm test`                                                                                                 | `turbo run test`: vitest in `apps/factory` (the web app's pure helpers, and the MCP server driven through the official MCP client) and in `packages/backend` (convex-test: read state, mentions, invitations, with SendGrid faked). Then the helper's tests and the tests of T3 Code's overlay: `node --test "infra/code-server/**/*.test.mjs" "vendor/t3code/code-tests/*.test.ts"`. Run one: `pnpm --filter @birdwatch/factory-app test` or `pnpm --filter @birdwatch/factory-backend test`. |
| `pnpm clean`                                                                                                | No package has a `clean` script; removes root `node_modules` and `.turbo`.                                                                                                                                                                                                                                                                                                                                                                                                                     |

The first owner and the board `main` come from `seed:setup` in
`packages/backend/convex/seed.ts`, run once after the first deploy (done for
production and dev). Commands are read from the `package.json` files. Run one
workspace's script with `pnpm --filter @birdwatch/factory-app <script>` or
`pnpm --filter @birdwatch/factory-backend run <script>`.
Docs work needs none of these. Do not start dev servers unless asked.
Stop what you start by the PID you captured; never kill by name pattern.

## Writing docs

- Plain English. Short sentences. One idea per paragraph. Tables for
  comparisons.
- Label every design statement **Decided** (the user said so), **Proposed**
  (our recommendation, waiting for a yes) or **Open** (needs a decision).
- Only the user decides. Never move an item to Decided on your own.
- When the user decides something: add it to `decisions.md` as the next
  `D<n>` with the date, fix every doc that describes it, and rewrite or remove
  the old text. Do not append a second account next to the stale one.
- Define a term once, in `02-glossary.md`. Elsewhere, use it and link it.
- Cite sources with the date you read them, and add them to `references.md`.
  Vendor prices, limits and terms change: re-read them before relying on them.
- New doc: next free number (`16-...md`) and a row in the README reading
  order table.
- Diagrams: write Mermaid in `docs/design/images/src/<name>.mmd`, render
  it to `images/<name>.png` (command in the
  [docs README](docs/design/README.md#diagrams)), embed the PNG with a
  one-line caption, and look at the PNG before you call it done.
- Before you finish, check whether your change makes another doc wrong.

## Skills

Installed in `.agents/skills/` (Codex reads them there; `.claude/skills/`
links to them for Claude Code). They are pinned in `skills-lock.json`; update
with `npx skills@latest update`.

| Skill                             | Use                                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `grill-with-docs`                 | The user starts it (`/grill-with-docs`). A long interview that stress-tests a plan and writes the results down. Loads the two below. |
| `grilling`                        | Asks the user rounds of numbered questions, each with a recommended answer.                                                          |
| `domain-modeling`                 | Sharpens terms and records decisions while you talk.                                                                                 |
| `convex` and 30 `convex-*` skills | Convex's own skills (`convex/agent-skills`): Convex code, deploys, auth, tests and reviews. `convex` points to the others.           |

**Where these skills write in this repo** (this overrides the skills'
defaults of a root `GLOSSARY.md` and `docs/adr/`):

- Glossary terms go in `docs/design/02-glossary.md`. Do not create a root
  `GLOSSARY.md`.
- Decisions go in `docs/design/decisions.md` as `D<n>` (Decided),
  `P<n>` (Proposed) or `O<n>` (Open), with the date and the doc that explains it.
  Do not create `docs/adr/` unless the user asks for ADRs.

## Architecture

The architecture is being reworked (Decided, D61). Its old rules were removed
with it, and new ones come from the user's rework. The first version's stack
is Decided: Convex for the backend and the database (D66), the `apps/factory`
and `packages/backend` workspaces (D67), and Better Auth for sign-in (D68).
How it is hosted and served is Proposed (P85, P87, P89). Ask the user before
you make any other architecture choice.

## Code from upstream (T3 Code)

T3 Code is our main reference ([03-t3code-study.md](docs/design/03-t3code-study.md)).
We rebuild its good parts (D1), except the verbatim copy at `/code` (D96).
That copy uses `pnpm code`; see [docs/code](docs/code/README.md). The rules below
describe the UI file sets.

- `_references/` is read-only and git-ignored. Never edit, build in, or
  import from it. To rebuild it:
  `git clone https://github.com/pingdotgg/t3code.git _references/t3code`.
- Copy upstream UI file sets only with the sync script (D7, D52):
  `pnpm upstream <status|diff|deps|add|pull|check|drop>`. Never copy T3 Code
  files by hand.
- Each file set's pinned commit lives in `vendor/t3code/lock.json` (all start
  at `cba2f06`). Only the script writes `lock.json`.
- To take more: add files to a file set (or a new one) in
  `vendor/t3code/manifest.jsonc`, run `deps <file-set>` until it reports no
  gaps or missing packages, then `add`. An upstream module you do not want to
  copy gets a stand-in in `packages/ui/src/lib/` and a `replacements` entry.
- Copy small file sets of individual files. Prefer pristine copies: wrap a vendored file
  instead of editing it. If you must edit one, say why in
  `vendor/t3code/NOTES.md`.
- Never copy T3 branding into the UI file sets: names, logos, icons, wordmark or app copy. The MIT
  license covers code only. Keep `vendor/t3code/LICENSE` and the header in
  each copied file. `pnpm upstream check` fails on brand words. It does not
  check `code/`, which keeps T3's name and look (D97); the trademark question
  is Open (O53).
- Read before you sync: `diff`, then the upstream commit messages, then
  `pull`. If upstream's `vite-plus` changed, bump oxlint and oxfmt to the
  versions it pins, in the same change
  ([11](docs/design/11-upstream-vendoring.md#lint)). The script never commits. Commit as
  `chore(upstream): sync t3code <file-set> to <short-sha>`.
- When you take an idea but write your own code, link the source in a
  comment: `// After t3code@cba2f06 <path>`.
- Small helpers from other projects are rewritten with
  `// After <repo>@<sha> <path>` links (Decided, D59), but only when no
  package does the job (Decided, D70). Only code we expect to
  keep syncing becomes an upstream; today that is T3 Code only.
- Owned shadcn/ui and coss ui copies (Decided, D58) use no sync script. Record
  edits in `packages/ui/src/components/NOTES.md`.

## Safety

- Never write to `_references/`.
- Never commit secrets: `.env*`, `.envs/`, provider keys, tokens, harness
  auth files. The repo is public (D62): anything committed and pushed is
  published.
- New credentials go in `.envs/.env.production` (Decided, D71). Read one
  value without printing it; never copy a value into docs, code or logs.
- Code copied from another project keeps its license. Add it to
  `THIRD_PARTY_NOTICES.md`.
- TanStack Start, the UI libraries, hosting platforms and coding agent
  harnesses change fast. Check facts against current docs
  before you rely on them, and mark anything you could not check as unverified.
- Do not commit, push or open a PR unless the user asks.
- Keep scratch notes out of the repo. Design content goes in
  `docs/design/`.
