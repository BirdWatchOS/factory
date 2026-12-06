# 05 · Harness adapters and the runner

How each third-party harness runs inside the sandbox, and the one interface
we put over all of them.

Facts about how T3 Code drives each harness come from its source at commit
`cba2f06` (paths relative to `_references/t3code`). Facts about the harnesses
themselves (file layouts, flags) are what T3 Code relies on; we still prove
them in the resume risk test before building on them.

## Harness hosts

**Decided (D37–D40):** a harness runs on a **harness host**. Where it runs is
separate from what it is.

- **`sandbox`**: the runner drives a third-party harness inside the session
  sandbox. Every third-party harness is sandbox-hosted, and Pi is the default
  (D40). The rest of this doc describes sandbox-hosted harnesses.
- **`function`**: the harness runs in Workflow steps on Vercel Functions, with
  no runner. Only the Hatchery harness, when we build it (D39). It saves its
  state after every model call and tool call, so one turn spans many steps.
  Where its tool calls run is Open (O15).

Every host meets the same contract: the same Hatchery events out, the same
harness input in, the same capabilities. Only the transport differs. So a
second host adds a host, not a second event model.

## The runner

**Proposed (P5):** the runner (`packages/runner`) is a small Node program
baked into the harness snapshot. The control plane reaches the harness only
through the runner, which calls out over HTTPS. Nothing calls into the
sandbox.

**Today (Decided, D60):** `packages/runner` exists with official protocol types,
pinned dependencies and one vendored diff helper. It has no runner runtime yet.

```mermaid
flowchart LR
  subgraph Sandbox
    direction LR
    IN["harness input long-poll"] --> CORE["runner core<br/>turn state, dedupe"]
    CORE --> AD["harness adapter<br/>(one per harness)"]
    AD <--> H["harness process<br/>SDK / JSON-RPC / ACP / RPC over stdio"]
    AD --> NORM["normalize to Hatchery events"]
    NORM --> OUT["event sender<br/>batch, runnerSeq, retry"]
    CORE --> CAP["capture / restore<br/>git + harness session files"]
  end
  OUT -- HTTPS --> API[(Hatchery API)]
  IN -- HTTPS long-poll --> API
  CAP -- scoped upload --> BLOB[(Blob)]
```

What it does (**Proposed, P5**, except the Decided rules marked below):

1. **Restore** a session bundle into the fixed paths (see
   [sandbox lifecycle](./04-sandbox-lifecycle.md)). Then open the harness and
   resume its harness session. The process stays open for the activation,
   including the idle timeout. `session.ready` means the files are restored
   and the harness is open and resumed. **(Decided, D24.)**
2. **Fetch harness input**: user messages, steers, interrupts, approval and question
   answers. The long-poll returns as soon as the harness input
   [change signal](./15-realtime-transport.md#redis-change-signals) is published
   after commit (Decided, D20). Each row has an id. The runner acks a message
   `consumed` and waits for success before sending its prompt. It handles
   rows one at a time, in order. An interrupt drops a prompt not yet sent
   (`cancelled`), or interrupts the harness after send (`interrupted`), even
   before `turn.started` arrives. Queued cancellation belongs to the
   [interrupt route](./08-api-and-streaming.md#commands).
   An interrupt names its turn and attempt; one that is no longer current is
   acked and ignored. A late `consumed` ack from an old runner gets `409`,
   so it never sends the prompt. **(Decided, D33.)**

   **Decided (D22):** a steer without native steering is a steer restart. The
   runner interrupts the harness, cancels the attempt's pending requests,
   marks it `superseded`, and re-prompts in a new `steer_restart` attempt of
   the same turn. That interrupt never produces `turn.ended`. A second
   `turn.started` with the new `attemptId` marks the switch. Attempt reasons
   are only `initial` and `steer_restart`; statuses are `running`,
   `superseded` and `ended`. Retry creates a new turn under the
   [retry rules](./06-orchestration.md#lost-turns) (Decided, D22).

3. **Drive the open harness** through its adapter: one `send` per prompt.
   Reopen with native resume only if the process exited between turns or a
   change cannot be applied live. **(Decided, D24.)**
4. **Send events**: normalized, each numbered with a `runnerSeq` (per
   activation, never reused), batched about every 100–250 ms, one batch in
   flight, retried until acknowledged. The API drops events it already has and
   assigns the session `seq` itself
   ([who assigns `seq`](./08-api-and-streaming.md#who-assigns-seq)).
5. **Heartbeat** every 15 s while a turn runs, so the workflow can tell a slow
   turn from a dead sandbox.
6. **Capture** a bundle at the end of every turn that ran (Proposed, P1),
   after `quiesce()`; the harness stays open. If the adapter cannot safely
   copy with the process open, close and reopen with native resume around
   capture (Decided, D24). Then report `bundle.captured` for the API to save
   under the [turn milestones](./07-data-model.md#turns-and-the-timeline)
   (Decided, D25).

**Decided (D33):** recovery re-queues only never-consumed starts under the
[recovery condition](./06-orchestration.md#waking-a-session).

**Decided (D24):** version or format incompatibility during native resume
falls back to a context handoff, shown to members. An auth error instead
makes the credential `invalid`, with an `invalid_reason`, and stops the
activation. It never triggers a handoff.

**Proposed:** each adapter declares a resume compatibility rule, for example
which older minor versions it can resume; verify it per harness. The runner
checks compatibility during restore, before any turn starts. A context
handoff starts a new harness session with the old transcript as context, as
T3 Code does when a thread moves to another harness
(`apps/server/src/orchestration-v2/ContextHandoffService.ts`).

Why a runner next to the harness, and not a Function driving it? A Function
lives at most 800 s on Pro (1800 s in beta) and a turn can take an hour. With
the runner in the sandbox, a turn never depends on a Function staying alive.
Functions only handle short requests. Vercel's `durable-harness` takes the
other path: the harness runs in a sandbox and a Function drives it (Open, O7;
see [alternatives](./06-orchestration.md#alternatives-considered)).

**Proposed**, with one thing to prove in a risk test: that a detached
`runCommand` process keeps running between workflow steps.

## Protocol code (Decided, D56)

Each harness uses its official protocol code. No Effect is used in Hatchery.
These pins and licenses were checked in the installed packages and
[`packages/runner/package.json`](../../packages/runner/package.json) on 2026-12-06.
The typed entry points exist today (D60); the adapters and clients below are
still to be written (Proposed, P19).

| Harness     | Wire                           | Official code we use                                                                                     | What we write ourselves                                                                             | Entry point today                                                                       |
| ----------- | ------------------------------ | -------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Claude Code | Agent SDK                      | `@anthropic-ai/claude-agent-sdk` 0.3.337; Anthropic's own license, not open source. Never copy or patch. | Adapter on `query()`, `canUseTool` gate, item mapping.                                              | [`claude-code/protocol.ts`](../../packages/runner/src/adapters/claude-code/protocol.ts) |
| Codex       | App-server JSON-RPC over stdio | Types generated by `@openai/codex` 0.174.0; Apache-2.0.                                                  | JSON-RPC client: newline framing, id matching, server-request handlers (about 150 lines estimated). | [`codex/protocol.ts`](../../packages/runner/src/adapters/codex/protocol.ts)             |
| Pi          | JSON-lines RPC over stdio      | Types only from `@earendil-works/pi-coding-agent` 1.8.0; MIT.                                            | JSON-lines client and tool-call gate extension.                                                     | [`pi/protocol.ts`](../../packages/runner/src/adapters/pi/protocol.ts)                   |
| Antigravity | ACP to `agy acp`               | `@agentclientprotocol/sdk` 2.12.1, stable v1 entry point; Apache-2.0.                                    | Harness adapter, permission policy, item mapping.                                                   | [`antigravity/protocol.ts`](../../packages/runner/src/adapters/antigravity/protocol.ts) |

**Decided (D56):** Codex's checked-in types live in
[`packages/runner/src/adapters/codex/generated/`](../../packages/runner/src/adapters/codex/generated/).
Regenerate with `pnpm codex-types`; never edit them by hand. The generator
command is experimental, but currently emits the stable surface. **Proposed:**
generate with `--experimental` only if we send experimental capabilities at
initialize; the script does not enable it today. Codex omits the `jsonrpc`
field. `vscode-jsonrpc` also lacks newline framing, so it does not fit.
Pi's exported `RpcClient` cannot answer extension UI requests, which our
approval gate needs; that is why we write our own client.

**Decided (D56):** `claude-agent-acp` and `codex-acp` are mapping references,
not the path. They wrap the SDK and app-server we call directly, add a process
and a third version pin, and invent option ids (conflicting with D45).
`codex-acp` also silently falls back to auto review. A generic adapter for
“any ACP agent” is rejected: each harness still needs its D32 enforcement
declaration, resume proof, capture allow-list, auth policy and snapshot install.
T3 Code's `effect-codex-app-server` and `effect-acp` are read for ideas only;
not used (D56).

Code layout guide: [runner](../server/runner.md).

## The harness adapter interface (Proposed)

Not a T3 Code or Vercel API. A sketch shaped by T3 Code's `ProviderAdapterV2`
and cut down to what a sandbox runner needs.

```ts
type HarnessKind = "claudeCode" | "codex" | "pi" | "antigravity";

/** The harness's own id. Pi: absolute session file path. */
interface HarnessSessionRef {
  harness: HarnessKind;
  id: string;
}

interface HarnessAdapter {
  readonly kind: HarnessKind;
  readonly capabilities: HarnessCapabilities;

  /** Files to put in / take out of a session bundle. */
  readonly stateFiles: { home: string; allow: string[]; deny: string[] };

  /** Open once per activation. Resume a harness session if given (D24). */
  open(input: {
    cwd: string; // always /vercel/sandbox/workspace
    env: Record<string, string>; // no raw secrets
    model: string;
    permissionMode: PermissionMode;
    resume?: HarnessSessionRef;
  }): Promise<{
    harnessSession: HarnessSessionRef;
    permissionMode: PermissionMode; // effective mode, reported to the UI
    permissionEnforcement: "native" | "harness-policy"; // selected mode's gate; shown in UI
  }>;

  /** One harness input at a time. Each has an app id for dedupe. */
  send(
    input:
      | { type: "prompt"; id: string; text: string; attachments: AttachmentRef[] }
      | { type: "steer"; id: string; text: string } // only if capabilities.steer; else runner steer restart
      | { type: "interrupt"; id: string }
      | { type: "respond"; id: string; requestId: string; answer: RequestAnswer },
  ): Promise<void>;

  /** Normalized events, in order. */
  events(): AsyncIterable<HarnessEvent>;

  /** Make files safe to copy with the process open (flush; SQLite WAL checkpoint).
   * If this cannot work, close and reopen with native resume around capture. */
  quiesce(): Promise<void>;

  close(): Promise<void>;
}

interface HarnessCapabilities {
  nativeResume: boolean; // load a past conversation in a new process
  resumeInterruptedTurn: boolean; // continue a turn without a new message
  steer: boolean; // inject a message into a running turn
  fork: boolean;
  rollback: boolean;
  planMode: boolean;
  subagents: boolean;
  permissionModes: PermissionMode[]; // enforced before every tool call
  permissionEnforcement: "native" | "harness-policy"; // selected mode's gate; shown in UI
  pendingRequestsSurviveRestart: boolean; // false for all four today
}
```

**Decided (D32):** an offered permission mode must be enforced before every
tool call. The harness's own policy is `native`. A fixed per-mode policy at
the harness's extension hook or permission-request gate is `harness-policy`.
The gate fails closed: without an answer, the call does not run. The UI
shows the enforcement kind and effective mode. Reject a choice if no per-call
gate can enforce it; never show one mode while running another. Never
auto-answer outside the selected mode's declared policy. Neither kind is an
OS boundary; the sandbox is.

### Hatchery events (Proposed)

Whole-entity upserts, as in T3 Code, plus an append form for long text so we
do not resend a growing message every 100 ms:

| Event                                   | Payload                                                                                                        | Notes                                                                                                                                                                                                  |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `session.ready`                         | harnessVersion, harnessSession (`HarnessSessionRef`), capabilities, permissionMode, permissionEnforcement      | After files are restored and the harness is open / resumed (Decided, D24). The mode is the effective mode (D32). Incompatibility is handled here, before any turn; an auth error stops the activation. |
| `turn.started`                          | turnId, attemptId                                                                                              | From the harness's own "turn started" signal. Never a timer. A second event for the same turn with a new attemptId marks the steer restart's switch from the superseded attempt (Decided, D22).        |
| `item.upserted`                         | full item (kind, status, fields)                                                                               | Tool calls, commands, file changes, plans, requests, subagents.                                                                                                                                        |
| `item.text_appended`                    | itemId, offset, text                                                                                           | Assistant text and reasoning. `offset` makes it idempotent.                                                                                                                                            |
| `request.opened`                        | requestId, kind (approval / question), options                                                                 | Status `pending`. Ids and labels pass through unchanged (D45); optional normalized option `kind` follows P54.                                                                                          |
| `request.resolved`                      | requestId                                                                                                      | The harness took the member's answer. Status `resolved` (D45).                                                                                                                                         |
| `request.cancelled` / `request.expired` | requestId                                                                                                      | Closed before the harness took an answer: an interrupt or a steer restart (`cancelled`), or the harness process exited while the runner lives (`expired`) (D45).                                       |
| `usage.updated`                         | tokens in / cached / out / reasoning, context limit                                                            |                                                                                                                                                                                                        |
| `turn.ended`                            | outcome: completed / interrupted / failed / cancelled / lost; error class (e.g. `usage_limit` with reset time) | Reports the [ended milestone](./07-data-model.md#turns-and-the-timeline) (Decided, D25); never sent for an attempt replaced by a steer restart (D22).                                                  |
| `bundle.captured`                       | bundle manifest, diff stats                                                                                    | Sent by the runner.                                                                                                                                                                                    |
| `turn.saved`                            | bundleId, diff stats                                                                                           | Reports the API's [saved milestone](./07-data-model.md#turns-and-the-timeline) (Decided, D25).                                                                                                         |
| `heartbeat`                             | turnId, newest `runnerSeq`                                                                                     | Not stored as an event.                                                                                                                                                                                |

**Decided (D25), Proposed (P11):** turn end and saving are separate, and
the next turn normally waits for saving under the
[turn state machines](./07-data-model.md#turns-and-the-timeline).

**Proposed (P54):** request options carry the harness's own id and label
unchanged (Decided, D45). An optional normalized `kind` is `allow_once`,
`allow_always`, `reject_once` or `reject_always`, set only when the harness
states it. The UI draws approvals from data, never from harness names.

Command output (stdout of tools the agent runs) does **not** go in the event
log. While a command runs, the runner sends its newest ~4 KiB at most once a
second (`POST /api/runner/tail`); each upload replaces the command-output tail
in `command_output_tails` (Decided name, D31; Proposed delivery, P10). Viewers
see it as `tail` frames, a lossy preview. When the
command ends, the runner writes the full output to Blob, and the UI fetches it
when a user expands the item. (T3 Code rule: raw command output bypasses
orchestration events; it streams it with `subscribeCommandOutput`.)

**Decided (D57, D59):** Sandcastle is ideas only, with no dependency or
vendoring. **Proposed:** rewrite its bounded output tail and LF-only JSONL
framing, with incremental UTF-8, for Pi RPC, Codex app-server and ACP over stdio.
The caller must add a maximum line size, error/close handlers and listener
cleanup. Delta merging is optional: the runner's 100–250 ms batch may suffice.
Use source comments after these references (read 2026-12-06):
[`After sandcastle@37c2e1a3 src/boundedTail.ts`](https://github.com/mattpocock/sandcastle/blob/37c2e1a3/src/boundedTail.ts),
[`After sandcastle@37c2e1a3 src/streamLines.ts`](https://github.com/mattpocock/sandcastle/blob/37c2e1a3/src/streamLines.ts),
[`After sandcastle@37c2e1a3 src/TextDeltaBuffer.ts`](https://github.com/mattpocock/sandcastle/blob/37c2e1a3/src/TextDeltaBuffer.ts).

## Per-harness notes

These tables describe T3 Code's integrations and the harnesses' own CLI
options it uses. Hatchery's auth policy and delivery are listed [below](#auth-per-harness).
Its permission choices must follow D32, as marked in the tables.

### Claude Code

|                           |                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **How T3 Code drives it** | `query()` from `@anthropic-ai/claude-agent-sdk` (`^0.3.321` in `apps/server/package.json`), which launches the `claude` CLI. Options: `cwd`, `model`, `permissionMode`, `includePartialMessages: true`, `sessionId` (new) or `resume` (existing), `resumeSessionAt`, `canUseTool`, env, MCP servers. Source: `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`. |
| **Home**                  | `CLAUDE_CONFIG_DIR` (not `HOME`; T3 Code notes changing `HOME` hides macOS Keychain logins). T3 Code also sets `CLAUDE_CODE_ENTRYPOINT` and strips inherited parent-Claude variables (`Drivers/ClaudeHome.ts`).                                                                                                                                                              |
| **Native id**             | A UUID chosen up front and passed as `sessionId`.                                                                                                                                                                                                                                                                                                                            |
| **Session files**         | `<CLAUDE_CONFIG_DIR>/projects/<project-dir>/<session-id>.jsonl` and `<…>/<session-id>/subagents/agent-<task-id>.jsonl`. The project dir is derived from the cwd (T3 Code searches for it instead of computing it).                                                                                                                                                           |
| **Resume**                | Pass `resume: <id>`. To continue an interrupted turn, T3 Code sets `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` and `CLAUDE_CODE_RESUME_REASON=user_resume`.                                                                                                                                                                                                                      |
| **Permission modes**      | Supervised → `default`; accept edits → `acceptEdits`; auto → `auto`; full access → `bypassPermissions`; plan → `plan`. Approvals and questions come through `canUseTool`.                                                                                                                                                                                                    |
| **Auth**                  | `ANTHROPIC_API_KEY`, or `ANTHROPIC_BASE_URL` + `ANTHROPIC_AUTH_TOKEN` (router / gateway), or `CLAUDE_CODE_OAUTH_TOKEN`. File login: `<config>/.credentials.json` — **never captured**.                                                                                                                                                                                       |
| **Vercel precedent**      | `durable-harness/claude-code` (experimental) pins `@anthropic-ai/claude-agent-sdk@0.3.296` exactly. Decided (D56), Proposed snapshot install: use only the binary bundled by Agent SDK 0.3.337 (Claude Code 2.1.337); no separate CLI install.                                                                                                                               |

**Proposed (P50):** a cloned repo's `.claude/settings.json` allow rules or
allowing hooks must not bypass `canUseTool` and widen a mode (D32). Run Claude
Code with restrictive `managedSettings` (`allowManagedPermissionRulesOnly`,
`allowManagedHooksOnly`) and `settingSources: []`. The SDK declarations (read
2026-12-06, 0.3.337) say omitting `settingSources` loads every settings file,
and that CLAUDE.md loads only with `'project'`, which also loads the repo's
settings. So `[]` drops the repo's CLAUDE.md too. **Open (O26):** whether to
load it with `['project']` once a risk test proves the managed locks hold. The
SDK keeps only restrictive keys from parent `managedSettings`; which keys pass
is unverified.

### Codex

|                           |                                                                                                                                                                                                                                                                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **How T3 Code drives it** | Spawns `codex app-server -c thread_unload_delay_secs=0 <args>` and speaks JSON-RPC over stdio (`packages/effect-codex-app-server`, read for ideas only; not used in Hatchery, D56). Sends `initialize` with `experimentalApi: true`. Sources: `apps/server/src/provider/codexLaunchArgs.ts`, `Adapters/CodexAdapterV2.ts`.                     |
| **Home**                  | `CODEX_HOME`. T3 Code shares `sessions`, `archived_sessions`, `sqlite` and others, and keeps `auth.json`, `auth.lock`, `models_cache*.json` private (`Drivers/CodexHomeLayout.ts`).                                                                                                                                                            |
| **Native id**             | `thread/start` returns `thread.id`.                                                                                                                                                                                                                                                                                                            |
| **Session files**         | `<CODEX_HOME>/sessions/<yyyy>/<mm>/<dd>/rollout-*.jsonl` (or `.jsonl.zst`), `session_index.jsonl`, a state SQLite (`state_5.sqlite` at this version). Rewound histories can point to earlier rollouts (`history_base`). Source: `apps/server/src/project/AgentSessionScanner.ts`.                                                              |
| **Resume**                | `thread/resume` with `threadId` and `excludeTurns: true`. Fork: `thread/fork`.                                                                                                                                                                                                                                                                 |
| **Permission modes**      | Supervised → approval `untrusted`, sandbox `readOnly`; accept edits → `on-request`, `workspaceWrite`; auto → `on-request` with `auto_review`, `workspaceWrite`; full access → granular policy, `dangerFullAccess` (not plain `never`, which rejects some prompts).                                                                             |
| **Auth**                  | The user's own API key (injected, Proposed P12) or ChatGPT login. T3 Code also supports an **auth command**: `model_providers.<id>.auth={command,args,…}` makes Codex fetch tokens from a helper (`CodexManagedRuntime.ts`) — our token-broker option. **Trap:** the model provider id is written into rollouts; resume must use the same one. |
| **Trap**                  | Codex wants its own OS sandbox. Inside a Vercel Sandbox it may not be able to start one; Vercel's harness docs say Codex then falls back to full access inside the VM (unverified here; prove in risk test). The VM is our real boundary. Decided (D32): report the effective permission mode or reject the choice; never silently weaken it.  |

### Pi

|                           |                                                                                                                                                                                                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Default**               | The default harness for sandbox-hosted sessions (Decided, D40): it works with many model providers. Claude models through Pi need an API key (D15).                                                                                                                                                                             |
| **How T3 Code drives it** | `pi --mode rpc [--session <file>] <args> --extension <generated extension>`, newline-framed RPC over stdio (`packages/provider-pi/src/server/mcpInjection.ts`). Package `@earendil-works/pi-coding-agent`.                                                                                                                      |
| **Other interfaces**      | An in-process SDK (`createAgentSession` from `@earendil-works/pi-coding-agent`) and a one-shot JSON mode (`pi --mode json "<prompt>"`). We use RPC mode, so the runner drives Pi like the other harnesses. Pi's repo is `earendil-works/pi` (formerly `badlogic/pi-mono`).                                                      |
| **Home**                  | `PI_CODING_AGENT_DIR` for harness state; `PI_CODING_AGENT_SESSION_DIR` or `--session-dir` for harness sessions (`server/usage.ts`).                                                                                                                                                                                             |
| **Native id**             | The **session file path** (from `get_state.sessionFile`), not Pi's display UUID. So the absolute path must be identical after restore.                                                                                                                                                                                          |
| **Resume**                | `--session <path>` at start, or `{ type: "switch_session", sessionPath }`. If the session header's cwd differs, T3 Code forks into the new cwd — fixed paths avoid that.                                                                                                                                                        |
| **Permission modes**      | Enforced by a T3 Code extension hook (`harness-policy`; T3 Code calls it `client-boundary`; not OS-level). Reads allowed; edits allowed in accept-edits; else ask. T3 Code maps Auto to Supervised. Decided (D32): Hatchery must report the effective Supervised mode or reject Auto; never show Auto while running Supervised. |
| **Capabilities**          | Conversation resume yes; continue an interrupted turn without a message: no.                                                                                                                                                                                                                                                    |
| **Vercel precedent**      | `durable-harness/pi-durable` writes each Pi commit as an event in the Workflow log.                                                                                                                                                                                                                                             |

**Decided (D32, D44), Proposed implementation:** the Pi gate treats undefined,
false, cancel and timeout as deny. Never set a dialog default that allows.
Install the gate in the harness home, never the workspace (fixed paths P2;
agent delivery into the home follows P43).

### Antigravity

|                           |                                                                                                                                                                                                                                                                                                                                          |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **How T3 Code drives it** | `agy acp --gemini-dir <profile> --app-data-dir antigravity-acp`, the Agent Client Protocol over stdio (`apps/server/src/provider/antigravityAuthSupport.ts`, `provider/acp/AntigravityAcpSupport.ts`).                                                                                                                                   |
| **Env**                   | `GEMINI_HOME`, `AGY_ACP_FORCE_FILE_STORAGE=1`, `AGY_CLI_DISABLE_AUTO_UPDATE=true`.                                                                                                                                                                                                                                                       |
| **Native id**             | ACP `sessionId`.                                                                                                                                                                                                                                                                                                                         |
| **Session files**         | Under `<profile>/antigravity-acp/`: `conversations/<id>.db` (SQLite; also `-wal`, `-shm`, `-journal`), older `conversations/<id>.meta`, `brain/<id>/` (includes a transcript), `annotations/<id>.pbtxt`. Source: `provider/acp/AntigravitySessionFiles.ts`.                                                                              |
| **Resume**                | ACP `session/resume` (preferred over `session/load` to avoid history replay).                                                                                                                                                                                                                                                            |
| **Permission modes**      | default / `auto_edit` / `auto` / `yolo`, but the CLI may reject some; T3 Code falls back to `default` and enforces at the client boundary. Decided (D32): Hatchery may fall back only if the ACP permission gate enforces the selected mode's fixed policy. Report the effective mode and enforcement kind; otherwise reject the choice. |
| **Auth**                  | `GEMINI_API_KEY` / `GOOGLE_API_KEY`, or OAuth (`acp_token.json` — never captured).                                                                                                                                                                                                                                                       |
| **Trap**                  | SQLite with WAL: **quiesce before capture**. Copying only the `.db` file can lose data.                                                                                                                                                                                                                                                  |

**Proposed (D32 enforcement):** advertise form elicitation in the ACP client,
or Antigravity asks questions as plain chat text. Start its harness home with
no allow rules: existing rules can skip the permission prompt. Antigravity
provides only Allow and Deny; preserve those options (D45, P54).

## Capture rules for all adapters

**Proposed:** these capture rules; harness lifetime is **Decided (D24)**.

1. **Fixed paths.** Same cwd and same home paths in every sandbox. Do not
   rewrite paths inside harness session files.
2. **Quiesce first.** Flush files and checkpoint SQLite's WAL while the
   harness stays open between turns. If that is unsafe, close and reopen
   with native resume around capture.
3. **Allow-list, then deny-list.** Start from the paths above, prove them in
   the risk test, and always drop auth files.
4. **Symlinks.** Archive a link only if its target is inside an allowed root.
5. **Locks are not state.** Drop lock files and lock dirs from bundles.
6. **Record versions.** The harness version goes in the manifest. The SDK
   version is recorded through `harnessSnapshotId`
   (`harness_snapshots.versions`).

## Interactive vs unattended mode

**Proposed:** Hatchery sessions are **interactive**: people answer approvals and
questions. So harness adapters drive each harness through its long-lived,
two-way interface (Agent SDK, app-server JSON-RPC, Pi RPC, ACP), as T3 Code does.

Later, scheduled or triggered sessions may run **unattended**. Then the
simpler one-shot modes are enough, and Sandcastle's command builders and
JSON stream parsers are ideas only (Decided, D57); rewrite helpers under D59
(`claude --print --output-format stream-json`, `codex exec --json`,
`pi --mode json "<prompt>"`). See [Sandcastle study](./14-sandcastle-study.md).
Both are headless: Hatchery never runs a harness's terminal UI.

## Testing harness adapters

**Proposed:** copy T3 Code's method: **record real protocol traffic** from each pinned CLI
(a fixture), and replay it through the real adapter in tests. Hand-written
frames guess at wire behavior. T3 Code has replay tooling for Claude
(`apps/server/package.json` script `record:claude-replay`) and Codex
(`packages/effect-codex-app-server` replay tooling, read for ideas only; not used, D56).

## Build order (Proposed, P17)

1. Pi (phase 1; RPC mode; the default, D40).
2. Claude Code and Codex (phase 2; Agent SDK and app-server JSON-RPC).
3. Antigravity (phase 3; ACP).
4. The Hatchery harness (function-hosted, D39; phase 3 at the earliest).

## Auth per harness

**Decided (D15):** use account login where the provider supports it,
including its terms, and an API key otherwise. **Proposed:** Claude Code uses
an injected API key only. Codex uses a token broker or injected key. Pi and
Antigravity use a copied login file or injected key. Copied login files live
for the activation; such a session runs only the credential owner's turns
(Decided, D24). See
[provider credentials](./13-provider-credentials.md#which-harnesses-support-account-login-checked-2026-12-05).

**Decided (D29):** credential switches take effect in the next activation
under the [switching rules](./13-provider-credentials.md#choosing-a-credential-for-a-session).

## Open questions

- **Codex inside a microVM (Open):** confirm what Codex does when it cannot
  start its own sandbox. Offer only modes whose limits still hold if it
  falls back to full access, and report the effective mode (Decided, D32).
