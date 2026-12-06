# 04 · Sandbox and session lifecycle

This is the heart of Hatchery. It answers four questions:

1. What is inside a sandbox when it starts?
2. How long does a sandbox live?
3. What do we save when it stops, and where?
4. How do we put a session back into a new sandbox so the agent can resume?

Vercel facts below were read from the Vercel docs on 2026-12-05. See
[references](./references.md). Things we have not tested yet are marked
**(verify in risk test)**.

## Decided by the user

- Each session has its own sandbox. A sandbox never serves two sessions.
- A new session's sandbox starts from a snapshot that already has the
  third-party harnesses installed.
- The harness writes its harness session files inside the sandbox. We capture
  them and bring them back when the session is active again.

## The layers

**Proposed (P3):** the layer layout below. The harness snapshot is
**Decided (D5)**; its per-region build is Proposed.

A running session sandbox is built from four layers. Each layer changes at a
different speed.

![Four stacked layers: L0 base image, L1 harness snapshot, L2 project snapshot (phase 2), L3 session bundle, under the running session sandbox](images/sandbox-layers.png)
_Figure: the lower three layers are Vercel images and snapshots that change
rarely. The top layer, the session bundle, is ours: it lives in Blob and
changes after each turn that ran._

| Layer               | Where it lives                       | Built by                             | Status                                                                           |
| ------------------- | ------------------------------------ | ------------------------------------ | -------------------------------------------------------------------------------- |
| L0 base image       | Vercel registry                      | Vercel                               | Proposed (P3)                                                                    |
| L1 harness snapshot | Vercel snapshot, one per region      | our `buildHarnessSnapshot` workflow  | Decided (snapshot with harnesses, D5); Proposed (per region, build workflow, P3) |
| L2 project snapshot | Vercel snapshot, one per project+ref | our `buildProjectSnapshot` workflow  | Proposed (phase 2)                                                               |
| L3 session bundle   | Blob storage + a row in Postgres     | the runner, after each turn that ran | Proposed (P1)                                                                    |

### L1 · The harness snapshot

The harness snapshot is a Vercel snapshot taken from a prepared sandbox with
everything a session needs that does **not** depend on the project:

- The third-party harnesses, each at a pinned version: `claude` (Claude Code),
  `codex`, `pi`, and `agy` (Antigravity). Pinned, because a session file written by one
  version must be readable by the version that resumes it.
- The **hatchery runner** (`packages/runner`, see
  [harness adapters](./05-harness-adapters.md)). The control plane reaches the harness only through the runner
  (Proposed, P5).
- Tools agents expect: `git`, `gh`, `rg`, `jq`, `zstd`, build tools.
- Fixed directories, created empty (see [fixed paths](#fixed-paths)).
- No secrets. No auth files. No repo.

**Today (Decided, D60):**
[`infra/harness-snapshot/versions.json`](../../infra/harness-snapshot/versions.json)
exists. Checked against the repo on 2026-12-06: Agent SDK 0.3.337 (bundled
Claude Code 2.1.337), Codex 0.174.0, Pi 1.8.0 and Antigravity `agy` 1.5.16.
`packages/runner` has protocol types, dependencies and a vendored diff helper;
its runtime and the snapshot install script are still planned.
See [harness snapshot guide](../server/harness-snapshot.md).

**Proposed (P53):** pin the Vercel managed base image by digest and record it
with the harness versions. The universal image ships coding agents updated
nightly, so our pinned harnesses must come first on `PATH`.

How it is built (**Proposed, P3, P53**):

1. A `buildHarnessSnapshot` workflow creates a sandbox from `vercel/sandbox/universal` pinned by digest,
   with `persistent: false`.
2. It runs the planned `infra/harness-snapshot/install.sh`, which installs pins
   from the existing `infra/harness-snapshot/versions.json`. Claude Code comes
   only from the Agent SDK's bundled binary, with no separate CLI install (D56).
3. It runs a smoke test: check which binary runs and its version for each harness,
   then check that the runner starts.
4. It calls `sandbox.snapshot({ expiration: 0 })` (never expires). The sandbox
   stops by itself.
5. It writes a `harness_snapshots` row: `vercel_snapshot_id`, region, base-image digest,
   harness versions, install script hash, created time.
6. New activations use the newest `ready` harness snapshot in their region. Old
   harness snapshots stay until no session bundle points at them (see
   [harness upgrades](#harness-upgrades)).

Snapshots are per region. A snapshot used in another region fails with
`snapshot_region_mismatch`. So we build one harness snapshot per region we run
in. Phase 1 runs in one region. **(Proposed: `iad1`, close to the model APIs.
P21.)**

### L2 · The project snapshot (phase 2)

Cloning a big repo and installing its dependencies can take minutes. A project
snapshot is the harness snapshot plus the repo cloned at a known commit and the
project's setup script already run. A session for that project starts from it
and only needs a `git fetch` to catch up.

We skip this in phase 1, measure start time, and add it if needed.

### L3 · The session bundle

A session bundle is what we save at the end of each turn that ran
(**Proposed, P1**). It is small, it is
ours, and it does not depend on Vercel snapshots. See
[what we capture](#what-we-capture).

## Fixed paths

A session file often contains absolute paths. Claude Code, for example, names
its project folder after the working directory. If the workspace moves, the
harness cannot find its own history. So **every sandbox uses the same paths**:

| Path                               | Holds                                                           | Captured?            |
| ---------------------------------- | --------------------------------------------------------------- | -------------------- |
| `/vercel/sandbox/workspace`        | The repo checkout. The agent's `cwd`.                           | As a git bundle      |
| `/vercel/sandbox/home/claude`      | `CLAUDE_CONFIG_DIR` for Claude Code                             | Allow-list only      |
| `/vercel/sandbox/home/codex`       | `CODEX_HOME` for Codex                                          | Allow-list only      |
| `/vercel/sandbox/home/pi`          | `PI_CODING_AGENT_DIR`; Pi `--session-dir` below it              | Allow-list only      |
| `/vercel/sandbox/home/antigravity` | `GEMINI_HOME` (from T3 Code; verify in risk test)               | Allow-list only      |
| `/vercel/sandbox/attachments`      | Files the user uploaded for this session                        | No (already in Blob) |
| `/vercel/sandbox/runner`           | Runner state: `runnerSeq` counter, harness input ids seen, logs | No; activation-local |

Sandcastle (ideas only, Decided D57; see [14](./14-sandcastle-study.md)) shows what happens without
fixed paths: it has to rewrite `cwd` fields inside Claude, Codex and Pi
session files, and a Pi session placed under the wrong folder makes Pi ask
"fork this session?", which hangs a headless run.

Paths are **Proposed**. The exact root (`/vercel/sandbox`) follows the managed
image's default working directory (`/vercel`). Two rules matter more than the
names:

1. The paths never change between sandboxes, harness versions, or regions.
2. Attachments stay outside the workspace. (A T3 Code rule: never copy uploads
   into the project tree, so they cannot slip past the agent's sandbox rules
   or end up in a commit.)

T3 Code already points each harness at its own home this way. It sets
`CLAUDE_CONFIG_DIR` rather than changing `HOME` for Claude Code
(`apps/server/src/provider/Drivers/ClaudeHome.ts`), keeps Codex state under
`CODEX_HOME` (`apps/server/src/provider/Drivers/CodexHomeLayout.ts`), and passes
`--session-dir` to Pi (`packages/provider-pi/src/server/mcpInjection.ts`).

## What we capture

![Capture in sandbox A (allow-listed harness session files to harness.tar.zst, git checkpoint to workspace.bundle, manifest.json) to Blob and Postgres, then restore steps a to e in a new sandbox B](images/capture-restore.png)
_Figure: at the end of each turn that ran, the runner captures the harness's own session files and a
git bundle of the workspace. A fresh sandbox unpacks them into the same fixed
paths, and the harness resumes natively._

**Proposed (P1):** at the end of every turn that ran, the runner writes one
bundle with three parts. **Decided (D25), Proposed (P11):** turn end and saving are separate, and
the next turn normally waits for saving under the
[turn state machines](./07-data-model.md#turns-and-the-timeline).

### 1. Harness state (`harness.tar.zst`)

Only the files the harness needs to resume. Each adapter declares an
**allow-list** and a **deny-list**. Auth files are always denied.

| Harness     | Capture (allow-list)                                                                                                                                                                                                               | Never capture (deny-list)                                                                                     |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Claude Code | `projects/<project-dir>/<session-id>.jsonl` and the folder `projects/<project-dir>/<session-id>/` (subagent transcripts in `subagents/agent-<task-id>.jsonl`). Possibly `todos/`, `plans/`, file history **(verify in risk test)** | `.credentials.json`, caches, logs, `shell-snapshots/`, lock files                                             |
| Codex       | `sessions/<yyyy>/<mm>/<dd>/rollout-*.jsonl[.zst]` (plus earlier rollouts a rewound thread points to), `archived_sessions/`, `session_index.jsonl`, the state SQLite (`state_5.sqlite` at T3 Code's pinned version)                 | `auth.json`, `auth.lock`, `models_cache*.json`, `cache/`, `logs/`, `thread-writer-locks/`, `mcp-oauth-locks/` |
| Pi          | The session file whose **absolute path** is Pi's harness session id, and its fork/history siblings in the session dir                                                                                                              | Any auth or token file (inventory unknown: verify against the pinned Pi version)                              |
| Antigravity | Under `<profile>/antigravity-acp/`: `conversations/<id>.db` with its `-wal` / `-shm` / `-journal` files (quiesce first), `conversations/<id>.meta` (older versions), `brain/<id>/`, `annotations/<id>.pbtxt`                       | `acp_token.json`, keyring markers                                                                             |

Evidence from T3 Code (paths relative to `_references/t3code`):

- Claude transcript layout: `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`
  (transcript discovery and subagent paths).
- Codex: `apps/server/src/provider/Drivers/CodexHomeLayout.ts`
  (`KNOWN_SHARED_DIRECTORIES`, `PRIVATE_ENTRY_NAMES`) and
  `apps/server/src/project/AgentSessionScanner.ts` (rollouts, index, SQLite).
- Pi: `packages/provider-pi/src/server/adapter.ts` (session file path as the harness session id).
- Antigravity: `apps/server/src/provider/acp/AntigravitySessionFiles.ts`.

T3 Code never exports these files itself: it leaves them on the user's machine.
Our allow-lists are therefore built from T3 Code's **readers**, and must be proven
by a real round trip. Per-harness detail is in
[harness adapters](./05-harness-adapters.md).

**Risk test method:** run each harness for two turns in a sandbox, then diff its
home folder before and after (`find -newer`). Everything that changed is a
candidate. Then delete everything except the candidates in a fresh sandbox and
check that native resume still works. That gives the smallest allow-list that
is proven, not guessed.

### 2. Workspace changes (`workspace.bundle`)

We do not tar the repo. We use git, the way T3 Code does checkpoints:

1. Stage everything into a **temporary index** (never the user's index):
   `GIT_INDEX_FILE=/tmp/idx git read-tree HEAD && GIT_INDEX_FILE=/tmp/idx git add --all -- :/`.
2. `git write-tree`, then `git commit-tree` with `HEAD` as parent.
3. Point a hidden ref at it: `refs/hatchery/checkpoints/<turnId>`.
   Hidden refs never add commits to the user's branch.
4. Also record the **real index** as a tree (`git write-tree` with the normal
   index) under `refs/hatchery/index/<turnId>`, so staged vs unstaged changes
   survive. (T3 Code's handoff loses this distinction; we keep it cheaply.)
5. `git bundle create workspace.bundle` with the current branch, both hidden
   refs, and everything not reachable from the base commit.

So the bundle holds commits the agent made, plus one checkpoint commit for
uncommitted and untracked work. Ignored files (`node_modules`, `.env`, build
output) are not in it. The project setup script rebuilds them.

This is almost exactly T3 Code's `HandoffGit.pack`
(`apps/server/src/peer/handoff/HandoffGit.ts`), which moves a thread's
workspace between machines. T3 Code refuses bundles over 50 MiB and repos with
submodules or LFS pointers. We start with the same limits and lift them
only when a real project needs it. **(Proposed)**

Also record in the manifest any git state that a bundle cannot carry: an
in-progress merge or rebase. Phase 1 rule: if a merge or rebase is in progress
at turn end, record it and warn; do not try to restore it.

The same checkpoint ref gives us **per-turn diffs** for the UI and **rollback**
later. T3 Code captures a checkpoint the same way at each turn end
(`apps/server/src/checkpointing/CheckpointStore.ts`).

### 3. Manifest (`manifest.json`)

```jsonc
{
  "sessionId": "ses_…",
  "turnId": "turn_…",
  "ordinal": 12, // bundle number in this session
  "harness": { "kind": "claudeCode", "version": "x.y.z", "harnessSessionId": "…" },
  "harnessSnapshotId": "hsnap_…", // what the files were written with
  "paths": { "workspace": "/vercel/sandbox/workspace", "home": "/vercel/sandbox/home/claude" },
  "git": {
    "baseCommit": "…",
    "branch": "hatchery/ses_…",
    "head": "…",
    "checkpointRef": "refs/hatchery/checkpoints/turn_…",
    "indexRef": "refs/hatchery/index/turn_…",
  },
  "files": {
    "harness.tar.zst": { "bytes": 0, "sha256": "…" },
    "workspace.bundle": { "bytes": 0, "sha256": "…" },
  },
}
```

### Where bundles go

- **Blob storage**, private: `sessions/<sessionId>/bundles/<ordinal>/…`.
  **(Proposed: private storage, P16. Open: store, O9; leaning Vercel Blob,
  with Amazon S3 / Cloudflare R2 as alternatives if we want lifecycle rules.)**
- **Postgres** `session_bundles` row: keys, sizes, hashes, harness version,
  harness snapshot id. The session row points at its latest good bundle.
- The runner uploads straight to Blob with a **short-lived upload token scoped
  to that one path**, issued by our API for that turn. A Vercel Function
  request body is too small to relay large bundles, and the sandbox never
  holds a store-wide token.
- Keep the last N bundles per session (Proposed: 20) plus the first. Older
  ones are deleted by the `bundleCleanup` workflow.

### Why capture at every turn end, not only at stop?

- **A sandbox can die without warning**: timeout, crash, a region problem.
  A capture that only runs "on stop" is lost then.
- **Turn end is a clean moment.** The runner makes files safe to copy under
  the [quiesce rules](./05-harness-adapters.md#capture-rules-for-all-adapters)
  (Decided, D24). The workspace matches what the agent said it did.
- **Each bundle is a restore point.** Rollback to turn N is "restore bundle N".
- It costs little: harness state is usually megabytes, and the git bundle only
  holds new objects.

**Decided (D22), Proposed (P7):** a mid-turn sandbox loss offers a manual
retry under the [lost-turn rules](./06-orchestration.md#lost-turns).

## Restore

Restoring a session into a fresh sandbox (**Proposed**, with native
open / resume timing **Decided, D24**):

```mermaid
sequenceDiagram
  participant WF as Session workflow (step)
  participant SB as Vercel Sandbox
  participant BL as Blob
  participant GH as Git host
  WF->>SB: Sandbox.create({ source: { type: snapshot, snapshotId: harnessSnapshot.vercelSnapshotId }, timeout, networkPolicy, env })
  WF->>SB: runner restore --manifest <signed URLs>
  SB->>GH: git clone --filter=blob:none at manifest.git.baseCommit (injected token)
  SB->>BL: download workspace.bundle, harness.tar.zst (signed URLs)
  SB->>SB: git fetch bundle, check out branch, restore checkpoint tree + saved index
  SB->>SB: run project setup script (install deps)
  SB->>SB: untar harness state into fixed home paths, verify sha256
  SB->>SB: open harness, resume harness session (e.g. Claude Agent SDK query with resume: id)
  SB-->>WF: session.ready via API { harnessVersion, harnessSession, capabilities, permissionMode, permissionEnforcement }
  Note over WF,SB: The turn then starts through harness input: the runner long-polls the API, gets the message, waits for its consumed ack to succeed, and sends it to the already-open harness. See the turn sequence in 01.
```

Notes:

- `Sandbox.create` resolves only after the snapshot restore finishes (Vercel
  changelog, 2026-10-08). A GitHub report says create-from-snapshot takes about
  9 s since late September 2026 (vercel/sandbox#361, closed "not planned").
  Budget for **10–15 s** before the runner is up, plus clone and install.
- Restoring the checkpoint "as uncommitted changes": check out the branch head,
  write the checkpoint tree (`refs/hatchery/checkpoints/<turnId>`) into the
  working tree, then load the saved index with
  `git read-tree refs/hatchery/index/<turnId>`. Staged and unstaged changes
  come back as they were, so the agent sees the same `git status` it left.
- If a bundle fails its hash check, try the previous bundle and tell the user
  which turn we fell back to.

## Sandbox lifetime: stopped, ready, running

**Decided (D23):** a sandbox belongs to one activation under the
[lease lifecycle](./06-orchestration.md#steps-and-waits).

![State diagram: No sandbox, Starting, Restoring, Ready, Running, Saving, Stopping, and Lost; Starting can go straight to Stopping with no sandbox if the credential is invalid; the activation ends on lease release or expiry](images/activation-states.png)
_Figure: the sandbox runs turns until the idle timeout; its activation
follows the [lease lifecycle](./06-orchestration.md#steps-and-waits) (Decided, D23)._

![Gantt chart: activation 1 on Monday evening with turns 1 and 2 and two bundles saved, a night with no sandbox, activation 2 on Tuesday morning restoring bundle 2 and running turn 3](images/session-timeline.png)
_Figure: one session over two days. Sandboxes come and go, at most one per activation;
the session stays in Postgres and Blob, and turn 3 the next morning remembers
turns 1 and 2._

- **Idle timeout** (`idleTtl`; Proposed, P4: 10 minutes, set per project). A follow-up message in
  that window skips the restore under the
  [harness lifetime rules](./05-harness-adapters.md#the-runner) (Decided, D24).
  Idle cost is small: memory is billed while the
  sandbox runs, CPU is not billed while idle. At 2 vCPU / 4 GB, ten idle
  minutes cost about $0.014 at Pro rates.
- **Sandbox timeout.** The default is 5 minutes, which is too short. The
  workflow sets the timeout at create time and calls `extendTimeout` before
  each turn (on [direct start](./06-orchestration.md#waking-a-session), right
  after the turn starts; the API takes that path only with at least 5 minutes
  left). Each time, it stores the new deadline on the activation row.
  Maximum sandbox lifetime is 24 hours on Pro and 45 minutes on Hobby, so
  **Proposed (P22): we need Pro**.
- **Stop.** After `idleTtl`, the workflow checks that the last bundle is
  current, using `beginStop` under the same session-row lock as direct start
  (Proposed, P25), then calls `sandbox.stop()` and records CPU time and network
  transfer from its result.
- **Lifecycle webhooks** (Pro): `sandbox.session.expiring` (default 1 minute
  before timeout) and `sandbox.session.stopped` (with stop reason `requested`,
  `snapshot`, `timeout`, `exited` or `error`). We subscribe so an unexpected
  stop wakes the session workflow at once, rather than waiting for a heartbeat
  to go missing.

## Why not just use Vercel's persistent sandboxes?

Vercel can do part of this for us. We looked at three designs.

| Design                                | How it works                                                                                                                                  | For                                                                                                                                        | Against                                                                                                                                                                                                                                         |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Persistent sandbox per session** | Name the sandbox after the session. Vercel snapshots the whole filesystem on stop and restores it on the next call (default).                 | No capture code. `node_modules` survives. Resume by name.                                                                                  | Old sessions stay on the old harness snapshot, so harness upgrades never reach them. Snapshots are tied to one region and expire (30 days by default). We pay to store whole filesystems. We cannot read, move or hand off the state ourselves. |
| **B. A Drive per session**            | Mount a Vercel Drive at the workspace and harness homes. Drives outlive sandboxes. Only one sandbox can mount a Drive read-write at a time.   | Works with a new harness snapshot. The one-writer rule is a free session lock. Vercel's `durable-harness` uses a Drive at `/workspace`.    | A newer product (`@vercel/drives`). One region. Up to 4 mounts. Network-drive speed for `git` and `node_modules` is unknown. Still opaque to us.                                                                                                |
| **C. Our own bundles (this doc)**     | Capture harness session files + a git bundle at the end of each turn that ran. Restore into a fresh sandbox from the newest harness snapshot. | Portable across regions and harness snapshot versions. Inspectable. A restore point per turn. Could hand a session to a desktop app later. | We write and test the capture and restore code. A fresh restore pays for clone and install.                                                                                                                                                     |

**Proposed:** C is the source of truth, because it is what the user asked for
and it is the only design that keeps sessions portable and lets harness
upgrades reach old sessions. Session sandboxes use `persistent: false`.

**Proposed (P1):** no per-session Vercel Drive cache now.
**Later, if restores are too slow:** add A or B as a **cache**, never as
the source of truth. For example: if a session's persistent sandbox still
exists and was built from the current harness snapshot, resume it by name; else
restore from the bundle. Measure first. Two restore paths double the testing.

## Harness upgrades

**Proposed:** upgrade through a new harness snapshot.

1. New activations use the newest harness snapshot.
2. A `stopped` session restores into a fresh sandbox created from the newest
   harness snapshot too. The manifest records which version wrote the files.
3. Resume compatibility and fallback follow the
   [harness adapter rules](./05-harness-adapters.md#the-runner) (Decided, D24;
   Proposed compatibility checks).

## Cost sketch (Pro, `iad1`, 2026-12 prices)

One 30-minute active turn on 2 vCPU / 4 GB at 10% CPU, plus a 10-minute idle
tail:

| Item                                       | Cost                                     |
| ------------------------------------------ | ---------------------------------------- |
| Active CPU: 2 vCPU × 0.5 h × 10% × $0.128  | ≈ $0.013                                 |
| Memory: 4 GB × 0.67 h × $0.0212            | ≈ $0.057                                 |
| Sandbox creation                           | ≈ $0                                     |
| Bundle storage: 50 MB × 20 bundles in Blob | small                                    |
| Model tokens                               | **dominant**, paid to the model provider |

The sandbox is cheap. Model usage dominates. Harness snapshot storage is
$0.08/GB-month per region.

## Risk tests to run before building

1. **Resume proof per harness.** Two turns → capture allow-list → new sandbox
   → restore → third turn resumes with full memory. Do this for Pi first, then
   Claude Code and Codex (Proposed, P17).
2. **Start timing.** Create from harness snapshot → runner ready → clone a real
   Birdwatch repo → install → first token. Gives the number that decides
   whether we need L2 project snapshots.
3. **Detached command survival.** Does a `runCommand({ detached: true })`
   process keep running across workflow steps? Does `command.logs()` replay
   from the start when re-attached? (Not stated in the docs.)
4. **Bundle size.** Measure harness state and git bundle size after 20 turns
   on a real repo.
