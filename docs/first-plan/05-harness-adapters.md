# 05 · Harness adapters and the runner

How each agent CLI runs inside the sandbox, and the one interface we put over
all of them.

Facts about how T3 Code drives each harness come from its source at commit
`cba2f06` (paths relative to `_references/t3code`). Facts about the harnesses
themselves (file layouts, flags) are what T3 Code relies on; we still prove
them in the resume spike before building on them.

## The runner

The runner (`packages/runner`) is a small Node program baked into the golden
snapshot. The control plane talks only to the runner, never to a harness.

```mermaid
flowchart LR
  subgraph Sandbox
    direction LR
    IN["inbox poller"] --> CORE["runner core<br/>turn state, dedupe"]
    CORE --> AD["adapter<br/>(one per harness)"]
    AD <--> H["harness process<br/>SDK / JSON-RPC / ACP / RPC over stdio"]
    AD --> NORM["normalize to Hatchery events"]
    NORM --> OUT["event sender<br/>batch, runnerSeq, retry"]
    CORE --> CAP["capture / restore<br/>git + harness files"]
  end
  OUT -- HTTPS --> API[(Hatchery API)]
  IN -- HTTPS long-poll --> API
  CAP -- scoped upload --> BLOB[(Blob)]
```

What it does:

1. **Restore** a session bundle into the fixed paths (see
   [sandbox lifecycle](./04-sandbox-lifecycle.md)).
2. **Pull the inbox**: user messages, steers, interrupts, approval and question
   answers. The long-poll returns as soon as the inbox
   [doorbell](./15-realtime-transport.md#redis-doorbells) rings. Each item has
   an id; the runner acknowledges each one once. It
   handles items one at a time, in order, so an interrupt either drops a
   prompt that has not reached the harness yet or interrupts the harness. An
   interrupt names its turn and attempt; one for a turn that is no longer
   current is acked and ignored.
3. **Drive the harness** through its adapter.
4. **Send events**: normalized, each numbered with a `runnerSeq` (per
   activation, never reused), batched about every 100–250 ms, one batch in
   flight, retried until acknowledged. The API drops events it already has and
   assigns the session `seq` itself
   ([who assigns `seq`](./08-api-and-streaming.md#who-assigns-seq)).
5. **Heartbeat** every 15 s while a turn runs, so the workflow can tell a slow
   turn from a dead sandbox.
6. **Capture** a bundle at every turn end, then report `bundle.captured`.
   The API marks the turn settled when it stores the bundle.

Why a runner, and not the Vercel Function driving the CLI directly (the way
Vercel's `durable-harness` does)? A Function lives at most 800 s on Pro and a
turn can take an hour. With a runner, the agent's life is tied to the sandbox,
not to a Function. Functions only handle short requests.

**Proposed**, with one thing to prove in a spike: that a detached
`runCommand` process keeps running between workflow steps.

## The adapter interface (Proposed)

Not a T3 Code or Vercel API. A sketch shaped by T3 Code's `ProviderAdapterV2`
and cut down to what a sandbox runner needs.

```ts
type HarnessKind = "claudeCode" | "codex" | "pi" | "antigravity";

/** The harness's own id. Pi: absolute session file path. */
interface NativeRef { harness: HarnessKind; id: string }

interface HarnessAdapter {
  readonly kind: HarnessKind;
  readonly capabilities: HarnessCapabilities;

  /** Files to put in / take out of a session bundle. */
  readonly stateFiles: { home: string; allow: string[]; deny: string[] };

  /** Start the harness process. Resume a native session if given. */
  open(input: {
    cwd: string;                      // always /vercel/sandbox/workspace
    env: Record<string, string>;      // no raw secrets
    model: string;
    permissionMode: PermissionMode;
    resume?: NativeRef;
  }): Promise<{ native: NativeRef }>;

  /** One command at a time. Each has an app id for dedupe. */
  send(command:
    | { type: "prompt"; id: string; text: string; attachments: AttachmentRef[] }
    | { type: "steer"; id: string; text: string }
    | { type: "interrupt"; id: string }
    | { type: "respond"; id: string; requestId: string; answer: RequestAnswer }
  ): Promise<void>;

  /** Normalized events, in order. */
  events(): AsyncIterable<HarnessEvent>;

  /** Stop writers and flush files before a capture. */
  quiesce(): Promise<void>;

  close(): Promise<void>;
}

interface HarnessCapabilities {
  nativeResume: boolean;          // load a past conversation in a new process
  resumeInterruptedTurn: boolean; // continue a turn without a new message
  steer: boolean;                 // inject a message into a running turn
  fork: boolean;
  rollback: boolean;
  planMode: boolean;
  subagents: boolean;
  permissionModes: PermissionMode[];        // only modes the harness enforces
  permissionEnforcement: "native" | "client-boundary";
  pendingRequestsSurviveRestart: boolean;   // false for all four today
}
```

### Hatchery events (Proposed)

Whole-entity upserts, as in T3 Code, plus an append form for long text so we
do not resend a growing message every 100 ms:

| Event | Payload | Notes |
| --- | --- | --- |
| `session.ready` | harness version, native ref, capabilities | After open / resume. |
| `turn.started` | turnId, attemptId | From the harness's own "turn started" signal. Never a timer. |
| `item.upserted` | full item (kind, status, fields) | Tool calls, commands, file changes, plans, requests, subagents. |
| `item.text_appended` | itemId, offset, text | Assistant text and reasoning. `offset` makes it idempotent. |
| `request.opened` / `request.resolved` | requestId, kind (approval / question), options | Options and ids pass through unchanged from the harness. |
| `usage.updated` | tokens in / cached / out / reasoning, context limit | |
| `turn.ended` | outcome: completed / interrupted / failed; error class (e.g. `usage_limit` with reset time) | The **completion** milestone. |
| `bundle.captured` | bundle manifest, diff stats | Sent by the runner. |
| `turn.settled` | bundleId, diff stats | The **settlement** milestone. Written by the API in the same transaction that stores the bundle and points the session at it. |
| `heartbeat` | turnId, newest `runnerSeq` | Not stored as an event. |

Command output (stdout of tools the agent runs) does **not** go in the event
log. While a command runs, the runner sends its newest ~4 KiB at most once a
second (`POST /api/runner/tail`); each upload replaces the last one. Viewers
see it as `tail` frames, a lossy preview. When the
command ends, the runner writes the full output to Blob, and the UI fetches it
when a user expands the item. (T3 Code rule: raw command output bypasses
orchestration events; it streams it with `subscribeCommandOutput`.)

## Per-harness notes

### Claude Code

| | |
| --- | --- |
| **How T3 Code drives it** | `query()` from `@anthropic-ai/claude-agent-sdk` (`^0.3.321` in `apps/server/package.json`), which launches the `claude` CLI. Options: `cwd`, `model`, `permissionMode`, `includePartialMessages: true`, `sessionId` (new) or `resume` (existing), `resumeSessionAt`, `canUseTool`, env, MCP servers. Source: `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`. |
| **Home** | `CLAUDE_CONFIG_DIR` (not `HOME`; T3 Code notes changing `HOME` hides macOS Keychain logins). T3 Code also sets `CLAUDE_CODE_ENTRYPOINT` and strips inherited parent-Claude variables (`Drivers/ClaudeHome.ts`). |
| **Native id** | A UUID chosen up front and passed as `sessionId`. |
| **Session files** | `<CLAUDE_CONFIG_DIR>/projects/<project-dir>/<session-id>.jsonl` and `<…>/<session-id>/subagents/agent-<task-id>.jsonl`. The project dir is derived from the cwd (T3 Code searches for it instead of computing it). |
| **Resume** | Pass `resume: <id>`. To continue an interrupted turn, T3 Code sets `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` and `CLAUDE_CODE_RESUME_REASON=user_resume`. |
| **Permission modes** | Supervised → `default`; accept edits → `acceptEdits`; auto → `auto`; full access → `bypassPermissions`; plan → `plan`. Approvals and questions come through `canUseTool`. |
| **Auth** | `ANTHROPIC_API_KEY`, or `ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN` (router / gateway), or `CLAUDE_CODE_OAUTH_TOKEN`. File login: `<config>/.credentials.json` — **never captured**. |
| **Vercel precedent** | `durable-harness/claude-code` (experimental) pins `@anthropic-ai/claude-agent-sdk@0.3.296` exactly. Pin the SDK and CLI versions together in the golden snapshot. |

### Codex

| | |
| --- | --- |
| **How T3 Code drives it** | Spawns `codex app-server -c thread_unload_delay_secs=0 <args>` and speaks JSON-RPC over stdio (`packages/effect-codex-app-server`). Sends `initialize` with `experimentalApi: true`. Sources: `apps/server/src/provider/codexLaunchArgs.ts`, `Adapters/CodexAdapterV2.ts`. |
| **Home** | `CODEX_HOME`. T3 Code shares `sessions`, `archived_sessions`, `sqlite` and others, and keeps `auth.json`, `auth.lock`, `models_cache*.json` private (`Drivers/CodexHomeLayout.ts`). |
| **Native id** | `thread/start` returns `thread.id`. |
| **Session files** | `<CODEX_HOME>/sessions/<yyyy>/<mm>/<dd>/rollout-*.jsonl` (or `.jsonl.zst`), `session_index.jsonl`, a state SQLite (`state_5.sqlite` at this version). Rewound histories can point to earlier rollouts (`history_base`). Source: `apps/server/src/project/AgentSessionScanner.ts`. |
| **Resume** | `thread/resume` with `threadId` and `excludeTurns: true`. Fork: `thread/fork`. |
| **Permission modes** | Supervised → approval `untrusted`, sandbox `readOnly`; accept edits → `on-request`, `workspaceWrite`; auto → `on-request` with `auto_review`, `workspaceWrite`; full access → granular policy, `dangerFullAccess` (not plain `never`, which rejects some prompts). |
| **Auth** | The user's own API key (brokered) or ChatGPT login. T3 Code also supports an **auth command**: `model_providers.<id>.auth={command,args,…}` makes Codex fetch tokens from a helper (`CodexManagedRuntime.ts`) — our token-broker option. **Trap:** the model provider id is written into rollouts; resume must use the same one. |
| **Trap** | Codex wants its own OS sandbox. Inside a Vercel Sandbox it may not be able to start one; Vercel's harness docs say Codex then falls back to full access inside the VM. The VM is our real boundary. |

### Pi

| | |
| --- | --- |
| **How T3 Code drives it** | `pi --mode rpc [--session <file>] <args> --extension <generated extension>`, newline-framed RPC over stdio (`packages/provider-pi/src/server/mcpInjection.ts`). Package `@earendil-works/pi-coding-agent`. |
| **Home** | `PI_CODING_AGENT_DIR` for agent state; `PI_CODING_AGENT_SESSION_DIR` or `--session-dir` for sessions (`server/usage.ts`). |
| **Native id** | The **session file path** (from `get_state.sessionFile`), not Pi's display UUID. So the absolute path must be identical after restore. |
| **Resume** | `--session <path>` at start, or `{ type: "switch_session", sessionPath }`. If the session header's cwd differs, T3 Code forks into the new cwd — fixed paths avoid that. |
| **Permission modes** | Enforced by a T3 Code extension hook (`client-boundary`, not OS-level). Reads allowed; edits allowed in accept-edits; else ask. "Auto" becomes Supervised. |
| **Capabilities** | Conversation resume yes; continue an interrupted turn without a message: no. |
| **Vercel precedent** | `durable-harness/pi-durable` writes each Pi commit as an event in the Workflow log. |

### Antigravity

| | |
| --- | --- |
| **How T3 Code drives it** | `agy acp --gemini-dir <profile> --app-data-dir antigravity-acp`, the Agent Client Protocol over stdio (`apps/server/src/provider/antigravityAuthSupport.ts`, `provider/acp/AntigravityAcpSupport.ts`). |
| **Env** | `GEMINI_HOME`, `AGY_ACP_FORCE_FILE_STORAGE=1`, `AGY_CLI_DISABLE_AUTO_UPDATE=true`. |
| **Native id** | ACP `sessionId`. |
| **Session files** | Under `<profile>/antigravity-acp/`: `conversations/<id>.db` (SQLite; also `-wal`, `-shm`, `-journal`), older `conversations/<id>.meta`, `brain/<id>/` (includes a transcript), `annotations/<id>.pbtxt`. Source: `provider/acp/AntigravitySessionFiles.ts`. |
| **Resume** | ACP `session/resume` (preferred over `session/load` to avoid history replay). |
| **Permission modes** | default / `auto_edit` / `auto` / `yolo`, but the CLI may reject some; T3 Code falls back to `default` and enforces at the client boundary. |
| **Auth** | `GEMINI_API_KEY` / `GOOGLE_API_KEY`, or OAuth (`acp_token.json` — never captured). |
| **Trap** | SQLite with WAL: **quiesce before capture**. Copying only the `.db` file can lose data. |

## Capture rules for all adapters

1. **Fixed paths.** Same cwd and same home paths in every sandbox. Do not
   rewrite paths inside native files.
2. **Quiesce first.** Ask the harness to finish writing; for SQLite, make sure
   no writer is open (or checkpoint the WAL) before copying.
3. **Allow-list, then deny-list.** Start from the paths above, prove them in
   the spike, and always drop auth files.
4. **Symlinks.** Archive a link only if its target is inside an allowed root.
5. **Locks are not state.** Drop lock files and lock dirs from bundles.
6. **Record versions.** Harness version and SDK version go in the manifest.

## Interactive vs unattended mode

Hatchery sessions are **interactive**: people answer approvals and
questions. So adapters drive each harness through its interactive interface
(Agent SDK, app-server JSON-RPC, Pi RPC, ACP), as T3 Code does.

Later, scheduled or triggered sessions may run **unattended**. Then the
simpler headless modes are enough, and Sandcastle's command builders and
JSON stream parsers are a good reference
(`claude --print --output-format stream-json`, `codex exec --json`,
`pi -p --mode json`). See [Sandcastle study](./14-sandcastle-study.md).

## Testing adapters

Copy T3 Code's method: **record real protocol traffic** from each pinned CLI
(a fixture), and replay it through the real adapter in tests. Hand-written
frames guess at wire behavior. T3 Code has replay tooling for Claude
(`apps/server/package.json` script `record:claude-replay`) and Codex
(`effect-codex-app-server/replay`).

## Build order (Proposed)

1. Claude Code (largest user demand; Agent SDK is well documented).
2. Codex (app-server JSON-RPC; T3 Code's protocol package can be read or
   vendored).
3. Pi (RPC mode; small).
4. Antigravity (ACP; most traps).

## Open questions

- **Protocol code:** write our own JSON-RPC / ACP clients, or vendor
  `effect-codex-app-server` and `effect-acp` (both Effect-based)? Official
  SDKs may also exist for Codex and ACP — check before deciding.
- **Account logins:** settled by D15 (account where the provider supports
  it, API key otherwise). Each adapter needs one of three auth setups:
  Claude Code: brokered API key only. Codex: token broker or brokered key.
  Pi and Antigravity: materialized auth file, or brokered key. See
  [provider accounts](./13-provider-accounts.md#which-harnesses-support-account-login-checked-2026-12-05).
- **Codex inside a microVM:** confirm what Codex does when it cannot start its
  own sandbox, and pick the permission mapping on that basis.
