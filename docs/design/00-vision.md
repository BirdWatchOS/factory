# 00 · Vision and principles

## What Hatchery is

Hatchery runs coding agents for you in the cloud. You open a web page, pick a
project and a harness, and give it a task. The agent runs in its own sandbox,
next to a real checkout of your code, with the real third-party harness
(Claude Code, Codex, Pi, Antigravity). You watch it work, answer its questions, approve its
actions, and take the result (a diff, a branch, a pull request).

A session can sit `stopped` for days. When you come back, the agent remembers the
conversation and the files are as it left them.

**Decided (D12):** users use their own provider account logins or API keys.
We store them securely, and the harness in the session's sandbox runs on them.

![People reach the Hatchery control plane on Vercel, which runs one sandbox per session (Claude Code, Codex, Pi) and calls model APIs and GitHub](images/big-picture.png)
_Figure: one sandbox per session, started on demand and stopped when idle. The
session's record lives in Postgres, beside the
[control plane](./01-architecture.md#the-pieces) (Decided, D34),
so agents keep working when nobody is watching._

## Why not just use T3 Code?

T3 Code is excellent, but it is built around a **long-lived local server**:
a Node process on your machine (or a box you own) that owns the harness
processes, the git checkout, a SQLite database and a WebSocket. Remote access
is added on top with relays and tunnels.

We want the opposite shape:

| T3 Code                                      | Hatchery                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| One server per machine, always on            | No always-on server. Serverless functions + workflows                                                  |
| Many threads share one machine and checkout  | One sandbox per session, fully isolated                                                                |
| State in local SQLite                        | State in Postgres + blob storage                                                                       |
| Harness processes live as long as the server | Harness processes follow the [activation lifetime](./05-harness-adapters.md#the-runner) (Decided, D24) |
| Remote access needs relay / tunnel           | Cloud-first. Every client is remote                                                                    |
| Bring your own machine                       | Bring nothing. Sandboxes start from a snapshot                                                         |

So we keep the ideas that do not depend on the local-server shape, and we
rebuild the rest. See the [T3 Code study](./03-t3code-study.md).

## Goals

1. **One session = one sandbox.** A sandbox never serves two sessions.
   **(Decided, D5)** Whether a function-hosted session could run with no
   sandbox is Open (O15).
2. **Fast start.** A new session starts from a snapshot that already has the
   third-party harnesses installed. **(Decided)**
3. **Real third-party harnesses.** Today we run the real third-party harnesses,
   not a loop of our own. Their own tools, prompts, skills and session files
   stay intact.
   **(Decided, D4)** Pi is the default (D40). A Hatchery harness may come later,
   function-hosted only (D39).
4. **Durable sessions.** The harness writes its session files inside the
   sandbox. We capture them, store them, and restore them into a new sandbox
   so the harness can resume natively. **(Decided)**
5. **Serverless control plane.** The API and workflows form the
   [control plane](./01-architecture.md#the-pieces) (Decided, D3, D34).
6. **Web app first.** Mobile and desktop come later and reuse the same API
   and contracts (Decided, D2, D14); SPA hosting and the API boundary follow
   the [web app design](./09-webapp.md#how-we-use-start-proposed)
   (Proposed, P27; Decided, D21).
7. **The server runs on its own.** Once a message is sent, the work goes on
   whether or not anyone is watching. Closing the browser does not stop the
   agent. Reopening the session shows what happened and what is happening now,
   live. **(Decided)**
8. **Postgres is the system of record.** Projects, sessions, turns, the
   timeline, and which sandbox belongs to which session are all stored in
   Postgres. Nothing important lives only in a browser, a Function, or a
   sandbox. **(Decided)**
9. **Open from anywhere, together.** Members can share a session across
   devices under the [session access rules](./10-security.md#user-sign-in-and-access)
   (Decided, D11, D27).
10. **Live output.** People see text, tool calls and diffs as they happen,
    and can reconnect without losing anything. **(Proposed)**

## Non-goals (for now)

- Running agents on the user's own machine. (T3 Code already does that.)
- Building our own agent loop now (a function-hosted Hatchery harness may come
  later, D39), or a model router.
- Co-editing one message draft at the same time (Google Docs style). People
  share a session; each person writes their own messages.
- Supporting every harness T3 Code supports. We start with Pi, the default
  (D40), then Claude Code and Codex, then Antigravity. **(Proposed, P17)** See
  the [roadmap](./12-roadmap.md).
- A terminal emulator, a built-in browser, voice input, or device mirroring.
  T3 Code has all of these. We may add some later.

## Principles

These come partly from T3 Code's own `AGENTS.md`, which we agree with, and
partly from the serverless shape. Implementation recommendations are
**Proposed**, except the Decided rules marked below.

1. **The smallest model that makes correct behavior obvious.** Do not keep
   machinery because it exists in T3 Code. Do not add machinery because it
   looks impressive.
2. **Intent is durable; side effects follow.** Accepting a message means the
   intent is stored. Starting a sandbox, running the agent and capturing state
   happen after the intent is stored. Workflow steps manage the sandbox; the
   runner drives the harness and captures session bundles. (T3 Code: command
   → events → outbox → effect worker. Hatchery: API → Postgres row → Workflow step.)
   **Proposed (P28):** repeated commands return their first result through
   [command receipts](./08-api-and-streaming.md#commands).
3. **Turn end and saving are separate**, with a gate before the next turn,
   under the [turn state machines](./07-data-model.md#turns-and-the-timeline)
   (Decided, D25; Proposed, P11).
4. **Capabilities, not harness names.** Orchestration and UI read what a
   harness can do (resume, fork, steer, plan mode, approvals). They never
   branch on "if Claude".
5. **Honest permissions (Decided, D32).** Expose only modes enforced before
   each tool call, by the harness's own policy (`native`) or a fixed policy
   at its own per-call gate (`harness-policy`). The gate fails closed. Show
   which kind enforces the mode, and report the effective mode or reject the
   choice. Never auto-answer outside the selected mode's declared policy.
   Neither kind is an OS boundary; the sandbox is.
6. **Fixed paths inside the box.** Every sandbox uses the same workspace
   path and the same [harness home](./02-glossary.md#harness-and-runner) paths,
   so harness session files that contain absolute paths stay valid after restore.
   **(Proposed, P2.)**
7. **Secrets stay outside the box when possible.** The firewall injects
   credentials into outgoing requests. The agent never needs to see a raw key.
   **(Proposed, P12.)**
8. **Copy from upstream on purpose.** Code we take from T3 Code is copied by a
   script, pinned to a commit, and diffable later. **(Decided, D7.)** See
   [upstream vendoring](./11-upstream-vendoring.md).
9. **Own branding.** T3 Code's MIT license covers code only. We never use the
   T3 name, logos or icons.

## Who uses it

- **Phase 1:** our own organization, as an internal tool. **(Proposed)**
  Phase 1 has one organization, which we create. **(Decided, D26; the Better
  Auth organization plugin is Proposed.)**
- **Later:** possibly other organizations. That raises the bar on auth,
  billing, quotas and abuse controls. See [security](./10-security.md).
  **(Open, O10)**
