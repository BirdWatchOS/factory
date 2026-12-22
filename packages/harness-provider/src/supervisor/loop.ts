/**
 * The supervisor's loop (D137). Every MACHINE_POLL_MS it lists the runner units, writes its signed
 * heartbeat and reads the machine's orders and the stopping fence with one POLL_SCRIPT call, then
 * handles each session whose order-key differs from its report-key, cleans up after runners whose
 * chat turn ended (SIGKILLing any still running), drives a subscription sign-in and decides the
 * idle stop. While anyone holds the fence, the machine is about to stop: run orders wait for the
 * next boot's supervisor, and stop orders are still handled.
 *
 * Every side effect goes through SupervisorDeps, so tests use fakes. Orders run in the background,
 * one at a time per session and side by side across sessions, so a long install never holds up
 * the heartbeat. Log lines hold IDs and kinds only: never a message, a code, a URL or a secret.
 */
import { chatKeys } from "../generic/keys.ts";
import type { HarnessLogin, HarnessLoginStatus } from "../generic/login.ts";
import { openEnvelope, openSealed, signEnvelope, type MachineKeyset } from "../machine/envelope.ts";
import {
  FORGET_SCRIPT,
  MACHINE_POLL_MS,
  POLL_SCRIPT,
  RELEASE_FENCE_SCRIPT,
  REPORT_SCRIPT,
  SIGN_IN_CODE_TTL_SECONDS,
  SIGN_IN_TTL_SECONDS,
  STOPPING_TTL_SECONDS,
  STOP_SCRIPT,
  isStopOrderKey,
  machineKeys,
  pollResultFrom,
  type PollResult,
} from "../machine/keys.ts";
import {
  MACHINE_PROTOCOL,
  parseMachineOrder,
  parseSignInCode,
  parseSignInRequest,
  parseSignInState,
  type LaunchReport,
  type LoginStatus,
  type MachineOrder,
  type RunOrder,
  type SignInRequest,
  type SignInState,
  type StopOrder,
  type SupervisorBeat,
} from "../machine/protocol.ts";
import type { RedisClient } from "../runner/redis.ts";
import type { SupervisorConfig } from "./config.ts";
import {
  ENV_DIR,
  AGENT_HOME,
  AGENT_PATH,
  envFilePath,
  runnerEnvFile,
  sessionWorkDir,
  turnInputJson,
} from "./env.ts";
import { guardInPlace } from "./guard.ts";
import { decideIdle, idleSince } from "./idle.ts";
import { createInstaller, runnerDir } from "./install.ts";
import { planRunOrder, planStopOrder, sessionsToHandle } from "./orders.ts";
import {
  createSignIn,
  isFinalSignIn,
  type Clock,
  type SignInUpdate,
  type SpawnAs,
} from "./signin.ts";
import {
  readAllStates,
  removeState,
  writeState,
  type RunnerState,
  type SupervisorFs,
} from "./state.ts";
import {
  killUnit,
  listRunnerUnits,
  runnerStartArgs,
  unitLive,
  unitName,
  type Exec,
} from "./units.ts";
import { createUsedOrders } from "./used-orders.ts";

export interface SupervisorDeps {
  config: Pick<SupervisorConfig, "machineId" | "kv" | "redisUrl" | "redisToken" | "idleStop">;
  keys: MachineKeyset;
  redis: RedisClient;
  exec: Exec;
  fs: SupervisorFs;
  spawn: SpawnAs;
  clock: Clock;
  sleep(ms: number): Promise<void>;
  randomUUID(): string;
  log(line: string): void;
  /** The agent user's uid and gid. */
  agent: { uid: number; gid: number };
  /** process.arch. */
  arch: string;
  pid: number;
  supervisorVersion: string;
  login: HarnessLogin;
}

export interface Supervisor {
  /** Once at boot: a new bootId, the fence deleted, running units adopted. */
  start(): Promise<void>;
  /** One poll. Throws when Redis or systemd fails; runners keep going. */
  tick(): Promise<void>;
  /** start(), then tick() every MACHINE_POLL_MS until stop(), backing off on errors. */
  run(): Promise<void>;
  stop(): void;
  /** Resolves once the orders and sign-in work started so far are done (for tests). */
  settled(): Promise<void>;
}

/** Waits after the 1st, 2nd and later failed polls in a row. */
export const BACKOFF_MS = [2_000, 5_000, 10_000];
export const LOGIN_REFRESH_MS = 3_600_000;
const GUARD_CHECK_MS = 30_000;
const POWEROFF_RETRY_MS = 60_000;
const SYSTEMD_RUN_TIMEOUT_MS = 60_000;
const HANDLED_SIGN_INS_MAX = 20;
/** Claude Code's own word for a subscription login in `claude auth status`. */
const SUBSCRIPTION_LOGIN = "claude.ai";

/** Fixed texts for the heartbeat's lastError and for reports. Never a value from outside. */
const ERRORS = {
  poll: "Redis or systemd did not answer.",
  guard: "The metadata guard is not in place.",
  install: "The runner could not be installed on the machine.",
  start: "The runner could not be started on the machine.",
  poweroff: "The machine could not power off.",
  record: "The record of used orders could not be written on the machine's disk.",
} as const;
const MESSAGES = {
  unchecked: "The order could not be checked.",
  sealed: "The API key in the order could not be opened.",
  sealedBoard: "The task run's token in the order could not be opened.",
  auth: "Claude Code's subscription login on this machine is missing or has ended. Sign in again in Settings, under Machines.",
  oldUnit: "The session's earlier runner did not stop.",
  folder: "The session's folder could not be made.",
  setting: "A runner setting has characters the machine cannot pass on.",
  restarted: "The supervisor restarted. Start the sign-in again.",
} as const;

export function createSupervisor(deps: SupervisorDeps): Supervisor {
  const { config, keys, redis, exec, fs, clock, log } = deps;
  const k = {
    orders: machineKeys.orders(config.machineId),
    orderKeys: machineKeys.orderKeys(config.machineId),
    reports: machineKeys.reports(config.machineId),
    reportKeys: machineKeys.reportKeys(config.machineId),
    beat: machineKeys.beat(config.machineId),
    stopping: machineKeys.stopping(config.machineId),
    logins: machineKeys.logins(config.machineId),
    signIn: machineKeys.signIn(config.machineId),
    signInState: machineKeys.signInState(config.machineId),
    signInCode: machineKeys.signInCode(config.machineId),
  };

  let bootId = "";
  let bootedAt = 0;
  let started = false;
  let stopped = false;
  let wake: (() => void) | null = null;
  let poweringOff = false;
  let nextPoweroffAt = 0;
  let lastBusyAt = 0;
  let lastError: string | undefined;
  let guard = { ok: false, at: Number.NEGATIVE_INFINITY };
  let lastLoginRefreshAt = Number.NEGATIVE_INFINITY;
  /** The active runner units at the last tick. */
  let units = new Set<string>();
  /** The state files, by session. */
  let states = new Map<string, RunnerState>();
  /** The highest attempt started per session's chat turn. */
  const attempts = new Map<string, { turnId: string; attempt: number }>();
  /** The order handler, or the kill of a runner whose chat turn ended, running for each session. */
  const busy = new Map<string, Promise<void>>();
  /** The run orders left for the next boot while the fence is held, so each is logged once. */
  const heldBack = new Set<string>();
  /** Other work in flight: sign-in setup, login status refreshes, Redis writes. */
  const background = new Set<Promise<unknown>>();

  // Sign-in.
  /** The loginId of the verified sign-in request in Redis now, or null. */
  let requestedLoginId: string | null = null;
  /** A sign-in whose runner version is being installed. */
  let preparingLoginId: string | null = null;
  const handledLoginIds: string[] = [];
  let signInVersion: string | null = null;
  let pendingState: SignInState | null = null;
  let pendingLogin: LoginStatus | null = null;
  let flushing: Promise<void> | null = null;

  /** The run orders this machine's supervisor used, on the disk, so none is acted on twice. */
  const used = createUsedOrders({ fs, now: () => clock.now(), log });

  const installer = createInstaller({
    redis,
    fs,
    exec,
    pid: deps.pid,
    sleep: deps.sleep,
    log,
    keep: () => {
      const inUse = new Set<string>();
      for (const state of states.values()) inUse.add(state.runnerVersion);
      if (signInVersion) inUse.add(signInVersion);
      return inUse;
    },
  });

  const signIn = createSignIn({
    login: deps.login,
    spawn: deps.spawn,
    exec,
    clock,
    agent: deps.agent,
    arch: deps.arch,
    log,
    onState: onSignInState,
  });

  function track<T>(work: Promise<T>): void {
    const tracked = work.catch((error: unknown) => log(`background work failed: ${short(error)}`));
    background.add(tracked);
    void tracked.finally(() => background.delete(tracked));
  }

  function signingIn(): boolean {
    return signIn.running() || preparingLoginId !== null;
  }

  // Reports and heartbeat.

  async function report(
    sessionId: string,
    orderKey: string,
    state: LaunchReport["state"],
    error?: LaunchReport["error"],
  ): Promise<void> {
    const payload: LaunchReport = {
      v: 1,
      orderKey,
      state,
      at: clock.now(),
      ...(error ? { error } : {}),
    };
    // While installing, the report-key differs from the order-key, so the order is still
    // unhandled if the supervisor restarts before the runner starts.
    const reportKey = state === "installing" ? `${orderKey}:installing` : orderKey;
    await redis.command([
      "EVAL",
      REPORT_SCRIPT,
      2,
      k.reports,
      k.reportKeys,
      sessionId,
      signEnvelope(keys.rep, payload),
      reportKey,
    ]);
    log(
      `session ${clean(sessionId)}: ${state} ${clean(orderKey)}${error ? ` (${error.code})` : ""}`,
    );
  }

  function beat(now: number): SupervisorBeat {
    const runners: SupervisorBeat["runners"] = [];
    for (const sessionId of [...units].sort()) {
      const state = states.get(sessionId);
      if (state) {
        runners.push({
          sessionId,
          turnId: state.turnId,
          attempt: state.attempt,
          since: state.since,
        });
      }
    }
    return {
      v: 1,
      machineId: config.machineId,
      at: now,
      bootId,
      bootedAt,
      protocol: MACHINE_PROTOCOL,
      supervisorVersion: deps.supervisorVersion,
      runners,
      idleSince: idleSince({
        activeRunners: units.size + busy.size,
        signingIn: signingIn(),
        lastBusyAt,
      }),
      signingIn: signingIn(),
      guard: guard.ok,
      ...(lastError ? { lastError } : {}),
    };
  }

  async function checkGuard(force: boolean): Promise<boolean> {
    const now = clock.now();
    if (force || now - guard.at >= GUARD_CHECK_MS) {
      guard = { ok: await guardInPlace(exec), at: now };
      if (!guard.ok) lastError = ERRORS.guard;
    }
    return guard.ok;
  }

  // Orders.

  function verifyOrder(raw: unknown, sessionId: string): MachineOrder | null {
    const order = parseMachineOrder(openEnvelope(keys.req, raw));
    if (!order || order.machineId !== config.machineId || order.kv !== config.kv) return null;
    return order.sessionId === sessionId ? order : null;
  }

  /** Runs a session's work in the background: one piece at a time per session. */
  function runFor(sessionId: string, what: string, job: () => Promise<void>): void {
    const work = (async () => {
      try {
        await job();
      } catch (error) {
        log(`session ${clean(sessionId)}: ${what} failed: ${short(error)}`);
      } finally {
        busy.delete(sessionId);
        lastBusyAt = clock.now();
      }
    })();
    busy.set(sessionId, work);
  }

  /** fence: who held the stopping fence at the poll, or null. */
  function enqueue(sessionId: string, orderKey: string, fence: string | null): void {
    runFor(sessionId, "handling the order", () => handleOrder(sessionId, orderKey, fence));
  }

  /**
   * Leaves a run order unhandled, with no report, while the fence is held: the machine is about to
   * stop (its own idle stop, or the web app's server or the backstop job stopping it), so the next
   * boot's supervisor handles the order.
   */
  function holdBack(sessionId: string, orderKey: string, fence: string): void {
    const id = `${sessionId} ${orderKey}`;
    if (heldBack.has(id)) return;
    heldBack.add(id);
    log(
      `session ${clean(sessionId)}: order ${clean(orderKey)} left for the next boot (fence held by ${clean(fence)})`,
    );
  }

  async function handleOrder(
    sessionId: string,
    polledKey: string,
    fence: string | null,
  ): Promise<void> {
    const order = verifyOrder(await redis.command(["HGET", k.orders, sessionId]), sessionId);
    if (!order) {
      await report(sessionId, polledKey, "failed", {
        code: "startup",
        message: MESSAGES.unchecked,
      });
      return;
    }
    if (order.kind === "stop") {
      await handleStop(sessionId, order);
    } else if (fence !== null) {
      // A run order that replaced the polled stop order after the poll.
      holdBack(sessionId, order.orderKey, fence);
    } else {
      await handleRun(sessionId, order);
    }
  }

  async function turnFacts(
    sessionId: string,
    turnId: string,
  ): Promise<{ lockTurnId: string | null; doneExists: boolean }> {
    const [lock, done] = await redis.pipeline([
      ["GET", chatKeys.turn(sessionId)],
      ["EXISTS", chatKeys.done(sessionId, turnId)],
    ]);
    return { lockTurnId: typeof lock === "string" ? lock : null, doneExists: done === 1 };
  }

  async function handleRun(sessionId: string, order: RunOrder): Promise<void> {
    const state = states.get(sessionId) ?? null;
    const last = attempts.get(sessionId);
    const plan = planRunOrder({
      order,
      ...(await turnFacts(sessionId, order.turnId)),
      used: await used.has(order.orderKey, order.issuedAt),
      unitTurn: state ? { turnId: state.turnId, attempt: state.attempt } : null,
      unitActive: units.has(sessionId),
      lastAttemptForTurn: last?.turnId === order.turnId ? last.attempt : null,
      now: clock.now(),
    });
    if (plan === "already_started") await report(sessionId, order.orderKey, "started");
    else if (plan === "skip") await endOrder(sessionId, order, "skipped");
    else await startRunner(sessionId, order);
  }

  /**
   * Answers a run order skipped or failed. It is used from then on: a copy written back into Redis
   * later is skipped, even once it could start (say, after a sign-in).
   */
  async function endOrder(
    sessionId: string,
    order: RunOrder,
    state: "skipped" | "failed",
    error?: LaunchReport["error"],
  ): Promise<void> {
    await used.add(order.orderKey, order.issuedAt).catch((cause: unknown) => {
      log(`session ${clean(sessionId)}: the order could not be recorded as used: ${short(cause)}`);
    });
    await report(sessionId, order.orderKey, state, error);
  }

  async function startRunner(sessionId: string, order: RunOrder): Promise<void> {
    const fail = (code: "startup" | "auth", message: string) =>
      endOrder(sessionId, order, "failed", { code, message });

    let apiKey: string | null = null;
    if (order.authMethod === "api_key") {
      apiKey = order.sealedApiKey
        ? openSealed(keys.seal, order.sealedApiKey, order.orderKey)
        : null;
      if (!apiKey) return fail("startup", MESSAGES.sealed);
    }
    // A task run's token, sealed like the API key (parseMachineOrder: never with the API key).
    let boardToken: string | null = null;
    if (order.board) {
      boardToken = order.sealedBoardToken
        ? openSealed(keys.seal, order.sealedBoardToken, order.orderKey)
        : null;
      if (!boardToken || apiKey !== null) return fail("startup", MESSAGES.sealedBoard);
    }
    if (!(await checkGuard(true))) return fail("startup", ERRORS.guard);

    const version = order.runnerVersion;
    if (!(await installer.isInstalled(version))) {
      await report(sessionId, order.orderKey, "installing");
      try {
        await installer.ensure(version);
      } catch (error) {
        log(`runner ${version}: install failed: ${short(error)}`);
        lastError = ERRORS.install;
        return fail("startup", ERRORS.install);
      }
      // An install can take minutes: the chat turn may have ended meanwhile.
      const facts = await turnFacts(sessionId, order.turnId);
      if (facts.lockTurnId !== order.turnId || facts.doneExists) {
        return endOrder(sessionId, order, "skipped");
      }
    }

    if (order.authMethod === "subscription") {
      const status = await signIn.readStatus(runnerDir(version));
      if (!status?.loggedIn || status.authMethod !== SUBSCRIPTION_LOGIN) {
        return fail("auth", MESSAGES.auth);
      }
    }

    // One runner per session: the earlier one is SIGKILLed first, so it cannot end the chat turn.
    if (units.has(sessionId) || (await unitLive(exec, sessionId))) {
      if (!(await killUnit(exec, sessionId, { sleep: deps.sleep }))) {
        return fail("startup", MESSAGES.oldUnit);
      }
      units.delete(sessionId);
    }

    const workDir = sessionWorkDir(sessionId);
    const made = await exec("mkdir", ["-p", "--", workDir], {
      uid: deps.agent.uid,
      gid: deps.agent.gid,
      env: { HOME: AGENT_HOME, PATH: AGENT_PATH },
      cwd: AGENT_HOME,
    });
    if (made.code !== 0) return fail("startup", MESSAGES.folder);

    let envText: string;
    try {
      envText = runnerEnvFile({
        redisUrl: config.redisUrl,
        redisToken: config.redisToken,
        apiKey,
        boardToken,
      });
    } catch {
      return fail("startup", MESSAGES.setting);
    }
    // The order is used from here on, even if the start fails, so it never starts a runner twice.
    try {
      await used.add(order.orderKey, order.issuedAt);
    } catch (error) {
      log(`session ${clean(sessionId)}: the order could not be recorded as used: ${short(error)}`);
      lastError = ERRORS.record;
      return report(sessionId, order.orderKey, "failed", {
        code: "startup",
        message: ERRORS.record,
      });
    }

    // The state file names this chat turn before its runner starts. Otherwise, after a restart, the
    // file could still name an older chat turn whose done key is set, and the done-key check would
    // kill the runner of this newer chat turn.
    const state: RunnerState = {
      turnId: order.turnId,
      attempt: order.attempt,
      since: clock.now(),
      orderKey: order.orderKey,
      authMethod: order.authMethod,
      runnerVersion: version,
    };
    try {
      await writeState(fs, sessionId, state);
    } catch (error) {
      log(`session ${clean(sessionId)}: the state file could not be written: ${short(error)}`);
      lastError = ERRORS.start;
      return fail("startup", ERRORS.start);
    }
    states.set(sessionId, state);

    const envFile = envFilePath(sessionId);
    const args = runnerStartArgs({
      sessionId,
      workDir,
      envFile,
      runnerDir: runnerDir(version),
      turnJson: turnInputJson(order),
    });
    let ok = false;
    try {
      await fs.mkdir(ENV_DIR, 0o700);
      await fs.writeFile(envFile, envText, 0o600);
      let result = await exec("systemd-run", args, { timeoutMs: SYSTEMD_RUN_TIMEOUT_MS });
      if (result.code !== 0) {
        // A unit that has just ended can hold its name for a moment.
        await exec("systemctl", ["reset-failed", unitName(sessionId)]);
        await deps.sleep(1_000);
        result = await exec("systemd-run", args, { timeoutMs: SYSTEMD_RUN_TIMEOUT_MS });
      }
      ok = result.code === 0;
    } finally {
      // systemd has read it (Type=exec): the key is now only in the runner's environment.
      await fs.rm(envFile).catch(() => undefined);
    }
    if (!ok) {
      // No unit runs this chat turn: drop its state file again.
      states.delete(sessionId);
      await removeState(fs, sessionId).catch(() => undefined);
      lastError = ERRORS.start;
      return fail("startup", ERRORS.start);
    }

    attempts.set(sessionId, { turnId: order.turnId, attempt: order.attempt });
    units.add(sessionId);
    await report(sessionId, order.orderKey, "started");
  }

  async function handleStop(sessionId: string, order: StopOrder): Promise<void> {
    const plan = planStopOrder({
      turnId: order.turnId,
      unitTurnId: states.get(sessionId)?.turnId ?? null,
      unitActive: units.has(sessionId),
    });
    if (plan === "kill") await killUnit(exec, sessionId, { sleep: deps.sleep });
    await report(sessionId, order.orderKey, "stopped");
  }

  /**
   * Cleans up after each runner whose chat turn is done (its done key exists). A unit still running
   * it is SIGKILLed first, in the background: its stop order was overwritten, or it outlived its
   * chat turn. Then, as for a unit that ended, the order is forgotten and the state file deleted.
   */
  async function endDoneTurns(poll: PollResult): Promise<void> {
    const sessions = [...states.keys()].filter((s) => !busy.has(s));
    if (sessions.length === 0) return;
    const done = await redis.pipeline(
      sessions.map((s) => ["EXISTS", chatKeys.done(s, states.get(s)?.turnId ?? "")]),
    );
    for (const [index, sessionId] of sessions.entries()) {
      const state = states.get(sessionId);
      if (!state || done[index] !== 1) continue;
      if (!units.has(sessionId)) {
        await forgetTurn(sessionId, state, poll);
        continue;
      }
      runFor(sessionId, "ending the runner", async () => {
        if (!(await killUnit(exec, sessionId, { sleep: deps.sleep }))) {
          log(`session ${sessionId}: the runner of ended chat turn ${state.turnId} did not stop`);
          return;
        }
        log(`session ${sessionId}: runner of ended chat turn ${state.turnId} killed`);
        units.delete(sessionId);
        if (state.authMethod === "subscription") track(refreshLogin(true));
        await forgetTurn(sessionId, state, poll);
      });
    }
  }

  /** Forgets the order of a runner that is gone and whose chat turn is done, and its state file. */
  async function forgetTurn(
    sessionId: string,
    state: RunnerState,
    poll: PollResult,
  ): Promise<void> {
    const orderKey = poll.orderKeys[sessionId];
    // An order not handled yet is handled first.
    if (orderKey !== undefined && orderKey !== poll.reportKeys[sessionId]) return;
    if (orderKey?.startsWith(`${state.turnId}:`)) {
      // Returns 0, and keeps the order, when a newer one came in after the poll.
      await redis.command([
        "EVAL",
        FORGET_SCRIPT,
        4,
        k.orders,
        k.orderKeys,
        k.reports,
        k.reportKeys,
        sessionId,
        orderKey,
      ]);
    }
    await removeState(fs, sessionId);
    states.delete(sessionId);
    attempts.delete(sessionId);
    log(`session ${sessionId}: chat turn ${state.turnId} ended`);
  }

  // Sign-in and login status.

  function verifySignIn(raw: string): SignInRequest | null {
    if (raw === "") return null;
    const request = parseSignInRequest(openEnvelope(keys.req, raw));
    if (!request || request.machineId !== config.machineId || request.kv !== config.kv) return null;
    // A copy of an older request written back is not a new sign-in.
    if (clock.now() - request.issuedAt > SIGN_IN_TTL_SECONDS * 1_000) return null;
    return request;
  }

  /**
   * The code in a signed SignInCode for this sign-in, or null. Only the web app's server signs
   * codes, after it checked that the machine's owner sent it; a code anyone else wrote is dropped.
   */
  function verifyCode(raw: string, loginId: string): string | null {
    const message = parseSignInCode(openEnvelope(keys.req, raw));
    if (!message || message.machineId !== config.machineId || message.kv !== config.kv) return null;
    if (message.loginId !== loginId) return null;
    if (clock.now() - message.issuedAt > SIGN_IN_CODE_TTL_SECONDS * 1_000) return null;
    return message.code;
  }

  function markHandled(loginId: string): void {
    handledLoginIds.push(loginId);
    if (handledLoginIds.length > HANDLED_SIGN_INS_MAX) handledLoginIds.shift();
  }

  function onSignInState(update: SignInUpdate): void {
    const now = clock.now();
    pendingState = {
      v: 1,
      loginId: update.loginId,
      state: update.state,
      ...(update.url ? { url: update.url } : {}),
      ...(update.message ? { message: update.message } : {}),
      at: now,
    };
    if (update.status) pendingLogin = loginStatus(update.status, now);
    if (isFinalSignIn(update.state)) lastBusyAt = now;
    track(flush());
  }

  function loginStatus(status: HarnessLoginStatus, checkedAt: number): LoginStatus {
    return { v: 1, harness: deps.login.harness, ...status, checkedAt };
  }

  /** Writes the latest sign-in state and login status. What fails is written at the next tick. */
  function flush(): Promise<void> {
    flushing ??= (async () => {
      while (pendingState || pendingLogin) {
        const state = pendingState;
        const login = pendingLogin;
        pendingState = null;
        pendingLogin = null;
        try {
          // The login first: once the state says done, the status is there.
          if (login) {
            await redis.command(["HSET", k.logins, login.harness, signEnvelope(keys.rep, login)]);
          }
          if (state) {
            await redis.command([
              "SET",
              k.signInState,
              signEnvelope(keys.rep, state),
              "EX",
              SIGN_IN_TTL_SECONDS,
            ]);
          }
        } catch {
          pendingState ??= state;
          pendingLogin ??= login;
          break;
        }
      }
    })().finally(() => {
      flushing = null;
    });
    return flushing;
  }

  async function refreshLogin(fresh: boolean): Promise<void> {
    lastLoginRefreshAt = clock.now();
    const version = await installer.newest();
    if (!version) return;
    const status = await signIn.readStatus(runnerDir(version), { fresh });
    if (!status) return;
    pendingLogin = loginStatus(status, clock.now());
    await flush();
  }

  function driveSignIn(poll: PollResult): void {
    const request = verifySignIn(poll.signIn);
    requestedLoginId = request?.loginId ?? null;
    const current = signIn.current();
    if (!request) {
      // The request is gone (cancelled or expired), or could not be checked.
      if (current && !isFinalSignIn(current.state)) {
        signIn.cancel();
        lastBusyAt = clock.now();
      }
      return;
    }
    if (current?.loginId === request.loginId) {
      if (poll.code === "") return;
      const code = verifyCode(poll.code, request.loginId);
      if (code === null) log(`sign-in ${request.loginId}: a code that did not check was dropped`);
      else if (signIn.submit(request.loginId, code))
        log(`sign-in ${request.loginId}: code passed on`);
      return;
    }
    if (handledLoginIds.includes(request.loginId) || preparingLoginId === request.loginId) return;
    markHandled(request.loginId);
    if (current && !isFinalSignIn(current.state)) signIn.cancel();
    preparingLoginId = request.loginId;
    onSignInState({ loginId: request.loginId, state: "starting" });
    track(
      (async () => {
        try {
          await installer.ensure(request.runnerVersion);
        } catch (error) {
          log(`runner ${request.runnerVersion}: install failed: ${short(error)}`);
          onSignInState({ loginId: request.loginId, state: "failed", message: ERRORS.install });
          return;
        } finally {
          if (preparingLoginId === request.loginId) preparingLoginId = null;
        }
        // Cancelled or replaced while the runner was installed.
        if (requestedLoginId !== request.loginId) return;
        signInVersion = request.runnerVersion;
        signIn.start(request.loginId, runnerDir(request.runnerVersion));
      })(),
    );
  }

  // Idle stop.

  async function idleStop(now: number): Promise<void> {
    const decision = decideIdle({
      idleStop: config.idleStop,
      activeRunners: units.size + busy.size,
      signingIn: signingIn(),
      lastBusyAt,
      now,
    });
    if (decision !== "stop" || now < nextPoweroffAt) return;
    // Refused while an order is unhandled or someone else holds the fence.
    const fenced = await redis.command([
      "EVAL",
      STOP_SCRIPT,
      4,
      k.orderKeys,
      k.reportKeys,
      k.stopping,
      k.beat,
      bootId,
      STOPPING_TTL_SECONDS,
      0,
    ]);
    if (fenced !== 1) return;
    log("nothing ran for 15 minutes: powering off");
    poweringOff = true;
    const result = await exec("systemctl", ["poweroff"]);
    if (result.code === 0) return;
    log(`systemctl poweroff exited with ${result.code}`);
    poweringOff = false;
    lastError = ERRORS.poweroff;
    nextPoweroffAt = now + POWEROFF_RETRY_MS;
    await redis.command(["EVAL", RELEASE_FENCE_SCRIPT, 1, k.stopping, bootId]);
  }

  // The loop.

  async function start(): Promise<void> {
    if (!bootId) {
      bootId = deps.randomUUID();
      bootedAt = clock.now();
      lastBusyAt = bootedAt;
    }
    await redis.command(["DEL", k.stopping]);
    await used.load();
    // An env file left by a start the last supervisor did not finish.
    for (const name of await fs.readdir(ENV_DIR)) await fs.rm(`${ENV_DIR}/${name}`);
    units = await listRunnerUnits(exec);
    states = await readAllStates(fs);
    for (const [sessionId, state] of states) {
      attempts.set(sessionId, { turnId: state.turnId, attempt: state.attempt });
    }
    for (const sessionId of units) {
      const state = states.get(sessionId);
      log(
        `session ${sessionId}: adopted its runner${state ? ` (chat turn ${state.turnId}, attempt ${state.attempt})` : " without a state file"}`,
      );
    }

    // A sign-in the last supervisor left half done cannot go on: its process is gone.
    const [rawRequest, rawState] = await redis.pipeline([
      ["GET", k.signIn],
      ["GET", k.signInState],
    ]);
    const request = typeof rawRequest === "string" ? verifySignIn(rawRequest) : null;
    const previous = parseSignInState(openEnvelope(keys.rep, rawState));
    if (request && previous?.loginId === request.loginId) {
      markHandled(request.loginId);
      if (!isFinalSignIn(previous.state)) {
        onSignInState({ loginId: request.loginId, state: "failed", message: MESSAGES.restarted });
        await flush();
      }
    }

    await checkGuard(true);
    await refreshLogin(true).catch(() => undefined);
    started = true;
    log(`started: boot ${bootId}, ${units.size} runner unit(s) adopted`);
  }

  async function tick(): Promise<void> {
    if (poweringOff) return;
    const now = clock.now();
    const current = await listRunnerUnits(exec);
    for (const sessionId of units) {
      if (current.has(sessionId)) continue;
      const state = states.get(sessionId);
      log(`session ${sessionId}: runner unit ended`);
      lastBusyAt = now;
      if (state?.authMethod === "subscription") track(refreshLogin(true));
    }
    units = current;
    if (units.size > 0 || busy.size > 0) lastBusyAt = now;
    await checkGuard(false);

    const waiting = signIn.current();
    const reply = await redis.command([
      "EVAL",
      POLL_SCRIPT,
      6,
      k.orderKeys,
      k.reportKeys,
      k.signIn,
      k.signInCode,
      k.beat,
      k.stopping,
      signEnvelope(keys.rep, beat(now)),
      waiting?.state === "waiting_for_code" ? waiting.loginId : "",
    ]);
    const poll = pollResultFrom(reply);
    if (!poll) throw new Error("POLL_SCRIPT answered in another shape.");

    if (poll.fence === null) heldBack.clear();
    for (const sessionId of sessionsToHandle(
      poll.orderKeys,
      poll.reportKeys,
      new Set(busy.keys()),
    )) {
      const orderKey = poll.orderKeys[sessionId];
      if (orderKey === undefined) continue;
      if (poll.fence === null || isStopOrderKey(orderKey)) {
        enqueue(sessionId, orderKey, poll.fence);
      } else {
        // The fence is held by another (the web app's server or the backstop job) or by this
        // supervisor, whose poweroff failed and whose fence was not released.
        holdBack(sessionId, orderKey, poll.fence);
      }
    }
    await endDoneTurns(poll);
    driveSignIn(poll);
    if (pendingState || pendingLogin) track(flush());
    if (now - lastLoginRefreshAt >= LOGIN_REFRESH_MS) track(refreshLogin(true));
    await idleStop(now);
  }

  async function pause(ms: number): Promise<void> {
    if (stopped) return;
    await Promise.race([
      deps.sleep(ms),
      new Promise<void>((resolve) => {
        wake = resolve;
      }),
    ]);
    wake = null;
  }

  return {
    start,
    tick,
    async run() {
      let failures = 0;
      for (;;) {
        if (stopped) return;
        try {
          if (!started) await start();
          await tick();
          if (failures > 0) log("polling works again");
          failures = 0;
          await pause(MACHINE_POLL_MS);
        } catch (error) {
          failures += 1;
          lastError = ERRORS.poll;
          const delay = BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1] ?? MACHINE_POLL_MS;
          log(`poll failed (${short(error)}); trying again in ${delay / 1_000} s`);
          await pause(delay);
        }
      }
    },
    stop() {
      stopped = true;
      wake?.();
    },
    async settled() {
      while (busy.size > 0 || background.size > 0) {
        await Promise.all([...busy.values(), ...background]);
      }
    },
  };
}

/** An ID read from Redis, made safe for a log line: hash fields are not checked before a report. */
function clean(id: string): string {
  return id.replace(/[^0-9a-z:-]/g, "?").slice(0, 80);
}

/** A short, one-line error description. Errors here never hold a secret (see RedisError). */
function short(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/\s+/g, " ").trim().slice(0, 200);
}
