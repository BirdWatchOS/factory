# Hatchery docs

Hatchery is our software factory. A person types a task in a web app. A
server starts a coding agent (Claude Code, Codex, Pi, Antigravity) inside a
cloud sandbox. The agent works, and the person watches the result live. Each
session gets its own sandbox. When the session sleeps, we save its state. When
it wakes, we put the state back into a fresh sandbox and the agent carries on.

We learn from T3 Code (`_references/t3code`), an open-source GUI for coding
agents. We do not port it. We take its good parts (the chat UI, the harness
adapter boundary, the durable turn model) and rebuild them for a serverless,
sandbox-per-session design.

> Status: design only. No code has been written for these docs yet. Every
> statement is marked **Decided** (the user said so), **Proposed** (our
> recommendation, waiting for a yes), or **Open** (needs a decision).

## Reading order

| #   | Doc                                                               | What it answers                                                             |
| --- | ----------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 00  | [Vision and principles](./00-vision.md)                           | What we are building, for whom, and what we will not build.                 |
| 01  | [Architecture](./01-architecture.md)                              | The pieces, who owns what, and one turn from click to result.               |
| 02  | [Glossary](./02-glossary.md)                                      | The words we use, and how they map to T3 Code and Vercel words.             |
| 03  | [T3 Code study](./03-t3code-study.md)                             | How T3 Code works, and what we take, change, or leave.                      |
| 04  | [Sandbox and session lifecycle](./04-sandbox-lifecycle.md)        | Golden snapshots, one sandbox per session, capture and restore.             |
| 05  | [Harness adapters](./05-harness-adapters.md)                      | How each agent CLI runs in the sandbox, and the one interface over them.    |
| 06  | [Orchestration on Vercel Workflow](./06-orchestration.md)         | The durable session workflow, turns, hooks, retries, and limits.            |
| 07  | [Data model](./07-data-model.md)                                  | Postgres tables, state machines, and what lives in blob storage.            |
| 08  | [API and streaming](./08-api-and-streaming.md)                    | HTTP routes, the event stream, reconnect, and the shared contracts package. |
| 09  | [Web app and clients](./09-webapp.md)                             | The TanStack Start web app, the UI we lift from T3 Code, later clients.     |
| 10  | [Security and secrets](./10-security.md)                          | Auth, credential brokering, network policy, and what never enters a box.    |
| 11  | [Upstream vendoring](./11-upstream-vendoring.md)                  | The copy script, the pinned T3 Code commit, and how we sync later.          |
| 12  | [Roadmap](./12-roadmap.md)                                        | Phases, milestones, and the spikes to run first.                            |
| 13  | [Provider accounts and key storage](./13-provider-accounts.md)    | Account login or API key per harness, KMS-encrypted storage, re-login.      |
| 14  | [Sandcastle study](./14-sandcastle-study.md)                      | What Matt Pocock's Sandcastle offers us, and what we take.                  |
| 15  | [Realtime transport](./15-realtime-transport.md)                  | T3 Code's WebSocket, what we use instead, and when we would add one.        |
| —   | [Decisions](./decisions.md)                                       | Every Decided / Proposed / Open item in one list.                           |
| —   | [References](./references.md)                                     | Sources: T3 Code files and Vercel docs, with dates read.                    |

## The picture

![People on web (later mobile and desktop) reach the Hatchery control plane on Vercel, which runs one sandbox per session and calls the user's own provider accounts and GitHub](images/big-picture.png)
*Figure: one sandbox per session. The control plane keeps every session's
record, so sandboxes can come and go and agents keep working when nobody is
watching.*

![Deployable pieces: web app, API functions, session workflow, Postgres, Blob, AWS KMS, the sandbox runner, GitHub and model APIs, with the calls between them](images/containers.png)
*Figure: live events go runner → API → Postgres → SSE. The workflow manages
the sandbox but is not on the event path.*

## Diagrams

All figures are PNGs rendered from Mermaid sources in
[`images/src/`](./images/src/). Re-render one after editing its source:

```bash
cd docs/first-plan/images
mmdc -i src/<name>.mmd -o <name>.png -c src/mermaid.config.json -b white -s 2
```

| Figure | Shows | Used in |
| --- | --- | --- |
| [big-picture](./images/big-picture.png) | The idea at a glance | README, [00](./00-vision.md), root `AGENTS.md` |
| [containers](./images/containers.png) | Deployable pieces and how they talk | README, [01](./01-architecture.md), [09](./09-webapp.md) |
| [turn-sequence](./images/turn-sequence.png) | One turn on a sleeping session, end to end | [01](./01-architecture.md) |
| [session-timeline](./images/session-timeline.png) | One session over two days: sandboxes come and go | [04](./04-sandbox-lifecycle.md) |
| [sandbox-layers](./images/sandbox-layers.png) | Base image → golden snapshot → project snapshot → session bundle | [04](./04-sandbox-lifecycle.md) |
| [capture-restore](./images/capture-restore.png) | Saving a session bundle and restoring it in a new sandbox | [04](./04-sandbox-lifecycle.md) |
| [activation-states](./images/activation-states.png) | Lifecycle of one sandbox activation | [04](./04-sandbox-lifecycle.md), [06](./06-orchestration.md) |
| [turn-states](./images/turn-states.png) | Turn status and the separate settlement track | [07](./07-data-model.md) |
| [data-ownership](./images/data-ownership.png) | Where each kind of state lives, and how durable it is | [01](./01-architecture.md) |
| [collaboration](./images/collaboration.png) | Many people and devices on one session | [08](./08-api-and-streaming.md) |
| [credential-flow](./images/credential-flow.png) | Provider accounts: connect, store, deliver, recover | [13](./13-provider-accounts.md) |
| [vendoring-sync](./images/vendoring-sync.png) | Copying from T3 Code and syncing later | [11](./11-upstream-vendoring.md) |
| [doorbell](./images/doorbell.png) | Commit, then ring: how a Redis doorbell wakes a reader | [15](./15-realtime-transport.md#redis-doorbells) |
| [transport-compare](./images/transport-compare.png) | T3 Code's one WebSocket vs Hatchery's POST + SSE + runner | [15](./15-realtime-transport.md) |

## Where things stand (2026-12-05)

- The repo has a Turborepo skeleton: `apps/webapp` (Next.js 16 today; moves to
  TanStack Start, D14) and `apps/server` (Next.js 16 route handlers), plus
  `packages/typescript-config`.
- Decisions on 2026-12-05: TanStack Start for the web app (D14). Account login
  where the provider allows it, API key otherwise (D15). These docs moved to
  `docs/first-plan/`, and the repo has a root [`AGENTS.md`](../../AGENTS.md) (D16).
- Also decided on 2026-12-05: Redis may be used whenever needed (D17), and it
  is Upstash Redis (D18); authentication uses Better Auth (D19); live updates
  use Redis doorbells (D20). Why we use
  SSE plus Redis doorbells instead of T3 Code's WebSocket:
  [realtime transport](./15-realtime-transport.md).
- T3 Code is checked out at `_references/t3code`, commit `cba2f06`
  (2026-12-04). That folder is git-ignored.
- Sandcastle (`mattpocock/sandcastle`) was studied as a second source of
  ideas for sandboxed agents. See [14](./14-sandcastle-study.md).
- Vercel ships the pieces we need: Sandbox (persistent sandboxes, snapshots,
  Drives, a firewall that injects credentials), Workflow (durable steps, hooks,
  resumable streams), and an experimental `durable-harness` package that already
  runs Claude Code and Codex in a Sandbox. See [references](./references.md).
