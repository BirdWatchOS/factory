# 01 · Architecture

## The pieces

![Container view: apps/webapp, apps/server, Session workflow, Postgres, Redis, Blob, AWS KMS, the sandbox runner and harness, GitHub and model APIs, with the calls between them](images/containers.png)
*Figure: the web app and the sandbox both talk only to the API. The runner sends
events out and polls its inbox over outgoing HTTPS. Redis only rings
doorbells between Function instances. The workflow creates, restores and stops
the sandbox, and is not on the event path.*

## Who owns what

| Component | Owns | Never does |
| --- | --- | --- |
| **Web app** (`apps/webapp`, TanStack Start) | Rendering, local drafts, cached projections, reconnect. | Decide session state. Talk to a sandbox directly. |
| **API** (`apps/server`, Vercel Functions) | Auth. Accepting commands (idempotently). Reads. Serving the event stream. Receiving runner events and inbox polls. Ringing the doorbell after each commit. | Hold a connection to a harness. Run long work. |
| **Session workflow** (Vercel Workflow, in `apps/server`) | The life of one **activation**: create the sandbox, restore, start turns, wait, settle, stop. Retries and timers. | Stream tokens. Hold secrets in its arguments. |
| **Postgres** | Product truth: projects, sessions, turns, items, requests, the event log, bundles, golden images. | Store raw secrets or large blobs. |
| **Blob** | Session bundles, attachments, large tool outputs. | Anything that needs a query. |
| **Redis** (Upstash) | [Doorbells](./15-realtime-transport.md#redis-doorbells): short "something changed" signals between Function instances. Later: presence, rate limits. | Hold anything we must not lose, or any secret. |
| **Runner** (`packages/runner`, inside the sandbox) | Launch the harness through an adapter. Turn native events into Hatchery events. Send them out. Pull the inbox. Capture bundles at turn end. Restore bundles. | Decide product state. Hold long-lived secrets. |
| **Harness CLI** | The agent loop, its tools, its native session files. | Know about Hatchery. |

![Where each kind of state lives: browser cache, ephemeral sandbox, stateless control plane, durable Postgres, Blob, KMS and Workflow log, and Redis for signals only](images/data-ownership.png)
*Figure: Postgres and Blob keep everything that matters. The sandbox and the
browser hold only throwaway copies; sandbox work survives through the bundle
saved at every turn end.*

These boundaries copy T3 Code's main rule in a new shape: **execution stays
where the workspace is.** In T3 Code that is the local server. In Hatchery it is
the sandbox. Clients and the control plane only send commands and read state.

## One turn, end to end

The user sends "add a test for the parser" to a sleeping session.

![Sequence diagram of one turn on a sleeping session across User, Web app, API, Postgres, Redis, Session workflow, Sandbox runner and Harness, steps 1 to 33](images/turn-sequence.png)
*Figure: the message is stored as a queued turn before anything else happens
(step 3). Live events go runner → API → Postgres → SSE, and a Redis doorbell
wakes the reader (steps 13–14, 20–21). The turn is
*completed* when the agent finishes and *settled* when its bundle is saved.*

Points worth noting:

1. **Step 3 makes the intent durable** before anything else happens. If the
   wake call in step 4 fails, a sweeper re-wakes sessions with queued turns.
   (T3 Code's lesson: accepting a command means intent committed, not work
   done.)
2. **The workflow is not on the hot path.** Tokens and tool calls go runner →
   API → Postgres → SSE, with a Redis doorbell telling the stream to read. The workflow only acts at boundaries: start, restore,
   turn start, turn end, stop. That keeps its event count small (Workflow has a
   limit of 25,000 events per run) and its steps short (a step must finish
   inside one Function invocation: 800 s on Pro).
3. **The sandbox only makes outgoing calls.** It needs no open port. Our API
   auth header, the model key and the GitHub token are added by the sandbox
   firewall on the way out, so the sandbox never holds them. See
   [security](./10-security.md).
4. **Settlement is separate from completion.** The UI shows "agent finished"
   at the turn's end, then "saved" when the bundle is committed.

## Activation: the unit of compute

A **session** lives for weeks. A **sandbox** lives for one **activation**:
from the first message after a sleep, through any number of turns, until idle.
One **workflow run** drives one activation. So:

> one activation = one sandbox lifetime = one workflow run

This keeps every workflow run short and bounded, and it makes a sandbox's
whole life visible in one place in the Workflow dashboard. Details in
[orchestration](./06-orchestration.md).

## Repo layout (Proposed)

```text
hatchery/
├── apps/
│   ├── webapp/            static SPA (see 09-webapp)
│   └── server/            Vercel Functions + Workflow definitions
├── packages/
│   ├── contracts/         wire types: commands, events, items, capabilities
│   ├── runner/            runs inside the sandbox; harness adapters live here
│   ├── harness-*/         one package per harness adapter (maybe; see 05)
│   ├── ui/                UI primitives (some vendored from T3 Code)
│   ├── client-core/       client state: projections, cursors, reconnect
│   ├── db/                schema, migrations, queries
│   └── typescript-config/
├── infra/
│   └── golden/            install script + pinned harness versions
├── vendor/
│   └── t3code/            upstream lock + license (see 11-upstream-vendoring)
├── scripts/
│   └── upstream/          the copy/sync script
└── docs/
    └── first-plan/        these design docs
```

## Technology choices

| Concern | Choice | Status |
| --- | --- | --- |
| Hosting | Vercel (Pro plan needed: 24 h sandbox sessions, lifecycle webhooks) | Decided (Vercel); Proposed (Pro) |
| Realtime | `POST` commands + SSE that reads Postgres by `seq` when a Redis doorbell rings; runner on outgoing HTTPS (events out, inbox long-poll woken by the same doorbell). No WebSocket in phase 1, though Vercel Functions now support them | Proposed (P23); doorbells Decided (D20). See [15](./15-realtime-transport.md) |
| API | Next.js 16 route handlers in `apps/server`, with Workflow through `workflow/next` | Proposed (already scaffolded). The web app stays a separate TanStack Start SPA, see [09](./09-webapp.md#how-we-use-start-proposed) |
| Durable execution | Vercel Workflow (`workflow` package, `withWorkflow`) | Decided |
| Compute for agents | Vercel Sandbox (`@vercel/sandbox`) | Decided |
| Database | Postgres (Neon through the Vercel Marketplace) | Decided (Postgres, D10); Proposed (Neon, P16) |
| Redis | Upstash Redis (through the Vercel Marketplace): doorbells (pub/sub), presence, rate limits. Never the record | Decided (Redis when needed, D17; Upstash, D18; doorbells, D20). Presence and rate limits when needed |
| Blob storage | Vercel Blob, private | Proposed |
| Web app | **TanStack Start** (Vite + React 19 + TanStack Router), served static | Decided (TanStack Start); Proposed (static / SPA mode) |
| Styling | Tailwind 4, Base UI primitives | Proposed |
| Contracts | TypeScript + Zod | Proposed (Open: Effect Schema like T3 Code?) |
| User auth | Better Auth in `apps/server`, GitHub sign-in | Decided (Better Auth, D19); Proposed (GitHub as the sign-in provider, P20) |
| Repo access | GitHub App installation tokens, brokered by the sandbox firewall | Proposed |
| Model access | Each user's own provider accounts, several per user; account login where the provider allows it, API key otherwise (Decided); API keys brokered by the sandbox firewall, Codex logins through a token broker; secrets stored with AWS KMS envelope encryption | Decided (own accounts, D15); Proposed (storage, delivery) |

## What happens when things fail

| Failure | What we do |
| --- | --- |
| API call to wake the workflow fails | The turn is already `queued` in Postgres. A cron sweeper re-wakes sessions with queued turns and no live activation. |
| Workflow step fails | Workflow retries the step. Steps are idempotent (keyed by step id and our own ids). |
| Runner stops sending heartbeats | The workflow's watchdog timer fires, checks the sandbox, marks the turn `lost`, and ends the activation. The member sees **Retry**; Retry queues a new turn, which starts a new activation from the last bundle (P7). |
| Sandbox dies (timeout, crash) | Lifecycle webhook `sandbox.session.stopped` wakes the workflow at once. Same recovery as above. |
| Bundle upload fails | Turn stays `completed` but not `settled`. The runner retries. The next turn waits until settlement succeeds or the user chooses to go on without it. |
| Native resume fails after restore | Fall back to a portable handoff (start a new native session with the transcript summary) and tell the user. |
| Redis (Upstash) is down, or a bell is missed | Nothing is lost: the data is in Postgres. Streams and the inbox long-poll fall back to a 2 s Postgres check, so updates arrive up to 2 s late. Writes never wait on Redis. |
| Two activations for one session | Prevented by a lease row in Postgres with a fencing generation. A runner with an old generation is rejected by the API. |
