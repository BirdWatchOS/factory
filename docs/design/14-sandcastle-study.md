# 14 · Sandcastle study

The user asked whether Matt Pocock's **Sandcastle** has anything good for our
sandbox agents.

Studied at `github.com/mattpocock/sandcastle`, commit `8e75d9a`
(2026-12-04), package `@ai-hero/sandcastle` **0.18.0**, MIT license. Read by a
read-only Codex sweep; the two claims everything below depends on were
checked by hand (see [verified](#what-we-checked-by-hand)). Paths are relative
to the Sandcastle repo.

Re-checked at `37c2e1a3` (2026-12-05, 0.19.0) on 2026-12-06: seven
commits; none touch session transfer, harness modes, approvals,
TextDeltaBuffer or detached commands. See [references](./references.md#other-prior-art).

## What Sandcastle is

A TypeScript library and CLI that runs coding agents on a git repo inside a
sandbox, then brings their commits back.

- `run()` creates a sandbox, copies the repo in, runs the agent (one or more
  **iterations**), collects commits, merges them back, and tears down.
  `createSandbox()` gives a reusable handle with `run()`, `exec()`, `close()`.
- **Sandbox providers:** OS sandboxes (Bubblewrap, Seatbelt), Docker, Podman,
  and cloud ones: Daytona, E2B, Fly.io Sprites, Modal, **Vercel**,
  and `noSandbox()`, which runs on the host.
- **Third-party harnesses** (Sandcastle calls them agent providers): Claude Code,
  Codex, Pi, OpenCode, Cursor, Copilot. No Antigravity.
- **Branch strategies:** write to `head`, `merge-to-head` via a temporary
  branch, or a named `branch`.
- Extras: setup hooks, schema-checked **structured output** (single-iteration
  runs; optional retries through `maxRetries`, default 0, each resuming the
  same session), **harness sessions** (resume / fork), run logs.
- Built on Effect internally, Promise API outside. Vitest, cross-platform CI,
  real agent × sandbox checks required for changes.

## How it differs from Hatchery

The Hatchery column describes the **Proposed** runner and bundle design
(P1, P5). Running the real third-party harnesses is **Decided (D4)**.

|               | Sandcastle                                                                                                                                                                                                                                                                       | Hatchery                                                                                                                 |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Driver        | A process on the developer's machine (or CI) that awaits the whole run                                                                                                                                                                                                           | Serverless Functions + durable Workflow; a runner inside the sandbox                                                     |
| Harness mode  | **Headless one-shot** per iteration: by default Claude uses `--dangerously-skip-permissions`, Codex `--dangerously-bypass-approvals-and-sandbox`, Pi `-p --mode json`. Claude accepts `permissionMode`, Codex accepts an AI `auto_review` reviewer; no path lets a person answer | **Headless, long-lived** sessions with approvals and questions answered by people (SDK / app-server / RPC, like T3 Code) |
| Events        | `text`, `toolCall`, `raw` for logging; no durable delivery                                                                                                                                                                                                                       | Typed, numbered, durable events for live UIs                                                                             |
| Code in / out | `git bundle --all` in; `format-patch` + diff + untracked files out, applied to the host machine's repo                                                                                                                                                                           | Session branch inside the sandbox; git bundles (`workspace.bundle`, part of each session bundle) to Blob; PRs            |
| Sessions      | Copies harness session files between host machine and sandbox, for bind-mount providers only                                                                                                                                                                                     | Copies harness session files between sandbox lifetimes                                                                   |

So Sandcastle solves "run an agent unattended in a box and get commits
back". Hatchery solves "a long-lived, shared, interactive session whose box
comes and goes". Different shapes, overlapping parts.

## The part that matters most: harness session transfer

Sandcastle does move harness session files in and out of sandboxes:

| Harness     | Captured from (sandbox)                                                                        | Restored to                                            | Path handling                                                                                                 |
| ----------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Claude Code | `~/.claude/projects/<encoded-cwd>/<id>.jsonl` (+ subagent transcripts, best-effort)            | host machine `~/.claude/projects/<encoded-host-repo>/` | Rewrites top-level `cwd` in each JSONL line. **Restore copies only the main transcript, not subagent files.** |
| Codex       | `~/.codex/sessions/**/rollout-*-<id>.jsonl`                                                    | host machine `~/.codex/sessions/`, same date layout    | Rewrites `cwd` and `session_meta.payload.cwd`.                                                                |
| Pi          | `~/.pi/agent/sessions/`                                                                        | host machine `~/.pi/agent/sessions/--<encoded-cwd>--/` | Rewrites the session header.                                                                                  |
| OpenCode    | v1 `opencode export/import`; v2 `opencode session export/import --standalone` (not raw SQLite) | —                                                      | —                                                                                                             |

Cursor also has transfer code (its chat folder is copied as is), as does
Copilot (`events.jsonl`).

Resume flags it uses: Claude `--resume <id>`, Codex `exec resume <id>`, Pi
`--session <id>`. Fork: Claude `--fork-session`, Codex `exec fork`, Pi
`--fork`, OpenCode `--fork`.

**But:** this automatic transfer is wired **only for bind-mount sandboxes**
(local Docker / Podman / OS sandboxes). For Sandcastle's isolated sandbox providers such as
**Vercel, it does not run**: the orchestrator only transfers when it has a
bind-mount handle (`src/Orchestrator.ts`, lines ~437–462 and ~587–617). The
docs page on agent sessions reads more broadly than the code.

What we learn from it anyway (**Proposed** harness adapter and capture rules):

1. **Claude's project folder name is computable.** `encodeProjectPath()` in
   `src/SessionStore.ts` replaces every non-alphanumeric character with `-`,
   and keeps the first 200 characters and appends `-<hash>` for longer names. T3 Code searches for
   the folder instead. Either way, with **fixed paths** (our rule) the folder
   name never changes, so we need neither.
2. **Path rewriting is possible, but narrow.** Sandcastle rewrites only known
   structured `cwd` fields and leaves malformed lines alone. It is a good
   fallback if we ever must move a session to a different path (for example,
   handing a session to a desktop app). We do not rely on it.
3. **Pi trap:** a Pi session placed under another project's folder makes Pi
   ask "fork this session?", which **hangs a headless run**. And the cwd
   recorded in the session must exist. Fixed paths avoid both.
4. **Restore subagent transcripts too.** Sandcastle captures them but restores
   only the main file. Our Claude allow-list includes the
   `<session-id>/subagents/` folder.
5. **SQLite-based harnesses should export, not copy.** Sandcastle uses
   OpenCode's own export/import instead of copying its database. If
   Antigravity's conversation `.db` proves fragile to copy, look for a native
   export first.

## Sandcastle's Vercel sandbox provider

`src/sandboxes/vercel.ts`, `vercelExec.ts`, `vercelAuth.ts`. Worth reading
before we write ours:

- Since 0.19.0 it passes the installed `@vercel/sandbox` `Sandbox.create()`
  parameters through (image, source, resources, ports, timeout, networkPolicy,
  region, ...) except env and auth; `template` and `timeoutMs` now throw.
  Its peer range is `>=2.0.0 <6.0.0` (SDK 5 removed `runtime`; use `image`).
  `persistent` defaults to false because Vercel's own default snapshots on
  stop. It never calls `snapshot()`.
- Runs commands as `sh -c` with `runCommand` and Node `Writable` streams. **It
  does not use detached commands** — the driving process stays attached for
  the whole run. (We need detached; see risk test R3 in the [roadmap](./12-roadmap.md).)
- **stdin trick:** attached commands get EOF on stdin, so it writes stdin to a
  temp file with `writeFiles()` and redirects from it.
- **Final-line flush:** the SDK may never end the output streams, so it
  flushes the last unterminated line itself and keeps bounded tails of
  65,536 characters per stream (streamed exec only; buffered exec keeps the
  whole output).
- Moves directories in as a tar, files out with `readFileToBuffer()`.
- Auth: a token (option or `VERCEL_TOKEN`) needs a team id and a project id
  (option or env), or `vercel()` throws; with no token, the SDK uses OIDC.
- Its changelog has several Vercel fixes (stdin, setup, persistence) — a list
  of traps we would otherwise find ourselves.

## Smaller useful pieces

| Piece                      | File                                                   | Use for Hatchery                                                                                                                                                                                                                                                                                                               |
| -------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `TextDeltaBuffer`          | `src/TextDeltaBuffer.ts`                               | Flushes text at newline, sentence end, 80 chars, or 50 ms idle. Optional rewrite after it (D59): merge Pi's single-token deltas, one buffer per text item. The runner's 100–250 ms batch may already be enough.                                                                                                                |
| Harness output parsers     | `src/AgentProvider.ts` (`parseStreamLine` per harness) | Reference for headless JSON stream formats. Useful for a future **unattended mode** (scheduled / triggered sessions with no approvals).                                                                                                                                                                                        |
| Config overrides           | `src/claudeCodeConfig.ts`, `codexConfig.ts`            | How to pass settings: Claude `--settings` JSON, Codex `-c` TOML overrides; Codex `auto_review` approval mapping. Same reviewer as T3 Code's auto mode (on-request + auto_review), but Sandcastle sets `sandbox_mode=danger-full-access` through `codex exec -c`, while T3 uses workspaceWrite through app-server `turn/start`. |
| Sync-out safety checks     | `src/patchFileChanges.ts`, `syncOut*.ts`               | Path and symlink checks when taking files out of a sandbox. Apply to our bundle restore.                                                                                                                                                                                                                                       |
| Structured output + repair | `docs/guide/structured-output.md`                      | A factory step: "produce JSON matching this schema", with opt-in retries (`maxRetries`, default 0) that resume the same session.                                                                                                                                                                                               |
| Context window measure     | `src/ContextWindow.ts`                                 | Uses the last model call's input (with cache), not cumulative totals. Codex: read from the rollout only after session capture, so never on Vercel.                                                                                                                                                                             |
| JSONL framing              | `src/streamLines.ts`                                   | `forEachLine`: LF-only framing with incremental UTF-8, for Pi RPC, Codex app-server and ACP over stdio. Rewrite after it (D59); add a max line size, error/close handlers and listener cleanup.                                                                                                                                |
| Bounded command output     | `src/boundedTail.ts`                                   | `BoundedTail`: keeps the newest N characters, for the ~4 KiB command-output tail. Rewrite after it (D59).                                                                                                                                                                                                                      |

## Verdict

**Decided (D57):** Sandcastle is ideas only. No dependency and no
`vendor/sandcastle/`. Small helpers are rewritten with source links (D59).

| Sandcastle part                                                   | Decision                            | Why                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Whole library (`run()`, `createSandbox()`) as our engine          | **No (D57)**                        | Assumes a long-lived host process and awaited runs, with no serializable state for Workflow. Session transfer is not wired for Vercel. `run()` is one-shot with no approval channel; the only interactive path is the deprecated `interactive()` terminal UI, on local providers only. |
| As a dependency **inside the runner**                             | **No (D57)**                        | Builders and parsers come only from the root export, which loads the whole 76-file closure (Effect bundled in dist, plus `@clack/prompts`); Pi's transfer helper is not exported.                                                                                                      |
| Vercel exec edge cases                                            | **Idea only (D57)**                 | The stdin file and final-line flush. `vercelExec.ts` is attached-only, carries a runtime brand string, imports Sandcastle types, and decodes each chunk on its own.                                                                                                                    |
| `boundedTail.ts`                                                  | **Rewrite after it (D59)**          | Keeps the newest N characters for the command-output tail.                                                                                                                                                                                                                             |
| `streamLines.ts`                                                  | **Rewrite after it (D59)**          | Incremental UTF-8 and LF-only JSONL framing; the caller adds size limits and lifecycle handling.                                                                                                                                                                                       |
| `TextDeltaBuffer`                                                 | **Optional rewrite after it (D59)** | Merges Pi's single-token deltas; wrap one per text item. Merging appends in the 100–250 ms batch may be enough.                                                                                                                                                                        |
| Session path encoding and cwd rewriting (`SessionStore.ts`)       | **Idea only**                       | Not needed with fixed paths; link it if we ever build a handoff that changes paths.                                                                                                                                                                                                    |
| Pi placement trap, subagent restore gap, OpenCode export approach | **Idea only**                       | Recorded in our harness adapter rules.                                                                                                                                                                                                                                                 |
| Structured output with retries                                    | **Idea only**                       | Later factory feature (Proposed).                                                                                                                                                                                                                                                      |
| Git bundle in / patches out                                       | **Idea only**                       | We keep work inside the sandbox branch and use git bundles (`workspace.bundle`, part of each session bundle).                                                                                                                                                                          |
| Local / container sandbox providers                               | **Not relevant**                    |                                                                                                                                                                                                                                                                                        |

**Decided (D57, D59):** Sandcastle code is rewritten, never vendored.
**Proposed:** when `packages/runner` gets runtime code, rewrite
`src/boundedTail.ts` and `src/streamLines.ts`, optionally `src/TextDeltaBuffer.ts`:
about 200 lines with no imports. Use `// After sandcastle@37c2e1a3 <path>`
links. The runner package exists today with protocol types and a vendored
helper (D60); these rewrites are still planned.

Keep Sandcastle on the reading list for harness flag changes. Maturity is
mixed but active: now 0.19.0, with many compatibility and security fixes, a
59% end-to-end line-coverage floor, and mocked Vercel unit tests.

## What we checked by hand

- Session transfer only runs with a bind-mount handle:
  `src/Orchestrator.ts` resumes only when `bindMountHandle && sessionStorage`
  (around line 442). Confirmed.
- Claude project-folder encoding keeps the first 200 characters and appends
  `-<hash>` for longer names:
  `src/SessionStore.ts` (`MAX_PROJECT_DIR_LENGTH = 200`, `encodeProjectPath`).
  Confirmed.
- Claude `--fork-session` only with `--resume`: `src/AgentProvider.ts` around
  line 2029. Confirmed.
- Re-check on 2026-12-06 at `37c2e1a3`: the bind-mount gates in
  `src/Orchestrator.ts` are unchanged, and `src/sandboxes/vercel*.ts` never
  sets `detached`.
