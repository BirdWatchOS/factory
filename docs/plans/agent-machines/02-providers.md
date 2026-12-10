# 02 · Providers

Which clouds we compared for agent machines, how they score against the
[host requirements](./01-durability.md#host-requirements), and why we propose Google Compute
Engine. All vendor facts were read on 2026-12-07 (sources in
[references](../../design/references.md#agent-machines-read-2026-12-07)). Prices are on-demand,
in USD, for the cheapest US region, and change often: re-read them before relying on a number.

## How we compared

17 offerings from 16 providers, in four groups: the big clouds (AWS, Google Cloud, Azure), Fly.io (Machines and
Sprites), VPS clouds (Hetzner, DigitalOcean, Akamai/Linode, Vultr), and agent sandbox
platforms (E2B, Daytona, Modal, Northflank, Morph, Runloop, Together Code Sandbox, Blaxel).
Codex researched each one with live web search. A driver re-read the pages that decide the
ranking. A second checker tried to disprove the claims behind it: price, disk durability, what
happens when the host fails, the stop signal and grace, sleep and runtime limits, and systemd.

The reference machine is 4 vCPU, 16 GB RAM and a 100 GB SSD: enough for a few sessions at once
(to be measured with drill 12).

## Scorecard

`yes` passes, `part` passes with a caveat, `no` fails, `?` is not documented. A blank cell was
not needed for the verdict, because another cell already rules the provider out. H4 is scored as
"something restarts the server": T3 Code's server needs no systemd
([03](./03-gcp-plan.md#the-agent-server-in-docker)), so a platform restart policy counts.

| Provider                  | H1  | H2    | H3   | H4   | H5   | H6   | H7   | H8   | Verdict                                                                                             |
| ------------------------- | --- | ----- | ---- | ---- | ---- | ---- | ---- | ---- | --------------------------------------------------------------------------------------------------- |
| **Google Compute Engine** | yes | yes¹  | part | yes  | yes  | yes  | yes  | yes  | **Proposed first choice** (P111).                                                                   |
| AWS EC2 + EBS             | yes | part² | part | yes  | yes  | yes  | yes  | yes  | Equal alternative.                                                                                  |
| Azure VMs                 | yes | yes   | part | yes  | part | yes  | yes  | yes  | Works; the stop grace is not documented, and an in-guest shutdown keeps the VM billed.              |
| Fly.io Machines + Volumes | yes | part  | part | yes  | part | part | part | part | Runner-up. A volume is one unreplicated disk on one host.                                           |
| Fly.io Sprites            | yes | ?     | part | part | no   | part | part | part | Not now. Fly calls a Sprite a development environment.                                              |
| Hetzner Cloud             | yes | ?     | part | yes  | yes  | yes  | part | part | Cheap per hour, but billed in full while off.                                                       |
| DigitalOcean              | yes | ?     | part | yes  | yes  | yes  | part | yes  | Cheap per hour, but billed in full while off.                                                       |
| Northflank                | yes | part  | yes  | yes  | yes  | yes  | part | part | Best sandbox platform; fsync is not documented, and it had a customer-secrets breach on 2026-10-30. |
| E2B, Modal                |     |       |      |      | no   |      |      |      | 24-hour session caps and no graceful stop.                                                          |
| Daytona                   |     |       |      |      |      |      |      |      | Published sizes stop at 4 vCPU / 8 GB / 10 GB.                                                      |
| Morph                     | yes | ?     | part | yes  | ?    | yes  | part | yes  | Full VM with memory-keeping pause, but beta, no SLA, and disk durability not documented.            |
| Runloop                   |     |       |      |      |      |      |      |      | Winding down: support for existing customers ended on 2026-11-13.                                   |
| Together Code Sandbox     |     |       |      |      |      | no   |      |      | Discards its filesystem by default when a sandbox ends.                                             |
| Blaxel                    |     | no    |      |      |      |      |      |      | Its root filesystem lives in RAM.                                                                   |

1. Google's FAQ says a Persistent Disk write completes only once it is on stable media. That
   covers Persistent Disk, so it holds for E2 machines on PD Balanced. N4, C4A and N4A use
   Hyperdisk only, where it is inferred.
2. Single-zone gp3 is 99.8–99.9% durable a year. Multi-AZ gp3 or io2 volumes acknowledge a write
   only once both replicas have it.

No provider fences a restored snapshot against the original disk (H3). The control plane owns
that ([03](./03-gcp-plan.md#one-live-copy-of-a-disk)).

## Why Google Compute Engine

**Proposed ([P111](../../design/decisions.md#p111)).** The three places T3 Code's durability is
weakest are where Google documents the strongest guarantees:

- **Machine crashes.** T3 Code runs SQLite with `synchronous = NORMAL`. Google's FAQ says a
  Persistent Disk write completes only once it is on stable media. Use E2 with PD Balanced to
  keep that statement.
- **Graceful stop.** A stop sends an ACPI shutdown and waits up to 120 s. An optional hold
  (graceful shutdown, GA on 2026-10-19) can delay the stop up to 6 hours so a turn can finish.
- **Maintenance.** E2 machines move to another host while running, instead of rebooting.

Google also offers regional disks that can be force-attached to another VM, after which Google
blocks writes from the old one: the closest any provider comes to "one live copy"
([O50](../../design/decisions.md#o50)).

**AWS EC2 with EBS** is an equal choice for a team already on AWS: the most mature platform,
automatic recovery to a new host with the same disk, and Multi-AZ volumes. Its stop grace is
"a few minutes", with no exact number, and AWS does not promise live migration: some maintenance comes as scheduled reboots, stops or
retirements.

## Why not the others

- **Fly.io Machines.** Fly's docs say a volume's host "can be down for an hour, or a day, or
  sometimes longer". Recovery restores the daily snapshot, which can lose up to 24 hours. Use
  it only with our own off-host backups.
- **Hetzner, DigitalOcean, Linode, Vultr.** All of them bill a powered-off server in full. To
  save money while idle you snapshot, delete and recreate, which makes starts slow; Hetzner
  also restricted new cloud servers from June to September 2026.
- **Azure.** The grace time on stop is not documented, and a shutdown from inside the VM keeps
  it allocated and billed.
- **Fly.io Sprites.** Fly's own docs point long-running servers to Machines. How long writes
  wait before upload is not documented, a user reported losing about the last minute of writes
  on each restart, and the service stop grace is at most 20 s. Sprites 2 is in beta, in one
  region.
- **Agent sandbox platforms.** See the scorecard. Northflank and Morph are worth a second look
  once their disk guarantees are documented.

## Cost

The reference machine with a 100 GB disk. "Part-time" is about 130 running hours a month (6
hours a day, 22 days) and includes the disk while the machine is stopped.

| Option                                                     | Always on                   | Part-time             |
| ---------------------------------------------------------- | --------------------------- | --------------------- |
| **GCE** `e2-standard-4` + PD Balanced, us-central1         | about $111                  | about $28–35          |
| AWS `m8g.xlarge` + gp3, us-east-1 (`t4g.xlarge` if bursty) | about $143 (t4g about $110) | about $26–32          |
| Fly.io performance-4x + 8 GB extra RAM + volume, iad       | about $195                  | about $48             |
| DigitalOcean `s-4vcpu-16gb-amd` / Hetzner CCX23 (US)       | $84 / about €88             | the same as always on |

Notes, all from the vendors' pages on 2026-12-07:

- `e2-standard-4` is $0.134 an hour ($97.84 a month); PD Balanced is $0.10 per GB-month; a
  static IPv4 is $0.005 an hour.
- A stopped GCE VM pays only for its disk and any static IP. Two Google pages disagree on the
  static-IP rate while stopped ($0.005 or $0.01 an hour). Machines behind our own gateway need
  no public IP at all.
- Google bills per second with a 1-minute minimum per start.

## One person, many sessions

**Proposed ([P110](../../design/decisions.md#p110)).** All of one person's sessions run on their
one machine, in one agent server, each with its own git worktree. Size the machine
to how many sessions run at once, measured with drill 12, and move heavy users to a bigger
machine type. Compute Engine changes a machine type only while the VM is stopped (unverified;
check before relying on it). Two people never share a machine: agents run any code with their
person's credentials, and containers on one kernel are not a strong enough wall between people.
