# 02 · Glossary

## Hatchery words

| Term | Meaning |
| --- | --- |
| **Project** | A repo we work on, plus its settings: git URL, default branch, setup script, default harness and model. |
| **Session** | One durable conversation with one harness about one project. Lives for days or weeks. Has its own branch. Survives any number of sandboxes. (T3 Code calls this a *thread*.) |
| **Turn** | One user message and the agent's whole reply to it, including tool calls. (T3 Code: *run*.) |
| **Turn attempt** | One try at running a turn. A turn can have more than one attempt after a crash or a steer. |
| **Item** | One entry in the timeline: a user message, assistant text, reasoning, a tool call, a command, a file change, an approval, a question, a plan, a subagent. |
| **Request** | Something the agent is waiting on from the user: an approval or a question. |
| **Activation** | One period when a session has a running sandbox. From wake-up to idle stop. Driven by one workflow run. |
| **Sandbox** | A Vercel Sandbox (a Firecracker microVM). One per activation of one session. |
| **Golden snapshot** | A Vercel snapshot with the harness CLIs and the runner installed. New sandboxes start from it. Built per region. |
| **Project snapshot** | (Phase 2) A golden snapshot plus a project's repo and installed deps. |
| **Session bundle** | What we save at each turn end: harness session files, a git bundle of workspace changes, and a manifest. Lives in Blob. |
| **Checkpoint** | A hidden git ref (`refs/hatchery/checkpoints/<turnId>`) that records the workspace at a turn end. Used for diffs, rollback and bundles. |
| **Settlement** | The work after a turn ends: capture the bundle, compute the diff, update the session. A turn is *completed* when the agent stops; it is *settled* when that work is done. |
| **Harness** | An agent CLI we run: Claude Code, Codex, Pi, Antigravity. |
| **Adapter** | Code in the runner that drives one harness and turns its native events into Hatchery events. |
| **Native session id** | The harness's own id for a conversation. Claude Code: a UUID. Codex: a thread id. Pi: the session file path. Antigravity: an ACP session id. |
| **Capabilities** | What a harness can do: resume, fork, rollback, steer, plan mode, approvals, subagents. The UI and workflow read these, never the harness name. |
| **Runner** | Our small program inside the sandbox. It is the only thing the control plane talks to. |
| **Inbox** | Messages waiting for the runner: user messages, steers, interrupts, approval answers. Stored in Postgres. The runner long-polls for them, and a doorbell wakes the long-poll at once. |
| **Doorbell** | A tiny Redis message that only says "something changed for session X" (new events, or inbox changed). It carries no data: whoever hears it reads Postgres. If a bell is missed, a slow check every 2 s catches up. See [doorbells](./15-realtime-transport.md#redis-doorbells). |
| **Lease / generation** | The lock that says which activation owns a session right now. Each activation gets a higher generation number. Old ones are rejected. |
| **Portable handoff** | Starting a new native session and giving it the old transcript as context. A fallback when native resume is not possible. |
| **Upstream** | T3 Code, the project we copy some code from. See [vendoring](./11-upstream-vendoring.md). |

## Mapping to T3 Code

| T3 Code | Hatchery | Note |
| --- | --- | --- |
| Environment (one server + machine) | — | We have no long-lived server. The control plane is shared; each session has its own sandbox. |
| Project | Project | Same idea, but a git URL, not a local folder. |
| Thread | Session | |
| Run | Turn | |
| Run attempt | Turn attempt | |
| Provider | Harness | |
| Driver / adapter | Adapter | |
| Provider instance | Harness profile | One configured account + settings. Phase 2. |
| Provider session | Harness process in the runner | Lives only during an activation. |
| Checkpoint (hidden git ref) | Checkpoint (hidden git ref) | Same technique. |
| Command / command receipt | API command / idempotency key | `clientMessageId`, `commandId`. |
| Outbox effect + effect worker | Workflow step | Workflow gives retries and durability. |
| Projection | Postgres tables (`sessions`, `turns`, `items`, …) | |
| Context handoff | Portable handoff | Fallback only. |
| `t3.json` | `hatchery.json` (Proposed) | Project setup scripts and settings in the repo. |
| T3 Connect, relay, tunnels | — | Not needed. Everything is already in the cloud. |

## Mapping to Vercel

| Vercel term | How we use it |
| --- | --- |
| **Function** | Every HTTP route in `apps/server`. Short-lived. Max 800 s on Pro (1800 s beta). |
| **Workflow run** | One activation of one session. |
| **Step** (`"use step"`) | One bounded action: create a sandbox, restore, settle, stop. Retried on failure. |
| **Hook** (`createHook` / `resumeHook`) | How the API wakes a waiting activation: new message, turn ended, sandbox stopped. |
| **Sandbox** | One per activation. Created from the golden snapshot with `persistent: false`. |
| **Snapshot** | The golden snapshot (and later project snapshots). Never used for session state. |
| **Drive** | Not used in phase 1. A candidate cache for workspaces later. |
| **Network policy / credentials brokering** | How secrets reach outgoing requests without entering the sandbox. |
| **Lifecycle webhook** | Tells us when a sandbox session is expiring or has stopped. |
