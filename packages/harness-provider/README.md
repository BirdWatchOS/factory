# harness-provider

`@birdwatch/factory-harness-provider` is our
[harness provider](../../docs/design/02-glossary.md#harnesses). It runs a
[harness](../../docs/design/02-glossary.md#harnesses) with a model provider, a model and an auth
method. A harness is a coding agent's own program: Claude Code today, and later others such as
Codex.

**Decided (D115, D116).** The package exposes a generic API, with nothing specific to one
harness. Each harness has its own folder behind that API. The first is `claude-code/`, which runs
Claude Code through the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk` 0.3.346). Codex and
others come later.

**Decided (D119–D123, D131, D135).** Harness sessions run on Vercel Workflow and Upstash Redis,
and the first version is the simple chat at `/chat` in `apps/factory`. Each session runs on a
[host](../../docs/design/02-glossary.md#harnesses): today its own Vercel Sandbox, later also a
machine. The [runner](../../docs/design/02-glossary.md#harnesses) is this package's program. For
each message, the chat turn's Vercel Workflow run in the web app starts the runner on the host, and
starts it again when it stops; on a machine, the machine's supervisor starts it (D137). The runner
drives the harness for that one [chat turn](../../docs/design/02-glossary.md#harnesses), writes
its events to Redis and exits. Postgres keeps each session's record. See
[16 · Running a harness in a sandbox](../../docs/design/16-harness-sandbox.md) and
[17 · Running a harness on a machine](../../docs/design/17-harness-machines.md).

## What is here

| Path                            | What it holds                                                                                                                                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/index.ts`                  | The public entry: the generic types, the Redis keys, times and scripts, and the embedded runner files. It loads no harness SDK, because the web app bundles it.                                                                            |
| `src/generic/types.ts`          | The generic types: a chat turn's input (`TurnInput`), the events (`HarnessEvent`), items, usage, errors and a chat turn's outcome.                                                                                                         |
| `src/generic/keys.ts`           | The Redis layout: each session's keys (`chatKeys`), how long each key lasts, the two Lua scripts (`APPEND_SCRIPT`, `FINISH_SCRIPT`) and `eventsFromEntries`, which reads stream entries back into events.                                  |
| `src/generic/provider.ts`       | The interface each harness folder implements: run one chat turn (`runTurn`) and say whether a conversation is already on the disk (`hasConversation`). Internal.                                                                           |
| `src/claude-code/provider.ts`   | Claude Code through the SDK's `query()`: a new conversation with the given ID, or a resume of it, with every permission granted. A restarted run that resumes the conversation gets a note that holds the person's message (`turnPrompt`). |
| `src/claude-code/map.ts`        | Maps the SDK's messages to events and a chat turn's result. Pure, and tested in `map.test.ts`.                                                                                                                                             |
| `src/runner/main.ts`            | The runner: the program the host runs for one chat turn.                                                                                                                                                                                   |
| `src/runner/input.ts`           | Reads the runner's settings from its environment.                                                                                                                                                                                          |
| `src/runner/redis.ts`           | A small client for Upstash Redis's REST API, built on `fetch`, so the runner needs no Redis package.                                                                                                                                       |
| `src/runner/writer.ts`          | The runner's event writer: one ordered queue that appends events with `APPEND_SCRIPT`, with the secrets the runner knows shown as `[redacted]`.                                                                                            |
| `scripts/embed-runner.ts`       | Writes `src/runner/files.generated.ts`.                                                                                                                                                                                                    |
| `src/runner/files.generated.ts` | Generated and git-ignored: the runner's files as strings (`RUNNER_FILES`), its entry (`RUNNER_ENTRY`), its version (`RUNNER_VERSION`) and the pinned SDK version (`CLAUDE_AGENT_SDK_VERSION`).                                             |

Tests sit next to the code (`*.test.ts`).

## What runs where

| Part                                        | Where it runs                               | Code                                                                                                |
| ------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Generic types, Redis keys and scripts       | The web app and the host                    | `src/generic/`                                                                                      |
| The runner and the Claude Code folder       | The host: the sandbox today                 | `src/runner/`, `src/claude-code/`                                                                   |
| The chat route and the chat turn's workflow | The web app, on Vercel                      | In `apps/factory/src/`: `app/api/chat/[[...path]]/route.ts`, `server/chat-api.ts` and `workflows/`. |
| Sandbox and Redis helpers                   | The web app's workflow steps and chat route | `apps/factory/src/harness/`                                                                         |
| The session record                          | The web app, in Postgres                    | `packages/backend/src/harnessSessions.ts`                                                           |

## The runner

The web app starts the runner in the sandbox with `node <harness folder>/runner/main.ts`. It reads
its chat turn from the `FACTORY_TURN` variable, and its Redis URL and token from
`UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Then it:

1. checks whether the chat turn has already ended, and exits if it has;
2. renews its heartbeat in Redis every 5 seconds and checks for a stop request;
3. resumes the conversation when it is on the disk, or starts it with the given ID;
4. writes `runner.started`, runs the chat turn and writes every event to the session's stream, in
   order;
5. ends the chat turn with `FINISH_SCRIPT`: `turn.ended` with the outcome, which also frees the turn
   lock;
6. exits.

A stop request stops Claude Code, and the chat turn ends as `interrupted`. A runner told to quit
exits without ending the chat turn, so the next runner carries it on.

When the heartbeat check starts the runner again (attempt 2 or 3) and the conversation is on the disk,
the runner does not send the person's message alone. It sends Claude Code a note that its
previous run stopped before it finished, together with the message, and asks it to carry on
without redoing finished steps, or to start on the message if it had not begun. So the person's
message is never lost.

The runner leaves the Redis variables and `FACTORY_TURN` out of Claude Code's environment.
Before it writes any event or log line, the runner puts `[redacted]` in place of the secret
values it knows: the Redis URL and host, the Redis token and the model provider's API key. It cannot hide secrets
it does not know, such as ones in a project's files. Claude Code can still read the API key from
its own environment, and it runs as the same Linux user as the runner, so it could read the
runner's environment too (P124).

**A board task run.** When the chat turn's input has `board` (a task run, D150), the runner also
needs `FACTORY_BOARD_TOKEN`, the run's token, and the subscription auth method; it refuses the API
key. Claude Code then reaches only the board's MCP server at `board.url`, with the token as its
`Authorization` header, loads no settings files or other MCP servers, and gets the run's rules in
its system prompt (`turnOptions` in `claude-code/provider.ts`). Its environment drops the run
token and every model provider key, and the runner redacts the run token and the subscription
login's own tokens from events.

**A chat turn with the API key.** Claude Code loads no settings files, `CLAUDE.md` files or MCP
servers from disk for it either (`turnOptions`). On a machine every session runs as one Linux
user, so a task run could have written a hook or an MCP server there earlier, and it would run
with the API key in its environment ([17](../../docs/design/17-harness-machines.md#what-the-agent-can-reach)).

**Rules for runner code.** Node 24 runs the runner's TypeScript as it is, by stripping the types.
So the files under `src/generic/`, `src/claude-code/` and `src/runner/` use only syntax that can
be erased, import each other with the `.ts` extension, and take only types from
`generic/types.ts`. The only package they load is the Claude Agent SDK.

## Shipping the runner

`scripts/embed-runner.ts` reads every `.ts` file under `src/generic/`, `src/claude-code/` and
`src/runner/`, except tests and the generated file, into `src/runner/files.generated.ts`. The
runner version is a hash of those files and the SDK version. Before each start, the web app
compares it with the `VERSION` file in the sandbox. When they differ, the app writes the files and
a `package.json` that pins the SDK, runs `npm install` and writes `VERSION`. The SDK brings its
own matching Claude Code. This is Proposed (P125).

## Commands

`pnpm --filter @birdwatch/factory-harness-provider <script>`:

| Script      | What it does                                       |
| ----------- | -------------------------------------------------- |
| `embed`     | Writes `src/runner/files.generated.ts`.            |
| `typecheck` | The embed, then `tsc --noEmit`.                    |
| `test`      | The embed, then Vitest.                            |
| `build`     | The embed, then the TypeScript build into `dist/`. |

The web app's build, typecheck and test run the embed first too.

## Later

A `codex` folder will run Codex behind the same interface. Approvals (P123) and Claude Code as
its own Linux user, with no long-lived secret where it can read it (P124), are not built yet.
