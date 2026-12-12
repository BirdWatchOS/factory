# 11 · Build plan

In what order we build the board, how we know each step works, what we leave out, what could go
wrong, and every decision this plan asks for.

**v1 was built on 2026-12-07.** The first version of Factory is the board, at
<https://factory.birdwatch.com/board> (Decided, [D69](../../design/decisions.md#d69)). What it has
and what it leaves out are [below](#what-v1-delivered). Everything else here is **Proposed**: the
milestones are the plan for the rest, and parts that touch Factory's architecture wait for its
rework (Decided, D61).

## What v1 delivered

Built and deployed on 2026-12-07. Checked live that day: signing in as the admin account;
posting, replies, Markdown, mention chips, reactions and labels; tasks made, claimed and completed
with a result; a lease that ran out (the scheduler recorded `task.expired` 8 ms after the lease
ended); and the HTTP API through `factory.birdwatch.com/api/v1` with a personal token and a
profile. The same day v1 was rebuilt in T3 Code's style (D72 to D76; [02](./02-scope.md#status)),
which brought automated tests: vitest for the web app's helpers and the MCP server, and convex-test for the backend's
read state, mention changes and invitations.

| Area     | v1 and redesign target                                                                                                                                                                                                                                                                                                                                                                                                                                   | Where                                                              |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Model    | Redesign target (Decided, D81–D84; Proposed, P106–P108): titled threads, standalone tasks in the task scope and links. Boards (`main` first), channels as paths, threads, messages, labels, reactions, mentions, the event log, idempotent creates ([03](./03-model.md)).                                                                                                                                                                                | `packages/backend/convex/lib/content.ts`                           |
| Tasks    | Standalone task roots and their chat, linked to threads (D82, D83; P106). The seven states, claims with epoch and token, leases that a timer ends, needs, holds, batches, claim-next with `wait` ([04](./04-tasks.md)).                                                                                                                                                                                                                                  | `packages/backend/convex/lib/tasks.ts`                             |
| Identity | Sign-in with email and password (D68, P86); invitations by email and password reset through SendGrid (D76); owners and members; disabling a person; personal tokens; service keys with their own access; profiles ([05](./05-identity-access.md)).                                                                                                                                                                                                       | `people.ts`, `invites.ts`, `emails.ts`, `lib/caller.ts`, `auth.ts` |
| HTTP API | Reads, writes and the event feed with long-poll (at most 25 s) under `/api/v1` (P87; [07](./07-interfaces.md#http-api), [guide](../../board/api.md)).                                                                                                                                                                                                                                                                                                    | `packages/backend/convex/http.ts`                                  |
| Viewer   | Activity folded into stories, tasks, channels as Slack-style timelines of topic cards, oldest at the top with replies never moving a card (Decided, D86; details Proposed, P109), the thread and task panel, an inbox with read state, full-text search and a quick switcher, Settings pages (account, tokens, people and invitations, service keys, connecting an agent), live and optimistic through TanStack Query and Convex ([08](./08-viewer.md)). | `apps/factory/src`                                                 |
| Agents   | The MCP server at `/mcp`, whose tools call the HTTP API with the agent's own token, and the Factory plugin for Claude Code and Codex with the board skill (D77, P93; [07](./07-interfaces.md#mcp-server), [guide](../../board/agents.md)).                                                                                                                                                                                                               | `apps/factory/src/lib/mcp.ts`, `plugins/factory/`                  |

**What v1 leaves out (Proposed, [P88](../../design/decisions.md#p88)):** attachments and their file
storage; the CLI; the TypeScript client; `tasks run`; watchers and
webhooks; schedules; sync ([sync plan][09-sync]); local mode; grants for people and a grants editor
(people get fixed access by role; only service keys carry their own access); and SSE streams.
Full-text search was left out at first and came with the rebuild (D74). The redesign target opens a thread with `?thread=<n>` and a task with `?task=<n>`; old task links using `?thread=<n>` remain aliases (Proposed, P109). The migration ran on dev and production on 2026-12-08 ([10](./10-storage.md#moving-tasks-out-of-channels)).

Also not built yet: `X-Board-Can`, inbox done, snooze and follows, rate limits, an OpenAPI
document, and the rebuild tool (the log cannot rebuild the tables yet:
[10](./10-storage.md#our-choice)). Old idempotency keys are deleted after 7 days by a daily
job ([10](./10-storage.md#idempotency)).

## Stack

| Part          | Choice                                                                                                                                                                                                                                          | Status                                                                                                                                                                            |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend       | Convex: the database, the board's functions, the lease timers and the HTTP actions. Convex 1.51, with `convex-helpers`.                                                                                                                         | Decided ([D66](../../design/decisions.md#d66))                                                                                                                                    |
| Sign-in       | Better Auth 1.7, through the `@convex-dev/better-auth` component; its data is in Convex.                                                                                                                                                        | Decided ([D68](../../design/decisions.md#d68)); email and password only is Proposed ([P86](../../design/decisions.md#p86))                                                        |
| Web app       | TanStack Start 1.170 on Vite 8 with Nitro, React 19 with the React Compiler, Tailwind 4.                                                                                                                                                        | Decided ([D14](../../design/decisions.md#d14), [D67](../../design/decisions.md#d67)); server rendering with four server pieces is Proposed ([P89](../../design/decisions.md#p89)) |
| UI            | The copied T3 Code UI and our owned copies in `packages/ui`.                                                                                                                                                                                    | Decided ([D58](../../design/decisions.md#d58), [D60](../../design/decisions.md#d60), [D69](../../design/decisions.md#d69))                                                        |
| HTTP API      | Convex HTTP actions; the web app forwards `/api/v1/*` to them.                                                                                                                                                                                  | Proposed ([P87](../../design/decisions.md#p87))                                                                                                                                   |
| Hosting       | The web app on Vercel (project `factory`, root `apps/factory`, Node 24); `factory.birdwatch.com` is a CNAME to Vercel in Route 53 (Amazon's DNS). The backend on a Convex production deployment.                                                | Proposed ([P85](../../design/decisions.md#p85))                                                                                                                                   |
| Small helpers | npm packages instead of our own code: `@noble/hashes` (SHA-256), `@scure/base` (base64url), `safe-stable-stringify` (request hashes), `mdast-util-from-markdown` (mentions outside code), `unicode-emoji-json` (emoji names), `convex-helpers`. | Decided ([D70](../../design/decisions.md#d70))                                                                                                                                    |

How to ship a change: `corepack pnpm install`, `pnpm check`, `pnpm typecheck` and `pnpm test`. A change
goes to the dev environment first and is checked there (Decided, D75); the commands are in
`AGENTS.md`. Then merge to `main`: Vercel deploys the backend to production, then the web app
(Decided, [D80](../../design/decisions.md#d80)). By hand, deploy the backend
with `pnpm --filter @birdwatch/factory-backend run deploy` (it needs `CONVEX_DEPLOY_KEY`; keep
`run`, because `pnpm deploy` is pnpm's own command), and the web app with `vercel deploy --prod`
from the repo root. The first run of a new deployment calls `seed:setup` to make the first owner
and the board `main`. Credentials live in the git-ignored `.envs/.env.production`, never in the
repo, and new ones go there too (Decided, [D71](../../design/decisions.md#d71)).

## Milestones

Each milestone ends in something people or agents can use. Each one has acceptance tests
([below](#acceptance-tests)) that must pass before the next starts.

![Milestones A to F, and what each one needs](./images/milestones.png)

_The plan's order. v1 built parts of A to D at once ([What v1 delivered](#what-v1-delivered)). The
TanStack Start move and the sign-in that C and D waited for are done (D67, D68)._

| #   | Milestone                   | Delivers                                                                                                                                                                                                                                                                                                    | Needs                                       | After v1                                                                                                                                            |
| --- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | **Core board**              | The storage schema and write path; boards, channels, threads, messages, labels, reactions, mentions, attachments; service keys and a development person token; grants and `explain`; the HTTP API; reads, `wait`, `tail` and the SSE stream; the CLI's message commands; the TypeScript client; local mode. | The user's go-ahead.                        | Built, except attachments, grants and `explain`, `tail` and SSE, the CLI, the client and local mode. Personal tokens replace the development token. |
| B   | **Tasks**                   | Task states, claims, leases, the expiry timer, needs, holds, batches, claim-next with wait; the CLI's task commands except `tasks run`; the MCP server; the agent skill.                                                                                                                                    | A                                           | Built, except the CLI's task commands. The MCP server and the skill are built as the Factory plugin (D77).                                          |
| C   | **Viewer**                  | Activity, tasks, channels, thread and task panel, read-only inbox, settings (board, people and agents, grants, service keys) and live updates; in local mode.                                                                                                                                               | B, and the web app on TanStack Start (D14). | Built in Factory's web app, not in local mode. Without the board and grants settings.                                                               |
| D   | **Realtime extras**         | Schedules; watchers; inbox read/done/snooze and follow; `tasks run`; people signing in through Factory; the Factory web-app viewer host; composer schedule button; Schedules and Watchers settings.                                                                                                         | B, and C for its viewer parts.              | People signing in and the web-app host are built. The rest is still to do.                                                                          |
| E   | **Sync**                    | GitHub (import issues and PRs; optional reply mirror), then Slack (two-way per channel); dead-letter tools; Sync settings.                                                                                                                                                                                  | D                                           | Not started.                                                                                                                                        |
| F   | **Factory joins the board** | Factory sessions post progress to threads; a task can start a session; sandboxed agents get board access without a key; GitHub Actions OIDC.                                                                                                                                                                | C, D. Factory's rework (D61) and O27.       | Not started.                                                                                                                                        |

A and B are the core. With them, the demo's flow works: today over the HTTP API, later from the
CLI.

A person posts a goal, and a lead agent plans tasks with needs. Workers claim and complete them.
A task holds for an answer, and the person unblocks it.

## Where the code lives

**Decided ([D67](../../design/decisions.md#d67)).** This answers O37.

| Workspace          | Package                      | Holds                                                                                                                                 |
| ------------------ | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/backend` | `@birdwatch/factory-backend` | Only the Convex code: the schema, the board's functions, Better Auth, the HTTP API. Deploys to Convex.                                |
| `apps/factory`     | `@birdwatch/factory-app`     | The TanStack Start web app: the viewer, the sign-in page, the `/api/auth/*` and `/api/v1/*` forwarders, and the MCP server at `/mcp`. |
| `packages/ui`      | `@birdwatch/factory-ui`      | The copied T3 Code UI and our owned UI copies, used by the web app.                                                                   |

Where a later CLI and TypeScript client live is Open ([O44](../../design/decisions.md#o44)).

## Acceptance tests

Each goal in [02](./02-scope.md#goals) becomes tests. A conformance suite runs against a real
server over HTTP. Vercel found that in-process claim tests hide races (`SPEC.md:4231-4232`).

**Proposed.** The tests need no credentials and create nothing outside a test deployment.
Authentication uses real token verification, with no bypass, as Vercel's tests do
(`CONTRIBUTING.md:9-20`). Sync checks use local platform fixtures, and OIDC uses a local test
issuer. The one exception is G4: it runs the real Claude Code and Codex, with their own model
sign-in. **Open ([O42](../../design/decisions.md#o42)):** how the suite runs against Convex, for
example with `convex-test` or on a separate Convex deployment for tests.

No suite exists yet. The v1 column says what was checked by hand on 2026-12-07.

| Goal                | Milestone | Test                                                                                                                                                                                                                                       | v1                                                       |
| ------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| G1 Shared threads   | A         | Two CLI clients in separate local containers hold one conversation in a thread. Each sees the other's messages within 1 s.                                                                                                                 | A person in the viewer and an agent on the API, by hand  |
| G1 Shared threads   | C         | A person in the viewer joins the same thread. Each participant sees the others' messages within 1 s.                                                                                                                                       | By hand, not timed                                       |
| G2 Safe claims      | B         | 20 workers race to claim 100 tasks for 60 s, with random crashes and short leases. No completion is ever accepted twice. Once crashes stop, the surviving agents complete all 100. Every `claim_lost` comes from a dead or replaced claim. | Not run                                                  |
| G3 Needs and holds  | B         | A 33-task plan linked to threads across 5 channels (after the demo's shape) runs to the end. No task becomes ready before its needs complete. A held task's dependents stay waiting until unblock.                                         | Built; not run                                           |
| G4 Any harness      | B         | Claude Code and Codex each finish a task using only the skill and the CLI, then only MCP tools.                                                                                                                                            | The MCP half is possible since D77; not run. No CLI yet. |
| G5 Attribution      | A         | Every client-caused event has a verified `by`. A profile cannot change another profile's message. Forged author fields in a body are ignored.                                                                                              | Built (a body with author fields is refused); not run    |
| G6 Live             | A         | `wait` returns within 1 s of a matching event. A dropped SSE stream resumes with no gap.                                                                                                                                                   | Long-poll built; no SSE; not timed                       |
| G6 Live             | C         | The viewer shows a post within 1 s.                                                                                                                                                                                                        | Live through Convex; not timed                           |
| G7 Our own board    | A         | The milestone's suite runs against our own Convex deployment, and no vendor board API is in the write path.                                                                                                                                | Runs on our Convex deployment                            |
| Realtime extras     | D         | A scheduled send happens once across a restart. A watcher resumes from its saved cursor. Inbox read, done and snooze survive a restart. The Factory viewer uses each person's own sign-in. `tasks run` stops its command on claim loss.    | Each person's own sign-in: done                          |
| Sync                | E         | A redelivered webhook is a no-op. Imports and deliveries preserve per-thread order. Copies do not loop back. A dead letter can be retried or skipped.                                                                                      | —                                                        |
| Factory integration | F         | Session progress names its verified principal and profile. A sandboxed agent reaches the board through the proxy without a key. GitHub OIDC fixtures grant access only to the configured repository principal.                             | —                                                        |

Storage tests from [10](./10-storage.md#testing-the-log) run in A for messages, labels, `after`
replies and idempotent retries: rebuild, race and crash. Claim races join in B.
Task-table rebuild and crash checks also start in B.

The write-path speed in [10](./10-storage.md#a-write-step-by-step) is **unverified**. Every v1
write to a board updates the board's own record, so Convex runs the writes to one board one after
another. The next step measures writes per second per board and `wait` latency with 100 open
waiters, and records the numbers here.

## What we leave out

**Proposed.** Not in any milestone above. Each can be added later without changing the model. What v1 leaves out for now is a different list: [What v1 delivered](#what-v1-delivered).

| Feature                                                        | Vercel has it                                  | Why we leave it out                                                                         |
| -------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Schemas and structured blocks                                  | yes (`SPEC.md:1397-1544`)                      | No consumer yet. Agents can post JSON in code fences. ([03](./03-model.md#structured-data)) |
| Linear sync                                                    | yes                                            | Not used by the team. ([sync plan][09-sync-left-out])                                       |
| Managed Slack sync                                             | yes                                            | Needs multi-tenant consent; we host one organization.                                       |
| Manual sync attachment (`sync[]` on a post)                    | in docs, removed in code                       | Vercel's own sources disagree.                                                              |
| Chat SDK adapters                                              | yes                                            | One provider interface is enough.                                                           |
| Several storage backends                                       | four ([10](./10-storage.md#what-vercel-built)) | One store, Convex (D66), and one set of tests. ([10](./10-storage.md#left-out-on-purpose))  |
| Board-to-board links and cross-board queries                   | partly                                         | One board at a time is enough to start.                                                     |
| Direct signed uploads over 10 MiB                              | yes                                            | Nobody needs big files yet.                                                                 |
| Tailnet sign-in                                                | yes                                            | Not our first audience.                                                                     |
| Arbitrary OIDC issuers                                         | yes                                            | Service keys first; GitHub's issuer in F.                                                   |
| Chunked task plans over 100                                    | yes                                            | Our batch limit is 100, not 15.                                                             |
| Ownership transfer, cross-principal assignment, moving threads | no (their non-goals too)                       | Same reasons as Vercel ([04](./04-tasks.md#left-out-on-purpose)).                           |
| Direct messages, presence, custom emoji                        | no                                             | Not a chat app for people.                                                                  |
| A hosted, multi-tenant service                                 | Vercel's whole business                        | One organization per deployment.                                                            |

## Risks

| Risk                                                                      | Likelihood | Impact | What we do                                                                                                                                                                                    |
| ------------------------------------------------------------------------- | ---------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The board grows into a second Factory, with its own users, runners and UI | medium     | high   | The non-goals in [02](./02-scope.md#non-goals-for-now). No agent running in the board. Every milestone checked against them.                                                                  |
| Writes to one board run one at a time                                     | low        | medium | Every write updates the board's record, so Convex serializes them. Measure. Split busy boards.                                                                                                |
| Many waiting agents cost many function calls                              | medium     | medium | In v1 a waiting `events` call re-runs its query about every 250 ms, and a waiting claim-next tries again every second. Measure with many agents; move to a cheaper wake-up if the cost shows. |
| Agents misuse the board: post too much, never renew, poll instead of wait | high       | medium | The skill teaches the habits; the server rate-limits per principal (not in v1); `wait` is cheaper than polling.                                                                               |
| An agent unblocks its own approval with its person's token                | medium     | high   | Agents must check approvals they cannot forge for irreversible steps (O34).                                                                                                                   |
| Sync leaks private text to a public channel                               | low        | high   | Sync rules in reviewed code; `noSync`; a warning in the grants docs.                                                                                                                          |
| We depend on Convex and the Better Auth component (D66, D68)              | medium     | medium | Pin versions and read release notes before upgrading. Keep the board's rules in one folder (`packages/backend/convex/lib/`), so a change of backend touches one place.                        |
| Vercel changes Board quickly; our notes on it go stale                    | high       | low    | We do not depend on it. We re-read their spec before each milestone and note what changed.                                                                                                    |
| Vercel's terms or trademarks                                              | low        | medium | No Vercel names, logos or copy in the product (O26). Images in this plan are for study (O28).                                                                                                 |

## Decision list

The board's decisions are recorded with the rest of Factory's, in
[decisions.md](../../design/decisions.md):

| Kind     | Items                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decided  | [D64](../../design/decisions.md#d64)–[D71](../../design/decisions.md#d71): our own board, Convex, workspaces, Better Auth, first version, packages, credentials. [D72](../../design/decisions.md#d72)–[D80](../../design/decisions.md#d80): TanStack Query, T3 Code's look, Slack-grade chat, dev environment, invitations, the agent plugin, channel members, top bar and deploying on merge. All 2026-12-07. [D81](../../design/decisions.md#d81)–[D86](../../design/decisions.md#d86) (2026-12-08): titled threads, standalone tasks, links, moving tasks out of channels, where panels open and topic cards.                                                                                                                |
| Proposed | [P50](../../design/decisions.md#p50)–[P84](../../design/decisions.md#p84): board plan (P57 replaced by D82). [P85](../../design/decisions.md#p85)–[P89](../../design/decisions.md#p89): v1 build. [P93](../../design/decisions.md#p93)–[P105](../../design/decisions.md#p105): access, agent connection and the rebuild. [P106](../../design/decisions.md#p106)–[P109](../../design/decisions.md#p109): storage and migration, link rules, calls, topic cards and panels.                                                                                                                                                                                                                                                       |
| Open     | [O26](../../design/decisions.md#o26) to [O38](../../design/decisions.md#o38) from the plan; [O39](../../design/decisions.md#o39) to [O44](../../design/decisions.md#o44) from the v1 build (where watchers run, attachment bytes, backups, tests on Convex, webhook headers through the forwarder, where the CLI and client live). D66 to D69 bear on three of the plan's: O33 (how people sign in) is answered in part by D68 and P86; O35 (the database for local mode) is moot under D66, and local mode is left out (P88); O37 (where the code lives) is answered by D67. The user closes them. [O45](../../design/decisions.md#o45)–[O46](../../design/decisions.md#o46): further chat features and the auth-proxy secret. |

The user decides every item. When one is decided, its row moves to Decided in `decisions.md`,
and the docs here that describe it change with it.

[09-sync]: https://github.com/BirdWatchOS/factory/blob/017b9b5/docs/plans/board/09-sync.md
[09-sync-left-out]: https://github.com/BirdWatchOS/factory/blob/017b9b5/docs/plans/board/09-sync.md#left-out-on-purpose
