# 02 · Glossary

Every Hatchery term is defined here, once. Other docs use the term and link
here. **Every term says plainly what the thing is (D35).** When a name stops
fitting, rename it and add the old name to [former names](#former-names).

## People and access

| Term | Meaning |
| --- | --- |
| **Organization** | The group that owns projects and sessions. Run by Better Auth's organization plugin (Proposed), with organization roles `owner`, `admin` and `member`. Phase 1 has one organization. (D26) |
| **Member** | A person in the organization. Being a member gives no access to a session by itself. (D27) |
| **Sign-in session** | A member's signed-in state in Hatchery, managed by Better Auth (`auth_sessions`). |
| **Session role** | A member's access to one session: `owner`, `editor` or `viewer` (a `session_members` row). Reading needs any role. Sending, answering, interrupting and retrying need `editor` or `owner`. Default sharing (for example, every member as a viewer) is written as session roles too. (D27) |
| **Session owner / organization owner / credential owner** | Always say which owner. The credential owner is the member who added that [provider credential](#provider-credentials). (D27) |

## Sessions and turns

| Term | Meaning |
| --- | --- |
| **Project** | A repo we work on, plus its settings: git URL, default branch, setup script, default harness and model. |
| **Session** | One durable conversation with one harness about one project. Lives for days or weeks. Has its own branch. Survives any number of sandboxes. Not the same as its harness session: a context handoff moves a session to a new harness session. Not a sign-in session either. (T3 Code calls this a *thread*.) |
| **Session status** | What the sidebar shows: `new` (created, no activation yet), `starting`, `ready` (sandbox up, no turn), `running`, `waiting_for_input`, `stopped` (no sandbox; work saved; the next message starts a new activation; T3 Code uses the same word), `failed` (needs attention), `archived`. A session never returns to `new`. `waiting_for_input` and `failed` say more than T3 Code's `waiting` and `error`, so we keep them. (D30, D43, D47) |
| **Turn** | One user message and the agent's whole reply to it, including tool calls and any steers accepted while it runs. A retry is a new turn. (T3 Code: *run*.) |
| **Turn attempt** | One run of a turn in the harness. A turn gets another attempt only from a **steer restart**: a harness that cannot steer natively is interrupted and re-prompted inside the same turn. (D22) |
| **Steer** | A message added to the running turn. With no running turn, it becomes a normal message. |
| **Interrupt** | Stop a turn. A `queued` turn is cancelled in the database. A turn the runner has received is dropped if its prompt was not sent yet (`cancelled`), else the harness is interrupted (`interrupted`). (D33) |
| **Retry** | Create a new turn that repeats a lost or failed turn's message and asks the agent to check what was already done. The old turn stays as it was. (D22) |
| **Ended** | A turn's first milestone: the agent stopped. Its outcome is `completed` (success only), `interrupted`, `failed`, `cancelled` or `lost`. (D25) |
| **Saved** | A turn's second milestone: its session bundle is stored and the session points at it. A turn that never reached the harness skips saving. (D25) |
| **Item** | One entry in the timeline: a user message, assistant text, reasoning, a tool call, a command, a file change, an approval, a question, a plan, a subagent. |
| **Request** | Something the agent is waiting on from a session editor or session owner: an approval or a question. Its status is `pending` until it closes as `resolved` (a member answered and the harness took the answer), `expired` (the harness can no longer take an answer, because its process ended unexpectedly), or `cancelled` (the turn was interrupted or replaced by a steer restart, or the session was stopped or archived on purpose). The same statuses as T3 Code's runtime requests. (D45) |
| **Session bundle** | What we save at each turn end: harness session files, a git bundle of workspace changes, and a manifest. Lives in Blob. |
| **Checkpoint** | A hidden git ref (`refs/hatchery/checkpoints/<turnId>`) that records the workspace at a turn end. Used for diffs, rollback and bundles. |
| **Base commit** | The commit a session's branch started from: the tip of the project's default branch when the session was created. It never changes. The session diff is measured against it, a session bundle holds everything not reachable from it, and restore clones at it. Every bundle manifest's `baseCommit` equals `sessions.base_commit`. (D46) |
| **Workspace** | The repo checkout inside the sandbox, at `/vercel/sandbox/workspace`. Only this. (D26) |

## Sandboxes and compute

| Term | Meaning |
| --- | --- |
| **Sandbox** | A Vercel Sandbox (a Firecracker microVM). Used for session sandboxes, login sandboxes and temporary harness-snapshot builds. |
| **Session sandbox** | A sandbox that belongs to one activation of one session. (D5, D23) |
| **Login sandbox** | A short-lived sandbox with no session, created from the harness snapshot, where the runner runs a third-party harness's own login so a member can sign in to their provider account. We copy the login file out (Pi, Antigravity). (Proposed) |
| **Base image** | Vercel's own sandbox image. Layer 0. |
| **Harness snapshot** | Our Vercel snapshot with the third-party harnesses and the runner installed. Every session sandbox starts from it. One per region. |
| **Project snapshot** | (Phase 2) A harness snapshot plus one project's repo and installed dependencies. |
| **Activation** | One workflow run's hold on a session's lease: from winning the lease to releasing it (or the lease expiring). It has at most one sandbox, and none if it stops early. A run that loses the lease is not an activation. (D23) |
| **Lease** | The columns on `sessions` that say which activation owns the session right now, with an expiry. |
| **Generation** | A number that goes up each time an activation wins the lease. The API rejects calls from an older generation (fencing). |
| **Idle timeout** | How long a `ready` sandbox with no turn waits for the next message before it stops. Setting `idleTtl`, 10 min by default. (P4) |
| **Direct start** | When the session's sandbox is `ready`, the API starts the turn itself in the message transaction, and the workflow adopts it afterwards. (P25; exact guard in [06](./06-orchestration.md#waking-a-session)) |
| **Recovery job** | The cron-started workflow (`sessionRecovery`, every minute) that re-wakes sessions with queued turns, closes activations whose lease expired, and recovers stuck `starting` turns. |
| **Runner health check** | The periodic check while the workflow waits for a turn to end: last heartbeat plus sandbox status (`checkRunnerHealth`). |
| **Control plane** | The API (Vercel Functions) and our workflows (Vercel Workflow). Postgres, Blob, Redis and KMS are stores beside it, not part of it. (D34) |

## Harness and runner

| Term | Meaning |
| --- | --- |
| **Agent** | The AI doing the work in a session: a model driven by a harness. "Coding agent" in product copy means the same. |
| **Harness** | The program that runs the agent loop: model calls, tool calls, context. A session runs one harness. (D36) |
| **Third-party harness** | A harness someone else builds, which we install and drive headless through its SDK or protocol, never its terminal UI: Claude Code (Agent SDK), Codex (`codex app-server`), Pi (RPC mode), Antigravity (`agy acp`). The only kind today. (D36) |
| **Hatchery harness** | (Later) A harness we write ourselves. Function-hosted only: its loop runs in Workflow steps on Vercel Functions, never in a sandbox. (D39) |
| **Default harness** | Pi, for sandbox-hosted sessions. (Decided, D40) A repo's `hatchery.json` may set another. (Proposed) |
| **Harness host** | Where a harness runs: `sandbox` (our runner drives it inside the session sandbox) or `function` (it runs in Workflow steps on Vercel Functions). Every third-party harness is sandbox-hosted; the Hatchery harness will be function-hosted (D39). Write "sandbox-hosted" or "function-hosted". (D37) |
| **Headless** | Driven by a program, with no terminal UI. Hatchery drives every third-party harness through a long-lived, two-way interface for one harness session: prompts, steers, interrupts and approvals. One-shot runs (`claude --print`, `codex exec --json`, `pi --mode json "<prompt>"`) are also headless but end after one prompt. "Interactive" vs "unattended" means whether people answer approvals and questions. |
| **Native** | The harness's own: its resume, its permission modes, its events, its request ids. Never used to mean where a harness runs. The harness's own conversation record is a harness session, not a "native session". (D37, D41) |
| **Harness process** | The running third-party harness inside the session sandbox. The runner opens it once per activation, during restore, and keeps it open until the activation stops. (D24) |
| **Harness adapter** | Code that drives one harness and turns its native events into Hatchery events. For a sandbox-hosted harness it lives in the runner. (D36) |
| **Harness home** | `/vercel/sandbox/home/<harness>`, where a third-party harness keeps its configuration, auth files and harness session files. (P2) |
| **Harness session / harness session id** | The harness's own conversation record and its id. Every harness has harness sessions, the Hatchery harness included. When the kind matters, say which: by host (a sandbox-hosted harness session) or by harness (a Hatchery harness session, a Pi harness session). Each harness has its own kind. Claude Code: a session with a UUID. Codex: a thread with a thread id. Pi: a session file whose path is its id. Antigravity: a conversation with an ACP session id. (Decided, D41) |
| **Harness session files** | The files where a harness keeps its harness session, in its own format: Claude Code `.jsonl` transcripts, Codex rollout files and state database, a Pi session file, an Antigravity conversation database. For a sandbox-hosted harness they live in the harness home. A session bundle captures them by allow-list, never auth files. (Decided, D41; P1) |
| **Runner** | Our small program inside a session sandbox or a login sandbox. In a session sandbox it drives the harness; in a login sandbox it runs the harness's own login command and returns the login file. The control plane reaches a sandbox-hosted harness only through it. It calls out over HTTPS; nothing calls in. |
| **Runner token** | The token that lets a runner call our API, scoped to one session and one generation. The sandbox firewall adds it to requests, so it is not stored in the sandbox. |
| **Capabilities** | What a harness can do: resume, fork, rollback, steer, plan mode, approvals, subagents. The UI and workflow read these, never the harness name. |
| **Permission mode** | A rule for which tool calls run without asking. Offered only if a per-call gate enforces it before the tool runs: the harness's own policy (`native`), or a fixed Hatchery policy installed at the harness's own gate (`harness-policy`). The UI labels them "<harness>'s own mode" and "Hatchery's harness policy". (D32, D44, D48) |
| **Context handoff** | Start a new harness session and give it the old transcript as context. The fallback when native resume is impossible. |
| **Subagent** | A child agent the harness starts inside one session. Shown as an item. |
| **Delegated sub-session** | (Phase 3) A separate Hatchery session that another session starts. |

## Events and live updates

| Term | Meaning |
| --- | --- |
| **Event** | One append-only record in a session's log (`events`), such as `turn.started` or `item.upserted`. |
| **`seq`** | A session event's number. Only the API assigns it (P24). Other counters are named `ordinal` (turns, attempts, bundles) or `runnerSeq`. |
| **`runnerSeq`** | The runner's own number for each event it sends, per activation, so the API can drop repeats (P24). |
| **Session state** | The API's read of a session at a given `lastSeq`: session, members, turns, latest items, pending requests (`GET /api/sessions/:id`). |
| **Stream cursor** | The last `seq` a client has applied. It starts at the session state's `lastSeq`. |
| **Live stream** | The SSE stream of a session's events after the client's stream cursor. |
| **Change signal** | A Redis message that says only "session X changed": new events (`ses:<id>:events`) or harness input rows (`ses:<id>:harness-input`). It carries no data: readers then read Postgres. A missed signal is caught by a 2 s check. (D20, [15](./15-realtime-transport.md#redis-change-signals)) |
| **Harness input** | What members send to the harness: messages, steers, interrupts, and answers to approvals and questions. Stored in Postgres (`harness_inputs`) until the harness host takes it. It flows into the harness; what the harness does flows out as events. Every harness host takes the same harness input (D38). For a sandbox-hosted harness the runner long-polls for it, and a change signal wakes the long-poll at once. (Decided, D42) |
| **Long-poll** | An HTTP request that the server holds open until it has something to return or a time limit passes (about 25 s); the caller then asks again at once. The runner gets harness input this way, because a sandbox accepts no inbound connections. |
| **Command-output tail** | The latest output of a running command, replaced on each upload (`command_output_tails`). Full output goes to Blob. |
| **Projection** | State derived from events: Postgres tables on the server, client state in `packages/client-core`. |
| **Command** | A client's request to change something (send a message, steer, interrupt, answer, retry, archive): a `POST` to our API that carries a `clientId`. Not a shell command the agent runs, which appears in the timeline as a command item. ([08](./08-api-and-streaming.md#commands)) |
| **Command receipt** | The stored first result of a command, keyed by user and `clientId`, so a repeated command gets the same answer. (P28) |

## Provider credentials

| Term | Meaning |
| --- | --- |
| **Provider credential** | What a member saves so a harness can use a model provider: an **API key** or an **account login**. A member can have several. (D28) |
| **API key** | A provider key the member pastes in. |
| **Account login** | A sign-in to the member's own provider account (a ChatGPT or Google account), where the provider allows it (D15). |
| **Injected key** | An API key the sandbox firewall adds as a header to outgoing requests, so the key never enters the sandbox. Vercel calls the feature "credentials brokering". (P12) |
| **Token broker** | Our API endpoint that hands the sandbox short-lived access tokens for a Codex account login. The refresh token stays with us. |
| **Copied login file** | An account login's auth file, copied into the sandbox because the CLI must refresh it itself (Pi, Antigravity). One activation at a time per login. |
| **Login lease** | Only one activation at a time may use a copied login file (`provider_credentials.active_activation_id`), because refresh tokens rotate. (Proposed) |

## Copying from upstream

| Term | Meaning |
| --- | --- |
| **Upstream** | A project we copy code from with the sync script. Today T3 Code; Sandcastle is a candidate (O8, Open). See [vendoring](./11-upstream-vendoring.md). |
| **Vendoring** | Copying upstream files into our repo with the sync script. The upstream commit is recorded in `vendor/<upstream>/lock.json`. |
| **File set** | A named set of upstream files that we copy and sync together, for example `ui-primitives` (T3 Code's button, dialog and menu components). Each file set records the upstream commit it came from. (D50) |
| **Sync script** | `scripts/upstream/sync.ts`, the only way to copy or update upstream code. |

## Planning

| Term | Meaning |
| --- | --- |
| **Risk test** | A throwaway test that answers one risky question before we build, for example "can Claude Code resume in a brand-new sandbox from captured files?" (R1). Numbered R1, R2, …; code in `risk-tests/`, write-up in `docs/risk-tests/`. (D49) |

## Former names

Renamed on 2026-12-05 so each name says what the thing is (D35).

| Former name | Now |
| --- | --- |
| doorbell, bell | change signal |
| golden snapshot, golden image | harness snapshot |
| warm window | idle timeout |
| warm sandbox | `ready` sandbox |
| fast path | direct start |
| sweeper | recovery job |
| watchdog | runner health check |
| portable handoff | context handoff |
| settlement, settled | saving, saved |
| completion (the milestone) | ended |
| provider account (our stored record) | provider credential |
| brokered key | injected key |
| materialized login | copied login file |
| session snapshot | session state |
| live tail (the SSE stream) | live stream |
| workspace (the team) | organization |
| session status `idle` | `new` |
| `needs_login` | `invalid` |
| harness profile | dropped; see provider credential |
| provider (T3 Code's sense: the harness) | harness |
| harness CLI, agent CLI | third-party harness |
| user session | sign-in session |
| inbox | harness input (D42) |
| session status `sleeping` | `stopped` (D43) |
| spike, S1–S10 | risk test, R1–R10 (D49) |
| slice, `slices`, `--slice` | file set, `fileSets`, `--file-set` (D50) |
| `client-boundary` (permission gate) | `harness-policy` (D44) |
| request status `open`, `answered` | `pending`, `resolved` (D45) |
| native session, native session id, native session files, harness files | harness session, harness session id, harness session files (D41) |

## Mapping to T3 Code

| T3 Code | Hatchery | Note |
| --- | --- | --- |
| Environment (one server + machine) | — | We have no long-lived server. The control plane is shared; each session has its own sandbox. |
| Project | Project | Same idea, but a git URL, not a local folder. |
| Thread | Session | |
| Run | Turn | |
| Run attempt | Turn attempt | We keep `initial` and `steer_restart`. T3 Code's `retry` is a new turn here. Its `provider_recovery` is a re-queued turn that keeps its attempt. |
| Provider | Harness | In Hatchery, "provider" means the model provider (Anthropic, OpenAI, Google). (D36) |
| Driver / adapter | Harness adapter | |
| Provider instance | Provider credential | Plus the session's harness settings. |
| Provider session | Harness process | Lives only during an activation. |
| Checkpoint (hidden git ref) | Checkpoint (hidden git ref) | Same technique. |
| Command / command receipt | Command / command receipt | T3 Code: `commandId`. Hatchery: `clientId` ([08](./08-api-and-streaming.md#commands)). |
| Outbox effect + effect worker | Workflow step | Workflow gives retries and durability. |
| Projection | Projection (Postgres tables `sessions`, `turns`, `items`, …) | |
| Context handoff | Context handoff | Fallback only. |
| `t3.json` | `hatchery.json` (Proposed) | Project setup scripts and settings in the repo. |
| T3 Connect, relay, tunnels | — | Not needed. Everything is already in the cloud. |

## Mapping to Vercel

| Vercel term | How we use it |
| --- | --- |
| **Function** | Vercel's bounded server compute. It runs our API routes and Workflow steps (300 s default, at most 800 s on Pro, 1800 s in beta), and may serve the web shell if static hosting fails (P27). |
| **Workflow run** | A `sessionActivation` run that wins the lease is one activation; one that loses writes nothing. Other runs are builds and the cron jobs. |
| **Workflow step** (`"use step"`) | One bounded action that runs in a Function invocation and is retried on failure: create a sandbox, restore files, check save status or stop a sandbox. Hooks and sleeps are waits: they suspend the workflow run; they are not steps. |
| **Hook** (`createHook` / `resumeHook`) | How the API wakes a waiting activation: new message, turn ended, turn saved, sandbox stopped. |
| **Sandbox** | Session and login sandboxes start from the harness snapshot; temporary harness-snapshot builds start from the base image. All use `persistent: false`. A Vercel "sandbox session" is one sandbox's lifetime, not a Hatchery session. |
| **Snapshot** | The harness snapshot (and later project snapshots). Never used to save a session (session bundles do that). |
| **Drive** | Not used in phase 1. A candidate cache for workspaces later. |
| **Network policy / credentials brokering** | How the firewall injects keys and tokens into outgoing requests without them entering the sandbox. |
| **Lifecycle webhook** | Tells us when a sandbox is about to expire or has stopped. |
