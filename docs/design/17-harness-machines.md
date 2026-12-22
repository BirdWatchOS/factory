# 17 · Running a harness on a machine

How a [session](./02-glossary.md#harnesses) runs on a [machine](./02-glossary.md#harnesses): a real
computer that runs its owner's sessions, many at once (Decided, D132, D135). A machine can be a
cloud VM, a rented server or the person's own hardware. Google Cloud is the first [machine
provider](./02-glossary.md#harnesses) (Decided, D131). A machine has one owner, a person, and only
its owner's sessions run on it (Decided, D136). The other [host](./02-glossary.md#harnesses) is the
sandbox in [16 · Running a harness in a sandbox](./16-harness-sandbox.md).

Most of a [chat turn](./02-glossary.md#harnesses) works the same on both hosts. The same
[runner](./02-glossary.md#harnesses), the harness provider's program, drives Claude Code for one
chat turn and writes its events to Redis. One Vercel Workflow run carries each chat turn and runs
the [heartbeat check](./02-glossary.md#harnesses).
[Auto-continue](./16-harness-sandbox.md#auto-continue) works the same. This doc covers what is
different on a machine: adding one, the [supervisor](./02-glossary.md#harnesses), the signed
messages between the web app's server and the supervisor, how a chat turn reaches the machine, the
machine's [idle stop](./02-glossary.md#harnesses), the [subscription
login](./02-glossary.md#harnesses), the [auth method](./02-glossary.md#harnesses), Settings →
Machines and the database. The design is for Google Cloud machines.

Everything after the Decided list is **Proposed**. None of it has run on a real machine yet: see
[Tests still to run](#tests-still-to-run).

The sources were read on 2026-12-15. The Claude Code facts were checked against Claude Code 2.1.346,
the version the Agent SDK 0.3.346 bundles. The sources are listed in the
[references](./references.md#harness-machines-read-2026-12-15). Anthropic's terms, Vercel's limits
and Google Cloud's behaviour change: re-read them before building on them.

## Decided

- **Decided ([D94](./decisions.md#d94)).** The Google Cloud project is `birdwatch-ai`. See [Access
  to Google Cloud](../gcp-access.md).
- **Decided ([D131](./decisions.md#d131)).** A session runs on one of two hosts. A sandbox uses the
  API key auth method. A machine uses the API key or a subscription. Google Cloud is the first
  machine provider.
- **Decided ([D132](./decisions.md#d132)).** A machine runs many sessions at the same time.
- **Decided ([D133](./decisions.md#d133)).** Vercel Workflow starts each chat turn and runs the
  heartbeat check on a machine too.
- **Decided ([D134](./decisions.md#d134)).** A machine stops on its own when no session is running
  on it.
- **Decided ([D135](./decisions.md#d135)).** A machine is a real computer: a cloud VM, a rented
  server or the person's own hardware. Google Cloud is a machine provider. The runner is the harness
  provider's program.
- **Decided ([D136](./decisions.md#d136)).** A person owns a machine. A machine has one owner, and
  only its owner's sessions run on it.
- **Decided ([D137](./decisions.md#d137)).** An always-running supervisor on the machine starts
  runners. The web app's server does not reach the machine over SSH to start them.
- **Decided ([D138](./decisions.md#d138)).** Settings has a section to manage machines. See
  [Managing machines](#managing-machines).
- **Decided ([D139](./decisions.md#d139)).** The web app's server calls Compute Engine through
  `@googleapis/compute`, Google's REST client for Compute Engine. See [Google Cloud
  calls](#google-cloud-calls).
- **Decided ([D140](./decisions.md#d140)).** The subscription auth method is always available on a
  machine. See [Subscription login](#subscription-login).

## Why a machine

| Question                    | Sandbox                                                                                                                                                               | Machine                                                                                     |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| How many sessions           | One. Each sandbox session has its own sandbox (D119).                                                                                                                 | Many at the same time, all of them its owner's (D132, D136).                                |
| Auth method                 | The API key only (D131).                                                                                                                                              | The API key or the owner's subscription, picked for each session (D131, D140, P137).        |
| How long it can stay up     | One Vercel run lasts at most 24 hours on Pro and Enterprise, and 45 minutes on Hobby. The sandbox stops 10 minutes after its session's latest chat turn event (D124). | No limit of its own. Its supervisor stops it 15 minutes after its last runner ended (P135). |
| Size                        | At most 8 vCPUs and 16 GB of memory on Pro, with a 64 GB disk. Each sandbox gets 2 vCPUs.                                                                             | On Google Cloud, `e2-standard-4`: 4 vCPUs, 16 GB of memory and a 100 GB disk (P138).        |
| What it keeps while stopped | Its 2 newest saved disks (P119).                                                                                                                                      | Its disk.                                                                                   |
| Waking up                   | The runner started about 6 seconds after a message to a stopped sandbox, on dev ([16](./16-harness-sandbox.md#measured-on-dev-2026-12-14)).                           | Not measured yet (see [Tests still to run](#tests-still-to-run)).                           |

A harness keeps its subscription login on the host's disk; Claude Code keeps it in its config
folder. A sandbox belongs to one session, so each session would need a subscription login of its
own. A machine has one owner (D136) and keeps one subscription login for each harness, which all its
owner's sessions on it share. So the owner signs in once.

## How it fits together

**Proposed ([P133](./decisions.md#p133)–[P141](./decisions.md#p141)).** In one pass:

1. **Adding a machine.** In Settings → Machines, a person with the owner role adds a machine for a
   person, themselves by default. The web app's server writes the machine's record and asks Google
   Cloud to create the VM. The VM boots with a public startup script and a one-time bootstrap value
   ([Adding a machine](#adding-a-machine)).
2. **Starting a chat.** At `/chat` the person picks the host (Sandbox or their machine), the model
   and, on a machine, the auth method. The session record keeps them for the session's whole life
   ([Auth method](#auth-method)).
3. **Each chat turn.** The chat turn's workflow run brings the machine up, writes a signed run order
   for the session into Redis and waits for the supervisor's signed launch report. When the report
   says `started`, the heartbeat check runs as on a sandbox ([How a chat turn reaches a
   machine](#how-a-chat-turn-reaches-a-machine)).
4. **The supervisor** polls Redis every 2 seconds, checks each order's signature and starts the
   runner for the session as a systemd unit ([The supervisor](#the-supervisor)).
5. **Idle stop.** The supervisor powers the machine off 15 minutes after its last runner ended. A
   job every minute is the backstop. It also deletes again a VM whose machine was deleted but that
   Google Cloud still has ([Machine idle stop](#machine-idle-stop)).
6. **Subscription login.** The supervisor runs Claude Code's own sign-in on the machine ([Subscription login](#subscription-login)).

No new pnpm workspace is needed. The code lives in these places:

| Piece                  | Where                                                                                                                       | What it holds                                                                                                                                                                                                                                                                                                                              |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Machine protocol       | `packages/harness-provider/src/machine/`, exported on the server-only subpath `@birdwatch/factory-harness-provider/machine` | The Redis keys and scripts (`keys.ts`), the message types and strict parsers (`protocol.ts`), and signing and sealing (`envelope.ts`).                                                                                                                                                                                                     |
| Supervisor             | `packages/harness-provider/src/supervisor/`                                                                                 | The program on the machine: TypeScript that Node 24 runs by stripping types, with only Node's built-in modules.                                                                                                                                                                                                                            |
| Claude Code's sign-in  | `packages/harness-provider/src/claude-code/login.ts`, behind the `HarnessLogin` interface in `generic/login.ts`             | The `claude` binary's path, its `auth login` and `auth status` commands, the sign-in link's pattern and the status parser.                                                                                                                                                                                                                 |
| Embedded files         | `packages/harness-provider/scripts/embed-runner.ts`                                                                         | It also writes `src/supervisor/files.generated.ts` (git-ignored), exported on the subpath `@birdwatch/factory-harness-provider/supervisor-files`, with `SUPERVISOR_FILES`, `SUPERVISOR_ENTRY` and `SUPERVISOR_VERSION`. The files' version hash is in `generic/files-version.ts`, so the supervisor can check the runner files it fetches. |
| Machine provider calls | `apps/factory/src/harness/machines/`                                                                                        | The `MachineProvider` interface (`provider.ts`), Google Cloud through `@googleapis/compute` (`google-cloud.ts`), bringing a machine up (`bring-up.ts`), the web app server's side of the machine's Redis keys (`machine-redis.ts`), what Settings shows (`live-view.ts`), the backstop job (`backstop.ts`) and the startup script.         |
| Starting on a machine  | `apps/factory/src/workflows/machine-start.ts` and `machine-check.ts`, `apps/factory/src/harness/hosts.ts`                   | The chat turn's workflow run's loop on a machine, and its pure decisions.                                                                                                                                                                                                                                                                  |
| Machines API           | `/api/machines/*` in the web app (`apps/factory/src/app/api/machines/[[...path]]/route.ts`)                                 | Calls `src/server/machines-api.ts` for Settings → Machines and the subscription sign-in.                                                                                                                                                                                                                                                   |
| Machine records        | `packages/backend/src/machines.ts`, the migration `0003_machines.sql`                                                       | The `machines` table and the new session columns ([The database](#the-database)).                                                                                                                                                                                                                                                          |
| Settings → Machines    | `apps/factory/src/app/(signed-in)/settings/machines/page.tsx`, `apps/factory/src/features/machines/machines-section.tsx`    | The page ([Managing machines](#managing-machines)).                                                                                                                                                                                                                                                                                        |

## Adding a machine

**Proposed ([P140](./decisions.md#p140)).**

- **Who.** Only a person with the owner role adds a machine. They add it in Settings → Machines for
  a person: themselves by default, or another active person who has no live machine. Each person has
  at most one live machine.
- **When the VM is made.** At once. The web app's server makes the machine ID, a new lowercase UUID,
  and writes the `machines` row. Then it asks Google Cloud to create the VM
  `<MACHINE_NAME_PREFIX><machineId>`: `factory-m-<machineId>` in production and
  `factory-dev-m-<machineId>` on dev. If Google Cloud refuses the create, or accepts it and fails
  it later, Settings shows the error, and Start or the next chat turn asks again. A VM that goes
  missing later is created again the same way ([Bringing the machine up](#bringing-the-machine-up)).
- **What the VM boots with.** A public [startup script](#the-startup-script) that installs Node 24,
  the `agent` Linux user, the metadata guard and the supervisor. And a one-time
  [bootstrap](#signed-messages-and-the-bootstrap) metadata value with the machine's secret and the
  Redis settings.
- **Who can see it.** The machine's owner and people with the owner role. To anyone else it looks
  missing. Both can rename, start, stop and delete it. Only the machine's owner can make its
  subscription login.
- **Deleting.** It is refused while chat turns run on the machine. It deletes the VM, with its disk,
  every workspace and the subscription login. The machine's record stays, marked deleted, so old
  chats still open and say that their machine was deleted; they cannot continue. The person can then
  get a new machine. If Google Cloud still has the VM afterwards, the backstop job deletes it again
  ([The backstop job](#the-backstop-job)).
- **Cost.** About $0.14 an hour while the machine runs, and about $10 a month for its disk while it
  exists ([Machine shape](#machine-shape)). Only people with the owner role add machines. The idle
  stop, the backstop job and the Stop button limit running time.

## The supervisor

**Decided ([D137](./decisions.md#d137)).** An always-running supervisor on the machine starts
runners. The web app's server does not reach the machine over SSH to start them.

**Proposed ([P133](./decisions.md#p133)).** The supervisor is the always-running program on each
machine.

- **A root service.** It runs as root under systemd (Linux's service manager), as
  `factory-supervisor.service`. systemd starts it again 3 seconds after it exits, and the
  out-of-memory killer is told to spare it.
- **Requests come through Redis.** Every 2 seconds it runs one Redis script. The script renews the
  supervisor's signed heartbeat, which lives 30 seconds, and returns which sessions have an order
  the supervisor has not handled yet and who holds the [stop fence](#the-stop-fence) ([What goes
  through Redis](#what-goes-through-redis)). Nothing
  has to reach the machine from outside, so the machine needs no inbound port for it. A Google Cloud
  machine still takes SSH on port 22 ([Machine shape](#machine-shape)).
- **Many sessions at once.** It handles each session in its own queue, so different sessions start
  and stop at the same time (D132).
- **One runner for each chat turn.** It starts the same runner a sandbox runs (P125), in the
  session's own folder, `/home/agent/sessions/<sessionId>/work`, with the session's model and auth
  method. Each runner is a systemd unit named for its session, `factory-runner-<sessionId>.service`.
  So systemd refuses a second runner for the same session.
- **Runners get less.** The units run as the Linux user `agent` in `factory-runners.slice`, a
  lower-priority group with less CPU and disk time and a memory cap of 85%. So one session's build
  cannot starve the supervisor or SSH. This follows T3 Code ([03, section
  7](./03-t3code-study.md#7-keeping-a-coding-agent-running)).
- **Restarts leave chat turns alone.** A supervisor that starts again adopts the runner units that
  still run, using a small state file for each (`/run/factory/runners/<sessionId>.json`). When Redis
  fails, it waits 2, 5, then 10 seconds and tries again, and the runners keep going.
- **After a chat turn ends.** At each poll, the supervisor checks the done key of each session's
  chat turn that has a state file. When the chat turn is done and its unit still runs, the
  supervisor kills the unit: its stop order was replaced by a newer order, or the runner outlived
  its chat turn. Then, as for a unit that ended by itself, it clears that session's order and report
  when they still belong to that chat turn, and deletes the state file. A kill that fails is tried
  again at the next poll.
- **While the stop fence is held,** the machine is about to stop. The supervisor leaves run orders
  unhandled, with no report, for the next boot's supervisor, and still handles stop orders ([The
  stop fence](#the-stop-fence)).
- **Other jobs.** It runs Claude Code's own sign-in ([Subscription login](#subscription-login)) and
  stops the machine when it is idle ([Machine idle stop](#machine-idle-stop)).
- **Logs.** The supervisor and the runners write to journald, which keeps up to 1 GB on the disk.
  The supervisor logs request kinds and IDs, never message bodies, sign-in codes, link queries or
  tokens. Its heartbeat carries only a short, fixed last error.
- **An older supervisor** keeps working with a newer web app, as long as the protocol
  (`MACHINE_PROTOCOL = 1`) only gains optional fields.

The runner works as it does in a sandbox. It writes the chat turn's events to the session's stream,
renews its heartbeat every 5 seconds and reads the stop request itself ([16: Events in
Redis](./16-harness-sandbox.md#events-in-redis)).

### A run order

For each run order it has not handled, the supervisor:

1. Checks the signature, the machine ID and key version, the protocol, the IDs (lowercase UUIDs),
   the attempt (1 to 3) and the message (1 to 20,000 characters). A bad signature is reported
   `failed`.
2. Reports `started` at once when the session's unit already runs this chat turn and attempt.
3. Reports `skipped` when the order is stale: its [record of used
   orders](#orders-describe-what-should-run) holds it, the session's turn lock holds another chat
   turn, the chat turn's done key exists, the order was issued more than 15 minutes ago, or a later
   attempt of the chat turn already ran.
4. For the API key auth method, opens the sealed key in the order ([Signed messages and the
   bootstrap](#signed-messages-and-the-bootstrap)). A key it cannot open is reported `failed`.
5. Reports `failed`, "The metadata guard is not in place.", when the guard is missing ([What the
   agent can reach](#what-the-agent-can-reach)).
6. When the runner version is not installed, reports `installing` and installs it. It reads
   `runner:files:<version>` from Redis, checks the files against the version hash, writes them,
   owned by root, with a `package.json` that pins the Agent SDK, runs `npm install` and moves the
   folder into place. Installs run one at a time, with 3 tries. A failed install is reported
   `failed`. The supervisor keeps the two newest versions, plus any a unit still uses. After an
   install, it checks the turn lock and the done key again, because an install can take minutes.
7. For a subscription, checks `claude auth status`, whose answer is kept for 60 seconds. It must
   say signed in with the `claude.ai` method; otherwise the order is reported `failed` with the code
   `auth`.
8. Kills the session's old unit, if there is one, and waits up to 15 seconds for it to end, as a
   sandbox start does.
9. Makes the session's folder and gives it to `agent`.
10. Writes an env file that only root can read, with the Redis settings, `HOME`,
    `CLAUDE_CONFIG_DIR=/home/agent/.claude`, `PATH` and, for the API key auth method only,
    `ANTHROPIC_API_KEY`.
11. Records the order as used. When the record cannot be written, it reports `failed` and starts
    nothing.
12. Starts the unit with `systemd-run`, from an argument list with no shell. The chat turn's input
    goes in `FACTORY_TURN`, which holds no secret. The unit has `NoNewPrivileges`, its own `/tmp`,
    no access to `/etc/factory` and a 6-hour limit.
13. Deletes the env file, writes the state file and reports `started`.

A run order it reports `skipped` or `failed` is recorded as used too.

A **stop order** kills the session's unit only when its state file holds the same chat turn, so a
late stop order never stops a newer runner. Then the supervisor reports `stopped`. The supervisor
handles stop orders even while the stop fence is held.

### The startup script

The web app's server renders the startup script from the embedded supervisor files. It holds no
secrets and stays under 200 KB; one metadata value can hold 256 KB. Google's guest environment runs
it as root on every boot, and running it again is safe. It:

1. Creates the Linux user `agent`, with no password and no sudo. It also creates the folders
   `/home/agent/.claude` (0700) and `/home/agent/sessions`, `/opt/factory` (owned by root, readable
   by all), `/etc/factory` (root only), `/run/factory/env` (root only) and `/run/factory/runners`.
2. Loads the nftables table `inet factory_guard`, which blocks `agent` from the metadata server
   ([What the agent can reach](#what-the-agent-can-reach)).
3. On the first boot, installs git, curl, ca-certificates, nftables, jq, ripgrep, build-essential
   and python3 with `apt-get`. Then it installs Node from the official nodejs.org tarball into
   `/opt/factory/node`. The script pins the Node version (24.x, at least 24.15) and its SHA-256.
4. Copies the `factory-bootstrap` metadata value, when it exists, to `/etc/factory/bootstrap.json`
   (root, 0600).
5. Writes the supervisor files to `/opt/factory/supervisor/<SUPERVISOR_VERSION>/` and points
   `current` at them.
6. Writes the systemd files for the supervisor's service, the runners' slice and journald. It
   enables the service, and restarts it when its version changed.
7. Installs `/usr/local/bin/factory-sign-in`, the terminal path for the subscription login
   ([Subscription login](#subscription-login)).

**Updates take effect at the next boot.** The boot hash is the SHA-256 of the startup script, kept
in the `factory-boot-hash` metadata value. When the web app's server finds a machine stopped with an
old boot hash, it rewrites the metadata and then starts the machine, so the new supervisor runs from
that boot. A running machine keeps its supervisor until it stops, which the idle stop makes
frequent.

## What goes through Redis

**Proposed ([P134](./decisions.md#p134), [P139](./decisions.md#p139)).** The web app's server and
the supervisor talk only through Redis. Every key of one machine shares the hash tag
`{<machineId>}`, written `{m}` below. The chat keys (`chat:{<sessionId>}:*`) do not change, and the
runner uses them on both hosts.

| Key                             | What it holds, and for how long                                                                                                                | Written by                                                                | Read by                                                                                                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `machine:{m}:orders`            | Each session's current order, signed                                                                                                           | The chat turn's workflow run                                              | The supervisor                                                                                                                                                |
| `machine:{m}:order-keys`        | Each session's current order key                                                                                                               | The chat turn's workflow run                                              | The supervisor, the idle stop                                                                                                                                 |
| `machine:{m}:reports`           | Each session's latest launch report, signed                                                                                                    | The supervisor                                                            | The chat turn's workflow run                                                                                                                                  |
| `machine:{m}:report-keys`       | For each session, the order key its latest report answers                                                                                      | The supervisor                                                            | The supervisor, the idle stop                                                                                                                                 |
| `machine:{m}:beat`              | The supervisor's heartbeat, signed, for 30 seconds                                                                                             | The supervisor, every 2 seconds                                           | The chat turn's workflow run, Settings, the backstop job                                                                                                      |
| `machine:{m}:stopping`          | The stop fence: who holds it, for at most 15 minutes                                                                                           | The supervisor's idle stop, the Stop and Delete buttons, the backstop job | The supervisor at each poll, the chat turn's workflow run, Settings. The supervisor deletes it at boot, and bringing the machine up deletes it before a start |
| `machine:{m}:quiet-since`       | When the backstop job first saw no heartbeat, for 1 day                                                                                        | The backstop job                                                          | The backstop job                                                                                                                                              |
| `machine:{m}:op`                | The Google Cloud operation of the last accepted call to create, start or rewrite the machine, and its error once it failed; signed, for 1 hour | The web app's server, when it brings the machine up                       | The web app's server: bringing the machine up, Settings. The supervisor never reads it                                                                        |
| `machine:{m}:logins`            | Each harness's subscription login status, signed                                                                                               | The supervisor                                                            | Settings, the chat route                                                                                                                                      |
| `machine:{m}:signin`            | The sign-in request, signed, for 15 minutes                                                                                                    | The machines API                                                          | The supervisor                                                                                                                                                |
| `machine:{m}:signin-state`      | The sign-in's state, signed, for 15 minutes                                                                                                    | The supervisor                                                            | The machines API                                                                                                                                              |
| `machine:{m}:signin-code`       | The sign-in's ID and the pasted code, signed, for at most 2 minutes                                                                            | The machines API                                                          | The supervisor, which deletes it as it reads it                                                                                                               |
| `runner:files:<RUNNER_VERSION>` | The runner's files and its Agent SDK version, for 30 days                                                                                      | The chat turn's workflow run, the machines API                            | The supervisor, which checks them against the version hash                                                                                                    |

| Message         | Sent by                                                       | Carries                                                                                                                                                                                                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Run order       | The chat turn's workflow run                                  | The session, the chat turn, the attempt (1 to 3), the message, the conversation ID, the model, the auth method, the runner version and, for the API key, the sealed API key. For a [task run](#task-runs-on-a-machine), also the board's MCP address, the run's rules and the sealed run token, with the subscription only. Its order key is `<turnId>:<attempt>:run`. |
| Stop order      | The chat turn's workflow run, when it ends a chat turn itself | The session and the chat turn. Its order key is `<turnId>:stop`.                                                                                                                                                                                                                                                                                                       |
| Launch report   | The supervisor                                                | The order key and one state: `installing`, `started`, `skipped`, `failed` (with the code `startup` or `auth`) or `stopped`.                                                                                                                                                                                                                                            |
| Heartbeat       | The supervisor, every 2 seconds                               | The boot's ID and time, the supervisor's version and protocol, the running runners, since when the machine is idle, whether a sign-in runs, whether the metadata guard is in place, and a short last error.                                                                                                                                                            |
| Sign-in request | The machines API                                              | The sign-in's ID, the harness and the runner version.                                                                                                                                                                                                                                                                                                                  |
| Sign-in code    | The machines API                                              | The sign-in's ID and the code the machine's owner pasted, `<code>#<state>`. The `signin-code` key holds `<sign-in ID> <signed code>`, so the supervisor's poll takes only the code for its own sign-in.                                                                                                                                                                |
| Sign-in state   | The supervisor                                                | `starting`, `waiting_for_code` with Anthropic's sign-in link, `checking`, `done`, `failed` or `expired`.                                                                                                                                                                                                                                                               |
| Login status    | The supervisor                                                | Whether the harness is signed in, with which method, the plan, the email and when the login ends.                                                                                                                                                                                                                                                                      |

No message carries a subscription login's tokens. Each Redis script touches one machine's keys and
parses no JSON.

### Orders describe what should run

A session has one current order. The supervisor acts on a session only when its order key differs
from its report key. So a crash, a restart or a stopped machine loses nothing: the next poll
compares them again. Repeats are safe:

- A retried workflow step writes the same order key, so the supervisor does not act twice.
- The unit's name lets systemd refuse a second runner for the same session.
- Before it starts a runner, the supervisor checks that the session's turn lock holds this chat turn
  and that the chat turn's done key is missing. A stale or replayed order is reported `skipped`.
- The supervisor skips a run order issued more than 15 minutes ago (`ORDER_MAX_AGE_MS`), and any
  attempt lower than the one it last ran for that chat turn. 15 minutes is a little above the
  10-minute start limit (`MACHINE_START_LIMIT_MS`): by then the chat turn's workflow run has ended
  the chat turn, so no real order is still waiting. A test keeps the start limit below the order
  age limit.
- **The record of used orders.** The supervisor records each run order it started a runner for,
  or reported `skipped` or `failed`, in `/var/lib/factory/used-orders.json` (root only, 0600). It
  never acts on a used run order again. The signature alone does not stop a replay: anyone with the
  main Redis token can copy a signed order and write it back later, together with the turn lock and
  the done key the supervisor checks. The record is the one fact such a person cannot change. It
  lives on the disk, so it survives a supervisor restart and a reboot, which `/run` does not. Each
  entry stays 30 minutes, twice the order age limit, so a clock that steps back does not make an
  old order new again. When the file is there but cannot be read, every order issued before that
  moment counts as used.
- While the stop fence is held, run orders wait for the next boot's supervisor ([The stop
  fence](#the-stop-fence)).

The supervisor fetches a full order only for a session it has not handled, so a long message is not
sent again on every poll.

**Polling cost.** Upstash's REST API has no blocking reads, so the supervisor polls. One script call
every 2 seconds is about 1,800 commands an hour while the machine is on: about $0.0036 an hour at
$0.20 per 100,000 commands. That holds if Upstash counts a script call as one command, which its
docs do not say.

## Signed messages and the bootstrap

**Proposed ([P139](./decisions.md#p139)).**

**Why sign.** Every runner on every host holds the main Redis token, and its agent can read it
([P124](./decisions.md#p124)). Without signatures, an agent in any sandbox could start runners on
another person's machine, with that person's subscription and files. It could also plant a fake
sign-in link in Settings, to steal that person's subscription login, or finish the owner's sign-in
with a code from its own Claude account. Signing closes all three. A signed run order copied and
written back later is stopped by the supervisor's [record of used
orders](#orders-describe-what-should-run).

**The keys.** Each machine has its own secret. It is derived, never stored:

```text
HKDF-SHA256(ikm = MACHINE_ROOT_SECRET, salt = machine_id, info = "machine-secret:v<secret_version>", 32 bytes)
```

`MACHINE_ROOT_SECRET` is a server setting with a different value in each environment, so a dev
deployment cannot command production machines. Three keys come from the machine's secret:
`req = HMAC(secret, "req")`, `rep = HMAC(secret, "rep")` and `seal = HMAC(secret, "seal")`.

**Signing.** Every message is an envelope:
`{"p": "<payload JSON>", "s": "<base64url HMAC-SHA256 of p>"}`.

- The web app's server signs orders, sign-in requests and sign-in codes with `req`. It also signs
  its own record of a Google Cloud operation (`machine:{m}:op`) with `req`, so nothing but the
  server can set the error that Settings shows.
- The supervisor signs launch reports, heartbeats, login status and sign-in states with `rep`.
- Each side drops anything whose signature fails. The supervisor also drops a message for another
  machine, with an old key version (`kv`), or with bad IDs, and a sign-in request older than 15
  minutes or a sign-in code older than 2 minutes.

**The sealed API key.** For the API key auth method, the run order carries the API key sealed with
AES-256-GCM under `seal`, with the order key as associated data. The workflow step reads the key
from its own environment and seals it; the key is never a step's argument or result. The key is
never stored on the machine. It sits only in that runner's env file, which only root can read and
which is deleted after the start, and in the runner's environment. A new key on Vercel applies from
the next chat turn.

**The bootstrap.** The supervisor needs the machine's secret and the Redis settings before it can
read a signed order. The web app's server puts them in the one-time metadata value
`factory-bootstrap` when it creates the VM:
`{machineId, kv, machineSecret, redisUrl, redisToken, idleStop: true}`.

- The startup script copies it to `/etc/factory/bootstrap.json`, which only root can read. Runner
  units cannot see `/etc/factory`.
- After the supervisor's first signed heartbeat, the web app's server deletes the metadata value and
  records that the machine is enrolled.
- From then on, the bootstrap lives only in that root-only file. The `agent` user cannot reach the
  metadata server either ([What the agent can reach](#what-the-agent-can-reach)).
- Until that first heartbeat, anyone who can read the VM's metadata can read the bootstrap
  ([Accepted risks](#accepted-risks)).

## How a chat turn reaches a machine

**Decided ([D133](./decisions.md#d133)).** Vercel Workflow starts each chat turn and runs the
heartbeat check, on a machine as in a sandbox.

**Proposed ([P134](./decisions.md#p134)).** One `chatTurn` workflow serves both hosts. Only starting
and stopping the runner, keeping a sandbox awake and the sandbox's idle stop depend on the host.

**The chat route** starts every chat turn the same way on both hosts. It checks the session record,
takes the turn lock, writes `turn.requested` and starts the chat turn's workflow run ([16: The flow
of a chat turn](./16-harness-sandbox.md#the-flow-of-a-chat-turn)). The session record names the
session's host, its machine, its model and its auth method ([P122](./decisions.md#p122),
[P137](./decisions.md#p137)). The chat route passes them into the workflow run's input, and
auto-continue copies them into the next chat turn's input. Before it takes the turn lock, the chat
route refuses:

- a message in a session whose machine was deleted (`409 machine_deleted`);
- a message in a subscription session whose machine's signed login status says signed out
  (`409 signed_out`). An unknown status lets the message through, and the supervisor checks it at
  the start.

A workflow run whose input names no host runs as a sandbox run with the API key.

**Starting on a machine.** On a machine, the workflow run's first step is a loop of short steps,
with `sleep()` between them. Each step:

1. reads the chat turn's state in Redis and loads the machine's record;
2. checks that the machine settings are set;
3. takes one bring-up action ([Bringing the machine up](#bringing-the-machine-up));
4. when the machine is ready, stores the runner's files in Redis if they are missing, and writes the
   signed run order for this attempt unless it is already there. When writing it shows the stop
   fence held, the step waits 10 seconds; the order stays for the next boot's supervisor;
5. reads the supervisor's signed launch report for the session, and decides.

The decision is the pure, unit-tested `decideMachineStart`. Its rules, in order:

| When                                                                                          | Then                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The chat turn has ended                                                                       | Hand over to the heartbeat check, which sees the end.                                                                                                                                                                                                    |
| The machine was deleted                                                                       | Fail with `startup`: "This chat's machine was deleted."                                                                                                                                                                                                  |
| The report says `started` for this order                                                      | The runner has started.                                                                                                                                                                                                                                  |
| The report says `skipped`                                                                     | Hand over to the heartbeat check.                                                                                                                                                                                                                        |
| The report says `failed`                                                                      | Fail with the report's code (`startup` or `auth`) and message.                                                                                                                                                                                           |
| Bringing the machine up failed                                                                | Fail with `startup`.                                                                                                                                                                                                                                     |
| More than 10 minutes have passed since the first step (`MACHINE_START_LIMIT_MS`, provisional) | Fail with `startup` and a reason that names the situation: "Google Cloud did not start the machine: <error, or what it was still doing>", "The machine is on but its supervisor did not answer." or "The machine's supervisor did not start the runner." |
| The report says `installing`                                                                  | Wait 5 seconds. Note in the chat: "Installing the runner on the machine."                                                                                                                                                                                |
| Bringing the machine up is waiting                                                            | Wait as long as it says. Note in the chat: "Starting the machine. This can take a few minutes."                                                                                                                                                          |
| Anything else                                                                                 | Wait 3 seconds.                                                                                                                                                                                                                                          |

Each note shows once in the chat, as an info notice.

**The start grace counts from the supervisor's `started` report.** The workflow run records when it
first saw `started`. The heartbeat check's 120-second start grace counts from then, so machine boot
and runner installs never use it up. Boot time does count toward the chat turn time limit. A
10-minute wait is at most about 200 steps and sleeps, far below a run's limit of 25,000 events.

After that:

- **The heartbeat check is unchanged** ([P120](./decisions.md#p120)). It reads the runner's
  heartbeat in Redis on the same timer, with at most 3 runner starts per chat turn. Starting the
  runner again (attempt 2 or 3) goes through the same loop, so a stopped machine is started first.
  The heartbeat check keeps only a sandbox awake. The note for a new start says: "The runner stopped
  before the chat turn finished. Starting it again (attempt n of 3)."
- **A start that fails** ends the chat turn as `failed` with its code. An unexpected error ends it
  with `startup`.
- **Ending a chat turn.** When the workflow run ends a chat turn itself, it first writes a signed
  stop order for that chat turn: at the chat turn time limit, when its heartbeat check fails or
  cannot reach Redis, and when it ends the chat turn as `lost` or `interrupted` because the runner
  stopped beating. Such a runner may only be slow, and nothing else would stop it: the supervisor
  and the backstop job count it as work, and the runner watches only the stop key, which ending the
  chat turn deletes. Then the workflow run waits up to 25 seconds, until the supervisor reports
  `stopped`, a newer order replaces the stop order, or no fresh heartbeat comes. So, as on a
  sandbox, the runner writes nothing after the chat turn ends. If the wait runs out, the supervisor
  still kills the runner once it sees the chat turn's done key ([The supervisor](#the-supervisor)).
  Errors here are only logged.
- **Stop.** The person's **Stop** works as in a sandbox: the runner reads the stop request within 5
  seconds and ends the chat turn as `interrupted`. When the runner has stopped beating, the
  heartbeat check ends the chat turn as `interrupted` itself, after a stop order.
- **After the chat turn.** The workflow run leaves the machine up, because the owner's other
  sessions may be running on it. The sandbox's idle stop does not run for a machine. Auto-continue
  works as in a sandbox. The machine's idle stop stops the machine ([Machine idle
  stop](#machine-idle-stop)).

### Bringing the machine up

The pure `decideBringUp` looks at the machine's state in Google Cloud, a fresh heartbeat with a good
signature, the stop fence, the web app's boot hash and whether the machine is enrolled. Each call
makes at most one change in Google Cloud. The chat turn's workflow run, the Start button and the
sign-in all use it.

| The machine is                                                            | Action                                              | Then                                         |
| ------------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------- |
| Missing                                                                   | Create it                                           | Wait 15 seconds                              |
| Stopped, with an old boot hash, or not enrolled and without its bootstrap | Rewrite its boot metadata                           | Wait 3 seconds                               |
| Stopped                                                                   | Delete the stop fence, then start it                | Wait 10 seconds                              |
| Starting or stopping                                                      | None                                                | Wait 10 seconds                              |
| Running, with no fresh heartbeat                                          | None                                                | Wait 5 seconds, "waiting for the supervisor" |
| Running, with the stop fence held                                         | None                                                | Wait 10 seconds                              |
| Running, with a fresh heartbeat, not enrolled                             | Delete the bootstrap metadata, record the enrolment | Ready                                        |
| Running, with a fresh heartbeat                                           | None                                                | Ready                                        |
| In any other state, such as suspended                                     | None                                                | Failed                                       |

**Following Google Cloud's operations.** Google Cloud can accept a call and fail it afterwards.
For the REST API, the details of a full zone appear in the call's operation, in `error.errors[]`
([references](./references.md#harness-machines-read-2026-12-15)). So when Google Cloud accepts a
call to create the machine, start it or rewrite its boot metadata, the web app's server keeps the
call's operation in `machine:{m}:op`, signed, for 1 hour. Each later bring-up reads the operation
again with `zoneOperations.get`:

- **Still running.** For up to 2 minutes after the call, bringing the machine up makes no new call
  to create, start or rewrite the machine, and waits.
- **Done.** The record is deleted. An operation Google Cloud no longer keeps counts as done.
- **Failed.** The record keeps the error, `<code>: <message>`. The bring-up that finds it reports
  the error and makes no call; the next one asks Google Cloud again. The chat turn's workflow run
  names the error if its start limit runs out, and Settings shows it ([Managing
  machines](#managing-machines)).

An operation that cannot be read counts as nothing to wait for.

## Task runs on a machine

**Proposed ([P160](./decisions.md#p160)).** A person sends a board task to Claude Code on one of
their own machines (D150). Whether a sandbox is offered too is **Open (O80)**: until it is decided,
task runs use machines only and no sandbox code is built for them.

- **A session of kind `task`.** The first run of a task by a person on a machine makes a session
  with that machine, the subscription auth method and one automatic continue. A later run of the
  same task by the same person on the same machine uses the same session, so it works in the same
  folder and conversation. The `task_runs` table keeps each run: its task, sender, session, state,
  outcome, turns and cost.
- **The same chat turn path.** The web app's server takes the session's turn lock, writes
  `turn.requested` and starts the `chatTurn` workflow run with the run's id and the chat turn the
  board made for it (`task_runs.turn_id`), as the chat route does. The heartbeat check, the 3
  runner starts, the chat turn time limit and auto-continue work as for a chat; an automatic
  continue hands the run over to its new chat turn (`taskRuns.turnContinued`). The run is
  `working` once the supervisor reports the runner started. When the chat turn ends, the workflow
  run's last step reads that chat turn's own end (its done key, and its `turn.ended` found by its
  chat turn ID) and reports it to the board for that run and chat turn (`taskRuns.turnEnded`),
  which ends the run, makes it wait for a reply, or starts its next turn. The board applies only
  the end of the run's current chat turn, once, so an older chat turn never changes a newer run
  in the same session. The step is skipped when an automatic continue took the run over.
- **How the board follows the run.** Each state change (starting, working, waiting, working again
  for the next turn, ended) sends the board's live update, so every open tab loads the task's run
  summary again, and a light run hint on the board's channel. While the runner is alive, the
  heartbeat check also reads the chat turn's newest unfinished tool call from the session's events
  and, when it changed, publishes a run hint with its name (`taskRuns.runTool`): at most once a
  check, so at most every 10 seconds. The run card shows that name; nothing stores it.
- **One chat turn at a time in a session.** Send, or a reply that starts a new run after a
  completed one, reuses the session only while no chat turn runs in it. Otherwise it is refused:
  "The last run on this task is still stopping. Try again in a moment." A reply's new run is
  checked as Send is (the subscription login, the supervisor's version and no API key chat running
  on the machine) before it starts.
- **The run token.** Each time the start step writes a new run order, it makes a run token for the
  run's current chat turn (`taskRuns.mintToken`, refused for any other chat turn) and seals it in
  the order (`sealedBoardToken`) with the machine's request key, as it seals the API key for a
  chat. A new token replaces the run's earlier one, and the end of each chat turn revokes it. The
  supervisor writes it to the runner's root-only env file as `FACTORY_BOARD_TOKEN`, never to the
  chat turn's input file. The runner gives it to Claude Code only as the `Authorization` header of
  the board's MCP server, `<SITE_URL>/mcp`, with Claude Code's settings files and other MCP servers
  turned off, and adds it to the strings it redacts from events.
- **No company key.** A task run's order carries no API key, and the runner refuses a task run with
  any auth method but the subscription. Claude Code's environment drops the run token, the Redis
  token and every model provider key. The runner also redacts the subscription login's own tokens
  from events.
- **The supervisor's version.** An older supervisor drops the board fields it does not know, so the
  Send menu offers a machine only when its fresh heartbeat names this build's supervisor ("Restart
  <machine> to run tasks on it.").
- **The Send menu in the web app.** The switch comes with the session (`GET /api/session`), so
  the task panel's Send to agent button and the Tasks page's row action know at first paint
  whether they show. While it is on, they ask `GET /api/chat/task-runs/availability` once: the
  machine settings the server lacks, and the person's own machines with their live facts. The
  button is hidden while the switch is off, and disabled with the reason when the server lacks a
  setting or the person has no machine signed in to their subscription. Opening the menu asks
  `GET /api/chat/task-runs/options` for that task. Send posts only the board, the task, the
  machine, the model and an optional note to `POST /api/chat/task-runs`; the server picks the
  subscription and refuses a host kind or auth method it does not offer. The run card's Show work
  reads `GET /api/chat/task-runs/<run>/events`, the sender only, and Stop posts
  `POST /api/chat/task-runs/<run>/stop`.
- **What a run's agent can reach on the machine.** The same as any session's agent ([What the
  agent can reach](#what-the-agent-can-reach)): the owner's other sessions, the owner's
  subscription login and the main Redis token. Only the machine's owner sends tasks to it. The
  main Redis token is in every runner's environment, so a task's text can steer the agent into
  reading it; it stays the one known exception until each machine has its own Upstash user.
  **Proposed:** `TASK_RUNS_ENABLED` stays off on production until then. A run's replies,
  questions, file names and uploaded files (all of a file up to 10 MB) are refused with
  `secret_in_text` when they hold a key, as they are or Base64-encoded; that check is cheap, and
  another encoding gets past it.
- **Never at the same time as the company's API key.** An agent can read another session's API key
  on the same machine, so a task run and one of the owner's `/chat` sessions with the API key never
  run there at the same time (`harness/key-separation.ts`, `server/key-use.ts`). An API key chat
  counts as running while it holds a turn lock or its runner shows in the machine's heartbeat; a
  task run counts while it is open, waiting for a reply too, or while its chat turn is still
  stopping after it ended. The check looks at every such session on the machine with a chat turn
  in the last 12 hours, twice the turn lock's 6 hours, however many there are
  (`taskRuns.keyUse`). Send and a reply's new run are refused with `api_key_chat`, "Stop your API
  key chat on <machine> first.", and the Send menu greys the machine out with the same line. Every
  chat turn of a run checks again after the run's row exists; a turn that would start beside such
  a chat ends the run `failed` with that line, and Send answers with the same `api_key_chat`
  refusal. A `/chat` message with the API key on that machine is refused with `task_run_open`.
  Its line names the open run's task, says whether the run is working or waiting for a reply, and
  gives the task's address, where its run card has Stop: "The run on task #12 of the main board is
  waiting for a reply on <machine>. Stop it from the task's run card (/board/main/tasks?task=12),
  or wait until it ends." The chat's check comes after its turn lock is taken and its latest chat
  turn time is set, so two starts at the same moment always see each other. An API key chat's
  automatic continue is checked the same way and ends its chat turn `failed` with that line. A
  chat with the subscription runs beside a task run. This keeps the two apart in time only: code a
  task run leaves on the machine can run in a later API key chat ([What the agent can
  reach](#what-the-agent-can-reach), known limit 5).
- **The backstop.** The minute job (`/api/cron/minute`) revokes ended tokens, ends runs that waited
  7 days for a reply, and ends a run whose session has been quiet for 15 minutes with no turn lock
  and no event, from its current chat turn's own end when it has one, and `lost` otherwise.

## Machine idle stop

**Decided ([D134](./decisions.md#d134)).** A machine stops on its own when no session is running on
it.

**Proposed ([P135](./decisions.md#p135)).**

- **The supervisor stops its machine.** It powers the machine off (`systemctl poweroff`) when all of
  these hold:
  - the bootstrap allows it (`idleStop`), which it does when the machine provider can start the
    machine again;
  - no runner unit is active;
  - no sign-in is running;
  - 15 minutes have passed since the latest of the boot, the last runner's end, the last handled
    order and the last sign-in.

  Its heartbeat says since when the machine is idle, so Settings can show when it stops.

- **A stopped machine.** It keeps its disk, with each session's workspace and conversation and its
  owner's subscription logins. Google Cloud charges no CPU or memory for a stopped machine, but it
  charges for the disk while the disk exists.
- **Why the supervisor decides.** In a sandbox, each chat turn's workflow run stops the sandbox 10
  minutes after its session's latest chat turn event (D124). A machine runs many sessions, so no one
  session's workflow run can tell that the machine is idle. The supervisor sees every runner on its
  machine.

### The stop fence

A run order could arrive just as the supervisor decides to stop. The stop fence closes that race. It
is the Redis key `machine:{m}:stopping`, which holds who took it, for at most 15 minutes: the
supervisor's boot ID, `web` (the Stop and Delete buttons in Settings) or `backstop` (the backstop
job). The Stop button takes it like the idle stop does; Delete and the backstop job's stop of a
quiet supervisor take it by force.

- Before the poweroff, the supervisor takes the fence with its boot ID. The Redis script gives the
  fence only when every session's order has been reported on, and deletes the heartbeat in the same
  step.
- If the order is written first, the fence is refused, and the machine stays up.
- If the fence is taken first, writing the order returns the fence's holder. The order stays in
  Redis. The chat turn's workflow run waits until the machine has stopped, deletes the fence and
  starts the machine. The next boot's supervisor also deletes the fence at its start, and finds the
  order.
- **While the fence is held,** whoever holds it, the supervisor leaves every run order unhandled,
  with no report, for the next boot's supervisor. It still handles stop orders. It reads the fence
  at each poll, and checks it again for a run order that replaced a polled stop order.
- If the poweroff fails, the supervisor releases the fence, carries on and tries again a minute
  later. If the release fails too, run orders wait until the fence ends, at most 15 minutes.

### The backstop job

A scheduled job every minute is the backstop (`/api/cron/minute`, [P129](./decisions.md#p129)). It
runs after the board's minute jobs, on its own, so a failure in one does not stop the other. It
looks only at the machine records in its own environment's database, and acts only on their VM
names, never on a label search.

- **A quiet supervisor.** When a machine has no fresh heartbeat with a good signature, the job notes
  since when it is quiet. It stops the machine, taking the fence by force, when the machine started
  more than 10 minutes ago (by Compute Engine's `lastStartTimestamp`) and has been quiet for more
  than 5 minutes. This catches a supervisor that crashed or never started.
- **An overdue idle stop.** When the heartbeat shows no runners and the machine has been idle for
  more than 25 minutes, the supervisor's own stop has failed. The job takes the fence, without
  force, and stops the machine. This also catches an older supervisor that keeps running but never
  stops its machine.
- **A deleted machine that is still there.** A delete that Google Cloud accepted can still fail,
  and nothing else would stop a VM whose record is deleted. So for each machine deleted in the last
  3 days, the job reads the VM's state. When Google Cloud still has the VM, the job asks it to
  delete the VM again, with a new `requestId`. While Google Cloud is still deleting the VM, this
  can send a second delete; a refusal is only logged. Errors are logged for each machine, so one
  never stops the others.

The limits of the first two rules are provisional until boot time is measured ([Tests still to
run](#tests-still-to-run)).

## Subscription login

**Decided ([D131](./decisions.md#d131)).** On a machine, a harness can use the subscription auth
method: the owner's own plan with a model provider. For Claude Code that is a Claude Pro or Max
plan. What Anthropic's terms say about it is in [What Anthropic allows](#what-anthropic-allows).

**Decided ([D140](./decisions.md#d140)).** The subscription auth method is always available on a
machine.

**Proposed ([P136](./decisions.md#p136)).** The machine's owner signs in once, through Settings or
a terminal, and all the owner's sessions on the machine share the subscription login.

**Where it lives.** The subscription login is Claude Code's own saved login, in
`/home/agent/.claude/.credentials.json` (0600, owned by `agent`).

- A machine has one owner (D136), so one Claude config folder serves all the owner's sessions on it.
  Claude Code's shared refresh lock lets only one process renew the login at a time.
- Nothing copies, reads or moves the file; a copied login breaks. `claude setup-token` and
  `claude auth login --console` are never used.

**Signing in through Settings.**

1. **The machine's owner asks.** They press "Sign in with your Claude plan" in Settings → Machines.
   The web app's server checks the owner and the request's origin. It makes a sign-in
   ID, writes a signed sign-in request that names the runner version, stores that version's runner
   files in Redis, brings the machine up and returns the sign-in ID.
2. **The browser asks for news** every 2 seconds. Each time, the web app's server brings the machine
   up again and returns the signed sign-in state. The browser drives the wait, so no workflow run is
   needed, and closing the tab abandons the sign-in.
3. **The supervisor starts Claude Code's own sign-in.** It installs the runner version if needed,
   stops any older sign-in and runs that runner's `claude auth login --claudeai` as `agent`. The
   command gets only `HOME`, `CLAUDE_CONFIG_DIR`, `PATH` and `BROWSER=/bin/true`. Its input and
   output are pipes; it needs no terminal.
4. **The link.** The supervisor takes the first output line that matches
   `^https://claude\.ai/oauth/authorize\?\S+$` and sends it back, signed. With no link within 60
   seconds, the sign-in fails.
5. **The owner signs in on Anthropic's pages.** The page checks the link's shape again, offers to
   open it in a new tab, and shows a field: "Paste the code Anthropic shows".
6. **The code.** The web app's server checks its shape, `<code>#<state>`; for a code without the
   `#`, the page asks for all of it. It checks that the sign-in ID is the current one, signs the code
   with the sign-in's ID and puts it in Redis for at most 2 minutes. It never logs, stores or echoes
   the code, not even in an error.
7. **The supervisor finishes.** Its next poll takes the code and deletes the key. It drops a code
   whose signature, machine, key version or sign-in ID does not match, or that is older than 2
   minutes. It types the code into Claude Code's `Paste code here if prompted` prompt.
   - When Claude Code accepts it, the supervisor reads `claude auth status` and writes the signed
     login status.
   - A code Claude Code does not accept fails the sign-in: "That code was not accepted. Start the
     sign-in again."
   - With no code in 10 minutes, or after Cancel, the supervisor stops the sign-in.
8. **Settings shows the result:** the plan, the email and when the login ends, with a warning when
   that is within 7 days.

**Signing in from a terminal.** For people with OS Login access to the machine, Settings also shows
this command:

```bash
gcloud compute ssh <instance> --zone <zone> -- sudo factory-sign-in
```

`factory-sign-in` runs the newest runner's `claude auth login --claudeai` as `agent`. The code is
typed on the machine and never passes through the web app.

**How a runner uses it.** For a subscription order, the supervisor first checks
`claude auth status`. It starts the runner without `ANTHROPIC_API_KEY`, with
`CLAUDE_CONFIG_DIR=/home/agent/.claude`. As a second guard, the harness provider's `claude-code/`
folder removes these from the environment it gives Claude Code when the auth method is subscription:
`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `ANTHROPIC_BASE_URL`,
`CLAUDE_CODE_USE_BEDROCK` and `CLAUDE_CODE_USE_VERTEX`. API key sessions on the same machine use the
same folder with the key set; through the Agent SDK, the key always wins.

**When it fails.** A missing or ended login fails the chat turn with an `auth` error. The chat then
says: "Claude Code's subscription login on your machine is missing or has ended. Sign in again in
Settings → Machines." The supervisor reads the status again at boot, every hour, after each sign-in
and after each subscription runner ends.

- **The web app never sees or stores the tokens.** It sees only the signed sign-in link and the
  one-time code. Claude Code exchanges the code for its tokens on the machine.
- **Renewing.** Claude Code renews its tokens itself. A subscription login still ends on a date:
  "Using Claude Code doesn't extend the login." `claude auth status` shows when it ends.
- **Checked on 2026-12-15**, with Claude Code 2.1.346: `claude auth login` runs with no terminal and
  no browser. It prints the link and the prompt on its output and reads the code as one line. A full
  sign-in was not done, because it needs a person's Claude account.

### What Anthropic allows

Read on 2026-12-15 ([references](./references.md#harness-machines-read-2026-12-15)). Two passages
forbid what P136 builds. The second allows it when Anthropic has approved it first:

- **Claude Code's legal page**, under "Authentication and credential use": "Developers building
  products or services that interact with Claude's capabilities, including those using the Agent
  SDK, should use API key authentication through Claude Console or a supported cloud provider.
  Anthropic does not permit third-party developers to offer Claude.ai login into their own
  applications, or to route requests through Free, Pro, Max, or Ultra plan credentials on behalf of
  their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or
  session tokens — sign-in to a Claude account must complete through Anthropic's own flow."
- **The Agent SDK overview**: "Unless previously approved, Anthropic does not allow third party
  developers to offer claude.ai login or rate limits for their products, including agents built on
  the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead."

The runner is built on the Agent SDK (D116, P125), and the web app offers the subscription auth
method (P136). So a machine session that uses a Claude subscription (D131) conflicts with both
passages unless Anthropic approves it first. Whether they also cover a team that runs the web app
only for its own people is not confirmed. The web app's server also passes the one-time code to the
machine, which may count as intermediating a credential.

**Another route.** The legal page also says the rules do not "prevent an end user from signing in
to the unmodified Claude Code binary with their own Claude subscription, including where a platform
hosts Claude Code". For sessions that use a subscription, the supervisor could run the
unmodified `claude` program directly instead of through the Agent SDK. Whether Anthropic counts that
as allowed is not confirmed either. The terminal path ([Subscription login](#subscription-login))
also keeps the one-time code on the machine, away from the web app.

The legal page also says that the usage limits of the Pro, Max and Ultra plans "assume ordinary,
individual usage of Claude Code and the Agent SDK". Many sessions at once on one subscription can
reach the plan's limits sooner.

## Auth method

**Decided ([D131](./decisions.md#d131)).** A sandbox session uses the API key. A machine session
uses the API key or a subscription.

**Proposed ([P137](./decisions.md#p137)).**

- **Picked once.** The person picks a session's host, model and auth method when starting it. The
  session record keeps them, with the harness (`claude-code`) and the model provider (`anthropic`),
  and nothing changes them later. The session keeps its host for its whole life, because its
  workspace and conversation live on that host's disk.
- **The host.** Sandbox, or the person's own machine. Sandbox is the default, and the browser
  remembers the person's last pick (`factory.chat.picks`). Send to agent remembers its own picks
  apart (`factory.taskRun.picks`), so trying something in `/chat` never changes what a task is sent
  with.
- **The model.** Claude Opus (`opus`, the default) or Claude Sonnet (`sonnet`). The runner passes
  the alias to Claude Code. A session from before machines has no model, so Claude Code uses its
  default model.
- **The auth method.** A sandbox session always uses the API key, and Postgres refuses anything
  else. On a machine, the owner picks the API key or their subscription (D140). The subscription
  choice stays disabled, with "Sign in on your machine in Settings → Machines", until the machine's
  subscription login says signed in.
- **Checks.** The chat route refuses a model it does not know, a machine host when the machine
  settings are missing, and a subscription on a sandbox. The session's `create` checks that the
  machine exists, is not deleted and belongs to the person.
- **In the chat.** A new chat's composer has three menus: Runs on, Model and, on a machine, Auth
  method. Its intro text names the host. An open chat shows a read-only line beside Auto-continue,
  such as "My machine · Claude Opus · Subscription".

Two facts shape this:

- **Claude Code prefers the API key.** When `ANTHROPIC_API_KEY` is set, Claude Code uses it before a
  subscription login, and a run without a terminal always does. So a session that uses a
  subscription must run Claude Code without the API key in its environment.
- **Whom the API key may serve.** Anthropic's terms let a company use its own API key "for use by
  the customer's own authorized users", billed to the key's owner. They do not let a product "pay
  for, resell, or intermediate Claude usage on their end users' behalf". So the API key serves the
  team that owns it. If other organizations use the web app (O10), their people need their own key
  or subscription.

## Managing machines

**Decided ([D138](./decisions.md#d138)).** Settings is a page of its own, and it gets a Machines
section to manage machines.

**Proposed ([P140](./decisions.md#p140)).** Settings → Machines is at `/settings/machines`, in the
"You" group. It reads the machines from `GET /api/machines`. It reads them again every 3 seconds
while a machine is starting, stopping or signing in, and every 30 seconds otherwise.

- **Not set up.** When the web app's server has no machine settings, it says "Machines are not set
  up on this server."
- **No machine yet.** "Run chats on a machine of your own." People with the owner role get "Add
  machine"; others get "Ask an owner to add a machine for you."
- **Add machine**, for people with the owner role only, asks for a name (1 to 60 characters) and the
  owning person: yourself by default, or a person without a live machine. It shows the fixed shape
  (Google Cloud, us-central1-a, e2-standard-4, 4 vCPUs, 16 GB, a 100 GB disk) and the rough cost:
  about $0.14 an hour while running, and about $10 a month for the disk while the machine exists.
- **A machine card** shows:
  - the name, which can be changed, and, to people with the owner role, the machine's owner;
  - the state: "Not created", Starting, "Running · N chat turns", "Idle · stops at <time>",
    Stopping, Stopped, or "Problem: <error>". "Not created" means that Google Cloud has no VM for
    the machine yet. When Google Cloud refused the create, or accepted it and failed it later, such
    as in a full zone, the card shows "Problem: <Google Cloud's error>" instead ([Following Google
    Cloud's operations](#bringing-the-machine-up)). A running machine whose supervisor has not sent
    a heartbeat yet shows Starting. "Problem" also shows a state the web app's server cannot act
    on, and the supervisor's last error while no chat turn runs;
  - "Google Cloud · us-central1-a · e2-standard-4", and "Update waits for the next start" when the
    supervisor is older than the web app;
  - Start and Stop, for the machine's owner and people with the owner role. Start shows for a
    stopped machine and for one not created, which it asks Google Cloud to create again. One press
    keeps bringing the machine up for up to 20 seconds while Google Cloud works on the call, so an
    error that Google Cloud reports a few seconds after accepting the call still shows. Stop is
    disabled while chat turns run: "Stop the running chats first";
  - Delete, in a menu. It asks for the name to be typed and is refused while chat turns run. It
    warns that the disk, every workspace and the subscription login go with the machine, and that
    the chats stay readable but cannot continue;
  - the note "Stops by itself 15 minutes after its last chat turn."
- **A Claude subscription panel**, for the machine's owner only:
  - the login's status: "Not signed in", or the plan, the email and when the login ends, with a
    warning within 7 days of the end;
  - a button, "Sign in with your Claude plan" or "Sign in again";
  - the sign-in steps, on the page: "Starting your machine…", "Getting the sign-in link from Claude
    Code…", the link and the code field, "Checking…", then done or the error, with "Try again" and
    Cancel;
  - "Use a terminal instead", which shows the `gcloud` command.

## Machine shape

**Proposed ([P138](./decisions.md#p138)).** A Google Cloud machine uses these settings, after
[Access to Google Cloud](../gcp-access.md#manage-a-machine).

| Setting          | Value                                                                                                                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Project and zone | `birdwatch-ai` (`GCP_PROJECT_ID`), `us-central1-a` (`GCP_ZONE`)                                                                                                                                                                            |
| Machine type     | `e2-standard-4`: 4 vCPUs and 16 GB of memory, about $0.14 an hour while running                                                                                                                                                            |
| Disk             | 100 GB balanced persistent disk (`pd-balanced`), deleted with the machine; about $10 a month while it exists                                                                                                                               |
| Image            | Debian 12 (`projects/debian-cloud/global/images/family/debian-12`)                                                                                                                                                                         |
| Runs as          | The `factory-vm` service account (`GCP_VM_SERVICE_ACCOUNT`), with only the `logging.write` and `monitoring.write` scopes                                                                                                                   |
| Signing in to it | OS Login on (`enable-oslogin=TRUE`), project SSH keys blocked (`block-project-ssh-keys=TRUE`)                                                                                                                                              |
| Network          | One public address on the `default` network, which lets anyone on the internet reach port 22 (SSH). OS Login is the only guard. Nothing else on the machine listens for connections from outside, and the web app's server never uses SSH. |
| Metadata         | `startup-script`, `factory-boot-hash`, and `factory-bootstrap` until the first signed heartbeat                                                                                                                                            |
| Labels           | `app=factory`, `factory-machine=<machineId>`                                                                                                                                                                                               |
| Name             | `<MACHINE_NAME_PREFIX><machineId>`: `factory-m-` in production, `factory-dev-m-` on dev                                                                                                                                                    |
| Made by          | The web app's server, when a person with the owner role adds the machine ([P140](./decisions.md#p140)), and again when the VM is missing and a chat turn, Start or the sign-in brings the machine up                                       |

The disk holds each session's own folder, with its workspace, and Claude Code's config folder, with
every session's conversation and the owner's subscription login.

### Google Cloud calls

**Decided ([D139](./decisions.md#d139)).** The web app's server calls Compute Engine through
`@googleapis/compute`, Google's REST client for Compute Engine.

**Proposed ([P141](./decisions.md#p141)).** It uses version 51.0.0 of the client, through its v1
API, and google-auth-library 11.4.1 signs the calls. The instance calls go to
`https://compute.googleapis.com/compute/v1/projects/<GCP_PROJECT_ID>/zones/<zone>/instances`:

- get (a 404 means the VM is missing);
- insert (a 409 means it exists already);
- start and stop;
- setMetadata, with the metadata's fingerprint (a 412 means read it again);
- delete (a 404 means it is already gone).

And one call on an accepted call's operation, under
`https://compute.googleapis.com/compute/v1/projects/<GCP_PROJECT_ID>/zones/<zone>/operations`:

- get, `zoneOperations.get` (a 404 means Google Cloud no longer keeps it, which counts as done).

How the calls behave:

- **Safe to repeat.** Every call that changes something passes `?requestId=<UUID>`. The workflow
  function makes the UUID, so it stays the same when the run replays.
- **No waiting inside a call.** No call waits for Google's operation to finish. The caller reads the
  machine's state and the operation again after a sleep ([Bringing the machine
  up](#bringing-the-machine-up)).
- **Errors are answers.** Google Cloud's error answers come back as results, not exceptions, so a
  full zone does not use up a step's retries. A 2xx answer whose operation already holds an error
  counts as an error answer too. Missing settings throw.
- **States.** PROVISIONING and STAGING count as starting, RUNNING as running, PENDING_STOP,
  STOPPING and SUSPENDING as stopping, and TERMINATED as stopped. SUSPENDED and REPAIRING are other states, which
  bringing the machine up does not handle. `lastStartTimestamp` gives the last start time.
- **The credential.** The server setting `GCP_SERVICE_ACCOUNT_KEY` holds a service account's JSON
  key. Only a service account key is accepted: its fields go to google-auth-library's JWT client,
  which signs every call the client makes. The calls use the scope
  `https://www.googleapis.com/auth/compute`.
- **Why this client ([D139](./decisions.md#d139)).** More machine control, such as backups and
  remote control, is coming, and `@googleapis/compute` covers all of Compute Engine's v1 API, such
  as disks and snapshots. `@google-cloud/compute` would put 12 to 43 MB of protobuf files into the
  workflow bundle.
- **Loading the client.** The package's main entry also loads its alpha, beta and preview APIs, so
  the web app's server loads only `@googleapis/compute/build/v1.js`, with google-auth-library, on
  its first Google Cloud call. The client's own retries are off (`retry: false`). The build
  bundles both into the server output; the client adds about 1.26 MB to it (measured 2026-12-16).
- **Other machine providers.** The calls sit behind the `MachineProvider` interface. A machine
  provider with no API to start and stop machines sets `canStartStop: false`, its machines'
  bootstrap sets `idleStop: false`, and someone runs the startup script by hand.

### Server settings

The web app's server needs these settings. Their values live in the Vercel projects and in the
git-ignored env files, never in the repo: `.envs/.env.production` for production and the
accounts both sites share, `.envs/.env.dev` for the dev site (D71, D162).

| Setting                   | What it holds                                                             |
| ------------------------- | ------------------------------------------------------------------------- |
| `MACHINE_ROOT_SECRET`     | The root of every machine's secret, different in each environment         |
| `GCP_SERVICE_ACCOUNT_KEY` | A Google Cloud service account's JSON key, as a Sensitive Vercel variable |
| `GCP_PROJECT_ID`          | `birdwatch-ai`                                                            |
| `GCP_ZONE`                | `us-central1-a`                                                           |
| `GCP_VM_SERVICE_ACCOUNT`  | The `factory-vm` service account's email                                  |
| `MACHINE_NAME_PREFIX`     | `factory-m-` in production, `factory-dev-m-` on dev                       |

When the machine settings are missing, `/chat` offers only the sandbox, and Settings says that
machines are not set up.

### The Google Cloud credential

We recommend a narrower service account for the web app's server than `factory-admin`, which holds
`roles/compute.admin` over all of `birdwatch-ai`. Its custom role allows only:

- instances: get, create, start, stop, setMetadata, setLabels, setServiceAccount and delete;
- disks: create;
- zone operations: get, to follow an accepted call;
- subnetworks: use and useExternalIp;
- acting as `factory-vm`, on that account only.

A project Owner must create it ([Access to Google
Cloud](../gcp-access.md#a-narrower-key-for-the-web-apps-server)). Until then, the `factory-admin`
key works. Either way, the backstop job and every route act only on the VM names in their own
environment's records.

## The database

**Proposed ([P122](./decisions.md#p122), [P137](./decisions.md#p137),
[P140](./decisions.md#p140)).** The migration `0003_machines.sql` adds the `machines` table and new
columns in `harness_sessions`.

**The `machines` table** has one row for each machine:

| Column                     | What it holds                                                                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `machine_id`               | A lowercase UUID that the web app's server makes. It names the machine's Redis keys.                                               |
| `owner`                    | The person who owns the machine. Only their sessions run on it.                                                                    |
| `name`                     | The owner's label, 1 to 60 characters.                                                                                             |
| `machine_provider`         | `google-cloud`, the only one in v1.                                                                                                |
| `instance`                 | The VM's name, `<MACHINE_NAME_PREFIX><machine_id>`.                                                                                |
| `zone`                     | The VM's zone, `us-central1-a`.                                                                                                    |
| `secret_version`           | Which derived machine secret is current.                                                                                           |
| `enrolled_at`              | When the first signed heartbeat came and the bootstrap metadata was deleted.                                                       |
| `created_by`, `created_at` | Who added the machine, and when.                                                                                                   |
| `deleted_at`               | When the machine was deleted. Old chats keep pointing at the row. The backstop job checks the machines deleted in the last 3 days. |

A unique index allows one live machine for each owner.

**New `harness_sessions` columns:** `host` (`sandbox` or `machine`), `machine_id`, `harness`
(`claude-code`), `model_provider` (`anthropic`), `model` (an alias such as `opus`, or none for
Claude Code's default model) and `auth_method` (`api_key` or `subscription`). `sandbox_name` is set
only for a sandbox session. The migration `0011_task_runs.sql` adds `kind`: `chat` for `/chat`, or
`task` for a [task run's](#task-runs-on-a-machine) session, which `/chat` never lists or opens.

**What the constraints guarantee:**

- A foreign key on the machine and its owner makes Postgres itself refuse a session on another
  person's machine (D136).
- A sandbox session has a sandbox name, no machine and the API key (D131). A machine session has a
  machine and no sandbox name.
- Existing rows become sandbox sessions of Claude Code, with the API key and Claude Code's default
  model.

**What Postgres does not hold, on purpose:** secrets, the machine's power state, Google Cloud's
operations, heartbeats, the sign-in's progress and the subscription login's status. These are live facts, read from Google Cloud
and from signed Redis keys.

## What the agent can reach

**Proposed ([P124](./decisions.md#p124), [P139](./decisions.md#p139)).**

**Two Linux users.** The supervisor runs as root. The runners, Claude Code and the sign-in run as
`agent`, with no sudo and with `NoNewPrivileges`. So `agent` cannot:

- read `/etc/factory`, where the machine's secret and the Redis settings are;
- change `/opt/factory`, where the runner code is;
- stop the supervisor;
- power the machine off.

**The metadata guard.** Any process that can reach Google's metadata server can read every metadata
value, including the bootstrap and the access token of `factory-vm`. The startup script loads the
nftables table `inet factory_guard` on every boot. It rejects TCP and UDP from `agent` to
`169.254.169.254` and `fd20:ce::254` on every port but 53, so DNS keeps working. The supervisor
refuses to start runners while the guard is missing.

**What one session's agent can still do.** P124 is not built in v1, and every session's runner and
Claude Code run as the same user, `agent`. So one session's agent can:

- read the other sessions' workspaces and conversations, the owner's subscription login and, in API
  key sessions, the API key;
- change files that a later session reads or runs: another session's work folder and conversation,
  `/home/agent/.claude` and the shell's start files in `/home/agent`;
- read the main Redis token from its runner's environment, as in a sandbox. The token opens every
  chat's events, but signing stops it from commanding machines;
- stop the other sessions' runners, for example with `pkill node`. Each such chat turn loses its
  runner and uses up one of its 3 starts;
- send any of this away, because outgoing traffic is open.

A [task run](#task-runs-on-a-machine) follows a task's text, which other people on the board may
have written, so it can be steered into doing the same.

A chat turn with the API key auth method loads no Claude Code settings files, `CLAUDE.md` files or
MCP servers from disk (`settingSources: []` and `strictMcpConfig` in the runner's call to the Claude
Agent SDK). So a hook or an MCP server that a task run wrote into those files earlier never runs
in a later API key chat, where the API key is in Claude Code's environment. Such a chat also does
not read the `CLAUDE.md` of the folder it works in. Other planted code can still reach the key
later, such as a shell start file that the Bash tool's shell reads, or changed text in the chat's
own conversation or folder (known limit 5).

This is acceptable only because a machine has one owner (D136), and all of it belongs to that
person.

## What v1 leaves out

- **More than one machine per person.**
- **Other machine providers.** Rented servers and the person's own hardware come later (D135). The
  `MachineProvider` interface allows them.
- **A harness picker.** Only Claude Code exists.
- **Changing a session's host, model or auth method** (P137).
- **Signing out of a subscription login.** The owner signs in again, or deletes the machine.
- **Resizing, suspending and resuming a machine.**
- **Sending logs to Cloud Logging.** The logs stay in journald on the machine.
- **An Upstash ACL user for each machine**, a Redis user that can reach only that machine's keys.
- **Vercel OIDC federation**, so the web app's server signs in to Google Cloud with Vercel's
  identity tokens instead of a key.
- **A Linux user for each session** ([What the agent can reach](#what-the-agent-can-reach)).
- **A Google Cloud machine with no public address.** With outgoing traffic through Cloud NAT
  (Google's shared outbound gateway, which takes no connections from outside) and SSH only through
  Google's Identity-Aware Proxy tunnel, port 22 would be closed to the internet.
- **Sealing the sign-in code in the browser.**
- **Updating the supervisor while it runs.** It updates at the next boot.
- **Deleting quiet session folders** ([O67](./decisions.md#o67)). The disk keeps every session's
  files, and costs money, until someone deletes the machine.

## Accepted risks

**Proposed.** v1 accepts these risks:

1. **Anthropic's terms, by our reading, not confirmed.** The Agent SDK overview says claude.ai login
   in agents built on the SDK needs Anthropic's approval. The legal page lets a person sign in to
   the unmodified binary on a hosted platform, but forbids intermediating Claude.ai credentials, and
   passing the code on may count. The API key auth method on a machine raises no such question.
2. **The main Redis token on machines.** It is in every runner's environment, as in a sandbox today
   (P124), so an agent can read and write every chat's events. Signing stops it from commanding
   machines. The next step is an Upstash ACL user for each machine, after a test of Upstash's REST
   API.
3. **The bootstrap's window.** From the VM's creation until the first heartbeat, a few minutes,
   anyone with `compute.instances.get` in `birdwatch-ai` can read the bootstrap metadata, with the
   machine's secret and the main Redis token. A snapshot of the disk also keeps `bootstrap.json`.
4. **Changing a secret needs a new bootstrap and a restart.** A new Upstash token or
   `MACHINE_ROOT_SECRET` breaks every machine until then. An action that refreshes the bootstrap can
   come later.
5. **One Linux user for all of a machine's sessions** ([What the agent can
   reach](#what-the-agent-can-reach)). Each agent can read the other sessions' files and
   conversations, the subscription login and, in API key sessions, the API key. It can stop other
   runners. Outgoing traffic is open. This is acceptable only because a machine has one owner. A
   task run, which other people's text steers, can also leave code that runs later in one of the
   owner's API key chats on that machine, with the key in its environment: a shell start file in
   `/home/agent`, or changed text in that chat's folder or conversation. API key chat turns load no
   Claude Code settings files, `CLAUDE.md` files or MCP servers from disk, which closes the hook
   and MCP server ways in. A separate Linux user, with its own home and Claude Code folder, for task
   runs or for API key chats would close the rest; whether to build it is Open
   ([O81](./decisions.md#o81)).
6. **Operators are root.** People with OS Login admin rights in `birdwatch-ai` are root on every
   machine.
7. **Supervisor updates wait for a boot.** The protocol must stay backward compatible: version 1 may
   only gain optional fields. A supervisor that keeps running but never stops its machine is caught
   by the backstop job's overdue rule.
8. **Numbers not measured yet:** the 10-minute start limit, the backstop job's limits, install time,
   boot time and the zone's capacity. A full zone fails the chat turn after the start limit, with
   the reason.
9. **Google Cloud behaviour not confirmed:** that a poweroff from inside leaves the VM `TERMINATED`;
   how long Google remembers a `requestId` (so each check makes a new one); how long it keeps a
   finished operation (one it no longer keeps counts as done); and a start while the VM is
   `STAGING`, which the state rules avoid.
10. **Limits of a subscription login.** It ends on a date that using it does not move. A passing
    "another Claude Code process is refreshing it" error fails that chat turn. The Pro and Max
    limits assume one person's ordinary use, so many sessions at once reach them sooner.
11. **Cost.** About $10 a month of disk for each machine while it exists. Auto-continue can keep a
    machine on for days ([O67](./decisions.md#o67)). How Upstash counts a script call is not
    documented; an always-on machine may use up the free 500,000 commands a month in about 12 days.
12. **The first boot needs nodejs.org, Debian's mirrors and the npm registry.**
13. **Dev and production share `birdwatch-ai`**, and perhaps the Redis database. Names, UUID keys, a
    root secret for each environment and backstop jobs that act only on their own records keep them
    apart, but one Google credential could reach either.
14. **The sign-in code's safety leans on PKCE.** The design assumes that Claude Code's sign-in uses
    PKCE (likely, not confirmed), so a code read from Redis is useless without the supervisor's own
    verifier.

## Tests still to run

These need real resources. **Ask the user before each one.** Check on
the deployed dev environment, never on a local server.

1. **One real machine.** Create one from dev in `birdwatch-ai`: about $0.14 an hour, and about $10 a
   month for the disk until it is deleted. Measure the first boot to the first signed heartbeat, a
   start from stopped to running, and the runner's first heartbeat after an install. These set
   `MACHINE_START_LIMIT_MS` and the backstop job's limits.
2. **Stopping from inside:** that `systemctl poweroff` leaves the VM `TERMINATED`, as a stop through
   Google Cloud's API does. Google's guide gives `sudo shutdown -h now` for a clean shutdown but
   does not say so outright.
3. **Updates:** that the startup script runs on every start, and that a new boot hash brings a new
   supervisor.
4. **The metadata guard:** that `agent` cannot reach the metadata server, while DNS and root still
   work.
5. **A supervisor crash:** after `kill -9` of the supervisor during a chat turn, the runner goes on
   and the new supervisor adopts it.
6. **End to end:** a sandbox session and an API key session on a machine.
7. **Many sessions at once** on one `e2-standard-4`, and how many run before they slow each other
   down.
8. **The bootstrap** is deleted after the first heartbeat.
9. **Upstash commands** for each machine-hour, on Upstash's usage page.
10. **The subscription login**, with the user's own Claude account: the sign-in through Settings and
    through the terminal path, a subscription chat turn, two subscription sessions at once, and
    renewal after the machine was stopped for a day or more.
