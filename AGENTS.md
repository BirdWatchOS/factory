# Factory

Factory is our open-source software factory. A person opens a web app, picks
a project and a coding agent, and gives it a task. The person watches it work
live, answers approvals, and takes the result as a diff, branch or PR. The repo
is public at <https://github.com/BirdWatchOS/factory> under the MIT license (D62).

- Start here: [docs/design/README.md](docs/design/README.md)
- Words: [docs/design/02-glossary.md](docs/design/02-glossary.md)
- Every decision: [docs/design/decisions.md](docs/design/decisions.md)

These are good defaults, not laws. The user's instructions win. If a rule
here fights the task in front of you, say so and get the user's sign-off
before you break it.

## Words in this file

- **you**: the coding agent reading this file.
- **user**: the person you are working with in this repo.

## Current phase

- **Decided (D69).** Factory's first version is the board at
  <https://factory.birdwatch.com/board>. It uses the copied T3 Code UI and
  owned components in `packages/ui` (D58, D60).
- **Decided (D14, D66–D68, D72).** `apps/factory` is the TanStack Start web app.
  `packages/backend` holds the Convex backend and database code. Better Auth
  signs people in. The board uses TanStack Query with Convex for optimistic UI.
- **Decided (D73, D74, D78, D79).** The board uses T3 Code's look and feel
  with Factory's own branding. It aims for Slack-grade chat and enterprise
  quality. Channel members are managed in a popup. Every page uses T3 Code's
  top bar layout.
- **Decided (D75, D76, D80).** Check changes in the dev environment before
  production. A push or merge to `dev` deploys to dev. A push or merge to
  `main` deploys to production. Owners invite people by email through
  SendGrid.
- **Decided (D81–D83, D85, D86).** A channel shows a Slack-style timeline of
  titled thread cards, oldest first. Each card keeps its place when replies
  arrive. A thread opens as a chat in the right panel. Thread and task
  panels open at the latest reply or the unread **New** line. Tasks belong
  to the board and have their own chats. Tasks and threads can link many to
  many. Threads can also link to other threads.
- **Proposed (P85–P89).** The web app is hosted on Vercel and renders on the
  server with four server pieces. Sign-in uses email and password with
  closed sign-up. The HTTP API runs as Convex HTTP actions. P88 lists what
  the first version leaves out of the board plan.
- **Proposed (P94–P109).** The board plan covers the chat, channel, sign-in,
  settings, font, thread, task and link details. O45 asks which other Slack
  features to include. O46 asks about a shared secret for the auth proxy.
  Both are **Open**.
- **Decided (D77).** Coding agents reach the board through a hosted MCP server
  at <https://factory.birdwatch.com/mcp>. The Factory plugin for Claude Code
  and Codex bundles the MCP server configuration with the board skill.
  Setup is in [docs/board/agents.md](docs/board/agents.md).
  The details are **Proposed** (P93).
- **Decided (D8, D61, D123).** Running coding agents is built only as the
  simple chat at `/chat`. The user is reworking the architecture. Do not
  design architecture beyond the board and the chat unless the user asks.
- **Decided (D115, D116).** Factory builds its own wrapper for
  [harnesses](docs/design/decisions.md#d115). The
  [harness-provider package](packages/harness-provider/README.md) has a
  generic public API. Each harness gets its own folder behind that API.
  The first is `claude-code/`, for Claude Code through the Claude Agent SDK.
  T3 Code is a reference for the wrapper.
- **Decided (D119–D124).** Harness sessions run on Vercel Workflow, Upstash
  Redis and Vercel Sandbox. The first version is a simple chat at `/chat` in
  `apps/factory`, at <https://dev.factory.birdwatch.com/chat> on dev. Each
  chat is one session with its own Vercel Sandbox. Each message is one turn: a
  Vercel Workflow run starts the runner in the sandbox and, as the heartbeat
  check, starts it again when it stops (at most 3 starts). The runner drives
  Claude Code for that turn, writes its events to Upstash Redis and exits.
  The sandbox stops 10 minutes after the chat's latest turn event. Convex
  keeps each session's record. See
  [16](docs/design/16-harness-sandbox.md). **Proposed (P119–P125)** covers
  how. **Open (O67, O68).** A daily cap on awake hours and when a quiet
  session is archived, and where event history lives.
- **Decided (D94).** Factory has Google Cloud access: the project
  `birdwatch-ai` and its service account key in `.envs/`.
  **Proposed (P118).** The key is limited to managing Compute Engine.
  See [docs/gcp-access.md](docs/gcp-access.md).
- Do not build features or add workspaces unless the user asks. Use a
  package when it does the job (Decided, D70: "for anything that has package, use it").
- Code and docs that were removed stay removed. Do not restore them unless
  the user asks.
- **Decided so far.** TanStack Start for the web app (D14), the web UI
  libraries (D58), lint and format like T3 Code (D54), Convex (D66), the
  workspaces (D67), Better Auth (D68), the board as the first version (D69),
  packages for helpers (D70), new credentials in `.envs/.env.production`
  (D71), TanStack Query with Convex (D72), T3 Code's look (D73), Slack-grade
  chat (D74), the dev environment (D75), email invitations (D76), the board's
  MCP server and plugin (D77), channel members (D78), T3 Code's top bar
  (D79), deploying on merge (D80), titled threads (D81), standalone tasks
  (D82), links (D83), where a thread opens (D85), topic cards (D86), T3 Code's
  tokens and UI components (D87), true black dark mode (D88), T3 Code's type
  scale (D89), conventions for owned code (D90), T3 Code's stock overlays
  (D91), a restyle lint guard (D92), Google Cloud access (D94), our own
  harness wrapper (D115), the harness-provider package (D116), a sandbox for
  each session (D119), events in Redis (D120), a heartbeat check that resumes
  the runner (D121), Convex tracking each session's sandbox (D122), Vercel
  Workflow, Upstash Redis and Vercel Sandbox with a simple chat at `/chat`
  (D123), and the sandbox stopping 10 minutes after the chat's latest turn
  event (D124). See [decisions.md](docs/design/decisions.md) for the full list.
- The docs describe the target. The code describes today. When they disagree,
  say which one you mean.
- Fight scope creep. Find the real constraint, then the smallest model that
  makes the correct behavior obvious.

## Repo map

What exists today:

```text
apps/factory/                The web app (@birdwatch/factory-app, D67): TanStack Start 1.170 on
                             Vite 8 with Nitro, React 19 + React Compiler, Tailwind 4 (port 3000
                             in dev). src/routes/: the board under /board (D69), the chat under
                             /chat (D123), the public pages /sign-in, /invite/<token>,
                             /forgot-password and /reset-password, and server routes:
                             /api/auth/* (Better Auth), /api/v1/* (forwards the board's HTTP API
                             to Convex), /mcp (the board's MCP server for coding agents,
                             src/lib/mcp.ts, D77) and /api/chat/* (the chat's API).
                             src/shell/: the board's frame (sidebar, top bar, right panel, Mod+K).
                             src/features/: chat, channels, links, tasks, activity, inbox, search,
                             settings, auth, harness-chat (the /chat pages). src/data/:
                             the data layer (TanStack Query with Convex, optimistic updates, D72).
                             src/styles/: T3 Code's look (D73). src/harness/: the chat's Redis
                             and Vercel Sandbox helpers and its API types. src/workflows/:
                             chat-turn.ts, the Vercel Workflow that runs one chat turn, and
                             turn-check.ts, the decisions of its heartbeat check and idle
                             stop (the workflow() plugin in vite.config.ts builds them).
                             vitest tests sit next to the code.
                             Hosted on Vercel (Proposed, P85): production at
                             factory.birdwatch.com, dev at dev.factory.birdwatch.com (D75).
packages/backend/            Convex code only (@birdwatch/factory-backend, D66, D67). convex/
                             holds the schema, the board functions, links, the HTTP API (http.ts),
                             Better Auth (auth.ts), people and tokens, invitations (invites.ts),
                             email through SendGrid (emails.ts, D76), seed.ts, timers.ts (lease
                             expiry, old idempotency keys), crons.ts (the daily cleanup job) and
                             harnessSessions.ts (the chat's session records, D122).
                             convex-test tests in convex/*.test.ts. Pushed to the Convex dev
                             deployment first, then to production.
packages/harness-provider/   The harness wrapper (@birdwatch/factory-harness-provider, D115, D116).
                             src/generic/: the generic types, the Redis keys and scripts, and the
                             provider interface. src/claude-code/: Claude Code through the Claude
                             Agent SDK. src/runner/: the runner the sandbox runs.
                             scripts/embed-runner.ts writes src/runner/files.generated.ts
                             (git-ignored), the runner files the web app copies into each sandbox.
packages/typescript-config/  Shared tsconfig: base.json (NodeNext, strict,
                             noUncheckedIndexedAccess), used by packages/ui,
                             packages/harness-provider and scripts.
packages/ui/                 src/vendor/t3code/ holds 74 copied T3 Code files in 7 file sets.
                             src/components/ holds owned shadcn/coss copies and markdown.tsx
                             (ours: hardened Streamdown); src/styles/agent.css holds their CSS;
                             src/lib/ holds stand-ins. UI libraries installed (D58). Used by
                             apps/factory.
scripts/upstream/sync.ts     The sync script: copies and syncs upstream code (D51).
vendor/t3code/               manifest.jsonc, lock.json, LICENSE, NOTES.md for the UI file sets.
.oxlintrc.json               oxlint 1.94.0 with T3 Code's lint rules (D54): lints the repo.
.oxfmtrc.json                oxfmt 0.79.0 with T3 Code's settings (D54): formats the repo,
                             Markdown too, and every copied file.
.vercelignore                Keeps .envs/, .env*, _references/, .agents/, .claude/ and build
                             output out of what `vercel deploy` uploads.
.envs/                       Git-ignored. .env.production holds deploy keys, secrets and the
                             admin account; gcp-factory-admin.json is the Google Cloud service
                             account key (D94). Never print, copy or commit their values.
docs/design/                 The design docs: 00, 02, 03, 09, 11, 16, decisions.md,
                             references.md, images/ (PNG diagrams, Mermaid sources in
                             images/src/).
docs/webapp/                 Guide to the UI code in packages/ui, and how apps/factory uses it
                             (D60).
docs/board/api.md            The board's HTTP API (Proposed, P87).
docs/board/agents.md         How coding agents connect to the board: the setup guide a person hands
                             to their agent, and how to change the plugin (D77).
docs/gcp-access.md           Using Factory's Google Cloud access (D94, P118).
plugins/factory/             The Factory plugin for Claude Code and Codex (D77): one manifest and
                             one MCP settings file each, and the shared board skill
                             (skills/board/SKILL.md). Bump the version in both manifests on any
                             change here.
.claude-plugin/              marketplace.json: the plugin marketplace for Claude Code (birdwatch).
.agents/plugins/             marketplace.json: the plugin marketplace for Codex (birdwatch).
docs/plans/board/            The plan for Factory's board for people and coding agents (D64).
                             It covers the board today and Proposed and Open items.
.agents/skills/              Agent skills (see "Skills" below). .claude/skills/ links here.
_references/t3code/          Git-ignored, read-only clone of T3 Code at cba2f06.
README.md, LICENSE           The public front page and the MIT license (D62).
CONTRIBUTING.md, SECURITY.md How to contribute, and how to report a security problem.
THIRD_PARTY_NOTICES.md       Code from other projects and its licenses.
```

Code guide (D60): [docs/webapp](docs/webapp/README.md).

## Read first

| Area                 | Doc                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| What we are building | [00](docs/design/00-vision.md)                                                                                |
| How T3 Code works    | [03](docs/design/03-t3code-study.md)                                                                          |
| Web app and clients  | [09](docs/design/09-webapp.md)                                                                                |
| Copying from T3 Code | [11](docs/design/11-upstream-vendoring.md)                                                                    |
| Harness and chat     | [16](docs/design/16-harness-sandbox.md)                                                                       |
| Web UI code          | [docs/webapp](docs/webapp/README.md)                                                                          |
| The board            | [board plan](docs/plans/board/README.md), [HTTP API](docs/board/api.md), [agents guide](docs/board/agents.md) |
| Google Cloud access  | [docs/gcp-access.md](docs/gcp-access.md) (D94)                                                                |

## Commands

pnpm 10.33.0 (`packageManager`), Node 24 or later (`engines`), Turborepo 2,
TypeScript 5.9. Workspaces: `apps/*`, `packages/*`. The harness-provider
package requires Node 24.15 or later.

| Command                                                                                                     | What it does today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`                                                                                              | Install all workspaces (`corepack pnpm install` when pnpm is not on the PATH).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pnpm dev`                                                                                                  | `turbo run dev`: the web app on :3000 (`vite dev` in `apps/factory`). It needs `VITE_CONVEX_URL` and `VITE_CONVEX_SITE_URL`; point them at the Convex dev deployment (the values of `DEV_CONVEX_URL` and `DEV_CONVEX_SITE_URL`), never at production. Start it only when the user asks: changes are checked on the dev environment instead.                                                                                                                                                                                                                                                   |
| `pnpm build`                                                                                                | Runs `turbo run build`: in `apps/factory`, the harness embed (the runner files, `pnpm --filter @birdwatch/factory-harness-provider run embed`) and then `vite build`; in `packages/harness-provider`, the embed and then its TypeScript build. Nitro writes Vercel's build output when it builds on Vercel.                                                                                                                                                                                                                                                                                   |
| `pnpm lint`                                                                                                 | oxlint with T3 Code's rules over every file outside vendored folders, then over vendored folders without the unused-directive report (P32). It also bans `useQuery` and `useMutation` from `convex/react` in `apps/factory` outside `src/data/`, so reads and writes go through TanStack Query (D72).                                                                                                                                                                                                                                                                                         |
| `pnpm format`                                                                                               | oxfmt: formats the whole repo, Markdown included (not `_references/`, `.agents/`, `.claude/`, `pnpm-lock.yaml`, generated route trees and Convex files, or build output).                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `pnpm check`                                                                                                | `oxfmt --check`, then `pnpm lint`. CI-safe, read-only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `pnpm typecheck`                                                                                            | `turbo run typecheck` runs the harness embed, then `tsr generate && tsc --noEmit`, in `apps/factory`; `tsc --noEmit -p convex` in `packages/backend`; `tsc --noEmit` in `packages/ui`; and the embed, then `tsc --noEmit`, in `packages/harness-provider`. Then `tsc -p scripts` checks scripts.                                                                                                                                                                                                                                                                                              |
| `pnpm --filter @birdwatch/factory-backend run deploy`                                                       | `convex deploy`: pushes `packages/backend/convex/` to the production Convex deployment. Needs `CONVEX_DEPLOY_KEY` (in `.envs/.env.production`) in the environment. Keep `run`: `pnpm deploy` is pnpm's own command. Deploy only when the user asks, after checking the change on dev.                                                                                                                                                                                                                                                                                                         |
| A push or merge to `main` (or `dev`) on GitHub                                                              | Deploys production (or the dev environment) on its own (Decided, D80). The Vercel project `factory` (or `factory-dev`) builds, pushes the backend to its Convex deployment, then builds the web app. Builds for other branches are skipped, so pull requests get no preview. Push or merge only when the user asks.                                                                                                                                                                                                                                                                           |
| `vercel deploy --prod`                                                                                      | Deploys the web app to production (Vercel project `factory`) from the repo root. `.vercel/` (git-ignored) links the project, whose root directory is `apps/factory` (P85); `.vercelignore` keeps secrets out of the upload. Deploy only when the user asks.                                                                                                                                                                                                                                                                                                                                   |
| `CONVEX_DEPLOY_KEY=<DEV_CONVEX_DEPLOY_KEY> pnpm --filter @birdwatch/factory-backend exec convex dev --once` | Pushes `packages/backend/convex/` to the Convex dev deployment (`shiny-beagle-980`, D75) and regenerates `convex/_generated`. Put the value of `DEV_CONVEX_DEPLOY_KEY` from `.envs/.env.production` in the environment without printing it. The dev deployment has its own data (the admin account and the board `main`) and its own variables: `SITE_URL`, `BETTER_AUTH_SECRET`, `SENDGRID_API_KEY` and `EMAIL_FROM`.                                                                                                                                                                        |
| `VERCEL_ORG_ID=<VERCEL_TEAM_ID> VERCEL_PROJECT_ID=<DEV_VERCEL_PROJECT_ID> vercel deploy --prod`             | Deploys the web app from the repo root to the dev environment: the Vercel project `factory-dev`, at `https://dev.factory.birdwatch.com` (D75). Its build first pushes the backend to the Convex dev deployment (the project holds the dev deploy key), then builds the app against it. Check a change here before production.                                                                                                                                                                                                                                                                 |
| `pnpm upstream <command>`                                                                                   | The sync script: `status`, `diff`, `deps`, `add`, `pull`, `check`, `drop`. See below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pnpm test`                                                                                                 | Runs workspace test scripts with `turbo run test`. The web app runs the harness embed first, then Vitest for its pure helpers, the chat's event reducer and the MCP server, driven through the official MCP client. The backend uses convex-test for read state, mentions, invitations and chat sessions, with SendGrid faked. The harness-provider package runs the embed, then Vitest for its Claude Code event mapping. Run one: `pnpm --filter @birdwatch/factory-app test`, `pnpm --filter @birdwatch/factory-backend test` or `pnpm --filter @birdwatch/factory-harness-provider test`. |
| `pnpm clean`                                                                                                | Removes root `node_modules` and `.turbo`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Run `seed:setup` in `packages/backend/convex/seed.ts` once after a new
deployment's first deploy to create its first owner and the board `main`.
Production and dev already have both. Commands are read from the
`package.json` files. Run one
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
- Docs describe only the current state. When something changes, rewrite its text in place. When something is removed, delete its text, its glossary terms and its decision rows. Never keep history notes such as was, undone, dropped, replaced, renamed or removed on: git keeps the history.
- When the user decides something, add it to `decisions.md` as the next
  `D<n>` with the date. Fix every doc that describes it. Rewrite or delete
  the old row instead of marking it.
- Define a term once, in `02-glossary.md`. Elsewhere, use it and link it.
- Cite sources with the date you read them, and add them to `references.md`.
  Vendor prices, limits and terms change: re-read them before relying on them.
- New doc: next free number (`17-...md`) and a row in the README reading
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

**Decided (D61).** The user is reworking the architecture. Ask the user
before making architecture choices beyond the decisions in
[Current phase](#current-phase).

## Code from upstream (T3 Code)

**Decided (D1, D115).** Factory has its own design and its own harness
wrapper. Use [T3 Code as a reference](docs/design/03-t3code-study.md).
The board uses copied T3 Code UI files under the rules below (D7, D52).

- `_references/` is read-only and git-ignored. Never edit, build in, or
  import from it. To rebuild it:
  `git clone https://github.com/pingdotgg/t3code.git _references/t3code`.
- Copy upstream UI file sets only with the sync script (D7, D52):
  `pnpm upstream <status|diff|deps|add|pull|check|drop>`. Never copy T3 Code
  files by hand.
- Each file set's pinned commit lives in `vendor/t3code/lock.json`. Only the
  script writes `lock.json`.
- To take more: add files to a file set (or a new one) in
  `vendor/t3code/manifest.jsonc`, run `deps <file-set>` until it reports no
  gaps or missing packages, then `add`. An upstream module you do not want to
  copy gets a stand-in in `packages/ui/src/lib/` and a `replacements` entry.
- Copy small file sets of individual files. Prefer pristine copies: wrap a vendored file
  instead of editing it. If you must edit one, say why in
  `vendor/t3code/NOTES.md`.
- Never copy T3 branding into the UI file sets: names, logos, icons, wordmark or app copy. The MIT
  license covers code only. Keep `vendor/t3code/LICENSE` and the header in
  each copied file. `pnpm upstream check` fails on brand words.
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
