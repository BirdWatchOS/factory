# 01 · Architecture

**Decided:** Vercel Functions, Workflow and Sandbox form the server stack
(D3). Details below are **Proposed** unless marked Decided or Open.

## The pieces

**Decided (D34):** the [control plane](./02-glossary.md#sandboxes-and-compute)
is the API and our workflows; Postgres, Blob, Redis and KMS sit beside it as
stores.

![Container view: apps/webapp, apps/server, Session workflow, Postgres, Redis, Blob, AWS KMS, the sandbox runner and harness, GitHub and model APIs, with the calls between them](images/containers.png)
*Figure: the web app follows the [API boundary](./09-webapp.md#decided) (Decided, D21).
The runner sends events out and long-polls for harness input through the API over outgoing
HTTPS (Proposed, P5). Redis publishes change signals between Function
instances (Decided, D20). The workflow creates, restores and stops
the sandbox, and is not on the event path.*

## Who owns what

| Component | Owns | Never does |
| --- | --- | --- |
| **Web app** (`apps/webapp`, TanStack Start, Decided D14) | Rendering, local drafts, cached projections, reconnect, under the [web app boundary](./09-webapp.md#decided) (Decided, D21). | Decide what happens in a session (the API and workflows do). |
| **API** (`apps/server`, Vercel Functions) | Auth. Accepting commands idempotently with [command receipts](./08-api-and-streaming.md#commands) (Proposed, P28). Reads. Serving the event stream. Receiving runner events and answering harness input long-polls. Publishing a change signal after each commit (Decided, D20). | Hold a connection to a harness. Run long work. |
| **Session workflow** (Vercel Workflow, in `apps/server`) | The life of one **activation** under the [lease lifecycle](./06-orchestration.md#steps-and-waits) (Decided, D23). Retries and timers. | Stream tokens. Hold secrets in its arguments. |
| **Postgres** (Decided, D10) | Product truth: projects, sessions, turns, items, requests, the event log, bundles, harness snapshots. | Store raw secrets or large blobs. |
| **Blob** | Session bundles, attachments, large tool outputs. | Anything that needs a query. |
| **Redis** (Upstash, Decided D17, D18) | [Change signals](./15-realtime-transport.md#redis-change-signals): short "something changed" signals between Function instances (Decided, D20). Presence and rate limits when needed. | Hold anything we must not lose, or any secret. |
| **Runner** (`packages/runner`, inside the sandbox) | Keep the harness open for the activation under the [lifetime rules](./05-harness-adapters.md#the-runner) (Decided, D24). Turn native events into Hatchery events. Send them out. Fetch harness input. Capture bundles at the end of each turn that ran. Restore bundles. | Decide product state. Hold long-lived secrets. |
| **Third-party harness** | The agent loop, its tools, its harness session files. | Know about Hatchery. |

![Where each kind of state lives: browser cache, ephemeral sandbox, stateless control plane, durable Postgres, Blob, KMS and Workflow log, and Redis for signals only](images/data-ownership.png)
*Figure: Postgres and Blob keep everything that matters. The sandbox and the
browser hold only throwaway copies; sandbox work survives through the bundle
saved at the end of every turn that ran (Proposed, P1).*

These boundaries copy T3 Code's main rule in a new shape: **execution stays
where the workspace is.** In T3 Code that is the local server. In Hatchery it is
the sandbox. Clients and the control plane only send commands and read state.
The table above describes sandbox-hosted harnesses, the only kind today
(D37). The Hatchery harness will be function-hosted (D39).

## One turn, end to end

The user sends "add a test for the parser" to a `stopped` session.

![Sequence diagram of one turn on a stopped session across a session editor or session owner, Web app, API, Session workflow, Postgres, Redis, Sandbox runner and Harness, steps 1 to 33](images/turn-sequence.png)
*Figure: the message is stored as a queued turn before anything else happens
(step 3). Live events go runner → API → Postgres → SSE, and a Redis change signal
wakes the reader (steps 13–14, 20–21); turn end and saving follow the
[turn milestones](./07-data-model.md#turns-and-the-timeline) (Decided, D25).*

Points worth noting:

1. **Step 3 makes the intent durable** before anything else happens. If the
   wake call in step 4 fails, a recovery job re-wakes sessions with queued turns.
   (T3 Code's lesson: accepting a command means intent committed, not work
   done.)
2. **The workflow is not on the hot path.** Tokens and tool calls go runner →
   API → Postgres → SSE, with a Redis change signal telling the stream to read.
   The workflow only acts at boundaries: start, restore,
   turn start, turn end, stop. That keeps its event count small (Workflow has a
   limit of 25,000 events per run) and its steps short (a step must finish
   inside one Function invocation: 800 s on Pro).
3. **The sandbox only makes outgoing calls.** It needs no open port. Our API
   auth header, the model key and the GitHub token are added by the sandbox
   firewall on the way out, so the sandbox never holds them. See
   [security](./10-security.md).

## Activation: the unit of compute

**Decided (D23):** a session spans activations, each bounded by its
[lease lifecycle](./06-orchestration.md#why-one-run-per-activation).

**Proposed (P4):** an activation can run many turns before the idle timeout
stops its sandbox.

This keeps every workflow run bounded and makes its whole life visible in
one place in the Workflow dashboard.

## Repo layout (Proposed)

```text
hatchery/
├── apps/
│   ├── webapp/            SPA; static hosting if R8 passes (P27; see 09-webapp)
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
│   └── harness-snapshot/  install script + pinned harness versions
├── vendor/
│   └── t3code/            upstream lock + license (see 11-upstream-vendoring)
├── scripts/
│   └── upstream/          the copy/sync script
└── docs/
    └── design/            these design docs, kept up to date
```

## Technology choices

| Concern | Choice | Status |
| --- | --- | --- |
| Hosting | Vercel (Pro plan needed: 24 h sandbox lifetimes, lifecycle webhooks) | Decided (Vercel, D3); Proposed (Pro, P22) |
| Realtime | `POST` commands + SSE that reads Postgres by `seq` after a Redis change signal; runner on outgoing HTTPS (events out, harness input long-poll woken by the same change signal). No WebSocket in phase 1, though Vercel Functions now support them | Proposed (P23); change signals Decided (D20). See [15](./15-realtime-transport.md) |
| API | Next.js 16 route handlers in `apps/server`, with Workflow through `workflow/next` | Proposed (already scaffolded). The web app is a separate TanStack Start SPA (Proposed, P27), see [09](./09-webapp.md#how-we-use-start-proposed) |
| Durable execution | Vercel Workflow (`workflow` package, `withWorkflow`) | Decided |
| Compute for agents | Vercel Sandbox (`@vercel/sandbox`) | Decided |
| Database | Postgres (Neon through the Vercel Marketplace) | Decided (Postgres, D10); Proposed (Neon, P16) |
| Redis | Upstash Redis (through the Vercel Marketplace): change signals (pub/sub), presence, rate limits. Never the record | Decided (Redis when needed, D17; Upstash, D18; change signals, D20). Presence and rate limits when needed |
| Blob storage | Private Blob storage; leaning Vercel Blob | Proposed (private storage, P16); Open (store, O9) |
| Web app | **TanStack Start** (Vite + React 19 + TanStack Router), in SPA mode | Decided (TanStack Start, D14); Proposed (hosting and SPA mode, P27) |
| Styling | Tailwind 4, Base UI primitives | Proposed |
| Contracts | TypeScript; leaning Zod for schemas | Open (schema library, O2: Zod or Effect Schema like T3 Code) |
| User auth | Better Auth in `apps/server`, GitHub sign-in, organization plugin; one organization in phase 1 | Decided (Better Auth, D19; organization and phase 1 scope, D26); Proposed (placement, GitHub sign-in, P20; organization plugin) |
| Repo access | GitHub App installation tokens, injected by the sandbox firewall | Proposed (P15) |
| Model access | Each member's own provider credentials, several per member; account login where the provider allows it, API key otherwise. API keys injected by the sandbox firewall, Codex logins through a token broker; credentials stored with envelope encryption in Postgres | Decided (own accounts or keys and secure storage, D12; several credentials, D13; account or key, D15; credential term, D28); Proposed (storage and delivery mechanisms, P12, P13); Open (key store, O6, leaning AWS KMS) |

**Proposed (P27):** SPA mode and shell hosting follow the
[web app design](./09-webapp.md#how-we-use-start-proposed).

## What happens when things fail

| Failure | What we do |
| --- | --- |
| API call to wake the workflow fails | The turn is already `queued` in Postgres. A cron-started recovery job re-wakes sessions with queued turns and no live activation. |
| Workflow step fails | Workflow retries the step. Steps are idempotent (keyed by step id and our own ids). |
| Runner stops sending heartbeats | The workflow's runner health check checks the last heartbeat and sandbox status, marks the turn `lost`, and ends the activation. Manual retry follows the [lost-turn rules](./06-orchestration.md#lost-turns) (Decided, D22; Proposed, P7). |
| Sandbox dies (timeout, crash) | Lifecycle webhook `sandbox.session.stopped` wakes the workflow at once. Same recovery as above. |
| Bundle upload fails | The runner retries the upload under the [save-state and next-turn rules](./07-data-model.md#turns-and-the-timeline) (Decided, D25; Proposed, P11). |
| Native resume is incompatible after restore | Incompatible resume uses a visible context handoff under the [resume failure rules](./05-harness-adapters.md#the-runner) (Decided, D24). |
| Redis (Upstash) is down, or a change signal is missed | Nothing is lost: the data is in Postgres. Streams and the harness input long-poll fall back to a 2 s Postgres check, so updates arrive up to 2 s late. Writes never wait on Redis. |
| Two activations for one session | Prevented by the lease columns on the session row, with a fencing generation. A runner with an old generation is rejected by the API. Expiry and leftover sandboxes follow the [lease lifecycle](./06-orchestration.md#steps-and-waits) (Decided, D23, D5). |
