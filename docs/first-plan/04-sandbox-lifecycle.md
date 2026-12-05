# 04 · Sandbox and session lifecycle

This is the heart of Hatchery. It answers four questions:

1. What is inside a sandbox when it starts?
2. How long does a sandbox live?
3. What do we save when it stops, and where?
4. How do we put a session back into a new sandbox so the agent can resume?

Vercel facts below were read from the Vercel docs on 2026-12-05. See
[references](./references.md). Things we have not tested yet are marked
**(verify in spike)**.

## Decided by the user

- Each session has its own sandbox. A sandbox never serves two sessions.
- A new session's sandbox starts from a snapshot that already has the agent
  harnesses installed.
- The agent writes session files inside the sandbox. We capture them and
  bring them back when the session is active again.

## The layers

A running session sandbox is built from four layers. Each layer changes at a
different speed.

![Four stacked layers: L0 base image, L1 golden snapshot, L2 project snapshot (phase 2), L3 session bundle, under the running session sandbox](images/sandbox-layers.png)
*Figure: the lower three layers are Vercel images and snapshots that change
rarely. The top layer, the session bundle, is ours: it lives in Blob and
changes every turn.*

| Layer               | Where it lives                       | Built by                          | Status                 |
| ------------------- | ------------------------------------ | --------------------------------- | ---------------------- |
| L0 base image       | Vercel registry                      | Vercel                            | Proposed (P3)          |
| L1 golden snapshot  | Vercel snapshot, one per region      | our `build-golden` workflow       | Decided (snapshot with harnesses, D5); Proposed (per region, build workflow, P3) |
| L2 project snapshot | Vercel snapshot, one per project+ref | our `build-project-image` workflow | Proposed (phase 2)     |
| L3 session bundle   | Blob storage + a row in Postgres     | the runner, at each turn end      | Proposed               |

### L1 · The golden snapshot

The golden snapshot is a stopped sandbox with everything a session needs that
does **not** depend on the project:

- The harness CLIs, each at a pinned version: `claude` (Claude Code), `codex`,
  `pi`, and the Antigravity CLI. Pinned, because a session file written by one
  version must be readable by the version that resumes it.
- The **hatchery runner** (`packages/runner`, see
  [harness adapters](./05-harness-adapters.md)). It is the only process our
  workflow talks to.
- Tools agents expect: `git`, `gh`, `rg`, `jq`, `zstd`, build tools.
- Fixed directories, created empty (see [fixed paths](#fixed-paths)).
- No secrets. No auth files. No repo.

How it is built (**Proposed**):

1. A `build-golden` workflow creates a sandbox from `vercel/sandbox/universal`
   with `persistent: false`.
2. It runs an install script from this repo (`infra/golden/install.sh`), which
   installs pinned versions read from `infra/golden/versions.json`.
3. It runs a smoke test: each harness prints its version; the runner starts.
4. It calls `sandbox.snapshot({ expiration: 0 })` (never expires). The sandbox
   stops by itself.
5. It writes a `golden_images` row: snapshot id, region, harness versions,
   install script hash, created time.
6. New sessions use the newest `ready` golden image in their region. Old
   golden images stay until no session bundle points at them (see
   [harness upgrades](#harness-upgrades)).

Snapshots are per region. A snapshot used in another region fails with
`snapshot_region_mismatch`. So we build one golden snapshot per region we run
in. Phase 1 runs in one region. **(Proposed: `iad1`, close to the model APIs.
Open.)**

### L2 · The project snapshot (phase 2)

Cloning a big repo and installing its dependencies can take minutes. A project
snapshot is the golden snapshot plus the repo cloned at a known commit and the
project's setup script already run. A session for that project starts from it
and only needs a `git fetch` to catch up.

We skip this in phase 1, measure cold start, and add it if needed.

### L3 · The session bundle

A session bundle is what we save at the end of each turn. It is small, it is
ours, and it does not depend on Vercel snapshots. See
[what we capture](#what-we-capture).

## Fixed paths

A session file often contains absolute paths. Claude Code, for example, names
its project folder after the working directory. If the workspace moves, the
agent cannot find its own history. So **every sandbox uses the same paths**:

| Path                              | Holds                                            | Captured?           |
| --------------------------------- | ------------------------------------------------ | ------------------- |
| `/vercel/sandbox/workspace`       | The repo checkout. The agent's `cwd`.            | As a git bundle     |
| `/vercel/sandbox/home/claude`     | `CLAUDE_CONFIG_DIR` for Claude Code              | Allow-list only     |
| `/vercel/sandbox/home/codex`      | `CODEX_HOME` for Codex                           | Allow-list only     |
| `/vercel/sandbox/home/pi`         | `PI_CODING_AGENT_DIR`; Pi `--session-dir` below it | Allow-list only   |
| `/vercel/sandbox/home/antigravity` | Antigravity's home (exact env var: verify in spike) | Allow-list only |
| `/vercel/sandbox/attachments`     | Files the user uploaded for this session         | No (already in Blob) |
| `/vercel/sandbox/runner`          | Runner state: event cursor, inbox cursor, logs   | Cursor only         |

Sandcastle (see [14](./14-sandcastle-study.md)) shows what happens without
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

![Capture in sandbox A (allow-listed harness files to harness.tar.zst, git checkpoint to workspace.bundle, manifest.json) to Blob and Postgres, then restore steps a to e in a new sandbox B](images/capture-restore.png)
*Figure: at every turn end the runner saves the harness's own session files and a
git bundle of the workspace. A fresh sandbox unpacks them into the same fixed
paths, and the harness resumes natively.*

At the end of every turn, the runner writes one bundle with three parts.

### 1. Harness state (`harness.tar.zst`)

Only the files the harness needs to resume. Each adapter declares an
**allow-list** and a **deny-list**. Auth files are always denied.

| Harness     | Capture (allow-list)                                                                     | Never capture (deny-list)                                    |
| ----------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Claude Code | `projects/<project-dir>/<session-id>.jsonl` and the folder `projects/<project-dir>/<session-id>/` (subagent transcripts in `subagents/agent-<task-id>.jsonl`). Possibly `todos/`, `plans/`, file history **(verify in spike)** | `.credentials.json`, caches, logs, `shell-snapshots/`, lock files |
| Codex       | `sessions/<yyyy>/<mm>/<dd>/rollout-*.jsonl[.zst]` (plus earlier rollouts a rewound thread points to), `archived_sessions/`, `session_index.jsonl`, the state SQLite (`state_5.sqlite` at T3 Code's pinned version) | `auth.json`, `auth.lock`, `models_cache*.json`, `cache/`, `logs/`, `thread-writer-locks/`, `mcp-oauth-locks/` |
| Pi          | The session file whose **absolute path** is Pi's native id, and its fork/history siblings in the session dir | Any auth or token file (inventory unknown: verify against the pinned Pi version) |
| Antigravity | Under `<profile>/antigravity-acp/`: `conversations/<id>.db` with its `-wal` / `-shm` / `-journal` files (quiesce first), `conversations/<id>.meta` (older versions), `brain/<id>/`, `annotations/<id>.pbtxt` | `acp_token.json`, keyring markers |

Evidence from T3 Code (paths relative to `_references/t3code`):

- Claude transcript layout: `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`
  (transcript discovery and subagent paths).
- Codex: `apps/server/src/provider/Drivers/CodexHomeLayout.ts`
  (`KNOWN_SHARED_DIRECTORIES`, `PRIVATE_ENTRY_NAMES`) and
  `apps/server/src/project/AgentSessionScanner.ts` (rollouts, index, SQLite).
- Pi: `packages/provider-pi/src/server/adapter.ts` (session file path as native id).
- Antigravity: `apps/server/src/provider/acp/AntigravitySessionFiles.ts`.

T3 Code never exports these files itself: it leaves them on the host. Our
allow-lists are therefore built from T3 Code's **readers**, and must be proven
by a real round trip. Per-harness detail is in
[harness adapters](./05-harness-adapters.md).

**Spike method:** run each harness for two turns in a sandbox, then diff its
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
  "seq": 12,                          // bundle number in this session
  "harness": { "kind": "claudeCode", "version": "x.y.z", "nativeSessionId": "…" },
  "goldenImageId": "gold_…",          // what the files were written with
  "paths": { "workspace": "/vercel/sandbox/workspace", "home": "/vercel/sandbox/home/claude" },
  "git": { "baseCommit": "…", "branch": "hatchery/ses_…", "head": "…", "checkpointRef": "refs/hatchery/checkpoints/turn_…" },
  "files": { "harness.tar.zst": { "bytes": 0, "sha256": "…" }, "workspace.bundle": { "bytes": 0, "sha256": "…" } }
}
```

### Where bundles go

- **Blob storage**, private: `sessions/<sessionId>/bundles/<seq>/…`.
  **(Proposed: Vercel Blob. Open: S3 / R2 if we want lifecycle rules.)**
- **Postgres** `session_bundles` row: keys, sizes, hashes, harness version,
  golden image id. The session row points at its latest good bundle.
- The runner uploads straight to Blob with a **short-lived upload token scoped
  to that one path**, issued by our API for that turn. A Vercel Function
  request body is too small to relay large bundles, and the sandbox never
  holds a store-wide token.
- Keep the last N bundles per session (Proposed: 20) plus the first. Older
  ones are deleted by a cleanup workflow.

### Why capture at every turn end, not only at stop?

- **A sandbox can die without warning**: timeout, crash, a region problem.
  A capture that only runs "on stop" is lost then.
- **Turn end is a clean moment.** The harness has flushed its transcript. The
  workspace matches what the agent said it did.
- **Each bundle is a restore point.** Rollback to turn N is "restore bundle N".
- It costs little: harness state is usually megabytes, and the git bundle only
  holds new objects.

If the sandbox dies **mid-turn**, we lose the partial turn. On restore, the
agent resumes from the end of the last turn, and the UI marks the turn
**lost**, with a **Retry** button. We never retry it on our own (P7). That is honest and simple.

## Restore

Restoring a session into a fresh sandbox:

```mermaid
sequenceDiagram
  participant WF as Session workflow (step)
  participant SB as Vercel Sandbox
  participant BL as Blob
  participant GH as Git host
  WF->>SB: Sandbox.create({ source: { type: snapshot, snapshotId: golden }, timeout, networkPolicy, env })
  WF->>SB: runner restore --manifest <signed URLs>
  SB->>GH: git clone --filter=blob:none at manifest.git.baseCommit (brokered token)
  SB->>BL: download workspace.bundle, harness.tar.zst (signed URLs)
  SB->>SB: git fetch bundle, check out branch, restore checkpoint tree + saved index
  SB->>SB: run project setup script (install deps)
  SB->>SB: untar harness state into fixed home paths, verify sha256
  SB-->>WF: session.ready via API { harnessVersion, nativeSessionId }
  Note over WF,SB: The turn then starts through the inbox: the runner long-polls the API, gets the message, and resumes the harness natively (e.g. claude --resume id). See the turn sequence in 01.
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

## Sandbox lifetime: cold, warm, running

A session's sandbox is not kept forever. It lives for one **activation**: from
the first message after a sleep until it has been idle for a while.

![State diagram: Cold, Starting, Restoring, Ready, Running, Settling, Stopping, and Lost](images/activation-states.png)
*Figure: the sandbox exists only during an activation. It starts on a message,
restores the latest bundle, runs and settles turns while warm, and stops after
`idleTtl`. A lost turn is never retried by itself: a member presses Retry.*

![Gantt chart: activation 1 on Monday evening with turns 1 and 2 and two bundles saved, a night with no sandbox, activation 2 on Tuesday morning restoring bundle 2 and running turn 3](images/session-timeline.png)
*Figure: one session over two days. Sandboxes come and go, one per activation;
the session stays in Postgres and Blob, and turn 3 the next morning remembers
turns 1 and 2.*

- **idleTtl** (Proposed: 10 minutes, set per project). A follow-up message in
  that window skips the restore. Idle cost is small: memory is billed while the
  sandbox runs, CPU is not billed while idle. At 2 vCPU / 4 GB, ten idle
  minutes cost about $0.014 at Pro rates.
- **Sandbox timeout.** The default is 5 minutes, which is too short. The
  workflow sets the timeout at create time and calls `extendTimeout` before
  each turn (on the [fast path](./06-orchestration.md#waking-a-session), right
  after the turn starts; the API takes that path only with at least 5 minutes
  left). Each time, it stores the new deadline on the activation row. Session max is 24 hours on Pro and 45 minutes on Hobby, so
  **we need Pro**.
- **Stop.** After `idleTtl`, the workflow checks that the last bundle is
  current, then calls `sandbox.stop()` and records CPU time and network
  transfer from its result.
- **Lifecycle webhooks** (Pro): `sandbox.session.expiring` (default 1 minute
  before timeout) and `sandbox.session.stopped` (with stop reason `requested`,
  `snapshot`, `timeout`, `exited` or `error`). We subscribe so an unexpected
  stop wakes the session workflow at once, rather than waiting for a heartbeat
  to go missing.

## Why not just use Vercel's persistent sandboxes?

Vercel can do part of this for us. We looked at three designs.

| Design                                       | How it works                                                                                                                  | For                                                                                                                         | Against                                                                                                                                                                                                                                    |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **A. Persistent sandbox per session**        | Name the sandbox after the session. Vercel snapshots the whole filesystem on stop and restores it on the next call (default). | No capture code. `node_modules` survives. Resume by name.                                                                    | Old sessions stay on the old golden image, so harness upgrades never reach them. Snapshots are tied to one region and expire (30 days by default). We pay to store whole filesystems. We cannot read, move or hand off the state ourselves. |
| **B. A Drive per session**                   | Mount a Vercel Drive at the workspace and harness homes. Drives outlive sandboxes. Only one sandbox can mount a Drive read-write at a time. | Works with a new golden image. The one-writer rule is a free session lock. Vercel's `durable-harness` uses a Drive at `/workspace`. | A newer product (`@vercel/drives`). One region. Up to 4 mounts. Network-drive speed for `git` and `node_modules` is unknown. Still opaque to us.                                                                                            |
| **C. Our own bundles (this doc)**            | Capture harness files + a git bundle at each turn end. Restore into a fresh sandbox from the newest golden image.             | Portable across regions and image versions. Inspectable. A restore point per turn. Could hand a session to a desktop app later. | We write and test the capture and restore code. A cold restore pays for clone and install.                                                                                                                                                |

**Proposed:** C is the source of truth, because it is what the user asked for
and it is the only design that keeps sessions portable and lets harness
upgrades reach old sessions. Session sandboxes use `persistent: false`.

**Later, if cold restores are too slow:** add A or B as a **cache**, never as
the source of truth. For example: if a session's persistent sandbox still
exists and was built from the current golden image, resume it by name; else
restore from the bundle. Measure first. Two restore paths double the testing.

## Harness upgrades

When we bump a harness version in a new golden image:

1. New sessions use the new image.
2. A sleeping session restores into the new image too. The manifest records
   which version wrote the files.
3. The adapter declares a **resume compatibility rule**, for example "Claude
   Code can resume transcripts written by the same or any older version in the
   last N minor versions". **(Verify per harness.)**
4. If the rule fails, fall back to a **portable handoff**: start a new native
   session and feed it a summary of the old transcript. T3 Code does this for
   cross-provider moves (`apps/server/src/orchestration-v2/ContextHandoffService.ts`).
   The UI says so.

## Cost sketch (Pro, `iad1`, 2026-12 prices)

One 30-minute active turn on 2 vCPU / 4 GB at 10% CPU, plus a 10-minute idle
tail:

| Item                                                     | Cost      |
| -------------------------------------------------------- | --------- |
| Active CPU: 2 vCPU × 0.67 h × 10% × $0.128               | ≈ $0.017  |
| Memory: 4 GB × 0.67 h × $0.0212                          | ≈ $0.057  |
| Sandbox creation                                         | ≈ $0      |
| Bundle storage: 50 MB × 20 bundles in Blob               | small     |
| Model tokens                                             | **dominant**, paid to the model provider |

The sandbox is cheap. Model usage dominates. Golden snapshot storage is
$0.08/GB-month per region.

## Spikes to run before building

1. **Resume proof per harness.** Two turns → capture allow-list → new sandbox
   → restore → third turn resumes with full memory. Do this for Claude Code
   and Codex first.
2. **Cold start timing.** Create from golden → runner ready → clone a real
   Birdwatch repo → install → first token. Gives the number that decides
   whether we need L2 project snapshots.
3. **Detached command survival.** Does a `runCommand({ detached: true })`
   process keep running across workflow steps? Does `command.logs()` replay
   from the start when re-attached? (Not stated in the docs.)
4. **Bundle size.** Measure harness state and git bundle size after 20 turns
   on a real repo.
