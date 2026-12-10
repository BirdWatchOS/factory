# Agent machines plan (Google Cloud)

A plan to run coding agents on our own cloud machines: one machine per person, on Google
Compute Engine. Each machine runs one long-lived agent server that starts and supervises the
person's harnesses (Claude Code, Codex) itself, the way T3 Code's server does on a laptop.

> **Status.** Written on 2026-12-09 at the user's request ("the plan using gcp").
> Access to Google Cloud is Decided: the project `birdwatch-ai` and a service account key
> in the git-ignored `.envs/` ([D94](../../design/decisions.md#d94), set up on 2026-12-10; see
> [04](./04-gcp-access.md)). T3 Code's server runs as it is, with our patches
> (Decided, [D96](../../design/decisions.md#d96)). The remaining plan is **Proposed** (our recommendation, waiting
> for a yes) or **Open** (needs a decision): [P110](../../design/decisions.md#p110)–[P118](../../design/decisions.md#p118)
> and [O48](../../design/decisions.md#o48)–[O52](../../design/decisions.md#o52). The architecture
> is being reworked by the user (Decided, [D61](../../design/decisions.md#d61)); this plan is input
> to that rework, not a replacement for it. Vendor facts were read on 2026-12-07 and T3 Code
> facts at commit `cba2f06`. Prices and limits change: re-read them before relying on a number.

## Why this plan

The removed architecture (in git at `f78ff77`) ran each harness inside a sandbox and drove it
from outside with a durable workflow. Every process that failed inside the sandbox had to be
noticed and retried across that boundary.

This plan moves the control inside the machine. One server on the machine owns the harness
processes, the git worktrees and a local SQLite database, and recovers them itself after a
crash. That is T3 Code's shape ([03](../../design/03-t3code-study.md#2-architecture-in-one-page)).
The cloud part shrinks to a small
[control plane](../../design/02-glossary.md#agent-machines-proposed-plan-p110) that starts and stops machines and routes
people to them. The Convex leaning of Open [O51](../../design/decisions.md#o51) is
built for code servers (Proposed, [P126](../../design/decisions.md#p126)); see
[servers](../../code/servers.md#how-it-works).

## The plan in one page

- **One agent machine per person (Proposed, [P110](../../design/decisions.md#p110)).** One
  person's sessions all run on their own machine, in one agent server. Two people never
  share a machine, because agents run any code with their person's credentials.
- **Google Compute Engine (Proposed, [P111](../../design/decisions.md#p111)).** An
  `e2-standard-4` VM (4 vCPU, 16 GB) with a 100 GB Persistent Disk Balanced, about $111 a
  month always on, or about $28–35 a month for about 130 running hours. AWS EC2 with EBS is the
  equal alternative. See [02](./02-providers.md).
- **Host requirements and failure drills (Proposed, [P112](../../design/decisions.md#p112),
  [P113](../../design/decisions.md#p113)).** Eight things the host must give the server (H1–H8),
  and a drill suite that proves them before we rely on a provider. See [01](./01-durability.md).
- **T3 Code's server in Docker on the VM (Proposed, [P114](../../design/decisions.md#p114)).**
  `t3 serve` runs in a container without systemd, with no code changes. The image pins the
  version; updates swap the image. T3 Code's server runs as it is, with our patches
  (Decided, [D96](../../design/decisions.md#d96)). The code servers built on 2026-12-10
  run under systemd instead (Proposed, [P121](../../design/decisions.md#p121),
  [infra/code-server](../../../infra/code-server/README.md)); for them it replaces P114.
  See [03](./03-gcp-plan.md#the-agent-server-in-docker).
- **Idle stop and wake (Proposed, [P115](../../design/decisions.md#p115)).** Google bills a
  VM by its state, not by what runs in it. The agent server reports when it is idle; the control
  plane stops the VM and starts it again on demand. See
  [03](./03-gcp-plan.md#idle-stop-and-wake).
- **One live copy of a disk (Proposed, [P116](../../design/decisions.md#p116)).** The control
  plane keeps a machine generation per machine and only routes to the current one.
- **Snapshots and upgrades (Proposed, [P117](../../design/decisions.md#p117)).** Scheduled
  disk snapshots, one before every image upgrade, and a restore path that is a new disk plus a
  new generation.
- **Access with a service account key (Decided, [D94](../../design/decisions.md#d94)).** The
  project `birdwatch-ai`; the key of `factory-admin` sits in `.envs/gcp-factory-admin.json` and
  manages Compute Engine only (Proposed, [P118](../../design/decisions.md#p118)). See
  [04](./04-gcp-access.md).

## Reading order

| #   | Doc                                          | What it answers                                                                                                          |
| --- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 01  | [Durability](./01-durability.md)             | How T3 Code's server keeps work safe, what it does not promise, what it needs from a host, and the drills.               |
| 02  | [Providers](./02-providers.md)               | Which clouds we compared, how they score, why Google Compute Engine, and what it costs.                                  |
| 03  | [The plan on Google Cloud](./03-gcp-plan.md) | The machine, the server in Docker, idle stop and wake, the control plane, backups, and the first steps.                  |
| 04  | [Access to Google Cloud](./04-gcp-access.md) | The project, the service account key in `.envs/`, and the commands to create, stop, start, snapshot and delete machines. |

## Sources

All vendor pages were read on 2026-12-07; the list is in
[references](../../design/references.md#agent-machines-read-2026-12-07). The research ran as
Codex sweeps with live web search, and a separate checker re-read the pages that decide the
ranking. T3 Code facts were read in `_references/t3code` at `cba2f06`; paths in these docs are
relative to that folder.

## Decisions and terms

- **Decisions** are in [decisions.md](../../design/decisions.md): Decided
  [D94](../../design/decisions.md#d94) and [D96](../../design/decisions.md#d96), Proposed
  [P110](../../design/decisions.md#p110)–[P118](../../design/decisions.md#p118), Open
  [O48](../../design/decisions.md#o48)–[O52](../../design/decisions.md#o52).
- **Terms** are in the glossary's
  [Agent machines section](../../design/02-glossary.md#agent-machines-proposed-plan-p110):
  harness, agent machine, agent server, control plane, machine generation, idle stop, failure drill
  and continuation run.
