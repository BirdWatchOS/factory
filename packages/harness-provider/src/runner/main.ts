/**
 * The runner: the program the app starts in a chat session's sandbox to run one turn.
 *
 *   node <harness dir>/runner/main.ts
 *
 * Env: FACTORY_TURN (the TurnInput as JSON), UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN,
 * ANTHROPIC_API_KEY, CLAUDE_CONFIG_DIR and, for a task run's chat turn, FACTORY_BOARD_TOKEN. Node runs this TypeScript as is by stripping types,
 * so these files use erasable syntax only and import each other with the .ts extension. The only
 * package they load is the Claude Agent SDK.
 *
 * Steps: beat every BEAT_EVERY_MS and watch the stop key; resume the conversation when it is on
 * disk, else start it; run the turn, writing its events in order; end the turn with
 * FINISH_SCRIPT, stop beating and exit. A runner told to quit (SIGTERM) stops beating and exits
 * without ending the turn, so the next runner the workflow starts carries it on.
 */
import { BEAT_EVERY_MS, BEAT_TTL_SECONDS, FINISH_SCRIPT, chatKeys } from "../generic/keys.ts";
import type { TurnResult } from "../generic/provider.ts";
import type { HarnessEventBody, TurnOutcome } from "../generic/types.ts";
import { RunnerSetupError, readRunnerEnv, subscriptionTokens } from "./input.ts";
import { createRedis } from "./redis.ts";
import { RETRY_DELAYS_MS, createEventWriter, eventJson, redact, withRetry } from "./writer.ts";

/** Values that never go into a log line or an event. */
const secrets: string[] = [];

function log(line: string): void {
  process.stderr.write(`${new Date().toISOString()} factory-runner: ${redact(line, secrets)}\n`);
}

/** The host name in a URL, or undefined when it is not a URL. */
function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

/** A short, one-line description of an error: no stack, no secrets. */
function short(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return redact(text.replace(/\s+/g, " ").trim(), secrets).slice(0, 200);
}

async function main(): Promise<number> {
  let setup;
  try {
    setup = readRunnerEnv(process.env);
  } catch (error) {
    log(
      error instanceof RunnerSetupError ? error.message : "Could not read the runner's settings.",
    );
    return 1;
  }
  const { input, redisUrl, redisToken, boardToken } = setup;
  // The Redis host names the database, so it is hidden as well as the full URL.
  for (const value of [
    redisUrl,
    hostOf(redisUrl),
    redisToken,
    process.env.ANTHROPIC_API_KEY,
    boardToken,
    // A subscription's own tokens, which the agent could read on the machine's disk.
    ...(input.authMethod === "subscription" ? await subscriptionTokens(process.env) : []),
  ]) {
    if (value && value.length >= 8) secrets.push(value);
  }

  const { sessionId, turnId, attempt } = input;
  const keys = {
    events: chatKeys.events(sessionId),
    turn: chatKeys.turn(sessionId),
    beat: chatKeys.beat(sessionId),
    stop: chatKeys.stop(sessionId),
    done: chatKeys.done(sessionId, turnId),
  };
  const redis = createRedis({ url: redisUrl, token: redisToken });
  const writer = createEventWriter({ redis, sessionId, log, secrets });
  log(`turn ${turnId} attempt ${attempt} in session ${sessionId}`);

  try {
    const done = await withRetry(
      () => redis.command(["EXISTS", keys.done]),
      RETRY_DELAYS_MS,
      (error, n) => log(`checking the turn failed (try ${n}): ${short(error)}`),
    );
    if (done === 1) {
      log("the turn has already ended; nothing to do");
      return 0;
    }
  } catch (error) {
    log(`could not reach Redis: ${short(error)}`);
    return 1;
  }

  const controller = new AbortController();
  let stopRequested = false;
  let quitting = false;
  let beating = false;
  const beat = async () => {
    if (beating) return;
    beating = true;
    try {
      const [, stop] = await redis.pipeline([
        ["SET", keys.beat, `${turnId}:${attempt}`, "EX", BEAT_TTL_SECONDS],
        ["GET", keys.stop],
      ]);
      if (stop === turnId && !stopRequested) {
        stopRequested = true;
        log("a person asked to stop the turn");
        controller.abort();
      }
    } catch (error) {
      log(`beat failed: ${short(error)}`);
    } finally {
      beating = false;
    }
  };
  await beat();
  const timer = setInterval(() => void beat(), BEAT_EVERY_MS);

  const quit = (signal: string) => {
    quitting = true;
    clearInterval(timer);
    log(`${signal}: stopping without ending the turn`);
    controller.abort();
    setTimeout(() => process.exit(143), 5_000).unref();
  };
  process.once("SIGTERM", quit);
  process.once("SIGINT", quit);

  let result: TurnResult;
  let unexpected = false;
  let loaded = false;
  try {
    const { createClaudeCodeProvider } = await import("../claude-code/provider.ts");
    loaded = true;
    const provider = createClaudeCodeProvider();
    const open = (await provider.hasConversation(input.conversationId)) ? "resume" : "new";
    writer.append({
      type: "runner.started",
      turnId,
      attempt,
      opened: open === "resume" ? "resumed" : "new",
    });
    result = controller.signal.aborted
      ? { outcome: "interrupted" }
      : await provider.runTurn({
          input,
          open,
          signal: controller.signal,
          emit: (event) => writer.append(event),
          log,
          ...(boardToken ? { boardToken } : {}),
        });
  } catch (error) {
    unexpected = true;
    log(`the turn failed: ${short(error)}`);
    result = {
      outcome: "failed",
      error: loaded
        ? { code: "unknown", message: `The runner failed: ${short(error)}` }
        : { code: "startup", message: "The runner could not load Claude Code." },
    };
  }
  // Taken now: a stop that arrives while the last events are written does not change the outcome.
  const outcome: TurnOutcome = stopRequested ? "interrupted" : result.outcome;
  // The beat goes on while the last events and FINISH_SCRIPT are written, so slow Redis writes
  // are not taken for a lost runner.
  await writer.flush();
  if (quitting) return 143;

  const ended: HarnessEventBody = {
    type: "turn.ended",
    turnId,
    outcome,
    finalText: result.finalText,
    usage: result.usage,
    error: result.error,
  };
  try {
    const seq = await withRetry(
      () =>
        redis.command([
          "EVAL",
          FINISH_SCRIPT,
          4,
          keys.events,
          keys.done,
          keys.turn,
          keys.stop,
          eventJson(sessionId, ended, new Date(), secrets),
          turnId,
          outcome,
        ]),
      RETRY_DELAYS_MS,
      (error, n) => log(`ending the turn failed (try ${n}): ${short(error)}`),
    );
    log(seq === 0 ? "the turn had already ended" : `turn ended: ${outcome}`);
  } catch (error) {
    log(`could not end the turn: ${short(error)}`);
    return 1;
  } finally {
    clearInterval(timer);
  }
  return unexpected ? 1 : 0;
}

process.exit(await main());
