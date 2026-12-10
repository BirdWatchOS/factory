# 03 · The plan on Google Cloud

How agent machines run on Google Compute Engine: the machine, the agent server in Docker, idle
stop and wake, one live copy of each disk, backups and upgrades, the control plane, and the
first steps. The server choice is **Decided (D96)**; the rest is **Proposed** or **Open**. Vendor facts were read on 2026-12-07;
T3 Code facts at `cba2f06`, with paths relative to `_references/t3code`.

![One agent machine per person on Compute Engine, started and stopped by the control plane](./images/gcp-layout.png)

_One agent machine per person: the agent server runs in Docker on a Compute Engine VM, keeps
everything on one Persistent Disk, and reports to the control plane, which starts and stops the
VM._

## The machine

**Proposed ([P111](../../design/decisions.md#p111)).**

| Part       | Choice                                                                                                                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VM         | `e2-standard-4` (4 vCPU, 16 GB), us-central1. E2 live-migrates during host maintenance.                                                                                                       |
| Disk       | One 100 GB Persistent Disk Balanced, zonal. Holds the T3 home, the harness logins and the repos. Zonal or regional is Open ([O50](../../design/decisions.md#o50)).                            |
| OS         | Ubuntu 24.04 (glibc; T3 Code's Linux release refuses musl, and is built on Ubuntu 24.04) with Docker.                                                                                         |
| Supervisor | Docker's restart policy, started at boot by the Docker service.                                                                                                                               |
| Network    | No public IP if clients reach the machine through our own route. How they reach it is Open ([O51](../../design/decisions.md#o51)); code servers use Convex and direct HTTPS (Proposed, P126). |

## The agent server in Docker

**Proposed ([P114](../../design/decisions.md#p114)).** T3 Code's foreground `t3 serve` runs in a
container with no systemd and no code changes. Each systemd feature checks whether systemd is
there and turns itself off if not, so agents start through a plain `/bin/sh` wrapper
(`apps/server/src/process/agentScope.ts:173-197`). SIGTERM runs the normal shutdown. T3 Code
documents Docker only for its development container, not for running its server, and ships
no Dockerfile, so this setup is ours to own.

The code servers built on 2026-12-10 run under systemd instead (Decided,
[D105](../../design/decisions.md#d105), [infra/code-server](../../../infra/code-server/README.md));
for them it replaces P114.

**What the container needs:**

| Setting                                                                                       | Why                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--host 0.0.0.0 --port 3773`                                                                  | The default bind is 127.0.0.1 (`apps/server/src/cli/config.ts:435-455`, `apps/server/src/policy/managedLimits.ts:238`); without `--port` it may pick another free port. |
| A non-root user                                                                               | Claude Code refuses full-access mode as root (`apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts:421-423`).                                                  |
| `--init` (tini)                                                                               | Nothing in the server reaps orphaned processes. Zombies pile up and slow session clean-up.                                                                              |
| Packages: procps (full `ps`), git, `/bin/sh`, coreutils, tar, ca-certificates                 | Without systemd, Claude's leftover-process clean-up runs `ps -A -o …lstart` every second; a missing or BusyBox `ps` turns it off silently.                              |
| One volume at a fixed path for `T3CODE_HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME` and the repos | SQLite WAL and the ownership lock need a local filesystem (H1). Worktree paths are stored as absolute paths.                                                            |
| `--stop-timeout 30`                                                                           | Covers one stuck session (H5). T3 Code's own launcher allows only 5 s.                                                                                                  |
| The runtime installed with `install.sh`, outside the data volume, pinned to one version       | The npm `t3` launcher kills the server 5 s after SIGTERM and downloads the runtime on first start.                                                                      |
| A fixed `--hostname` (`T3CODE_ENVIRONMENT_LABEL` fixes only the name shown)                   | Otherwise the environment shows a random container ID, and process records left by crashes are never cleaned up.                                                        |
| `keepAwakeWhileAgentsWork: false` in `settings.json`                                          | KeepAwake looks for `systemd-inhibit` and logs a warning every few minutes without it.                                                                                  |

**What we lose compared with a systemd host:**

| Lost                                                                                     | Instead                                                                                                                                             |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Per-agent memory caps, CPU weights and OOM detection                                     | `--memory`, `--cpus` and `--pids-limit` on the container. Agents still raise their own OOM score to 300, so the kernel kills them first (inferred). |
| Force stop of a whole agent process tree; Codex and Cursor processes that detach survive | Restart the container.                                                                                                                              |
| In-app updates, and the launcher's database backup and rollback                          | Image swaps with a snapshot first ([backups and upgrades](#backups-and-upgrades)).                                                                  |
| Settings → Reclaim (database compaction)                                                 | `t3 doctor` while the server is stopped.                                                                                                            |
| The launcher waits on exit code 78 (another server owns the home) or a full disk         | Docker's restart policy loops instead. Never share a volume between containers.                                                                     |

**Traps:**

- Never bind-mount the T3 home from a Mac or Windows host: whether Docker Desktop's file sharing
  keeps the locks and shared memory SQLite WAL needs is unverified. Use a named volume.
- The pairing URL printed at start shows the container's internal IP, and the pairing token
  appears in `docker logs`. Restrict log access.
- Codex sign-in through a `localhost` port needs its paste-back form.
- Who signs the harnesses in on a person's machine: on the code servers built so far, each
  person signs their own server in with their own accounts (Decided,
  [D109](../../design/decisions.md#d109)). Which credential runs unattended turns is Open
  ([O17](../../design/decisions.md#o17)).

**Decided ([D96](../../design/decisions.md#d96)):** T3 Code's server runs as it is,
with our patches. This amends D1 for `/code`. Further changes are in
[01](./01-durability.md#what-we-would-change-in-our-own-build).

## Idle stop and wake

**Proposed ([P115](../../design/decisions.md#p115)).** Compute Engine does not know what runs
inside a VM. It bills by the VM's state, and it has no idle stop of its own: only time-based
schedules, a maximum run time, and idle-VM recommendations that are advice only.

| VM state                              | CPU        | Memory                         | Disk and static IP |
| ------------------------------------- | ---------- | ------------------------------ | ------------------ |
| RUNNING                               | billed     | billed                         | billed             |
| PENDING_STOP (graceful-shutdown hold) | billed     | billed                         | billed             |
| STOPPING, then TERMINATED (stopped)   | not billed | not billed (inferred)          | billed             |
| SUSPENDED                             | not billed | billed at a lower storage rate | billed             |

**The idle signal.** T3 Code already knows when agents are working, to keep a laptop awake:
`apps/server/src/background/KeepAwake.ts:157-162` checks for runs that are preparing, starting
or running, re-checks on every run event, and waits 60 s before letting go, so back-to-back runs
never look idle. Safe-to-stop needs more than that. A machine is idle only when there are:

- no runs that are queued, preparing, starting or running;
- no runs that have waited on a person's approval or question for less than the wait in
  [O48](../../design/decisions.md#o48) (a stop expires the approval);
- no outbox effects pending or running (`apps/server/src/orchestration-v2/EffectOutbox.ts:596`);
- no open terminals or preview servers, and no delegated or background tasks;
- no client that was active in the last N minutes.

The next T3 Code scheduled task (not a board task) must also be reported (`apps/server/src/scheduledTasks/ScheduledTaskService.ts`),
because nothing fires it while the VM is off.

**The loop:**

1. **Heartbeat.** Every 30 s or so, the agent server sends the control plane
   `{ busy, idleSince, nextWakeAt }`.
2. **Decide.** After N minutes idle (say 10–15) with no client attached, the control plane asks
   the server to drain.
3. **Drain.** The server stops taking commands and checks again. If a command slipped in, it
   refuses and stays up. This closes the race between "decided to stop" and "a prompt arrived".
4. **Stop.** The control plane calls `instances.stop`. Google stops charging for CPU once the VM is
   stopping. Memory is not listed as billed while stopping or stopped (inferred).
5. **Wake.** A client opens the app, or `nextWakeAt` arrives. The control plane calls
   `instances.start`, waits until the server is ready, then routes the client. A start can fail
   if the zone has no capacity: retry, then fall back to another zone or machine size.
6. **Backstop.** If the control plane is down, the server shuts the VM down itself after a long
   idle (say 60 min). A shutdown from inside the guest stops the VM like `instances.stop`
   (Google lists it as a way to stop; that it ends in TERMINATED is inferred).

Stop or suspend is **Open ([O49](../../design/decisions.md#o49))**. Suspend keeps processes in
memory and bills that memory at a storage rate, for up to 60 days. Google does not publish start
or resume times, so we measure both first.

The idle signal and the drain need code the T3 Code server does not have. With T3 Code's server and our patches
(Decided, [D96](../../design/decisions.md#d96)), a small sidecar in the container could read the same
database read-only and call the control plane (untested); the drain then becomes "stop routing new
clients, wait, check again".

## One live copy of a disk

**Proposed ([P116](../../design/decisions.md#p116)).** The ownership lock protects one machine
only (H3). Restoring a snapshot makes a new disk that nothing fences against the old one, and an
AWS force stop "in rare cases" still writes to the disk afterwards. So the control plane:

- keeps a [machine generation](../../design/02-glossary.md#agent-machines-proposed-plan-p110) per
  agent machine, and bumps it whenever a disk is restored or
  moved;
- starts a VM only with the current generation, and routes clients only to it;
- never attaches a disk to another VM, and never restores or moves a disk from a snapshot,
  while its original VM may still be running;
- handles failed starts (no capacity) with retries and a fallback zone or size;
- plans CPU quotas from day one (on AWS a new account starts at 5 running vCPUs, one VM;
  Compute Engine's project quotas were not checked).

## Backups and upgrades

**Proposed ([P117](../../design/decisions.md#p117)).**

- **Scheduled snapshots** of the one disk, every few hours (Compute Engine snapshot schedules run
  every 1–23 hours, daily or weekly). Snapshots of a running disk are crash-consistent. Standard
  snapshots cost $0.05 per GB-month in us-central1. Because the T3 home, the harness logins and
  the repos share the disk, one snapshot restores all of them from the same moment (H8).
- **Push work out.** Branches and pull requests on GitHub are the copy that outlives the
  machine; snapshots cover the rest.
- **Upgrades swap the image.** Snapshot first. Start the new image; if it fails, restore the
  snapshot and the old image together, because an older build starts on a newer database with
  only a warning. T3 Code's own check can run first:
  `t3 __service-preflight --database-path <db> --launcher-protocol <n>`.
- **Restore** makes a new disk from a snapshot and bumps the machine generation.

## What the control plane does

The control plane is small. It:

1. creates one agent machine and disk per person, from the pinned image;
2. keeps each machine's generation, state and last heartbeat;
3. stops idle machines and starts them on demand or at `nextWakeAt`;
4. routes a person's client to their machine over HTTPS;
5. takes snapshots, runs upgrades, and restores.

Where it runs, and how clients reach machines, is **Open
([O51](../../design/decisions.md#o51))**: in Convex next to the board
([D66](../../design/decisions.md#d66)), with scheduled functions and actions that call the
Compute Engine API, or as a small service on Google Cloud.

**Proposed ([P126](../../design/decisions.md#p126)).** O51's Convex leaning is built
for code servers: Convex is the control plane, and browsers reach each server directly
over HTTPS. See [servers](../../code/servers.md#how-it-works).

## First steps

1. Build the image: Ubuntu 24.04, the pinned T3 Code runtime, Claude Code and Codex, a non-root
   user, tini.
2. Run the [failure drills](./01-durability.md#failure-drills) on one `e2-standard-4` VM. Run them
   on AWS too if we want the comparison.
3. Measure stop-to-ready and resume-to-ready times, and the fsync timings.
4. Decide [O48](../../design/decisions.md#o48)–[O52](../../design/decisions.md#o52) with those
   numbers.
5. Build the smallest control plane: one machine, manual start and stop, then idle stop.
