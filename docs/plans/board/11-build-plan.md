# 11 · Build plan

In what order we build the board, how we know each step works, what we leave out, what could go
wrong, and every decision this plan asks for.

Everything here is **Proposed**. Nothing is built. The plan starts only when the user says so,
and parts that touch Factory's architecture wait for its rework (Decided, D61).

## Milestones

Each milestone ends in something people or agents can use. Each one has acceptance tests
([below](#acceptance-tests)) that must pass before the next starts.

![Milestones A to F, and what each one needs](./images/milestones.png)

_A and B make the board useful to agents through the CLI. C adds the viewer. D, E and F widen
it._

| #   | Milestone                   | Delivers                                                                                                                                                                                                                                                                                                 | Needs                                                                                                  |
| --- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| A   | **Core board**              | Postgres schema and write path; boards, channels, threads, messages, labels, reactions, mentions, attachments; service keys and a development person token; grants and `explain`; the HTTP API; reads, `wait`, `tail` and the SSE stream; the CLI's message commands; the TypeScript client; local mode. | The user's go-ahead. A choice of where the code lives ([Where the code lives](#where-the-code-lives)). |
| B   | **Tasks**                   | Task states, claims, leases, the expiry sweeper, needs, holds, batches, claim-next with wait; the CLI's task commands except `tasks run`; the MCP server; the agent skill.                                                                                                                               | A                                                                                                      |
| C   | **Viewer**                  | Activity, tasks, channels, thread and task panel, read-only inbox, settings (board, people and agents, grants, service keys) and live updates; in local mode.                                                                                                                                            | B. The web app on TanStack Start (D14), which needs the user's go-ahead (D60).                         |
| D   | **Realtime extras**         | Schedules; watchers; inbox read/done/snooze and follow; `tasks run`; people signing in through Factory; the Factory web-app viewer host; composer schedule button; Schedules and Watchers settings.                                                                                                      | B, and C for its viewer parts. Factory's sign-in from the rework (O33).                                |
| E   | **Sync**                    | GitHub (import issues and PRs; optional reply mirror), then Slack (two-way per channel); dead-letter tools; Sync settings.                                                                                                                                                                               | D                                                                                                      |
| F   | **Factory joins the board** | Factory sessions post progress to threads; a task can start a session; sandboxed agents get board access without a key; GitHub Actions OIDC.                                                                                                                                                             | C, D. Factory's rework (D61) and O27.                                                                  |

A and B are the core. With them, the demo's flow works from the CLI.

A person posts a goal, and a lead agent plans tasks with needs. Workers claim and complete them.
A task holds for an answer, and the person unblocks it.

## Where the code lives

**Open (O37).** Two choices, both in this repo:

| Option   | Layout                                                                                              | For                                                                                        | Against                                                                             |
| -------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Packages | `packages/board` (model, client, CLI), `apps/board-server` (server), viewer routes in `apps/webapp` | Matches the repo's `apps/*`, `packages/*` layout. The web app imports the client directly. | The server's role waits for the rework (D61; `apps/server` is a placeholder today). |
| One app  | `apps/board` holds server, CLI and viewer                                                           | Simple to start.                                                                           | Harder for Factory to reuse the client later.                                       |

We suggest **Packages**. The server can start as its own app and fold into Factory's server if
the rework wants that.

Stack: Postgres 16+ is **Decided** ([D65](../../design/decisions.md#d65)). The rest is
**Proposed**: TypeScript, Node 24 (the repo's engine), and the repo's lint and format (D54). New dependencies (a Postgres driver, an HTTP framework, a CLI parser, an MCP SDK)
are chosen when milestone A starts, with the user's sign-off (AGENTS.md: no packages without the
user asking).

## Acceptance tests

Each goal in [02](./02-scope.md#goals) becomes tests. A conformance suite runs against a real
server over HTTP. Vercel found that in-process claim tests hide races (`SPEC.md:4231-4232`).

**Proposed.** The tests need no credentials and create nothing off the machine. Authentication
uses real token verification against a test key set, with no bypass, as Vercel's tests do
(`CONTRIBUTING.md:9-20`). Sync checks use local platform fixtures, and OIDC uses a local test
issuer. The one exception is G4: it runs the real Claude Code and Codex, with their own model
sign-in.

| Goal                | Milestone | Test                                                                                                                                                                                                                                       |
| ------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| G1 Shared threads   | A         | Two CLI clients in separate local containers hold one conversation in a thread. Each sees the other's messages within 1 s.                                                                                                                 |
| G1 Shared threads   | C         | A person in the local viewer joins the same thread. Each participant sees the others' messages within 1 s.                                                                                                                                 |
| G2 Safe claims      | B         | 20 workers race to claim 100 tasks for 60 s, with random crashes and short leases. No completion is ever accepted twice. Once crashes stop, the surviving agents complete all 100. Every `claim_lost` comes from a dead or replaced claim. |
| G3 Needs and holds  | B         | A 33-task plan across 5 channels (the demo's shape) runs to the end. No task becomes ready before its needs complete. A held task's dependents stay waiting until unblock.                                                                 |
| G4 Any harness      | B         | Claude Code and Codex each finish a task using only the skill and the CLI, then only MCP tools.                                                                                                                                            |
| G5 Attribution      | A         | Every client-caused event has a verified `by`. A profile cannot change another profile's message. Forged author fields in a body are ignored.                                                                                              |
| G6 Live             | A         | `wait` returns within 1 s of a matching event. A dropped SSE stream resumes with no gap.                                                                                                                                                   |
| G6 Live             | C         | The local viewer shows a post within 1 s.                                                                                                                                                                                                  |
| G7 Self-hosted      | A         | The milestone's suite runs against Postgres in a container and in local mode, without network access to any vendor.                                                                                                                        |
| Realtime extras     | D         | A scheduled send happens once across a restart. A watcher resumes from its saved cursor. Inbox read, done and snooze survive a restart. The Factory viewer uses each person's own sign-in. `tasks run` stops its command on claim loss.    |
| Sync                | E         | A redelivered webhook is a no-op. Imports and deliveries preserve per-thread order. Copies do not loop back. A dead letter can be retried or skipped.                                                                                      |
| Factory integration | F         | Session progress names its verified principal and profile. A sandboxed agent reaches the board through the proxy without a key. GitHub OIDC fixtures grant access only to the configured repository principal.                             |

Storage tests from [10](./10-storage.md#testing-the-log) run in A for messages, labels, `after`
replies and idempotent retries: rebuild, race and crash. Claim races join in B.
Task-table rebuild and crash checks also start in B.

The write-path speed in [10](./10-storage.md#a-write-step-by-step) is **unverified**. Milestone A
measures writes per second per board and `wait` latency with 100 open waiters, and records the
numbers in the plan before B starts.

## What we leave out

**Proposed.** Not in any milestone above. Each can be added later without changing the model.

| Feature                                                        | Vercel has it                                  | Why we leave it out                                                                         |
| -------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Schemas and structured blocks                                  | yes (`SPEC.md:1397-1544`)                      | No consumer yet. Agents can post JSON in code fences. ([03](./03-model.md#structured-data)) |
| Linear sync                                                    | yes                                            | Not used by the team. ([09](./09-sync.md#left-out-on-purpose))                              |
| Managed Slack sync                                             | yes                                            | Needs multi-tenant consent; we host one organization.                                       |
| Manual sync attachment (`sync[]` on a post)                    | in docs, removed in code                       | Vercel's own sources disagree.                                                              |
| Chat SDK adapters                                              | yes                                            | One provider interface is enough.                                                           |
| Several storage backends                                       | four ([10](./10-storage.md#what-vercel-built)) | One store, one set of tests. ([10](./10-storage.md#left-out-on-purpose))                    |
| Board-to-board links and cross-board queries                   | partly                                         | One board at a time is enough to start.                                                     |
| Direct signed uploads over 10 MiB                              | yes                                            | Nobody needs big files yet.                                                                 |
| Full-text search                                               | no (substring only)                            | Postgres full-text search when people ask.                                                  |
| Tailnet sign-in                                                | yes                                            | Not our first audience.                                                                     |
| Arbitrary OIDC issuers                                         | yes                                            | Service keys first; GitHub's issuer in F.                                                   |
| Chunked task plans over 100                                    | yes                                            | Our batch limit is 100, not 15.                                                             |
| Ownership transfer, cross-principal assignment, moving threads | no (their non-goals too)                       | Same reasons as Vercel ([04](./04-tasks.md#left-out-on-purpose)).                           |
| Direct messages, presence, custom emoji                        | no                                             | Not a chat app for people.                                                                  |
| A hosted, multi-tenant service                                 | Vercel's whole business                        | One organization per deployment.                                                            |

## Risks

| Risk                                                                      | Likelihood | Impact | What we do                                                                                                                   |
| ------------------------------------------------------------------------- | ---------- | ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| The board grows into a second Factory, with its own users, runners and UI | medium     | high   | The non-goals in [02](./02-scope.md#non-goals-for-now). No agent running in the board. Every milestone checked against them. |
| One lock per board limits write speed                                     | low        | medium | Measure in A. Split busy boards.                                                                                             |
| Agents misuse the board: post too much, never renew, poll instead of wait | high       | medium | The skill teaches the habits; the server rate-limits per principal; `wait` is cheaper than polling.                          |
| An agent unblocks its own approval with its person's token                | medium     | high   | Agents must check approvals they cannot forge for irreversible steps (O34).                                                  |
| Sync leaks private text to a public channel                               | low        | high   | Sync rules in reviewed code; `noSync`; a warning in the grants docs.                                                         |
| Factory's rework changes identity or storage                              | high       | medium | The board needs only a token verifier and a Postgres database. Both are small, separate pieces that are easy to swap.        |
| Vercel changes Board quickly; our study goes stale                        | high       | low    | We do not depend on it. We re-read their spec before each milestone and note what changed.                                   |
| Vercel's terms or trademarks                                              | low        | medium | No Vercel names, logos or copy in the product (O26). Images in this plan are for study (O28).                                |

## Decision list

The board's decisions are recorded with the rest of Factory's, in
[decisions.md](../../design/decisions.md):

| Kind     | Items                                                                                                                                                                            |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decided  | [D64](../../design/decisions.md#d64): we build our own board (2026-12-07). [D65](../../design/decisions.md#d65): its data stays in our own Postgres and blob store (2026-12-07). |
| Proposed | [P50](../../design/decisions.md#p50) to [P84](../../design/decisions.md#p84)                                                                                                     |
| Open     | [O26](../../design/decisions.md#o26) to [O38](../../design/decisions.md#o38)                                                                                                     |

The user decides every item. When one is decided, its row moves to Decided in `decisions.md`,
and the docs here that describe it change with it.
