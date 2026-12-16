# 03 · T3 Code study

What T3 Code is, how it works, and what we take from it for Factory.

The study describes T3 Code at commit `cba2f06` (read 2026-12-04). T3 Code
paths are relative to `_references/t3code`. See [references](./references.md#t3-code).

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

T3 Code moves threads between machines (`apps/server/src/peer/handoff/`):

- `HandoffGit.pack` records HEAD and branch, stages everything into a private
  index, makes a synthetic commit, and bundles it with history not on `origin`.
  Bundles over **50 MiB** are refused. Submodules and LFS pointers are refused.
  Ignored files stay behind.
- The conversation travels as plain messages (`role`, `text`, `createdAt`; at
  most 2,000 messages and 4 MiB). **Harness session files do not travel.** The
  destination starts a new harness session with portable history.

T3 Code's portable history (`ContextHandoffService.ts`) has a budget of
16,000 tokens by default.

## 7. Keeping a coding agent running

T3 Code does not keep one agent process running forever. It keeps its **server** running. It saves every conversation in a database. It treats the agent process as something it can close and start again. When a new process is needed, it reopens the agent's own saved conversation by its ID. If the server died in the middle of a turn, the new server also sends the agent a fixed "continue where you left off" message.

The code says it directly: "No provider process survives the server" (apps/server/src/orchestration-v2/ProviderRuntimeRecoveryService.ts:908). So in T3 Code, "always running" means three things: the server comes back, the saved state is safe, and the agent is resumed by ID.

Paths are relative to `_references/t3code` at `cba2f06` (read 2026-12-13). **Fact** means the
code or T3 Code's docs say it. **Inference** is our reading.

### T3 Code's words

| T3 Code word         | What it means                                                                                                                              | Source                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| Provider             | The agent program T3 Code drives, such as Claude Code or Codex. We call this a harness.                                                    | docs/internals/00_glossary.md:35               |
| Provider instance    | One configured provider, with its own settings. Several can exist for the same kind of provider.                                           | 00_glossary.md:37                              |
| Adapter              | The code that speaks one provider's own protocol.                                                                                          | 00_glossary.md:38                              |
| Thread               | The saved conversation. It "survives provider process exits".                                                                              | 00_glossary.md:15                              |
| Turn (or run)        | One cycle: the user asks, the agent answers.                                                                                               | 00_glossary.md:16                              |
| Session              | The live agent process attached to a thread. It "can be stopped and resumed without deleting the thread".                                  | 00_glossary.md:39                              |
| Native thread ID     | The agent's own ID for the conversation, such as Claude Code's session ID.                                                                 | packages/contracts/src/orchestrationV2.ts:1345 |
| Outbox effect        | A saved plan to do something later, such as "start a turn". It is written in the same database transaction as the events that call for it. | 00_glossary.md:28                              |
| Effect worker        | The loop that carries out saved outbox effects after the commit.                                                                           | 00_glossary.md:29                              |
| Command receipt      | A saved result of a command, kept so that a repeated command is not done twice.                                                            | 00_glossary.md:27                              |
| Launcher             | A small parent process that the operating system runs. It starts the real server as its child.                                             | docs/internals/07_server-updates.md:5-8        |
| Effect (the library) | A TypeScript library that most of T3 Code's server is built on. This is a different thing from an outbox effect.                           | apps/server/src/serviceLauncher.ts:3           |

### Keeping the server process up

**What T3 Code does.** On Linux it installs a systemd service. systemd is Linux's built-in service manager. If the process exits for any reason, systemd starts it again 5 seconds later. It gives up after 5 starts in 300 seconds, so a broken install cannot restart forever (fact: apps/server/src/cloud/bootService.ts:112-113, :129-130).

| Setting in the service file                                                | What it does                                                                                                          | Source                 |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `Restart=always`, `RestartSec=5`                                           | Restart 5 s after any exit                                                                                            | bootService.ts:129-130 |
| `StartLimitIntervalSec=300`, `StartLimitBurst=5`                           | Stop after 5 starts in 300 s                                                                                          | bootService.ts:112-113 |
| `KillMode=mixed`                                                           | On stop, only the launcher gets the signal first, so it can shut down cleanly. Everything left is force-killed later. | bootService.ts:124-126 |
| `OOMPolicy=continue`                                                       | If Linux kills one helper for using too much memory, the service keeps running                                        | bootService.ts:127-128 |
| `CPUWeight=1000`, `IOWeight=1000`, `MemoryLow=1536M`, `OOMScoreAdjust=100` | The server gets more CPU, disk and memory than the agents                                                             | bootService.ts:131-139 |
| `WantedBy=default.target`                                                  | Starts with the user's systemd session                                                                                | bootService.ts:144     |

**Lingering.** T3 Code installs a per-user service. Without "lingering", that service "will stop when your last login session ends and will not start at boot" (fact: bootService.ts:685). The installer first checks whether lingering is on (bootService.ts:1158-1170). If it is off, the installer turns it on itself with `loginctl enable-linger --no-ask-password`, so it never stops to ask for a password. It skips this and reports the problem instead when it runs as root under sudo, or when the problem is not about lingering (fact: bootService.ts:1190-1224).

**A launcher with the server as its child.** systemd runs a small launcher, and the launcher runs the real server (fact: bootService.ts:1018-1023; serviceLauncher.ts:88-91, :1300-1306). The launcher avoids the Effect library. It uses Node's built-in modules plus a few small local helpers, because "The launcher must survive unloadable server versions" (fact: serviceLauncher.ts:3-13). If the server child crashes, the launcher does not restart it in a loop. It exits with an error, and systemd restarts everything (fact: serviceLauncher.ts:1526-1564, :1094-1103). Inference: systemd is the real watchdog. The launcher exists for updates and rollbacks.

**Only one server per data folder.** The server holds an exclusive SQLite lock on `userdata/server-owner.sqlite`. The operating system releases that lock when the process dies, "even on SIGKILL, so a crashed owner never blocks the next start" (fact: serverOwnership.ts:174-208). A second server exits with code 78. That exit code tells the launcher "someone else owns this", so it waits instead of restarting again and again (fact: serverOwnership.ts:43-53; serviceLauncher.ts:1566-1618).

**Agents get lower priority.** On Linux, each agent starts in its own systemd scope inside a low-priority group called a slice: `CPUWeight=10`, `IOWeight=10`, `TasksMax=25%`, with memory limits that leave room for the server and SSH (fact: apps/server/src/process/agentScope.ts:24-49). The user docs say "agents run at lower priority than the server" (docs/user/background-service.md:49).

**No health check.** I found no systemd watchdog and no `/health` address for the server (inference, from searching apps/server/src). T3 Code judges health only by whether the process exits.

**Why.** If the server is always up, the agent does not need to be. The server is the part that can bring the agent back.

### Keeping one harness process alive for a conversation

**A queue that never ends keeps Claude open between turns.** For each open, the Claude adapter makes an unbounded queue of user messages. It turns that queue into an async iterable and passes it as the `prompt` to the Claude Agent SDK's `query()` (fact: apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts:1776-1783, :1919-1922). Sending a message just adds it to the queue (:2082). A turn ends when Claude sends a `result` message, and the process stays open (:13269). Inference: the iterable does not end until T3 shuts the queue down, so the Claude process waits for the next message instead of exiting.

**One process per conversation, reused across turns.** Every turn start checks whether it can reuse the live process: same session ID, same permission and tool policy, and not stopping (fact: ClaudeAdapterV2.ts:14440-14447). So a change to the permission or tool policy means a new process. An updated Claude Code alone does not. The live process moves to the updated program only when Claude Code was updated, the turn asks for a different model than the one the process started with, and no background work is running (fact: :14489-14499). It refuses to replace a process that still runs background work, and asks the user to wait or press Stop (:14547-14557).

**Messages during a turn ("steering").** A message sent while a turn runs goes into the same queue with `priority: "next"`. The code notes that `"now"` would make Claude Code cancel the tool calls in progress (fact: ClaudeAdapterV2.ts:15626-15627).

**Approvals are promises held in memory.** The SDK's `canUseTool` callback creates a one-time promise. It stores the promise in an in-memory map keyed by the request ID, shows the card to the user, and waits (fact: ClaudeAdapterV2.ts:13916-13947). The user's answer resolves that promise (:16320-16352). Inference: an approval that is waiting when the process dies is lost.

**Idle processes are closed on purpose.** A quiet session is closed after 2 minutes if the provider can resume, or after 30 minutes if it cannot. Pending background work keeps it open for up to 4 hours (fact: apps/server/src/orchestration-v2/ProviderSessionManager.ts:95-98, :669-677). Before closing, T3 asks the adapter whether background work is pending, and waits if so (:1776-1858). For Claude, pending work means scheduled wakeups, held notifications and running background tasks (ClaudeAdapterV2.ts:15823-15840). There are no pre-started spare processes: "The SDK spawns the CLI when a query opens" (:14682).

**The agent dies with the server, on purpose.** T3 uses the SDK's `spawnClaudeCodeProcess` option, so the server starts the Claude CLI itself (fact: ClaudeAdapterV2.ts:1859-1873). It runs the CLI through a short shell script (:429-436):

```sh
read -r _ <&4 || exit 1
exec 4<&-
{ trap '' TERM; read -r _ <&3; kill -TERM 0; sleep 5; kill -KILL 0; } </dev/null >/dev/null 2>&1 &
cd -P -- "$1" || exit 125
shift
exec "$@" 3<&-
```

The CLI gets its own process group (`detached: true`, :464-468). A background watcher waits on a pipe that only the server holds open. When the server dies, even by a crash, the pipe closes. The watcher then stops the whole group, first politely and after 5 seconds by force. The code comment says this works "including when the server crashes" (:438-443). When the CLI exits normally, the server kills its group, which also stops its MCP tool processes (:472-480). A second pipe holds the CLI back until the server has written down its process ID (:483-504).

**A backup cleanup at startup.** Before an agent may run, the server writes its process ID and start time to `userdata/provider-processes/`. At the next start, it kills anything still listed whose owner is gone. It matches by start time, never by name (fact: apps/server/src/process/providerProcesses.ts:96-127). On Linux it also stops the old agents slice first, "so two copies of one session never work in the same worktree" (agentScope.ts:142-171).

**Codex is different.** One `codex app-server` process serves every Codex conversation on a provider instance, that is, one configured Codex provider (fact: CodexAdapterV2.ts:365-372, :1943-1946; 00_glossary.md:37). Claude declares one process per conversation (ClaudeAdapterV2.ts:675-681).

**Why.** Inference: a live process makes the next turn fast. Closing idle ones saves memory. Killing the agent with the server stops two copies of the same conversation from working in one folder.

### Noticing a lost process and resuming the work

**Detection is the event stream, not a heartbeat.** I found no heartbeat in the orchestration code (inference, by search). The session manager reads each adapter's event stream. If the stream ends without a clean stop, it closes the session as `runtime_error`: "Provider event stream ended unexpectedly." (fact: ProviderSessionManager.ts:3416-3457). A few timers catch a process that is stuck rather than dead:

| Check                                      | Limit                                                                     | Source                                        |
| ------------------------------------------ | ------------------------------------------------------------------------- | --------------------------------------------- |
| Claude sends nothing during a turn         | 10 minutes, then T3 stops the turn and force-closes the process if needed | ClaudeAdapterV2.ts:7391-7455                  |
| A provider says "retrying" and goes silent | 15 minutes plus the retry delay                                           | ProviderSessionManager.ts:118-119, :3088-3262 |
| A stop request gets no answer              | 15 seconds                                                                | ProviderSessionManager.ts:101, :3022-3040     |
| Codex `initialize` / any other request     | 30 seconds / 2 minutes                                                    | CodexAdapterV2.ts:2377-2393, :2439-2451       |

**What a crash closes.** When a session is lost, T3 expires its open approvals (fact: ProviderSessionManager.ts:1006-1069) and marks open tool calls interrupted (:1242-1307). The agent's own subagents have already died with the process ("Background native subagents die with the process too", :1309), so T3 only records them as interrupted (:1309-1360). The running turn ends as failed (RunExecutionService.ts:2217-2248). The code says "Failed and interrupted turns never continue" (RestartBackgroundNote.ts:250). Inference: if the agent crashes while the server stays up, the user sees an error and sends a new message. Only background work that was cut off wakes the agent by itself (ProviderSessionManager.ts:1399-1470).

**Resume by the saved ID.** T3 picks Claude's session ID itself, as a UUID (fact: ClaudeAdapterV2.ts:2298). The first open passes `sessionId`. Later opens pass `resume` (:2677-2679). It resumes when the thread already has turns, because idle release forgets which sessions were opened (:14602-14607). The next turn opens a new session with the stored native ID (ProviderTurnStartService.ts:1183-1203). Claude's transcripts live in `$CLAUDE_CONFIG_DIR/projects` or `~/.claude/projects`, one `<session id>.jsonl` file each (ClaudeAdapterV2.ts:1591-1595, :14260-14281).

**Resuming a cut-off turn.** When resuming, T3 sets `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` and `CLAUDE_CODE_RESUME_REASON=user_resume`, unless the history ends on a failed request (fact: ClaudeAdapterV2.ts:1810-1823). Inference: these make Claude Code finish the cut-off turn. I could not check these variables against Claude Code's own docs.

**When resume fails.** T3 starts a fresh native session and gives it a summary of the thread from its own database (fact: ProviderTurnStartService.ts:2176-2245). It never does this when another client is writing to the same conversation, because that "would split the conversation" (:2176-2184).

**Why.** The process can die for many reasons. Resume is needed anyway, so T3 builds on it instead of trying to prevent every exit.

### Never losing commands or events

**One transaction for everything.** `EventSink.commitCommand` writes, in one SQLite transaction, the command receipt, the events, the current-state tables, and the outbox effects (fact: apps/server/src/orchestration-v2/EventSink.ts:801-910). Workers and clients are told only after the commit (:895-902). The architecture doc says: "Never put external I/O in command decisions or the database transaction" (docs/internals/01_architecture.md:39-43). Inference: a crash happens either before the commit, so nothing happened, or after it, so both the cause and the planned action are saved.

**Repeated commands are safe.** A command ID that already has a receipt replays the saved result instead of running again (fact: Orchestrator.ts:17521-17534). Effects get fixed IDs such as `effect:${commandId}:provider-turn.start:${runId}` (Orchestrator.ts:9400), and inserting one again does nothing (`ON CONFLICT DO NOTHING`, EffectOutbox.ts:460).

**The effect worker.** The worker claims a row by marking it running under its own worker ID. Only that owner can finish the row (fact: EffectOutbox.ts:625-646, :702-776). Effects run in order, one lane per thread (:352-399). Each effect gets up to 5 tries, with waits that double from 100 ms up to 30 s (EffectWorker.ts:852, :1035).

**Messages sent while a turn runs are saved.** They become queued runs in the database, not an in-memory list (fact: Orchestrator.ts:8449, :8482-8488).

**Clients catch up from a cursor.** Every event has a growing sequence number. A client resubscribes with the last number it saw and gets the rest, or a full snapshot if it is too far behind (fact: apps/server/src/ws.ts:1080-1186; packages/client-runtime/src/state/threads.ts:555-575).

**The database.** SQLite in WAL mode with `synchronous=NORMAL`. The comment says: "App crashes lose nothing; OS crashes or power loss can roll back post-checkpoint commits" (fact: apps/server/src/persistence/Sqlite.ts:80-82).

**Why.** The server can then crash at any moment without forgetting what the user asked for.

### What happens on a server restart or update

**Planned shutdown.** In order: refuse new commands, stop the effect worker, save a "continue this turn" effect for each unfinished turn, close every agent session, and save final state (fact: apps/server/src/serverRuntimeStartup.ts:459-486; ProviderRuntimeRecoveryService.ts:1199-1256). After the shutdown signal, agent events are ignored "so recovery owns that state" (ProviderSessionManager.ts:640-655).

**Startup.** Recovery runs first, then the effect worker starts. No new work runs before recovery ends (fact: serverRuntimeStartup.ts:432-435). Recovery does this for each thread with open work (ProviderRuntimeRecoveryService.ts:255-1110):

| Situation                                                                    | What recovery does                                           | Source                                      |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------- |
| A turn the agent never accepted                                              | Rewound to "never started"                                   | ProviderRuntimeRecoveryService.ts:199-252   |
| A user's message that never started                                          | Held in a queue for the user to review                       | :443-446, :583-607                          |
| A scheduled or MCP message that never started                                | Sent again, at most 3 times                                  | :62, :447-503                               |
| Open approvals                                                               | Expired. Open questions become "answer in your next message" | :297-321                                    |
| Other open turns                                                             | Cancelled, with a "Server restarted" notice                  | :694-840                                    |
| Saved effects tied to the dead process (start, steer, stop, approval answer) | Cancelled, never replayed                                    | EffectOutbox.ts:164-172, :586-613           |
| Saved effects that are safe to run twice                                     | Put back to pending                                          | EffectOutbox.ts:150-162                     |
| A turn that was really running, with a resumable native ID                   | A "continue" effect is saved                                 | ProviderRuntimeRecoveryService.ts:1008-1050 |

**The continue message** is fixed text: "Continue where you left off. Your last turn was cut short, so a command or other action it started may have finished or may still be running. Before you repeat one that changes state, confirm it did not take effect and is not still running…" (fact: RestartContinuation.ts:39-40). It stops after 3 continuations of the same turn within 5 minutes, because "A turn that keeps crashing the server would otherwise restart it forever" (:42-43, :292-315). A planned restart does not use up that allowance (ProviderRuntimeRecoveryService.ts:1016, :1242). It never continues a turn that is archived, settled, snoozed, stopped by the user, or waiting on an approval, a question or a secret (RestartContinuation.ts:45-91; docs/internals/07_server-updates.md:37-44).

**Updates.** Only the server child is replaced, never the launcher (07_server-updates.md:10). The launcher backs up the database, starts the new version as a trial, and holds all work behind a gate until it replies "committed" (fact: serviceLauncher.ts:549-583, :1439-1470; serverActivation.ts:23-41). A failed trial restores the backup and starts the old version again (serviceLauncher.ts:1517-1524). Inference: running agents are treated as lost during an update, and come back through the restart recovery above.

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

T3 Code's web stack (`apps/web/package.json`): React 19, Vite (vite-plus), TanStack Router,
Effect atoms + Zustand, Tailwind 4, Base UI primitives under
`components/ui` (65 files), Tiptap composer, `@pierre/words` (patched,
WASM markdown), `@pierre/diffs` for diffs, `@legendapp/list` for the
virtualized timeline, React Compiler on. See what the board uses in
[Web app and clients](./09-webapp.md).

**Decided (D58).** The web app renders Markdown with Streamdown. The shadcn/ui
Message Scroller and coss ui toast are owned copies.

**Proposed (P31).** The diff viewer needs a Pierre worker provider, a
theme hook and a pnpm patch with T3 Code's runtime fixes. The fixes are
absent from `@pierre/diffs` 1.7.2 (source comparison read 2026-12-06). See
[`vendor/t3code/NOTES.md`](../../vendor/t3code/NOTES.md).

**Proposed.** Use Legend List as the default timeline scroller. Compare it
with shadcn's Message Scroller using about 2,000 tool rows, a streaming tail
and paged history before choosing. T3 Code carries a first-frame
measurement patch that Legend List 3.9.2 lacks (compared 2026-12-06). Message
Scroller handles anchoring, follow, prepend and jump-to-message, but renders
every row. Use one library for scrolling. See the
[timeline plan](./09-webapp.md#timeline-items).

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

## 11. What Factory uses

**Decided (D1, D7, D87).** Factory's design is our own. The board
uses T3 Code's UI primitives, helpers and design tokens. The sync script
copies the files into `packages/ui`. The web app uses Factory branding (D73).
See the [web app design](./09-webapp.md).

**Decided (D51, D60, D69, D116, D123).** Vendoring, UI code preparation, the board, the
harness-provider package and the chat at `/chat` are exceptions to the documentation-only
phase (D8).

**Proposed.** Adapt T3 Code's timeline techniques and write our own
chat, sidebar and diff panel controllers around the web app's state. T3 Code's
desktop helpers, terminal, browser, voice and device features are outside
the first version's scope.

**Decided (D115, D116).** We build our own
[harness provider](../../packages/harness-provider/README.md). The package
exposes a generic API. Its first harness is Claude Code, through the Claude
Agent SDK. T3 Code is a reference for the harness provider.

**Decided (D119–D124, D131, D137).** A sandbox session's harness runs in its own Vercel Sandbox, and
a session can also run on a machine, where a supervisor starts the runners
([17](./17-harness-machines.md)). A Vercel Workflow
run for each chat turn starts the runner and starts it again when it stops. The sandbox stops 10 minutes
after its session's latest chat turn event ([16](./16-harness-sandbox.md)). [Section 7](#7-keeping-a-coding-agent-running) explains how
T3 Code keeps its agents running on a server that stays on.

**Proposed.** What the runner and the machine's supervisor take from section 7. Take means now,
Take later means once the need shows up, and Skip means not at all.

| Technique                                                                                                                        | Verdict    | Why                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| systemd service with `Restart=always`, a restart delay and a start limit                                                         | Skip       | A sandbox has no service manager we control. The chat turn's workflow run starts the runner again, at most 3 times per chat turn (P120). A machine's supervisor does run as a systemd service that starts it again ([17](./17-harness-machines.md#the-supervisor), P133). |
| A system service with a `User=`, or a user service with lingering turned on                                                      | Skip       | Same reason.                                                                                                                                                                                                                                                              |
| Separate launcher with the server as its child                                                                                   | Skip       | The app copies the runner into the sandbox and replaces it when its version changes (P125).                                                                                                                                                                               |
| A lock the OS frees on crash, plus a distinct "already running" exit code                                                        | Take       | Adapted: the app kills any old runner before it starts one, and the turn lock in Redis lets one chat turn run at a time (P121).                                                                                                                                           |
| Agents in a low-priority systemd slice, server protected from the out-of-memory killer                                           | Skip       | One session per sandbox, so agents do not share a sandbox. A machine runs many sessions (D132), so there the runners run in a lower-priority slice and the out-of-memory killer spares the supervisor ([17](./17-harness-machines.md#the-supervisor), P133).              |
| A prompt queue whose iterable never ends, one process per conversation                                                           | Take later | The runner runs one chat turn and exits, and the next chat turn resumes the conversation from the disk (P119). Worth it only if starting each chat turn proves slow.                                                                                                      |
| Close idle processes, but hold them while background work is pending (with a maximum)                                            | Take later | The runner exits when its chat turn ends, and the sandbox stops 10 minutes after its session's latest chat turn event (D124, P119). Background work stops with the sandbox.                                                                                               |
| Process group plus a pipe-closed watcher, so the agent dies with the server                                                      | Take       | Adapted: before a runner starts, the app kills every process started from the runner's folder, the old runner's Claude Code included.                                                                                                                                     |
| Record each agent's process ID and start time, and clean them up at startup                                                      | Skip       | The kill by the runner's folder covers it.                                                                                                                                                                                                                                |
| Treat the end of the event stream as "process lost", plus stall timers                                                           | Take       | Adapted: a missing heartbeat counts as a lost runner (P120). A stall timer is not built; no chat turn runs longer than 6 hours.                                                                                                                                           |
| Choose the conversation ID yourself, store it, resume by it, and keep Claude's config folder on a persistent disk                | Take       | The conversation ID is the session ID. Postgres stores it in `harness_sessions` (D122, D126, P122). Claude Code's config folder is on the sandbox's saved disk.                                                                                                           |
| Claude's resume variables for a cut-off turn                                                                                     | Skip       | A restarted runner resumes the conversation and tells Claude Code to carry on, at most 3 starts per chat turn (P120).                                                                                                                                                     |
| A fresh session with a summary when resume fails                                                                                 | Take later | Needed only after resume itself is solid.                                                                                                                                                                                                                                 |
| Command, events and planned effects saved in one write; notify after the commit                                                  | Take later | The app writes the person's message to the stream before it starts the chat turn's workflow run (P121). Planned effects come with our own push and PR tools.                                                                                                              |
| Command receipts and fixed effect IDs                                                                                            | Take       | Every chat turn has an ID, and a chat turn's end is recorded once, so a second try to end it does nothing (P121).                                                                                                                                                         |
| On recovery, cancel effects tied to the dead process and replay only safe ones                                                   | Take later | A restarted runner carries on the whole cut-off chat turn. v1 has no approvals to cancel (P123).                                                                                                                                                                          |
| Save "continue" intents on planned shutdown; send the fixed continue message on start, with a cap and the "never continue" rules | Take       | Adapted: the workflow run starts the runner again with a fixed carry-on message, at most 3 starts per chat turn (P120).                                                                                                                                                   |
| Hold a user's unsent message for review instead of resending it                                                                  | Take       | Adapted: a chat turn whose runner cannot start ends as `failed`, and the person decides whether to send again. A restarted runner does send the message again, inside its carry-on note (P120).                                                                           |
| Trial start, activation gate and database backup for updates                                                                     | Skip       | A runner update is a new set of files with a new version, copied in before the next start (P125).                                                                                                                                                                         |
| Usage-limit auto resume                                                                                                          | Take later | Nice to have. T3 has it off by default (packages/contracts/src/settings.ts:1541-1542).                                                                                                                                                                                    |
| Codex's one shared process per configured Codex provider                                                                         | Take later | Only when Codex is added.                                                                                                                                                                                                                                                 |
| Keep-awake and battery or screen-lock checks                                                                                     | Skip       | The workflow run extends the sandbox's timeout while the runner beats (P119).                                                                                                                                                                                             |
| Unused lease expiry on outbox rows                                                                                               | Skip       | Not needed: the heartbeat key in Redis expires by itself.                                                                                                                                                                                                                 |
| Idle `/compact` before the prompt cache expires                                                                                  | Skip       | An optimization, not about staying up.                                                                                                                                                                                                                                    |
