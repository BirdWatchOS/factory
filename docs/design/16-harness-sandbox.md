# 16 · Running a harness in a sandbox

How Factory runs a [harness](./02-glossary.md#harnesses) for a [session](./02-glossary.md#harnesses).
Today this is the simple chat at `/chat` in the web app (Decided, D123). Each session gets its own
Vercel Sandbox. A small program inside it, the [runner](./02-glossary.md#harnesses), drives Claude
Code for one [turn](./02-glossary.md#harnesses) and writes its events to Upstash Redis. A Vercel
Workflow run for each turn starts the runner and starts it again when it stops. The sandbox stops
10 minutes after the chat's latest turn event. Postgres keeps the session record (D122, D126).

All sources were read on 2026-12-14. They are listed in the
[references](./references.md#harness-sandboxes-read-2026-12-14). These products change fast:
re-read the facts before building on them.

## Decided

- **Decided ([D119](./decisions.md#d119)).** Each session runs in its own dedicated Vercel
  Sandbox. A request starts the runner inside the sandbox, and it then runs on its own.
- **Decided ([D120](./decisions.md#d120)).** The runner writes its events to Redis, which sits
  between the sandbox and the web app.
- **Decided ([D121](./decisions.md#d121)).** A heartbeat check outside the sandbox watches the
  runner. When the runner has stopped or the sandbox has gone to sleep, the check starts it
  again, and the runner carries on by itself.
- **Decided ([D122](./decisions.md#d122), D126).** Postgres keeps each session record, with its sandbox
  and its harness conversation. When a person comes back to a session, Factory resumes the right
  sandbox and the right conversation, which is saved on the sandbox's disk.
- **Decided ([D123](./decisions.md#d123)).** Harness sessions run on Vercel Workflow, Upstash
  Redis and Vercel Sandbox. The first version is a simple chat at `/chat` in `apps/factory`.
- **Decided ([D124](./decisions.md#d124)).** The sandbox stops 10 minutes after the chat's latest
  turn event, so each new turn pushes the stop back.

## What Vercel Sandbox keeps and loses

Vercel calls each time a sandbox is up a "session". This doc calls that a **Vercel run**, so that
"session" always means a Factory session.

| Question                    | Answer                                                                                                                                                                                                                            |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What survives a stop        | Files only: "Files persist, processes don't." A persistent sandbox saves its disk when a Vercel run stops and restores it on the next one. Persistence is the default.                                                            |
| What stops a Vercel run     | Its timeout: 5 minutes by default, and at most 45 minutes on Hobby or 24 hours on Pro. Factory's Vercel team is on Pro. The timeout can be extended while the run is up. A stop request ends the run too. There is no idle sleep. |
| Waking up                   | A command sent to a stopped sandbox wakes it first. Restoring the disk takes about 250 ms (median), plus our own start-up.                                                                                                        |
| How long a saved disk lasts | 30 days after its last use by default, or forever when set never to expire. Every stop saves a new one, unless the sandbox keeps only its newest few. A sandbox that cannot resume is deleted after 14 days without use.          |
| Price                       | $0.128 per CPU-hour used, plus $0.0212 per GB-hour of memory while a Vercel run is up. Saved disks cost $0.08 per GB-month. Each vCPU comes with 2 GB of memory.                                                                  |

So the runner in the sandbox will be stopped sooner or later: at the timeout, by a stop or by a
crash. It must be able to stop at any time and pick the work up again from the disk. Claude Code
saves each conversation as a file in its config folder, and Factory keeps that folder on the
sandbox's disk.

## The design (Proposed)

![The chat route uses the session record in Postgres to check ownership. It writes the person's message to Redis, starts a Vercel Workflow run and records the turn time in Postgres. The workflow run starts the runner and checks its heartbeat in Redis. The runner drives Claude Code and writes events to Redis, which the chat route serves to the page.](./images/harness-sandbox.png)

_How one turn's pieces talk to each other._

### The pieces

| Piece                   | Where it runs                                                            | What it does                                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The chat page           | The browser, at `/chat` and `/chat/<sessionId>`                          | Lists the person's sessions, sends messages, shows the events and offers **Stop**. The **Chat** link in the board's sidebar menu opens it.                                                                         |
| The chat route          | `apps/factory`: `/api/chat/*` (`src/routes/api/chat/$.ts`)               | Checks sign-in and ownership, takes the turn lock, writes the person's message and starts the turn's workflow run. Handles **Stop**. Serves the events to the page.                                                |
| The session record      | The `harness_sessions` table in Postgres                                 | The session ID, owner, title, sandbox name, conversation ID, creation time and time of the last turn (P122).                                                                                                       |
| The turn's workflow run | Vercel Workflow: `chatTurn` in `apps/factory/src/workflows/chat-turn.ts` | Starts the runner, checks its heartbeat on a timer and starts it again when it stops (P120). Keeps the sandbox up while the runner works, and stops it 10 minutes after the chat's latest turn event (D124, P119). |
| The runner              | The sandbox                                                              | Runs one turn of Claude Code through the Claude Agent SDK, writes every event to Redis, beats every 5 seconds and exits (P119).                                                                                    |
| Claude Code             | The sandbox, started by the runner                                       | The harness.                                                                                                                                                                                                       |
| The event stream        | Upstash Redis                                                            | One stream for each session, next to the turn lock, the heartbeat, the stop request and each turn's outcome (P121).                                                                                                |

### The flow of a turn

1. A person types a message at `/chat` or `/chat/<sessionId>`. The page sends it to
   `POST /api/chat/sessions` for a new chat, or to `POST /api/chat/sessions/<sessionId>/messages`.
2. The chat route reads the Better Auth session and calls the backend as that person. For a new
   chat, it calls `harnessSessions.create` with the message's first line as the title, at most
   80 characters. The backend makes the session ID and inserts the session record in Postgres.
   The route calls `harnessSessions.get` to read the record and check ownership before starting
   a turn.
3. The route takes the session's turn lock in Redis. If a turn is already running, it answers
   `409 busy`.
4. The route writes `turn.requested` to the session's stream and starts the turn's workflow run
   with the session ID and conversation ID. It then calls `harnessSessions.touch` to record the
   turn time in Postgres. If that update fails, the turn still runs. When the workflow run
   cannot be started, the route ends the turn as `failed`, which frees the turn lock.
5. The workflow run's first step builds the sandbox name `factory-chat-<sessionId>` from the
   session ID and finds or creates the sandbox. It uses a persistent sandbox with 2 vCPUs,
   a 30-minute timeout and its 2 newest saved disks kept. Vercel's default image has Node 24.
   The step copies in the runner when the runner's version has changed (P125). Then, unless
   the turn has already ended, it kills any old runner, starts the runner as a detached process
   and extends the sandbox's timeout when little of it is left.
6. The runner checks whether the conversation is already on the disk. It writes
   `runner.started`, then runs Claude Code: a new conversation with the session's conversation
   ID, or a resume of that conversation. Each message and tool call becomes an event in the
   stream.
7. The workflow run sleeps, reads the heartbeat, and repeats: every 10 seconds for the first 5
   minutes, then every 30 seconds (P120).
8. When Claude Code finishes, the runner writes `turn.ended`, which also frees the turn lock, and
   exits. The workflow run sees the turn's outcome and stops checking.
9. The workflow run waits 10 minutes. Then it stops the sandbox, unless a turn is running or a
   newer turn has written an event in the last 10 minutes (D124). See
   [Stopping the idle sandbox](#stopping-the-idle-sandbox).
10. The page reads new events every second while a turn runs and for 10 seconds after a send or a
    stop, and every 5 seconds otherwise. It does not read while its browser tab is hidden.

**A new chat whose first turn does not start.** The chat exists once its session record commits
in Postgres. When its first turn cannot start, the error response still carries the new chat's
ID. The page opens that chat with the message back in the message box and the error under it.
Sending again from there starts a turn in the same chat, so a retry never makes a second chat.

**Stop.** `POST /api/chat/sessions/<sessionId>/stop` acts on the running turn. With no running
turn, it answers `409 not_running`.

- **When the turn's runner is beating,** the route writes a stop request. The runner reads it
  within 5 seconds, stops Claude Code and ends the turn as `interrupted`.
- **When no runner of that turn has a fresh beat,** the route ends the turn as `interrupted` at
  once. It still writes the stop request, so a runner that is only starting stops at its first
  beat.

**Cut-off tool calls.** A tool call that a runner restart cuts off shows on the page as
interrupted. When a turn ends, any tool call still shown as running shows as interrupted, never
as done.

### The runner runs one turn

**Proposed (P119).** The runner runs one turn and exits. The workflow run keeps the sandbox up
while the runner works. The sandbox stops 10 minutes after the chat's latest turn event, and
Vercel saves its disk. The next message wakes the sandbox, and the new runner resumes the same
conversation from the disk.

- **Keeping the sandbox up.** Each Vercel run starts with a 30-minute timeout. Right after it
  starts a runner, and about every 5 minutes while the runner beats, the workflow run extends the
  Vercel run by 20 minutes when less than 15 minutes are left. It never wakes a stopped sandbox to
  extend it.
- **No time limit on the runner's command.** The command that starts the runner has no time
  limit of its own: Vercel caps a command's timeout at 5 hours, less than a turn may run. The
  workflow run enforces the turn's time cap instead (`MAX_TURN_MS` in
  `apps/factory/src/workflows/turn-check.ts`, 5 hours 50 minutes).
- **Stopping after the turn.** The sandbox stops 10 minutes after the chat's latest turn event,
  which saves its disk. So a quick next message finds the sandbox awake. See
  [Stopping the idle sandbox](#stopping-the-idle-sandbox).
- **Saved disks.** The sandbox keeps its 2 newest saved disks, with no expiry. Vercel deletes
  older ones at once. So a chat's files stay until the sandbox is deleted, and they cost storage
  until then (O67). The setting applies when the sandbox is created.

A runner for one turn keeps things simple. Nothing has to stay open between turns, and a crash,
the timeout and a lost sandbox all take the same restart path.

### Stopping the idle sandbox

**Decided ([D124](./decisions.md#d124)).** The sandbox stops 10 minutes after the chat's latest
turn event: the newest event in the session's stream. Each new turn pushes the stop back.

**Proposed (P119).** After its turn ends, each turn's workflow run waits 10 minutes
(`IDLE_STOP_MS` in `apps/factory/src/workflows/turn-check.ts`). Before the wait, it extends the
sandbox's own timeout when less than 15 minutes are left, so Vercel does not stop the sandbox
first. After the wait, one step reads the running turn and the newest event in the session's
stream from Redis, and takes the first row that matches. The decision is `decideIdleStop` in the
same file.

| What the step finds                                      | What it does                                                                                                   |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Redis could not be read                                  | Logs the error and leaves the sandbox up. The sandbox stops at its timeout.                                    |
| A turn is running                                        | Leaves the sandbox up. That turn's own run decides after it ends.                                              |
| No events, or the newest event is this turn's            | Stops the sandbox.                                                                                             |
| The newest event is at least 10 minutes old              | Stops the sandbox.                                                                                             |
| Anything else: a newer turn wrote in the last 10 minutes | Leaves the sandbox up, waits until that event is 10 minutes old, then reads again (at most 100 times per run). |

- **An example.** A turn ends at 10:00, and the next one ends at 10:09. At about 10:10, the first
  turn's run finds the second turn's event, 1 minute old, and waits until about 10:19. By then the
  second turn's run has stopped the sandbox, or the first run stops it. The waiting also covers a
  newer turn whose own run never started.
- **Events without a turn.** An event with no turn, such as a notice that names none, counts by
  its age. An event whose time cannot be read counts as old.
- **Stopping.** The step stops the sandbox only when it is running, and Vercel saves its disk.
  When the stop fails, the step logs the error, and the sandbox stops at its timeout.
- **A failed turn.** The run waits and stops the sandbox the same way when its turn fails, also
  when the check loop itself fails.
- **One race remains.** The step reads Redis first and stops the sandbox after. A message sent in
  between, or while the stop is in progress, can start its runner just before the sandbox stops.
  That runner is then gone, and the heartbeat check starts it again, as one of the turn's 3
  starts.

### The heartbeat check

**Proposed (P120).** Each turn is one Vercel Workflow run, and its loop is the heartbeat check of
D121. A Vercel Workflow run is durable: a step that fails is tried again, and a sleep costs no
compute. The runner renews its heartbeat in Redis every 5 seconds, and the heartbeat expires after
30 seconds. The run checks every 10 seconds for the first 5 minutes of a turn, then every 30
seconds. Each check takes the first row that matches:

| What it finds                                                       | Result           | What the run does                                                                                            |
| ------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------ |
| Redis could not be read                                             | `unknown`        | Checks again at the next interval. After 30 in a row, stops the runner and ends the turn as `failed`.        |
| The turn's outcome is recorded                                      | `done`           | Stops checking.                                                                                              |
| 5 hours 50 minutes since the turn began                             | `too_long`       | Stops the runner and ends the turn as `failed`.                                                              |
| The heartbeat of this turn and this start                           | `alive`          | Waits. About every 5 minutes it extends the sandbox's timeout when needed.                                   |
| No heartbeat from this start yet, within 120 seconds of starting it | `starting`       | Waits: installing the runner and starting Claude Code take time.                                             |
| No heartbeat, and a stop request for this turn                      | `stop_requested` | Ends the turn as `interrupted`.                                                                              |
| Anything else                                                       | `lost`           | Starts the runner again, and it carries on the cut-off turn. After the third start, ends the turn as `lost`. |

The 120-second start grace applies only until a check has seen the current start's runner beat.
After that, the runner counts as lost as soon as its heartbeat expires.

The restart rules:

- A turn gets at most 3 runner starts. Before each restart, the run writes a notice: "The sandbox
  stopped before the turn finished. Starting it again (attempt N of 3)."
- A restarted runner resumes the conversation. It gives Claude Code a note that its previous run
  stopped before it finished, together with the person's message. The note asks Claude Code to
  carry on from where it stopped without redoing finished steps, or to start on the message if it
  had not begun. The runner cannot tell whether the cut-off run got the message into the
  conversation, so the note always holds it, and the person's message is never lost. When the
  conversation is not on the disk, the runner sends the message alone.
- Before it starts a runner, the start step kills every process started from the runner's
  folder: any old runner and its Claude Code. It starts no runner when the turn has already
  ended, for example after a **Stop**, because that kill would also hit a newer turn's runner.
- When starting the runner still fails after the step's retries, the turn ends as `failed` with a
  `startup` error.
- When the check loop itself fails, the run stops the runner, then ends the turn as `failed`.
- A turn runs for at most 5 hours 50 minutes, so the check ends it before its 6-hour turn lock
  could run out.
- Every way out frees the turn lock, so a broken turn never blocks the session.

A run's events count against Vercel Workflow's limits. Each check is one sleep and one step,
about 5 workflow events, so a turn of 5 hours 50 minutes writes about 3,600 of them. On the
default engine a run fails at 25,000 events, and Vercel says replay can slow down past 2,000,
which a turn reaches after about 3 hours. (Our arithmetic, from Vercel's own event counts.) So the
Vercel projects set `WORKFLOW_VM=quickjs`, which Vercel Workflow recommends for runs that are
long by design. A QuickJS run saves its memory after 1,000 events and then replays only the
events since. Where the Vercel World supports it, such a run is also exempt from the default
event limit.

### Events in Redis

**Proposed (P121).** Each session has one Redis stream and a few keys. All of a session's keys
share the hash tag `{<sessionId>}`, so one script can use several of them. They are defined in
`packages/harness-provider/src/generic/keys.ts`.

| Key                                | Holds                                                                                        | Written by                                                                                                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `chat:{<sessionId>}:events`        | The event stream. Entry ID `<seq>-0`; one field, `e`, holds the event as JSON without `seq`. | The app: the person's message, restart notices, and the end of a turn the runner did not end (lost, failed, or stopped with no runner beating). The runner: everything else. |
| `chat:{<sessionId>}:turn`          | The running turn's ID. Set only when it is free; expires after 6 hours.                      | The app, when a message is sent. The finish script deletes it.                                                                                                               |
| `chat:{<sessionId>}:beat`          | `<turnId>:<attempt>`; expires after 30 seconds.                                              | The runner, every 5 seconds.                                                                                                                                                 |
| `chat:{<sessionId>}:stop`          | The ID of the turn to stop; expires after 1 hour.                                            | The app's stop endpoint. The finish script deletes it; one written after its turn ended stays until it expires.                                                              |
| `chat:{<sessionId>}:done:<turnId>` | The turn's outcome; expires after 24 hours.                                                  | The finish script.                                                                                                                                                           |

- **Numbering.** Each event's `seq` is 1, 2, 3 and so on within a session. A Lua script
  (`APPEND_SCRIPT`) reads the last entry ID and adds the next entries in the same step, so two
  writers never get the same number. Readers set `seq` from the entry ID.
- **Ending a turn once.** A second script (`FINISH_SCRIPT`) does nothing when the turn's outcome
  is already recorded. Otherwise it writes `turn.ended`, records the outcome, and frees the turn
  lock and the stop request when they still belong to that turn. The runner, the workflow run and
  the stop endpoint can each try to end a turn; only the first one counts.
- **Writing in order.** The runner sends its events through one queue, in order and in batches. It
  tries a failed write again up to 3 times, with a longer pause each time. An event it cannot
  write is logged, never dropped silently.
- **Hiding secrets.** Before it writes any event or log line, the runner puts `[redacted]` in
  place of the secret values it knows: the Redis URL, the Redis host, the Redis token and the
  model key. A text that ends partway through one of them is caught too. The runner cannot hide
  secrets it does not know, such as ones in a project's files (P124).
- **Reading.** The chat page reads through the app:
  `GET /api/chat/sessions/<sessionId>/events?after=<seq>` returns at most 500 events after that
  number, and the ID of the running turn.

The event types are `turn.requested`, `runner.started`, `item.started`, `item.completed`,
`turn.ended` and `notice`. A turn ends as `completed`, `interrupted`, `failed` or `lost`. The
types are in `packages/harness-provider/src/generic/types.ts`.

### The session record

**Proposed (P122).** Each session has a row in `harness_sessions` in Postgres. It holds the
session ID, owner, title, sandbox name (`factory-chat-<sessionId>`), conversation ID (the same as
the session ID), creation time and time of the last turn. The `create` mutation takes only a
title. It makes a new lowercase UUID for the session ID, so callers cannot pick the ID of
another chat's sandbox or Redis keys.

The functions `create`, `get`, `list` and `touch` in `packages/backend/src/harnessSessions.ts`
act for the signed-in owner. To anyone else, a session looks missing. The chat pages use `get`
and `list` through the web app's server function and TanStack Query
(`apps/factory/src/data/harness-sessions.ts`). `list` returns up to 100 of the owner's sessions,
newest turn first. The chat route checks the session record before sending to an existing chat,
stopping a turn or reading events.

### Autonomy

**Proposed (P123).** In v1, Claude Code runs with the permission mode `bypassPermissions`. It can
run any command and change any file in its sandbox without asking. The sandbox is the guard. The
chat has no approvals: the person can watch a turn and stop it.

### What the agent can reach

**Proposed (P124).** No long-lived secret sits where Claude Code can read it. v1 does not do this
yet.

**The v1 gap.** The runner gets the Redis token and the Anthropic API key in its environment. It
leaves the Redis variables out of Claude Code's environment. Claude Code needs the model key, so
it can read that key from its own environment. It also runs as the same Linux user as the runner,
so it could read the runner's environment too. In Vercel's default image, that user also has
passwordless sudo. The Redis token opens the whole database, so a misled agent could read or
change any session's events. The runner keeps the secrets it knows out of the events it writes
([Events in Redis](#events-in-redis)), but that does not keep them out of Claude Code's reach.

The planned fix:

- Claude Code runs as a second Linux user without admin rights, started through the SDK's
  `spawnClaudeCodeProcess` option. It then cannot read the runner's environment or files.
- The sandbox's firewall adds the model key to requests to the model API from outside the sandbox,
  so no long-lived model key is inside it.
- The runner's Redis access is limited to its own session's keys, through a Redis user for each
  session.
- Outgoing traffic follows an allowlist: the model API, the package registries, GitHub and
  Upstash.
- Sandboxes live in their own Vercel project, apart from the web app.

The web app treats all event text as untrusted.

### Shipping the runner

**Proposed (P125).** The runner ships inside the web app as files, with a pinned Claude Agent SDK
and a version check.

- `packages/harness-provider/scripts/embed-runner.ts` reads the runner's TypeScript files into
  `src/runner/files.generated.ts` (git-ignored). It adds the pinned SDK version
  (`@anthropic-ai/claude-agent-sdk` 0.3.346) and a runner version: a hash of the files and the SDK
  version.
- Before each start, the app compares that version with the `VERSION` file in the sandbox. When
  they differ, it writes the files and a `package.json` that pins the SDK, runs `npm install`, and
  then writes `VERSION`.
- Node 24 runs the files as they are, by stripping their types.
- npm installs the SDK with its own matching Claude Code, so the runner never uses a Claude Code
  that came with the sandbox image. This SDK fails at start-up with an older Claude Code.

### When the person comes back

- `/chat/<sessionId>` reads the session's events from Redis, from the first one, and shows the
  history.
- **While the sandbox is still up,** the next message starts a runner at once: in about 4
  seconds on dev ([measured](#measured-on-dev-2026-12-14)).
- **After the sandbox has stopped,** the first step wakes it and Vercel restores its disk. The
  runner resumes the conversation from the disk. How long this start takes is not measured on its
  own yet.
- **After the sandbox or its saved disk is gone,** the next turn creates a new, empty sandbox with
  the same name, and Claude Code starts a new conversation. Its `runner.started` event says
  `new`, and the page shows a notice that Claude Code does not remember the earlier messages.

What Factory takes from T3 Code for the runner is in
[03, section 11](./03-t3code-study.md#11-what-factory-uses).

## Deploying

The chat runs in the web app's Vercel projects (`factory` and `factory-dev`). Factory's Vercel
team is on the Pro plan, so one Vercel run can last as long as the longest turn.

- Each Vercel project needs **Enable access to System Environment Variables** turned on. Vercel
  Workflow finds its Vercel World through `VERCEL_DEPLOYMENT_ID`. Without it, every run fails
  before its first step.
- The web app's server needs `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` and
  `ANTHROPIC_API_KEY`. It also reads `KV_REST_API_URL` and `KV_REST_API_TOKEN`, the names that
  Vercel's Upstash integration sets. Keep their values in the Vercel projects and in
  `.envs/.env.production` (D71), never in the repo.
- Each Vercel project also sets `WORKFLOW_VM=quickjs`, so a long turn's workflow run uses
  memory snapshots (see [the heartbeat check](#the-heartbeat-check)).
- `apps/factory/vite.config.ts` sets `nitro({ traceDeps: ["zod"] })`. The workflow step bundle
  loads zod at run time, through `@vercel/sandbox`, so Nitro must copy zod into the server
  output. Without it, every server request fails with "Cannot find module 'zod'".
- The app reaches Vercel Sandbox with the Vercel project's own OIDC token, so it needs no other
  Vercel key.
- The app's build, typecheck and tests first write the runner files
  (`pnpm --filter @birdwatch/factory-harness-provider run embed`).

## Measured on dev (2026-12-14)

| What we tried                                                                           | What happened                                                                                                                                               |
| --------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A brand-new chat's first runner start, with creating the sandbox and installing the SDK | About 13 to 15 seconds.                                                                                                                                     |
| A later turn's runner start in an awake sandbox                                         | About 4 seconds.                                                                                                                                            |
| Stopping the sandbox by hand in the middle of a turn                                    | The workflow run noticed within about 36 seconds and started the runner again (attempt 2 of 3). Claude Code resumed the conversation and finished the task. |
| A turn in a chat whose sandbox had stopped after 10 quiet minutes                       | The sandbox woke from its saved disk. The runner started in about 6 seconds and Claude Code resumed the conversation.                                       |

## What v1 leaves out

- **Approvals.** Claude Code runs without asking (P123).
- **Credentials.** Claude Code could read the runner's Redis token, and it reads the model key
  from its own environment (P124). The runner hides only the secrets it knows from the events.
- **Repeated actions after a restart.** A restarted runner carries on a cut-off turn. If the
  cut-off step was a push or a deploy, Claude Code decides whether to run it again.
- **A stall timer.** A turn that hangs while its runner still beats runs until the turn's time
  cap or a stop.
- **Deleting quiet chats.** Each sandbox keeps its 2 newest saved disks with no expiry, so every
  chat's files cost storage until its sandbox is deleted. Nothing deletes a quiet chat's sandbox
  (O67).
- **A lost workspace.** When the sandbox is gone, the next turn starts fresh in a new one. The page
  says only that Claude Code started a new conversation; it does not say that the files are gone.
- **History.** The chat reads the whole history from Redis, and nothing trims the stream (O68).
- **One Redis database for every environment.** Dev and production use the same Upstash
  database, and Redis keys do not name their environment: they are `chat:{<sessionId>}:...`.
  The backend makes every chat ID. The chat API checks ownership against the Postgres database
  for its environment. The Redis token that Claude Code can read (see **Credentials** above)
  opens every chat in both environments. **Proposed.** Each environment gets its own Redis database.

## Tests still to run

These facts could not be confirmed in the docs. Each needs a short test.

- **Vercel Sandbox:** whether a woken sandbox gets the same 30-minute timeout; how long a wake
  takes when the saved disk is large (a small one took about 6 seconds, see
  [Measured on dev](#measured-on-dev-2026-12-14)); whether saved disks are billed at full size; that a user made with `createUser()` has no admin
  rights; that Claude Code works with a placeholder key while the firewall adds the real one
  (P124).
- **Upstash Redis:** that a script runs with no other command in between (Redis promises this;
  Upstash's page does not say); how many Redis users one database may have (P124).
- **Vercel Workflow:** that QuickJS runs on Vercel save memory snapshots and are exempt from the
  default event limit; how long replay takes for a turn of several hours.

## Open questions

- **Open ([O67](./decisions.md#o67)).** A daily cap on awake hours, and when a quiet session is
  archived.
- **Open ([O68](./decisions.md#o68)).** Where a session's full event history lives in the end.
