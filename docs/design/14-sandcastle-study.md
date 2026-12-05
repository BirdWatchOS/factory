# 14 · Sandcastle study

The user asked whether Matt Pocock's **Sandcastle** has anything good for our
sandbox agents.

Studied at `github.com/mattpocock/sandcastle`, commit `8e75d9a`
(2026-12-04), package `@ai-hero/sandcastle` **0.18.0**, MIT license. Read by a
read-only Codex sweep; the two claims everything below depends on were
checked by hand (see [verified](#what-we-checked-by-hand)). Paths are relative
to the Sandcastle repo.

## What Sandcastle is

A TypeScript library and CLI that runs coding agents on a git repo inside a
sandbox, then brings their commits back.

- `run()` creates a sandbox, copies the repo in, runs the agent (one or more
  **iterations**), collects commits, merges them back, and tears down.
  `createSandbox()` gives a reusable handle with `run()`, `exec()`, `close()`.
- **Sandbox providers:** OS sandboxes (Bubblewrap, Seatbelt), Docker, Podman,
  and cloud ones: Daytona, E2B, Fly.io Sprites, Modal, **Vercel**.
- **Third-party harnesses** (Sandcastle calls them agent providers): Claude Code,
  Codex, Pi, OpenCode, Cursor, Copilot. No Antigravity.
- **Branch strategies:** write to `head`, `merge-to-head` via a temporary
  branch, or a named `branch`.
- Extras: setup hooks, schema-checked **structured output** (with an automatic
  repair turn), **harness sessions** (resume / fork), run logs.
- Built on Effect internally, Promise API outside. Vitest, cross-platform CI,
  real agent × sandbox checks required for changes.

## How it differs from Hatchery

The Hatchery column describes the **Proposed** runner and bundle design
(P1, P5). Running the real third-party harnesses is **Decided (D4)**.

| | Sandcastle | Hatchery |
| --- | --- | --- |
| Driver | A process on the developer's machine (or CI) that awaits the whole run | Serverless Functions + durable Workflow; a runner inside the sandbox |
| Harness mode | **Headless one-shot** per iteration: `claude --print --output-format stream-json --dangerously-skip-permissions`, `codex exec --json --dangerously-bypass-approvals-and-sandbox`, `pi -p --mode json` | **Headless, long-lived** sessions with approvals and questions answered by people (SDK / app-server / RPC, like T3 Code) |
| Events | `text`, `toolCall`, `raw` for logging; no durable delivery | Typed, numbered, durable events for live UIs |
| Code in / out | `git bundle --all` in; `format-patch` + diff + untracked files out, applied to the host machine's repo | Session branch inside the sandbox; git bundles (`workspace.bundle`, part of each session bundle) to Blob; PRs |
| Sessions | Copies harness session files between host machine and sandbox | Copies harness session files between sandbox lifetimes |

So Sandcastle solves "run an agent unattended in a box and get commits
back". Hatchery solves "a long-lived, shared, interactive session whose box
comes and goes". Different shapes, overlapping parts.

## The part that matters most: harness session transfer

Sandcastle does move harness session files in and out of sandboxes:

| Harness | Captured from (sandbox) | Restored to | Path handling |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/projects/<encoded-cwd>/<id>.jsonl` (+ subagent transcripts, best-effort) | host machine `~/.claude/projects/<encoded-host-repo>/` | Rewrites top-level `cwd` in each JSONL line. **Restore copies only the main transcript, not subagent files.** |
| Codex | `~/.codex/sessions/**/rollout-*-<id>.jsonl` | host machine `~/.codex/sessions/`, same date layout | Rewrites `cwd` and `session_meta.payload.cwd`. |
| Pi | `~/.pi/agent/sessions/` | host machine `~/.pi/agent/sessions/--<encoded-cwd>--/` | Rewrites the session header. |
| OpenCode | via `opencode export` / `import` (not raw SQLite) | — | — |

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
   and cuts names over 200 characters with a hash suffix. T3 Code searches for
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

- Uses `Sandbox.create` with git / tarball / **snapshot** sources, ports,
  resources, network policy, env, and sets `persistent: false` by default. It
  never creates snapshots itself.
- Runs commands as `sh -c` with `runCommand` and Node `Writable` streams. **It
  does not use detached commands** — the driving process stays attached for
  the whole run. (We need detached; see risk test R3 in the [roadmap](./12-roadmap.md).)
- **stdin trick:** attached commands get EOF on stdin, so it writes stdin to a
  temp file with `writeFiles()` and redirects from it.
- **Final-line flush:** the SDK may never end the output streams, so it
  flushes the last unterminated line itself and keeps bounded 64 KiB tails.
- Moves directories in as a tar, files out with `readFileToBuffer()`.
- Auth: explicit options, then `VERCEL_TOKEN` + `VERCEL_TEAM_ID` +
  `VERCEL_PROJECT_ID` (all three), else OIDC.
- Its changelog has several Vercel fixes (stdin, setup, persistence) — a list
  of traps we would otherwise find ourselves.

## Smaller useful pieces

| Piece | File | Use for Hatchery |
| --- | --- | --- |
| `TextDeltaBuffer` | `src/TextDeltaBuffer.ts` | Flushes text at newline, sentence end, 80 chars, or 50 ms idle. A ready-made policy for the runner's text batching. |
| Harness output parsers | `src/AgentProvider.ts` (`parseStreamLine` per harness) | Reference for headless JSON stream formats. Useful for a future **unattended mode** (scheduled / triggered sessions with no approvals). |
| Config overrides | `src/claudeCodeConfig.ts`, `codexConfig.ts` | How to pass settings: Claude `--settings` JSON, Codex `-c` TOML overrides; Codex `auto_review` approval mapping. Matches T3 Code's mapping. |
| Sync-out safety checks | `src/patchFileChanges.ts`, `syncOut*.ts` | Path and symlink checks when taking files out of a sandbox. Apply to our bundle restore. |
| Structured output + repair | `docs/guide/structured-output.md` | A factory step: "produce JSON matching this schema", with one repair turn if invalid. |
| Context window measure | `src/ContextWindow.ts` | Uses the last model call's input (with cache), not cumulative totals. Codex: read from the rollout. |

## Verdict

**Open (O8):** whether to use Sandcastle at all. The recommendations below
are **Proposed**, not decisions to copy code or add a dependency.

| Sandcastle part | Decision | Why |
| --- | --- | --- |
| Whole library (`run()`, `createSandbox()`) as our engine | **No** | Assumes a long-lived process on the host machine, the host machine's repo, and awaited runs. No serializable state for Workflow. Session transfer is not wired for Vercel. One-shot only, no human approvals. |
| As a dependency **inside the runner** | **Maybe, narrowly** | Its exported harness command builders, stream parsers and session transfer helpers could be called directly for an unattended mode. Weigh against adding Effect and a 0.x dependency. |
| Vercel exec edge cases (stdin file, final-line flush, bounded tails) | **Copy code** (vendored file set) | Small, proven fixes for SDK behavior. |
| `TextDeltaBuffer` | **Copy code** | Tiny, exactly what we need. |
| Session path encoding and cwd rewriting (`SessionStore.ts`) | **Copy code** (as a fallback utility) | Not needed with fixed paths; valuable for moving sessions elsewhere later. |
| Pi placement trap, subagent restore gap, OpenCode export approach | **Copy ideas** | Recorded in our harness adapter rules. |
| Structured output with repair | **Copy idea** | Later factory feature. |
| Git bundle in / patches out | **Idea only** | We keep work inside the sandbox branch and use git bundles (`workspace.bundle`, part of each session bundle). |
| Local / container sandbox providers | **Not relevant** | |

**Recommendation (O8):** do not build on Sandcastle; vendor two or three small
pieces through the [vendoring script](./11-upstream-vendoring.md) as a second
upstream (`vendor/sandcastle/`), and keep it on the reading list for harness
flag changes. Maturity is mixed but active: 0.x releases with many
compatibility and security fixes, a 59% end-to-end line-coverage floor, and
mocked Vercel unit tests.

## What we checked by hand

- Session transfer only runs with a bind-mount handle:
  `src/Orchestrator.ts` resumes only when `bindMountHandle && sessionStorage`
  (around line 442). Confirmed.
- Claude project-folder encoding with a 200-character cap and hash suffix:
  `src/SessionStore.ts` (`MAX_PROJECT_DIR_LENGTH = 200`, `encodeProjectPath`).
  Confirmed.
- Claude `--fork-session` only with `--resume`: `src/AgentProvider.ts` around
  line 2029. Confirmed.
