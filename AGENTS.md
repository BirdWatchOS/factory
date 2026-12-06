# Hatchery

Hatchery is our software factory. A person opens a web app, picks a project
and a coding agent harness (Claude Code, Codex, Pi, Antigravity), and gives it
a task. The harness runs in its own cloud sandbox. The person watches it work
live, answers approvals, and takes the result as a diff, branch or PR.

- Start here: [docs/design/README.md](docs/design/README.md)
- Words: [docs/design/02-glossary.md](docs/design/02-glossary.md)
- Every decision: [docs/design/decisions.md](docs/design/decisions.md)

![Hatchery at a glance](docs/design/images/big-picture.png)

These are good defaults, not laws. The user's instructions win. If a rule
here fights the task in front of you, say so and get the user's sign-off
before you break it.

## Words in this file

- **you**: the coding agent reading this file.
- **user**: the person you are working with in this repo.
- **member**: a person in the organization. Access to a session comes from
  their session role (`owner`, `editor` or `viewer`), as defined in the
  [glossary](docs/design/02-glossary.md#people-and-access) (Decided, D27).
- **harness**: the program that runs the agent loop. Today always a third-party
  harness (Claude Code, Codex, Pi, Antigravity) that our runner drives headless
  inside the session sandbox; Pi is the default (D40). "Provider" means the
  model provider, never the harness (Decided, D36, D37).

## Current phase: design docs and code preparation

- This phase is documentation only (D8), with two Decided exceptions: D51
  (vendoring tooling) and D60 (code preparation). Prepared today: T3 Code
  helpers, owned UI copies and libraries (D58), runner protocol types (D56),
  the Codex type generator, harness pins, and server SDKs with Workflow wired
  into Next.js. `packages/runner` has no runtime code yet.
- `apps/webapp` and `apps/server` are `create-next-app` scaffolds with
  hello-world pages and routes. They are not the product.
- Do not build features, add packages or add dependencies unless the user asks.
- The web app will use **TanStack Start** (Decided, D14). Running it in SPA
  mode with no server functions or server routes is Proposed (P27). Risk test R8
  checks static hosting on Vercel with a shell rewrite and no Function. If
  that fails, Start's documented Nitro deploy serves only the shell through
  a Function. The shell prerender never reads a sign-in session
  ([09](docs/design/09-webapp.md#how-we-use-start-proposed)). `apps/webapp` is still Next.js 16. The
  migration has not happened. Do not grow the Next.js web app; ask before you
  start the migration.
- Decided stack so far: Vercel (Functions, Workflow, Sandbox), Postgres,
  Upstash Redis, Better Auth, TanStack Start for the web app. See
  `decisions.md` for the rest.
- When the user asks for behavior code, the first code is the phase 0 risk tests in
  `risk-tests/` ([12-roadmap.md](docs/design/12-roadmap.md)).
- The docs describe the target. The code describes today. When they disagree,
  say which one you mean.
- Fight scope creep. Find the real constraint, then the smallest model that
  makes the correct behavior obvious.

## Repo map

What exists today:

```text
apps/webapp/                 Next.js 16.5 + React 19.3 + Tailwind 4 scaffold (port 3000).
                             Becomes the TanStack Start web app (static SPA: Proposed, P27).
apps/server/                 Next.js 16.5 route handlers (port 3001). Becomes the HTTP API,
                             the SSE stream and the Vercel Workflow definitions. Workflow,
                             Sandbox, Redis and Better Auth SDKs installed; withWorkflow
                             wraps next.config.ts (D60).
packages/typescript-config/  Shared tsconfig: base.json (NodeNext, strict,
                             noUncheckedIndexedAccess) and nextjs.json.
packages/ui/                 src/vendor/t3code/ holds 101 copied T3 Code files (see below).
                             src/components/ holds owned shadcn/coss copies;
                             src/styles/agent.css holds their CSS; src/lib/ holds stand-ins.
                             UI libraries installed (D58). Not used by any app yet.
packages/runner/             Typecheck-only package: four official harness protocol entry
                             points (D56), generated Codex types and one T3 Code helper.
                             No runtime code yet (D60).
infra/harness-snapshot/versions.json  Harness version pins (D60); install script still planned.
scripts/codex-types.ts       Generates Codex app-server types from the pinned CLI (D56).
scripts/upstream/sync.ts     The sync script: copies and syncs upstream code (D51).
vendor/t3code/               manifest.jsonc, lock.json, LICENSE, NOTES.md for T3 Code.
.oxlintrc.json               oxlint 1.94.0 with T3 Code's lint rules (D54): lints the repo.
.oxfmtrc.json                oxfmt 0.79.0 with T3 Code's settings (D54): formats the repo,
                             Markdown too, and every copied file.
docs/design/                 The design docs: 00-15, decisions.md, references.md,
                             images/ (PNG diagrams, Mermaid sources in images/src/).
docs/webapp/                 Guides to the prepared UI code (D60).
docs/server/                 Guides to the prepared server and runner code (D60).
docs/factory/                OpenRig study: factory methods and the Proposed factory layer;
                             images/ (PNG diagrams, Mermaid sources in images/src/).
.agents/skills/              Agent skills (see "Skills" below). .claude/skills/ links here.
_references/t3code/          Git-ignored, read-only clone of T3 Code at cba2f06.
```

Code guides (D60): [docs/webapp](docs/webapp/README.md) and
[docs/server](docs/server/README.md).

Planned ([01-architecture.md](docs/design/01-architecture.md),
[12-roadmap.md](docs/design/12-roadmap.md)). These parts do not exist yet:

```text
packages/contracts/     wire types: commands, events, items, capabilities
packages/db/            Postgres schema, migrations, queries
packages/client-core/   client projections, cursors, reconnect
infra/harness-snapshot/ harness snapshot install script (version pins exist)
risk-tests/             phase 0 throwaway code; write-ups go in docs/risk-tests/
```

Do not create a planned folder until the work that needs it starts.

## Read first

| Area                                       | Doc                                                                            |
| ------------------------------------------ | ------------------------------------------------------------------------------ |
| Sandbox, snapshots, bundles, restore       | [04](docs/design/04-sandbox-lifecycle.md)                                      |
| Runner and harness adapters                | [05](docs/design/05-harness-adapters.md)                                       |
| Workflow, activations, turns               | [06](docs/design/06-orchestration.md)                                          |
| Tables and state machines                  | [07](docs/design/07-data-model.md)                                             |
| API, SSE, contracts                        | [08](docs/design/08-api-and-streaming.md)                                      |
| Web app and clients                        | [09](docs/design/09-webapp.md)                                                 |
| Auth, secrets, provider credentials        | [10](docs/design/10-security.md), [13](docs/design/13-provider-credentials.md) |
| Copying from T3 Code                       | [11](docs/design/11-upstream-vendoring.md)                                     |
| Realtime: why SSE, not T3 Code's WebSocket | [15](docs/design/15-realtime-transport.md)                                     |
| Prepared web UI code                       | [docs/webapp](docs/webapp/README.md)                                           |
| Prepared server and runner code            | [docs/server](docs/server/README.md)                                           |

## Commands

pnpm 10.33.0 (`packageManager`), Node 24 or later (`engines`), Turborepo 2,
TypeScript 5.9. Workspaces: `apps/*`, `packages/*`.

| Command                   | What it does today                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`            | Install all workspaces.                                                                                                                     |
| `pnpm dev`                | `turbo run dev`: webapp on :3000, server on :3001.                                                                                          |
| `pnpm build`              | `next build` in both apps; server also emits Workflow flow and webhook routes under `/.well-known/workflow/v1/`.                            |
| `pnpm lint`               | oxlint with T3 Code's rules over every file outside vendored folders, then over vendored folders without the unused-directive report (P32). |
| `pnpm format`             | oxfmt: formats the whole repo, Markdown included (not `_references/`, `.agents/`, `.claude/`, `pnpm-lock.yaml`).                            |
| `pnpm check`              | `oxfmt --check`, then `pnpm lint`. CI-safe, read-only.                                                                                      |
| `pnpm typecheck`          | `next typegen && tsc --noEmit` in both apps, `tsc --noEmit` in `packages/ui` and `packages/runner`, then `tsc -p scripts`.                  |
| `pnpm upstream <command>` | The sync script: `status`, `diff`, `deps`, `add`, `pull`, `check`, `drop`. See below.                                                       |
| `pnpm codex-types`        | Regenerate checked-in Codex app-server types; `pnpm codex-types --check` fails if they differ.                                              |
| `pnpm test`               | Turbo task only. No package has a `test` script yet.                                                                                        |
| `pnpm clean`              | No package has a `clean` script; removes root `node_modules` and `.turbo`.                                                                  |

`lint`, `format`, `check`, `typecheck` and both app builds were run and passed
on 2026-12-06. Other commands are read from the `package.json` files. Run one app with
`pnpm --filter @hatchery/webapp <script>` or `pnpm --filter @hatchery/server <script>`.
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

| Skill             | Use                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `grill-with-docs` | The user starts it (`/grill-with-docs`). A long interview that stress-tests a plan and writes the results down. Loads the two below. |
| `grilling`        | Asks the user rounds of numbered questions, each with a recommended answer.                                                          |
| `domain-modeling` | Sharpens terms and records decisions while you talk.                                                                                 |

**Where these skills write in this repo** (this overrides the skills'
defaults of a root `GLOSSARY.md` and `docs/adr/`):

- Glossary terms go in `docs/design/02-glossary.md`. Do not create a root
  `GLOSSARY.md`.
- Decisions go in `docs/design/decisions.md` as `D<n>` (Decided),
  `P<n>` (Proposed) or `O<n>` (Open), with the date and the doc that explains it.
  Do not create `docs/adr/` unless the user asks for ADRs.

## Architecture rules

The design rests on these. Each cites `decisions.md` (D = Decided,
P = Proposed). Do not break one without the user's sign-off. They describe
sandbox-hosted harnesses, the only kind today (D37); the Hatchery harness will
be function-hosted (D39).

1. **One sandbox per session** (D5). An activation is one Workflow run's hold
   on the session's lease, with at most one sandbox (D23): win the lease,
   create the sandbox from the harness snapshot, restore, run turns, stop
   after the idle timeout (`idleTtl`, 10 min, P4), release. See
   [06](docs/design/06-orchestration.md).
2. **Postgres is the system of record** (D10): projects, sessions, turns,
   items, events, members, and which sandbox belongs to which session. Blob
   holds bundles, attachments and large outputs, never anything we query.
   Redis (Upstash, D17, D18) may be used whenever we need it, but only for
   signals and short-lived state (change signals, presence, rate limits),
   never for data we must not lose.
3. **The workflow is not on the live path** (P5, P9, P25). The control plane
   is the API and our workflows; Postgres, Blob, Redis and KMS are stores
   beside it (D34). Events go runner → API (HTTPS out, batched) → Postgres →
   SSE. Only the API assigns the session `seq` (P24). After each commit the
   writer publishes a Redis change signal, so streams and the runner's harness
   input long-poll read at once (D20, D42). The sandbox has no inbound ports. No
   WebSocket in phase 1, and the wire contract stays transport-agnostic
   (P23, [15](docs/design/15-realtime-transport.md)).
4. **The server runs on its own** (D9). Closing a client never stops work.
   Reopening shows the session state plus live events after the last `seq`.
   Every message and approval records its author (D11).
5. **Fixed paths in every sandbox** (P2): `/vercel/sandbox/workspace` and
   `/vercel/sandbox/home/<harness>`.
6. **Capture a session bundle at the end of every turn that ran** (D6, P1):
   harness session files by allow-list (never auth files), a git bundle with
   `refs/hatchery/checkpoints/<turnId>`, and `manifest.json`. The runner opens
   the harness once per activation, during restore, resuming natively, and
   keeps it open until the activation stops (D24). If native resume is
   impossible, fall back to a visible context handoff. See
   [04](docs/design/04-sandbox-lifecycle.md) and
   [05](docs/design/05-harness-adapters.md).
7. **A turn ends, then it is saved** (D25). It ends with an outcome
   (`completed` means success only). It is saved when the API stores its
   bundle. The next turn waits for the save, unless a session editor or
   session owner continues without it (P11). See
   [07](docs/design/07-data-model.md).
8. **Capabilities, not harness names.** Code reads what a harness can do. It
   never branches on "if Claude". Every harness needs a decision for each
   feature, even if the decision is "not supported".
9. **Honest permissions** (D32). Offer a permission mode only if a per-call
   gate enforces it before the tool runs (`native` or `harness-policy`), and
   the gate fails closed. Never show one mode while running another, and
   never auto-answer an approval outside the selected mode's declared
   policy. Claude Code settings isolation is Proposed (P50). See
   [05](docs/design/05-harness-adapters.md).
10. **Intent is durable; side effects follow.** Accepting a command stores a
    row, plus a command receipt (P28). Sandbox lifecycle calls happen in
    retryable Workflow steps, each with an idempotency key. The runner drives
    turns and captures bundles inside the sandbox.
11. **One contract for every client.** Wire types go in `packages/contracts`
    (planned), so web, mobile and desktop share one API. The web app talks
    only to `apps/server` (D21) and has no backend of its own (P27).
12. **Complexity lives at the harness adapter boundary.** Orchestration stays
    plain; UI stays dumb. Keep Vercel calls behind small modules, because their APIs
    change.
13. **Secrets stay out** (D12, D15, P12, P13). API keys are injected by the
    sandbox firewall and never enter the sandbox. Codex account logins go
    through our token broker. Pi and Antigravity account logins use copied
    login files, used only for their credential owner's turns, one
    activation per login at a time (Proposed,
    [13](docs/design/13-provider-credentials.md)). Claude Code uses API
    keys only. We never write a credential into bundles (auth files are
    deny-listed), events, Workflow step arguments, return values or logs, or
    the browser. A transcript can still hold a secret the agent read
    ([10](docs/design/10-security.md#data-handling)).

## Code from upstream (T3 Code)

T3 Code is our main reference ([03-t3code-study.md](docs/design/03-t3code-study.md)).
We rebuild its good parts. We do not port it (D1).

- `_references/` is read-only and git-ignored. Never edit, build in, or
  import from it. To rebuild it:
  `git clone https://github.com/pingdotgg/t3code.git _references/t3code`.
- Copy upstream code only with the sync script (D7, D52):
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
- Never copy T3 branding: names, logos, icons, wordmark or app copy. The MIT
  license covers code only. Keep `vendor/t3code/LICENSE` and the header in
  each copied file. `pnpm upstream check` fails on brand words.
- Read before you sync: `diff`, then the upstream commit messages, then
  `pull`. If upstream's `vite-plus` changed, bump oxlint and oxfmt to the
  versions it pins, in the same change
  ([11](docs/design/11-upstream-vendoring.md#lint)). The script never commits. Commit as
  `chore(upstream): sync t3code <file-set> to <short-sha>`.
- When you take an idea but write your own code, link the source in a
  comment: `// After t3code@cba2f06 <path>`.
- Sandcastle is ideas only (Decided, D57): no dependency or vendored copy.
  Small helpers from other projects are rewritten with
  `// After <repo>@<sha> <path>` links (Decided, D59). Only code we expect to
  keep syncing becomes an upstream; today that is T3 Code only.
- Owned shadcn/ui and coss ui copies (Decided, D58) use no sync script. Record
  edits in `packages/ui/src/components/NOTES.md`.
- Generate Codex types with `pnpm codex-types` (Decided, D56). Never hand-edit
  `packages/runner/src/adapters/codex/generated/`.

## Safety

- Never write to `_references/`.
- Never commit secrets: `.env*`, provider keys, tokens, harness auth files.
- Vercel (Sandbox, Workflow, Functions, Blob, firewall), TanStack Start and
  the third-party harnesses change fast. Check facts against current docs
  before you rely on them, and mark anything you could not check as unverified.
- Do not commit, push or open a PR unless the user asks.
- Keep scratch notes out of the repo. Design content goes in
  `docs/design/`.

## Per-app AGENTS.md (Next.js)

`apps/webapp/AGENTS.md` and `apps/server/AGENTS.md` hold blocks that
`next dev` writes and re-adds (`nextjs-agent-rules`, `nextjs-agent-upgrade`).
They say this Next.js differs from your training data, and that you should
read the guide in `node_modules/next/dist/docs/` from the app's folder before
you write Next.js code. Do not edit inside the markers. If `next dev` re-adds
them, commit them. When `apps/webapp` moves to TanStack Start, its Next.js
block goes too.
