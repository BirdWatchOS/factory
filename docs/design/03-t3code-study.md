# 03 · T3 Code study

What T3 Code is, how it works, and what Factory takes from it.

Studied at commit `cba2f06` (2026-12-04) of
`github.com/pingdotgg/t3code`, checked out at `_references/t3code`. All paths
below are relative to that folder. Facts here were read from the source; the
places where we only recommend something say so.

## 1. What T3 Code is

A GUI for coding agents. A Node server (`apps/server`) wraps the third-party
harnesses (Codex, Claude Code, Cursor, Pi, OpenCode, Antigravity, and more) and serves
three clients: web (`apps/web`), desktop (`apps/desktop`, Electron around the
web app) and mobile (`apps/mobile`, React Native). It is "bring your own
subscription": the harnesses run on your machine with your logins.

Size, for scale: about 30 packages; the three production adapter files in
`apps/server/src/orchestration-v2/Adapters/` (`ClaudeAdapterV2.ts`,
`CodexAdapterV2.ts`, `AntigravityAdapterV2.ts`) total about **27,000 lines**,
about 118,000 with their tests (counted 2026-12-06);
`apps/web/src/components/chat/` holds about 440 files. It is a mature product,
not a template.

Everything is written in **Effect** (Effect 4: services, layers, Schema, RPC).
Copying T3 Code code usually means copying Effect code with it.

## 2. Architecture in one page

```mermaid
flowchart LR
  subgraph Clients
    WEB[apps/web<br/>React + Vite]
    DESK[apps/desktop<br/>Electron]
    MOB[apps/mobile<br/>React Native]
  end
  CR[packages/client-runtime<br/>connection + state, shared]
  subgraph Server["apps/server — one per machine"]
    RPC[WebSocket RPC<br/>Effect RPC]
    ORC[Orchestrator<br/>decide events, no I/O]
    SINK[EventSink<br/>one SQLite transaction]
    EW[EffectWorker<br/>runs outbox effects]
    AD[Provider adapters]
    CK[Checkpoints<br/>hidden git refs]
  end
  DB[(SQLite)]
  CLI["Third-party harnesses<br/>claude, codex, pi, agy"]
  WEB & DESK & MOB --> CR --> RPC --> ORC --> SINK --> DB
  SINK --> EW --> AD --> CLI
  EW --> CK
```

Key rules from `docs/internals/01_architecture.md`:

- **Execution stays in the environment that owns the workspace.** Clients only
  send commands and read state.
- **Durable intent, then side effects.** The `Orchestrator`
  (`apps/server/src/orchestration-v2/Orchestrator.ts`) decides events from the
  current state without doing I/O. `EventSink` commits the events, projections,
  command receipt and **outbox effects** in one SQLite transaction. The
  `EffectWorker` runs the effects after commit (start a provider turn, capture a
  checkpoint) and feeds results back. An acknowledged command means "intent
  stored", not "work done".
- **Turn end and settlement are separate.** A run is `completed` when the
  provider turn ends. The checkpoint is captured after, as an outbox effect.
  While capture is pending, command decisions see the run as `waiting`
  (`Orchestrator.holdRunAwaitingCapture`), so the next turn, a steer, or a
  rollback lines up behind it.
- **Capabilities, not names.** Orchestration and clients read declared
  capabilities, never provider names (`docs/internals/03_providers.md`).

## 3. The domain model

From `packages/contracts/src/orchestrationV2.ts`:

| Record                           | Purpose                                                                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Project                          | A workspace root on the environment.                                                                                           |
| App thread                       | The durable conversation. Has provider/model selection, runtime and interaction modes, branch / worktree, lineage.             |
| Run                              | One user → agent cycle. Ordinal, user message, status, queue position, checkpoint link.                                        |
| Run attempt                      | One execution try. Reasons: `initial`, `steering_restart`, `retry`, `provider_recovery`.                                       |
| Provider session / thread / turn | The runtime and the harness's own conversation references (`nativeThreadRef`). App ids and harness session ids are kept apart. |
| Message / turn item              | The timeline.                                                                                                                  |
| Checkpoint                       | A hidden git ref, with status `ready`, `missing`, `error` or `stale`.                                                          |

Run status: `preparing, queued, starting, running, waiting, completed,
interrupted, failed, cancelled, rolled_back`.

**Turn item kinds** (`OrchestrationV2TurnItem`): `user_message`,
`assistant_message`, `reasoning`, `dynamic_tool`, `command_execution`,
`file_change`, `file_search`, `web_search`, `approval_request`,
`user_input_request`, `proposed_plan`, `todo_list`, `subagent`, `compaction`,
notices and errors, plus app-owned checkpoint / handoff / fork items.

## 4. The provider adapter boundary

`packages/provider-core/src/server/ProviderAdapter.ts` defines
`ProviderAdapterV2`: `getCapabilities()`, `planSelectionTransition()`, and
`openSession()`, which returns a runtime with an event stream and operations:

- Conversation: `ensureThread`, `resumeThread`, `readThreadSnapshot`,
  `rollbackThread`, `forkThread`, optional `injectHistory`, `unloadThread`.
- Execution: `startTurn`, `steerTurn`, `interruptTurn`, optional `resumeTurn`,
  `compactThread`.
- Interaction: `respondToRuntimeRequest`.

Adapter events: `provider_session.updated`, `provider_thread.updated`,
`provider_turn.updated`, `message.updated`, `turn_item.updated`,
`runtime_request.updated`, `plan.updated`, `subagent.updated`,
`background_work.updated`, `command_output.delta`, `turn.terminal`, and a few
more. Two design points:

1. **Whole-entity updates, not token deltas.** Streaming text arrives as
   `message.updated` / `turn_item.updated` with the text so far and a
   `streaming` flag. Clients upsert by id. Replays are idempotent.
2. **Command output takes a separate path.** `command_output.delta` is not
   persisted as events. Only the final output lands on the item. Raw output is
   served on demand (`CommandOutputHub`), so a noisy build cannot flood the
   event log.

**Capabilities** (`OrchestrationV2ProviderCapabilities`) are grouped:
sessions, threads, turns, streaming, tools, approvals, planning, subagents,
context, checkpointing, identity, runtime policy. Useful flags:
`supportsNativeResume`, `supportsActiveSteering`, `canRollbackThread`,
`canForkFromTurn`, `pendingRequestsSurviveRestart`,
`approvalCallbacksAreLiveOnly`, and `runtimePolicy.enforcement`
(`native` vs `client-boundary`).

## 5. Checkpoints

`apps/server/src/orchestration-v2/CheckpointService.ts` writes refs under
`refs/t3/orchestration-v2/checkpoints/<scope>/ordinal/<n>`. The git driver
(`apps/server/src/vcs/GitVcsDriver.ts`) captures with a private
`GIT_INDEX_FILE`, `write-tree`, `commit-tree` and `update-ref`, so the user's
branch and index are never touched. Diffs come from checkpoint ranges
(`CheckpointDiffQuery`). Rollback first asks the provider to roll back its
conversation, and **refuses before touching files** if the provider cannot.

## 6. Moving a session between machines

T3 Code already moves threads between machines (`apps/server/src/peer/handoff/`):

- `HandoffGit.pack` records HEAD and branch, stages everything into a private
  index, makes a synthetic commit, and bundles it with history not on `origin`.
  Bundles over **50 MiB** are refused. Submodules and LFS pointers are refused.
  Ignored files stay behind.
- The conversation travels as plain messages (`role`, `text`, `createdAt`; at
  most 2,000 messages and 4 MiB). **Harness session files do not travel.** The
  destination starts a new harness session with portable history.

T3 Code's portable history (`ContextHandoffService.ts`) has a budget of
16,000 tokens by default.

## 7. Recovery

`ProviderRuntimeRecoveryService` reconciles state after the server restarts.
The outbox sorts effects into two kinds (`EffectOutbox.ts`):

| Retired after process loss                                           | Safe to replay                                                                              |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| provider turn start / interrupt / steer / restart, runtime responses | checkpoint capture, thread rollback, cleanup, title generation, `provider-runtime.continue` |

A crashed turn can be continued with a **new** run that carries
`restartContinuationOfRunId`; its prompt tells the agent to check whether its
earlier actions already happened before repeating them.

The full durability path (commit, outbox, recovery, supervision), what it does not promise,
and what it needs from a host were written up in the agent machines plan's
[durability doc](https://github.com/BirdWatchOS/factory/blob/017b9b5/docs/plans/agent-machines/01-durability.md).
That plan was removed on 2026-12-12; the link points at it in git history.

## 8. Streaming and the client

- Transport: Effect RPC over one WebSocket per environment
  (`packages/contracts/src/rpc.ts`, `packages/client-runtime/src/rpc/`).
- Thread stream items: `snapshot`, sequenced `event`, `synchronized`. Reconnect
  sends `afterSequence`. Replay is capped at **128 events / 1 MiB**
  (`ThreadStream.ts`); beyond that the client gets a fresh snapshot.
- Live delivery is coalesced (`ThreadLiveEventCoalescer`, 50 ms windows) and
  bounded (`LiveStreamBudget`: 1,000 items or 8 MiB).
- `packages/client-runtime` gives web, desktop and mobile one connection
  owner, one retry loop and one cache per environment
  (`docs/internals/09_connection-runtime.md`).

## 9. Web UI

Stack (`apps/web/package.json`): React 19, Vite (vite-plus), TanStack Router,
Effect atoms + Zustand, Tailwind 4, Base UI primitives under
`components/ui` (65 files), Tiptap composer, `@pierre/words` (patched,
WASM markdown), `@pierre/diffs` for diffs, `@legendapp/list` for the
virtualized timeline, React Compiler on. Details in [web app](./09-webapp.md).

For Factory, **Decided (D58):** Streamdown renders markdown and shadcn/ui
agent components are owned copies. **Proposed (P31):** the diff viewer waits
for our Pierre worker provider and a pnpm patch carrying T3 Code's runtime
fixes. `@pierre/diffs` is not installed today (removed on 2026-12-12, unused);
the fixes are absent from 1.7.2 (source comparison read 2026-12-06, recorded in
[`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md)).

**Proposed:** Legend List stays the default timeline scroller, and a
measurement against shadcn's Message Scroller with about 2,000 tool rows, a
streaming tail and paged history picks one. T3 Code carries a first-frame
measurement patch that Legend List 3.9.2 lacks (compared 2026-12-06). Message
Scroller handles anchoring, follow, prepend and jump-to-message, but renders
every row. Exactly one of them owns scrolling; never stack them
([09](./09-webapp.md#timeline-items)).

## 10. Other features

| Feature             | Where                                                            | What it is                                                                                                                                    |
| ------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `t3.json`           | `docs/user/t3-json.md`                                           | Repo-level project config: setup scripts (`runOnWorktreeCreate`, `runOnSettle`), worktree options, previews.                                  |
| Injected MCP server | `apps/server/src/mcp/`                                           | Each thread gets a scoped MCP endpoint with tools like `delegate_task`, `pull_request_create`, `ci_logs`, `request_secret`, `t3_thread_read`. |
| Secrets             | `apps/server/src/secrets/`                                       | 1Password references resolved on the server; `request_secret` answers never enter model context or events.                                    |
| Workflows (Labs)    | `apps/server/src/workflows/`                                     | User-written durable TypeScript programs (Effect workflow engine) with agent steps, sleeps, questions, triggers.                              |
| Subagents           | `docs/user/subagents.md`                                         | Native subagents shown in the parent; T3-delegated child threads via `delegate_task`.                                                         |
| Remote access       | `docs/internals/05_remote.md`, `06_t3-connect.md`, `infra/relay` | LAN, Tailscale, SSH, and T3 Connect tunnels to reach a local server.                                                                          |
| Source control      | `packages/source-control-*`                                      | GitHub, GitLab, Bitbucket and more: PRs, reviews, CI logs.                                                                                    |

## 11. Take, adapt, leave

**Decided (D1, D7):** rebuild Factory and copy any upstream code through the
sync script. **Decided (D51, D60):** vendoring and UI code preparation are
exceptions to the docs-only phase (D8). The other recommendations below are
**Proposed**.

| T3 Code part                                                                | Decision                                              | Why                                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| UI primitives (`components/ui`), markdown, diff viewer, timeline techniques | **Vendor** primitives and helpers (Decided, D51, D60) | The most valuable visible part. See [09](./09-webapp.md). Primitives and helpers vendored into `packages/ui`; markdown uses Streamdown (Decided, D58); the diff viewer waits (Proposed, P31); timeline techniques are adapted (Proposed). |
| `ChatView`, `Sidebar`, `DiffPanel` controllers                              | **Rebuild**                                           | Deeply tied to T3 Code state.                                                                                                                                                                                                             |
| Desktop helpers, terminal, browser, voice, devices                          | **Leave** for now                                     | Out of scope.                                                                                                                                                                                                                             |
| T3 name, logos, icons, look                                                 | **Never**                                             | Trademark policy.                                                                                                                                                                                                                         |
