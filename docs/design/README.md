# Hatchery design docs

Hatchery is our software factory. **Decided (D3–D6, D9):** a person types a
task in a web app. A server starts a third-party harness (Claude Code, Codex, Pi,
Antigravity) inside a cloud sandbox. The agent works, and the person watches the result live. Each
session gets its own sandbox. Its saved work survives when the sandbox stops.
When it wakes, we restore the latest saved session bundle into a fresh
sandbox and the agent carries on (Proposed bundle format, P1).

We learn from T3 Code (`_references/t3code`), an open-source GUI for coding
agents. We do not port it. We take its good parts (the chat UI, the harness
adapter boundary, the durable turn model) and rebuild them for a serverless,
sandbox-per-session design.

These docs describe the whole system and stay with the project: when the
design changes, they change with it (D16).

> Status: design only (D8), with exceptions for vendoring tooling and its first
> copy (D51), and code preparation without product features (D60). Prepared
> code includes `packages/ui`, `packages/runner`, harness version pins and
> server SDKs. `apps/webapp` stays the Next.js scaffold; the TanStack Start
> migration (D14) is requested separately. Every
> statement is marked **Decided** (the user said so), **Proposed** (our
> recommendation, waiting for a yes), or **Open** (needs a decision).

## Reading order

| #   | Doc                                                                                           | What it answers                                                                    |
| --- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| 00  | [Vision and principles](./00-vision.md)                                                       | What we are building, for whom, and what we will not build.                        |
| 01  | [Architecture](./01-architecture.md)                                                          | The pieces, who owns what, and one turn from click to result.                      |
| 02  | [Glossary](./02-glossary.md)                                                                  | The words we use, and how they map to T3 Code and Vercel words.                    |
| 03  | [T3 Code study](./03-t3code-study.md)                                                         | How T3 Code works, and what we take, change, or leave.                             |
| 04  | [Sandbox and session lifecycle](./04-sandbox-lifecycle.md)                                    | Harness snapshots, one sandbox per session, capture and restore.                   |
| 05  | [Harness adapters and the runner](./05-harness-adapters.md)                                   | How each third-party harness runs in the sandbox, and the one interface over them. |
| 06  | [Orchestration on Vercel Workflow](./06-orchestration.md)                                     | The durable session workflow, turns, hooks, retries, and limits.                   |
| 07  | [Data model](./07-data-model.md)                                                              | Postgres tables, state machines, and what lives in blob storage.                   |
| 08  | [API and streaming](./08-api-and-streaming.md)                                                | HTTP routes, the event stream, reconnect, and the shared contracts package.        |
| 09  | [Web app and clients](./09-webapp.md)                                                         | The TanStack Start web app, the UI we lift from T3 Code, later clients.            |
| 10  | [Security and secrets](./10-security.md)                                                      | Auth, credential injection, network policy, and what never enters a box.           |
| 11  | [Upstream vendoring](./11-upstream-vendoring.md)                                              | The copy script, the pinned T3 Code commit, and how we sync later.                 |
| 12  | [Roadmap](./12-roadmap.md)                                                                    | Phases, milestones, and the risk tests to run first.                               |
| 13  | [Provider credentials and key storage](./13-provider-credentials.md)                          | Account login or API key per harness, KMS-encrypted storage, re-login.             |
| 14  | [Sandcastle study](./14-sandcastle-study.md)                                                  | What Matt Pocock's Sandcastle offers us, and what we take.                         |
| 15  | [Realtime transport: T3 Code's WebSocket, and what we do instead](./15-realtime-transport.md) | T3 Code's WebSocket, what we use instead, and when we would add one.               |
| —   | [Decisions](./decisions.md)                                                                   | Every Decided / Proposed / Open item in one list.                                  |
| —   | [References](./references.md)                                                                 | Sources: T3 Code files and Vercel docs, with dates read.                           |

Factory know-how from OpenRig, and the Proposed factory layer, are in
[docs/factory](../factory/README.md).

## Code guides

**Decided (D60):** the prepared code has its own guides, beside these design
docs: [web code](../webapp/README.md) and
[server and runner code](../server/README.md). They describe the code as it is
today; these docs describe the target.

## The picture

![People on web (later mobile and desktop) reach the Hatchery control plane on Vercel, which runs one sandbox per session and calls model APIs and GitHub](images/big-picture.png)
_Figure: one sandbox per session (Decided, D5). Postgres keeps every session's
record, so sandboxes can come and go and agents keep working when nobody is
watching (Decided, D9, D10). The control plane is the API and our workflows;
stores sit beside it (Decided, D34)._

![Deployable pieces: web app, API functions, session workflow, Postgres, Blob, AWS KMS, the sandbox runner, GitHub and model APIs, with the calls between them](images/containers.png)
_Figure (Proposed, P5, P9): live events go runner → API → Postgres → SSE.
The workflow manages the sandbox but is not on the event path._

## Diagrams

All figures are PNGs rendered from Mermaid sources in
[`images/src/`](./images/src/). Re-render one after editing its source:

```bash
cd docs/design/images
mmdc -i src/<name>.mmd -o <name>.png -c src/mermaid.config.json -b white -s 2
```

| Figure                                              | Shows                                                                | Used in                                                      |
| --------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------ |
| [big-picture](./images/big-picture.png)             | The idea at a glance                                                 | README, [00](./00-vision.md), root `AGENTS.md`               |
| [containers](./images/containers.png)               | Deployable pieces and how they talk                                  | README, [01](./01-architecture.md), [09](./09-webapp.md)     |
| [turn-sequence](./images/turn-sequence.png)         | One turn on a stopped session, end to end                            | [01](./01-architecture.md)                                   |
| [session-timeline](./images/session-timeline.png)   | One session over two days: sandboxes come and go                     | [04](./04-sandbox-lifecycle.md)                              |
| [sandbox-layers](./images/sandbox-layers.png)       | Base image → harness snapshot → project snapshot → session bundle    | [04](./04-sandbox-lifecycle.md)                              |
| [capture-restore](./images/capture-restore.png)     | Saving a session bundle and restoring it in a new sandbox            | [04](./04-sandbox-lifecycle.md)                              |
| [activation-states](./images/activation-states.png) | Lifecycle of one activation (lease won to lease released or expired) | [04](./04-sandbox-lifecycle.md), [06](./06-orchestration.md) |
| [turn-states](./images/turn-states.png)             | Turn status and the separate saving track                            | [07](./07-data-model.md)                                     |
| [data-ownership](./images/data-ownership.png)       | Where each kind of state lives, and how durable it is                | [01](./01-architecture.md)                                   |
| [collaboration](./images/collaboration.png)         | Many people and devices on one session                               | [08](./08-api-and-streaming.md)                              |
| [credential-flow](./images/credential-flow.png)     | Provider credentials: connect, store, deliver, recover               | [13](./13-provider-credentials.md)                           |
| [vendoring-sync](./images/vendoring-sync.png)       | Copying from T3 Code and syncing later                               | [11](./11-upstream-vendoring.md)                             |
| [change-signal](./images/change-signal.png)         | Commit, then publish: how a Redis change signal wakes a reader       | [15](./15-realtime-transport.md#redis-change-signals)        |
| [transport-compare](./images/transport-compare.png) | T3 Code's one WebSocket vs Hatchery's POST + SSE + runner            | [15](./15-realtime-transport.md)                             |

## Where things stand (2026-12-06)

- The repo has a Turborepo skeleton: `apps/webapp` (Next.js 16 today; moves to
  TanStack Start, D14) and `apps/server` (Next.js 16 route handlers), plus
  `packages/typescript-config`.
- Decisions on 2026-12-05: TanStack Start for the web app (D14). Account login
  where the provider allows it, API key otherwise (D15). The design docs live
  in `docs/design/` (renamed from `docs/first-plan/` the same day), and the
  repo has a root [`AGENTS.md`](../../AGENTS.md) (D16).
- Also decided on 2026-12-05: Redis may be used whenever needed (D17), and it
  is Upstash Redis (D18); authentication uses Better Auth (D19); live updates
  use Redis change signals (D20); the web app sends every command and read,
  including the live stream, to our API (D21). File bytes go straight to
  private Blob through short-lived API-issued URLs; sign-in pages are browser
  navigation. Names were made literal (D35), and "harness" now means any
  program that runs the agent loop; where it runs is its harness host
  (D36–D38). Why we use SSE plus Redis change signals instead of T3 Code's
  WebSocket:
  [realtime transport](./15-realtime-transport.md).
- Decided (D39): the Hatchery harness, when we build it, will be function-hosted only.
- Decided (D40): Pi is the default harness for sandbox-hosted sessions.
- Proposed (P17): build Pi first (phase 1), Claude Code and Codex next (phase 2),
  Antigravity in phase 3, and the Hatchery harness in phase 3 at the earliest.
- T3 Code is checked out at `_references/t3code`, commit `cba2f06`
  (2026-12-04). That folder is git-ignored.
- **Decided (D57):** Sandcastle (`mattpocock/sandcastle`) is ideas only,
  with no dependency or vendored copy. Helpers are rewritten with source
  links (D59). See [14](./14-sandcastle-study.md).
- Vercel ships the pieces we need: Sandbox (persistent sandboxes, snapshots,
  Drives, a firewall that injects credentials), Workflow (durable steps, hooks,
  resumable streams), and an experimental `durable-harness` package that already
  runs Claude Code and Codex in a Sandbox, driven from a Function. See [references](./references.md).
