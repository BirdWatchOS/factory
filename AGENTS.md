# Hatchery

Hatchery is our software factory. A person opens a web app, picks a project
and a coding agent harness (Claude Code, Codex, Pi, Antigravity), and gives it
a task. The harness runs in its own cloud sandbox. The person watches it work
live, answers approvals, and takes the result as a diff, branch or PR.

- Start here: [docs/first-plan/README.md](docs/first-plan/README.md)
- Words: [docs/first-plan/02-glossary.md](docs/first-plan/02-glossary.md)
- Every decision: [docs/first-plan/decisions.md](docs/first-plan/decisions.md)

![Hatchery at a glance](docs/first-plan/images/big-picture.png)

These are good defaults, not laws. The user's instructions win. If a rule
here fights the task in front of you, say so and get the user's sign-off
before you break it.

## Words in this file

- **you**: the coding agent reading this file.
- **user**: the person you are working with in this repo.
- **member**: a person who uses Hatchery (owner, editor or viewer of a session).
- **harness**: a coding agent CLI that runs inside a Hatchery sandbox.

## Current phase: design docs only

- This phase is documentation only (D8). Nothing in the docs is built yet.
- `apps/webapp` and `apps/server` are `create-next-app` scaffolds with
  hello-world pages and routes. They are not the product.
- Do not build features, add packages or add dependencies unless the user asks.
- The web app will use **TanStack Start** (D14). Running it in SPA mode,
  served as static files, is Proposed
  ([09](docs/first-plan/09-webapp.md#how-we-use-start-proposed)). `apps/webapp` is still Next.js 16. The
  migration has not happened. Do not grow the Next.js web app; ask before you
  start the migration.
- Decided stack so far: Vercel (Functions, Workflow, Sandbox), Postgres,
  Upstash Redis, Better Auth, TanStack Start for the web app. See
  `decisions.md` for the rest.
- When the user asks for code, the first code is the phase 0 spikes in
  `spikes/` ([12-roadmap.md](docs/first-plan/12-roadmap.md)).
- The docs describe the target. The code describes today. When they disagree,
  say which one you mean.
- Fight scope creep. Find the real constraint, then the smallest model that
  makes the correct behavior obvious.

## Repo map

What exists today:

```text
apps/webapp/                 Next.js 16.5 + React 19.3 + Tailwind 4 scaffold (port 3000).
                             Becomes the TanStack Start web app (static SPA: Proposed).
apps/server/                 Next.js 16.5 route handlers (port 3001). Becomes the HTTP API,
                             the SSE stream and the Vercel Workflow definitions.
packages/typescript-config/  Shared tsconfig: base.json (NodeNext, strict,
                             noUncheckedIndexedAccess) and nextjs.json.
docs/first-plan/             The first plan: docs 00-14, decisions.md, references.md,
                             images/ (PNG diagrams, Mermaid sources in images/src/).
.agents/skills/              Agent skills (see "Skills" below). .claude/skills/ links here.
_references/t3code/          Git-ignored, read-only clone of T3 Code at cba2f06.
```

Planned ([01-architecture.md](docs/first-plan/01-architecture.md),
[12-roadmap.md](docs/first-plan/12-roadmap.md)). None of these exist yet:

```text
packages/contracts/    wire types: commands, events, items, capabilities
packages/db/           Postgres schema, migrations, queries
packages/runner/       runs inside the sandbox; drives the harness through adapters
packages/ui/           UI primitives, some vendored from T3 Code
packages/client-core/  client projections, cursors, reconnect
infra/golden/          golden snapshot install script + pinned harness versions
vendor/t3code/         manifest.jsonc, lock.json, LICENSE, NOTES.md
scripts/upstream/      sync.ts, the upstream copy and sync script
spikes/                phase 0 throwaway code; write-ups go in docs/spikes/
```

Do not create a planned folder until the work that needs it starts.

## Read first

| Area | Doc |
| --- | --- |
| Sandbox, snapshots, bundles, restore | [04](docs/first-plan/04-sandbox-lifecycle.md) |
| Runner and harness adapters | [05](docs/first-plan/05-harness-adapters.md) |
| Workflow, activations, turns | [06](docs/first-plan/06-orchestration.md) |
| Tables and state machines | [07](docs/first-plan/07-data-model.md) |
| API, SSE, contracts | [08](docs/first-plan/08-api-and-streaming.md) |
| Web app and clients | [09](docs/first-plan/09-webapp.md) |
| Auth, secrets, provider accounts | [10](docs/first-plan/10-security.md), [13](docs/first-plan/13-provider-accounts.md) |
| Copying from T3 Code | [11](docs/first-plan/11-upstream-vendoring.md) |
| Realtime: why SSE, not T3 Code's WebSocket | [15](docs/first-plan/15-realtime-transport.md) |

## Commands

pnpm 10.33.0 (`packageManager`), Node 24 or later (`engines`), Turborepo 2,
TypeScript 5.9. Workspaces: `apps/*`, `packages/*`.

| Command | What it does today |
| --- | --- |
| `pnpm install` | Install all workspaces. |
| `pnpm dev` | `turbo run dev`: webapp on :3000, server on :3001. |
| `pnpm build` | `next build` in both apps. |
| `pnpm lint` | ESLint with `eslint-config-next` in both apps. |
| `pnpm typecheck` | `next typegen && tsc --noEmit` in both apps. |
| `pnpm test` | Turbo task only. No package has a `test` script yet. |
| `pnpm clean` | No package has a `clean` script; removes root `node_modules` and `.turbo`. |

Read from the `package.json` files on 2026-12-05, not run. Run one app with
`pnpm --filter @hatchery/webapp <script>` or `pnpm --filter @hatchery/server <script>`.
Docs work needs none of these. Do not start dev servers unless asked.
Stop what you start by the PID you captured; never kill by name pattern.

## Writing docs

- Plain English. Short sentences. One idea per paragraph. Tables for
  comparisons.
- Label every design statement **Decided** (the user said so), **Proposed**
  (our recommendation, waiting for a yes) or **Open** (needs a decision).
- Only the user decides. Never move an item to Decided on your own.
- When the user settles something: add it to `decisions.md` as the next
  `D<n>` with the date, fix every doc that describes it, and rewrite or remove
  the old text. Do not append a second account next to the stale one.
- Define a term once, in `02-glossary.md`. Elsewhere, use it and link it.
- Cite sources with the date you read them, and add them to `references.md`.
  Vendor prices, limits and terms change: re-read them before relying on them.
- New doc: next free number (`15-...md`) and a row in the README reading
  order table.
- Diagrams: write Mermaid in `docs/first-plan/images/src/<name>.mmd`, render
  it to `images/<name>.png` (command in the
  [docs README](docs/first-plan/README.md#diagrams)), embed the PNG with a
  one-line caption, and look at the PNG before you call it done.
- Before you finish, check whether your change makes another doc wrong.

## Skills

Installed in `.agents/skills/` (Codex reads them there; `.claude/skills/`
links to them for Claude Code). They are pinned in `skills-lock.json`; update
with `npx skills@latest update`.

| Skill | Use |
| --- | --- |
| `grill-with-docs` | The user starts it (`/grill-with-docs`). A long interview that stress-tests a plan and writes the results down. Loads the two below. |
| `grilling` | Asks the user rounds of numbered questions, each with a recommended answer. |
| `domain-modeling` | Sharpens terms and records decisions while you talk. |

**Where these skills write in this repo** (this overrides the skills'
defaults of a root `GLOSSARY.md` and `docs/adr/`):

- Glossary terms go in `docs/first-plan/02-glossary.md`. Do not create a root
  `GLOSSARY.md`.
- Decisions go in `docs/first-plan/decisions.md` as `D<n>` (Decided) or
  `O<n>` (Open), with the date and the doc that explains it. Do not create
  `docs/adr/` unless the user asks for ADRs.

## Architecture rules

The design rests on these. Each cites `decisions.md` (D = Decided,
P = Proposed). Do not break one without the user's sign-off.

1. **One sandbox per session** (D5). One Workflow run drives one activation:
   lease, create from the golden snapshot, restore, turn loop, idle
   (`idleTtl`, 10 min), stop, release (P4, P6).
2. **Postgres is the system of record** (D10): projects, sessions, turns,
   items, events, members, and which sandbox belongs to which session. Blob
   holds bundles, attachments and large outputs, never anything we query.
   Redis (Upstash, D17, D18) may be used whenever we need it, but only for
   signals and short-lived state (doorbells, presence, rate limits), never
   for data we must not lose.
3. **The workflow is not on the live path** (P5, P9, P25). Events go runner →
   API (HTTPS out, batched) → Postgres → SSE to clients. Only the API assigns
   the session `seq` (P24). After each commit the writer rings a Redis
   doorbell, so streams and the inbox long-poll read at once (D20). The runner
   long-polls an inbox. The sandbox has no
   inbound ports. No WebSocket in phase 1, and the wire contract stays
   transport-agnostic (P23, [15](docs/first-plan/15-realtime-transport.md)).
4. **The server runs on its own** (D9). Closing a client never stops work.
   Reopening shows a snapshot plus live events from the last `seq`. Every
   message and approval records its author (D11).
5. **Fixed paths in every sandbox** (P2): `/vercel/sandbox/workspace` and
   `/vercel/sandbox/home/<harness>`.
6. **Capture a session bundle at every turn end** (D6, P1): harness session
   files by allow-list (never auth files), a git bundle with
   `refs/hatchery/checkpoints/<turnId>`, and `manifest.json`. Restore resumes
   the harness natively.
7. **Completion and settlement are two milestones** (P11). A turn can be
   `completed` while its bundle is still `capturing`. The next turn waits
   for `settled`, unless a member chooses to continue without it.
8. **Capabilities, not provider names.** Code reads what a harness can do. It
   never branches on "if Claude". Every harness needs a decision for each
   feature, even if the decision is "not supported".
9. **Honest permissions.** Expose only permission modes a harness enforces
   natively. Never fake one by auto-answering approvals.
10. **Intent is durable; side effects follow.** Accepting a command stores a
    row. Sandbox work happens in retryable workflow steps, each with an
    idempotency key.
11. **One contract for every client.** Wire types go in `packages/contracts`
    (planned), so web, mobile and desktop share one API. Proposed: the web app
    has no private backend of its own (no TanStack Start server functions).
12. **Complexity lives at the adapter boundary.** Orchestration stays plain;
    UI stays dumb. Keep Vercel calls behind small modules, because their APIs
    change.
13. **Secrets stay out** (D12, D15, P12, P13). API keys are brokered by the
    sandbox firewall and never enter the sandbox. Codex account logins go
    through our token broker. Pi and Antigravity login files are written into
    the sandbox only for their owner's turns, one sandbox per login at a time.
    Claude Code uses API keys only. We never write a credential into bundles
    (auth files are deny-listed), events, Workflow step arguments, return
    values or logs, or the browser. A transcript can still hold a secret the
    agent read ([10](docs/first-plan/10-security.md#data-handling)).

## Code from upstream (T3 Code)

T3 Code is our main reference ([03-t3code-study.md](docs/first-plan/03-t3code-study.md)).
We rebuild its good parts. We do not port it (D1).

- `_references/` is read-only and git-ignored. Never edit, build in, or
  import from it. To rebuild it:
  `git clone https://github.com/pingdotgg/t3code.git _references/t3code`.
- Copy upstream code only with the sync script (D7, P18):
  `node scripts/upstream/sync.ts <status|diff|add|pull|check|drop>`.
  **Not built yet.** Until it exists, do not copy T3 Code files by hand.
- The pinned commit lives in `vendor/t3code/lock.json` (it will start at
  `cba2f06`). Only the script writes `lock.json`.
- Copy small, file-level slices. Prefer pristine copies: wrap a vendored file
  instead of editing it. If you must edit one, say why in
  `vendor/t3code/NOTES.md`.
- Never copy T3 branding: names, logos, icons, wordmark or app copy. The MIT
  license covers code only. Keep `vendor/t3code/LICENSE` and the header in
  each copied file.
- Read before you sync: `diff`, then the upstream commit messages, then
  `pull`. The script never commits. Commit as
  `chore(upstream): sync t3code <slice> to <short-sha>`.
- When you take an idea but write your own code, link the source in a
  comment: `// After t3code@cba2f06 <path>`.
- Sandcastle (`mattpocock/sandcastle`) may become a second upstream (O8,
  Open). The same rules apply if it does.

## Safety

- Never write to `_references/`.
- Never commit secrets: `.env*`, provider keys, tokens, harness auth files.
- Vercel (Sandbox, Workflow, Functions, Blob, firewall), TanStack Start and
  the harness CLIs change fast. Check facts against current docs before you
  rely on them, and mark anything you could not check as unverified.
- Do not commit, push or open a PR unless the user asks.
- Keep scratch notes out of the repo. Design content goes in
  `docs/first-plan/`.

## Per-app AGENTS.md (Next.js)

`apps/webapp/AGENTS.md` and `apps/server/AGENTS.md` hold blocks that
`next dev` writes and re-adds (`nextjs-agent-rules`, `nextjs-agent-upgrade`).
They say this Next.js differs from your training data, and that you should
read the guide in `node_modules/next/dist/docs/` from the app's folder before
you write Next.js code. Do not edit inside the markers. If `next dev` re-adds
them, commit them. When `apps/webapp` moves to TanStack Start, its Next.js
block goes too.
