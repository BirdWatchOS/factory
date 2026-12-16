import { describe, expect, it } from "vitest";
import { claudeCodeLogin } from "../claude-code/login.ts";
import { filesVersion } from "../generic/files-version.ts";
import { chatKeys } from "../generic/keys.ts";
import {
  deriveMachineSecret,
  machineKeyset,
  openEnvelope,
  sealSecret,
  signEnvelope,
  type MachineKeyset,
} from "../machine/envelope.ts";
import {
  ORDER_SCRIPT,
  POLL_SCRIPT,
  REPORT_SCRIPT,
  machineKeys,
  runOrderKey,
  runnerFilesKey,
  signInCodeValue,
  stopOrderKey,
} from "../machine/keys.ts";
import {
  parseLaunchReport,
  parseLoginStatus,
  parseSignInState,
  parseSupervisorBeat,
  type LaunchReport,
  type RunOrder,
  type SignInCode,
  type SignInRequest,
  type StopOrder,
} from "../machine/protocol.ts";
import { runnerDir } from "./install.ts";
import { BACKOFF_MS, createSupervisor } from "./loop.ts";
import { RUNNER_STATE_DIR } from "./state.ts";
import {
  FakeChild,
  FakeClock,
  FakeFs,
  FakeHost,
  FakeRedis,
  SIGN_IN_STDOUT,
  SIGN_IN_URL,
  flushPromises,
} from "./testing/fakes.ts";
import { USED_ORDERS_PATH } from "./used-orders.ts";

const MACHINE = "11111111-1111-4111-8111-111111111111";
const S1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const S2 = "a2a2a2a2-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const T1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const T2 = "b2b2b2b2-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LOGIN = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const API_KEY = "sk-ant-api03-test-key";
const REDIS_TOKEN = "redis-token-123";
const CODE = "abc123#state456";
const MINUTE = 60_000;
const SDK = "0.3.346";
const FILES = { "runner/main.ts": "console.log(1);\n" };
const V = filesVersion(FILES, SDK);
const K = {
  orders: machineKeys.orders(MACHINE),
  orderKeys: machineKeys.orderKeys(MACHINE),
  reports: machineKeys.reports(MACHINE),
  reportKeys: machineKeys.reportKeys(MACHINE),
  beat: machineKeys.beat(MACHINE),
  stopping: machineKeys.stopping(MACHINE),
  logins: machineKeys.logins(MACHINE),
  signIn: machineKeys.signIn(MACHINE),
  signInState: machineKeys.signInState(MACHINE),
  signInCode: machineKeys.signInCode(MACHINE),
};
const keys = machineKeyset(deriveMachineSecret("root-secret", MACHINE, 1));

interface World {
  clock: FakeClock;
  fs: FakeFs;
  redis: FakeRedis;
  host: FakeHost;
  children: FakeChild[];
  logs: string[];
}

function world(options: { installed?: boolean } = {}): World {
  const clock = new FakeClock();
  const fs = new FakeFs();
  const w = { clock, fs, redis: new FakeRedis(), host: new FakeHost(fs), children: [], logs: [] };
  if (options.installed !== false) fs.put(`${runnerDir(V)}/VERSION`, `${V}\n`);
  w.redis.set(
    runnerFilesKey(V),
    JSON.stringify({ entry: "runner/main.ts", sdkVersion: SDK, files: FILES }),
  );
  return w;
}

let boots = 0;

function supervisor(
  w: World,
  options: { idleStop?: boolean; sleep?: (ms: number) => Promise<void> } = {},
) {
  boots += 1;
  const boot = `eeeeeeee-eeee-4eee-8eee-${String(boots).padStart(12, "0")}`;
  return createSupervisor({
    config: {
      machineId: MACHINE,
      kv: 1,
      redisUrl: "https://example.upstash.io",
      redisToken: REDIS_TOKEN,
      idleStop: options.idleStop ?? true,
    },
    keys,
    redis: w.redis,
    exec: w.host.exec,
    fs: w.fs,
    spawn: (file, args, spawnOptions) => {
      const child = new FakeChild(file, args, spawnOptions);
      w.children.push(child);
      return child;
    },
    clock: w.clock,
    sleep: options.sleep ?? (async () => undefined),
    randomUUID: () => boot,
    log: (line) => w.logs.push(line),
    agent: { uid: 1001, gid: 1001 },
    arch: "x64",
    pid: 42,
    supervisorVersion: "test-1",
    login: claudeCodeLogin,
  });
}

type Sup = ReturnType<typeof supervisor>;

async function step(sup: Sup): Promise<void> {
  await sup.tick();
  await sup.settled();
  await flushPromises();
  await sup.settled();
}

function runOrder(w: World, change: Partial<RunOrder> = {}): RunOrder {
  const sessionId = change.sessionId ?? S1;
  const turnId = change.turnId ?? T1;
  const attempt = change.attempt ?? 1;
  const authMethod = change.authMethod ?? "api_key";
  const orderKey = runOrderKey(turnId, attempt);
  return {
    v: 1,
    kind: "run",
    machineId: MACHINE,
    kv: 1,
    issuedAt: w.clock.now(),
    orderKey,
    sessionId,
    turnId,
    attempt,
    conversationId: sessionId,
    text: "Fix the failing test",
    model: "opus",
    authMethod,
    runnerVersion: V,
    ...(authMethod === "api_key" ? { sealedApiKey: sealSecret(keys.seal, API_KEY, orderKey) } : {}),
    ...change,
  };
}

function stopOrder(w: World, sessionId: string, turnId: string): StopOrder {
  return {
    v: 1,
    kind: "stop",
    machineId: MACHINE,
    kv: 1,
    issuedAt: w.clock.now(),
    orderKey: stopOrderKey(turnId),
    sessionId,
    turnId,
  };
}

/** What the chat turn's workflow run does: take the turn lock, then ORDER_SCRIPT. */
async function send(
  w: World,
  order: RunOrder | StopOrder,
  key: MachineKeyset = keys,
): Promise<void> {
  if (order.kind === "run") w.redis.set(chatKeys.turn(order.sessionId), order.turnId);
  await w.redis.command([
    "EVAL",
    ORDER_SCRIPT,
    3,
    K.orders,
    K.orderKeys,
    K.stopping,
    order.sessionId,
    signEnvelope(key.req, order),
    order.orderKey,
  ]);
}

function report(w: World, sessionId: string): LaunchReport | null {
  return parseLaunchReport(openEnvelope(keys.rep, w.redis.hget(K.reports, sessionId)));
}

/** Every report written for a session, in order. */
function reportsFor(w: World, sessionId: string): string[] {
  return w.redis
    .evals(REPORT_SCRIPT)
    .filter((call) => call[2] === sessionId)
    .map((call) => parseLaunchReport(openEnvelope(keys.rep, call[3]))?.state ?? "unreadable");
}

function beat(w: World) {
  return parseSupervisorBeat(openEnvelope(keys.rep, w.redis.get(K.beat)));
}

function runs(w: World): string[][] {
  return w.host.ran("systemd-run");
}

async function started(w: World, order: RunOrder = runOrder(w)) {
  const sup = supervisor(w);
  await sup.start();
  await send(w, order);
  await step(sup);
  expect(report(w, order.sessionId)?.state).toBe("started");
  return sup;
}

function checkLogs(w: World): void {
  for (const line of w.logs) {
    for (const secret of [
      API_KEY,
      REDIS_TOKEN,
      "Fix the failing test",
      "abc123",
      "oauth/authorize",
    ]) {
      expect(line).not.toContain(secret);
    }
  }
}

describe("run orders", () => {
  it("starts the runner as a unit with the env file, the chat turn and a state file", async () => {
    const w = world();
    await started(w);
    const unit = w.host.units.get(S1);
    expect(unit?.turn).toEqual({
      sessionId: S1,
      turnId: T1,
      attempt: 1,
      text: "Fix the failing test",
      conversationId: S1,
      cwd: `/home/agent/sessions/${S1}/work`,
      model: "opus",
      authMethod: "api_key",
    });
    expect(unit?.env).toContain(`ANTHROPIC_API_KEY=${API_KEY}\n`);
    expect(unit?.env).toContain(`UPSTASH_REDIS_REST_TOKEN=${REDIS_TOKEN}\n`);
    expect(unit?.args.at(-1)).toBe(`${runnerDir(V)}/runner/main.ts`);
    // The state file named this chat turn before the runner started.
    expect(JSON.parse(unit?.state ?? "null")).toMatchObject({ turnId: T1, attempt: 1 });
    // The env file is gone once the runner started.
    expect(await w.fs.readdir("/run/factory/env")).toEqual([]);
    const mkdir = w.host.calls.find((call) => call.file === "mkdir");
    expect(mkdir?.args).toEqual(["-p", "--", `/home/agent/sessions/${S1}/work`]);
    expect(mkdir?.options).toMatchObject({ uid: 1001, gid: 1001 });
    expect(JSON.parse(await w.fs.readFile(`${RUNNER_STATE_DIR}/${S1}.json`))).toMatchObject({
      turnId: T1,
      attempt: 1,
      orderKey: runOrderKey(T1, 1),
      authMethod: "api_key",
      runnerVersion: V,
    });
    expect(w.redis.hget(K.reportKeys, S1)).toBe(runOrderKey(T1, 1));
    checkLogs(w);
  });

  it("starts one unit for a duplicate order", async () => {
    const w = world();
    const order = runOrder(w);
    const sup = await started(w, order);
    // The workflow step is retried with the same order.
    await send(w, order);
    await step(sup);
    // The report was lost: the order is handled again, and the unit already runs it.
    w.redis.hdel(K.reportKeys, S1);
    await step(sup);
    expect(runs(w)).toHaveLength(1);
    expect(reportsFor(w, S1)).toEqual(["started", "started"]);
    expect(w.host.killed).toEqual([]);
  });

  it("reports failed for a bad signature, another machine or another kv", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    const other = machineKeyset(deriveMachineSecret("other-secret", MACHINE, 1));
    await send(w, runOrder(w), other);
    await step(sup);
    expect(report(w, S1)).toMatchObject({
      state: "failed",
      orderKey: runOrderKey(T1, 1),
      error: { code: "startup", message: "The order could not be checked." },
    });
    await send(w, runOrder(w, { attempt: 2, kv: 2 }));
    await step(sup);
    expect(report(w, S1)).toMatchObject({ state: "failed", orderKey: runOrderKey(T1, 2) });
    await send(w, runOrder(w, { attempt: 3, machineId: "22222222-2222-4222-8222-222222222222" }));
    await step(sup);
    expect(report(w, S1)).toMatchObject({ state: "failed", orderKey: runOrderKey(T1, 3) });
    expect(runs(w)).toHaveLength(0);
  });

  it("skips an order for a chat turn that ended or is not the current one", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    await send(w, runOrder(w));
    w.redis.set(chatKeys.done(S1, T1), "completed");
    await step(sup);
    expect(report(w, S1)?.state).toBe("skipped");

    await send(w, runOrder(w, { sessionId: S2, turnId: T2 }));
    w.redis.set(chatKeys.turn(S2), T1);
    await step(sup);
    expect(report(w, S2)?.state).toBe("skipped");
    expect(runs(w)).toHaveLength(0);
  });

  it("kills the old unit before it starts a new attempt, and skips an older attempt", async () => {
    const w = world();
    const sup = await started(w);
    await send(w, runOrder(w, { attempt: 2 }));
    await step(sup);
    expect(report(w, S1)).toMatchObject({ state: "started", orderKey: runOrderKey(T1, 2) });
    expect(w.host.killed).toEqual([S1]);
    const kill = w.host.calls.findIndex((call) => call.args[0] === "kill");
    const second = w.host.calls.findLastIndex((call) => call.file === "systemd-run");
    expect(kill).toBeLessThan(second);
    expect(w.host.units.get(S1)?.turn.attempt).toBe(2);
    await step(sup);
    expect(beat(w)?.runners).toEqual([
      { sessionId: S1, turnId: T1, attempt: 2, since: w.clock.now() },
    ]);

    // A replayed attempt 1 is stale now.
    await send(w, runOrder(w, { attempt: 1 }));
    await step(sup);
    expect(report(w, S1)?.state).toBe("skipped");
    expect(runs(w)).toHaveLength(2);
  });

  it("drops orders older than 15 minutes", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    await send(w, runOrder(w, { issuedAt: w.clock.now() - 16 * MINUTE }));
    await step(sup);
    expect(report(w, S1)?.state).toBe("skipped");
  });

  it("refuses to start runners while the metadata guard is missing", async () => {
    const w = world();
    w.host.guard = false;
    const sup = supervisor(w);
    await sup.start();
    await send(w, runOrder(w));
    await step(sup);
    expect(report(w, S1)?.error?.message).toBe("The metadata guard is not in place.");
    expect(beat(w)).toMatchObject({
      guard: false,
      lastError: "The metadata guard is not in place.",
    });
  });

  it("reports failed when the sealed API key does not open", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    const order = runOrder(w);
    // Sealed for another orderKey.
    await send(w, { ...order, sealedApiKey: sealSecret(keys.seal, API_KEY, runOrderKey(T1, 2)) });
    await step(sup);
    expect(report(w, S1)?.error).toEqual({
      code: "startup",
      message: "The API key in the order could not be opened.",
    });
  });

  it("tries systemd-run again once, then reports failed", async () => {
    const w = world();
    w.host.runFails = 1;
    await started(w);
    expect(runs(w)).toHaveLength(2);
    expect(w.host.ran("systemctl")).toContainEqual([
      "reset-failed",
      `factory-runner-${S1}.service`,
    ]);

    const v = world();
    v.host.runFails = 2;
    const sup = supervisor(v);
    await sup.start();
    await send(v, runOrder(v));
    await step(sup);
    expect(report(v, S1)?.error?.message).toBe("The runner could not be started on the machine.");
    expect(await v.fs.readdir("/run/factory/env")).toEqual([]);
  });
});

describe("replayed run orders", () => {
  /**
   * What anyone with the main Redis token can do: write an old signed order back, with the turn
   * lock it needs, no done key and no report on it.
   */
  async function replay(w: World, order: RunOrder): Promise<void> {
    w.redis.del(chatKeys.done(order.sessionId, order.turnId));
    w.redis.hdel(K.reportKeys, order.sessionId);
    await send(w, order);
  }

  it("never starts a run order again, even after its chat turn ended and the machine rebooted", async () => {
    const w = world();
    const order = runOrder(w);
    const sup = await started(w, order);
    w.host.end(S1);
    w.redis.set(chatKeys.done(S1, T1), "completed");
    await step(sup);
    expect(w.redis.hget(K.orderKeys, S1)).toBeNull();

    // A reboot clears /run and the units; the machine's disk keeps the record.
    await w.fs.rm("/run");
    w.host.units.clear();
    const next = supervisor(w);
    await next.start();
    w.clock.advance(5 * MINUTE);
    await replay(w, order);
    await step(next);
    expect(report(w, S1)?.state).toBe("skipped");
    expect(runs(w)).toHaveLength(1);
    expect(w.fs.files.get(USED_ORDERS_PATH)?.mode).toBe(0o600);
  });

  it("never starts a run order it answered failed or skipped, even once it could start", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    const failed = runOrder(w, { authMethod: "subscription" });
    await send(w, failed);
    await step(sup);
    expect(report(w, S1)?.error?.code).toBe("auth");
    const skipped = runOrder(w, { sessionId: S2, turnId: T2 });
    await send(w, skipped);
    w.redis.set(chatKeys.done(S2, T2), "completed");
    await step(sup);
    expect(report(w, S2)?.state).toBe("skipped");

    // The owner signs in later; both orders are written back.
    w.host.loggedIn = true;
    await replay(w, failed);
    await replay(w, skipped);
    await step(sup);
    expect(report(w, S1)?.state).toBe("skipped");
    expect(report(w, S2)?.state).toBe("skipped");
    expect(runs(w)).toHaveLength(0);
  });

  it("reports failed and starts nothing when the record cannot be written", async () => {
    const w = world();
    const writeFile = w.fs.writeFile.bind(w.fs);
    w.fs.writeFile = async (path, data, mode) => {
      if (path === USED_ORDERS_PATH) throw new Error("EROFS");
      return writeFile(path, data, mode);
    };
    const sup = supervisor(w);
    await sup.start();
    await send(w, runOrder(w));
    await step(sup);
    const message = "The record of used orders could not be written on the machine's disk.";
    expect(report(w, S1)?.error).toEqual({ code: "startup", message });
    expect(runs(w)).toHaveLength(0);
    await step(sup);
    expect(beat(w)?.lastError).toBe(message);
  });
});

describe("stop orders", () => {
  it("leaves a newer runner alone and kills the runner of its own chat turn", async () => {
    const w = world();
    const sup = await started(w, runOrder(w, { turnId: T2 }));
    await send(w, stopOrder(w, S1, T1));
    await step(sup);
    expect(report(w, S1)).toMatchObject({ state: "stopped", orderKey: stopOrderKey(T1) });
    expect(w.host.killed).toEqual([]);
    expect(w.host.units.has(S1)).toBe(true);

    await send(w, stopOrder(w, S1, T2));
    await step(sup);
    expect(report(w, S1)).toMatchObject({ state: "stopped", orderKey: stopOrderKey(T2) });
    expect(w.host.killed).toEqual([S1]);
  });
});

describe("runners that end", () => {
  it("forgets the order once the chat turn is done, and keeps it while it is not", async () => {
    const w = world();
    const sup = await started(w);
    w.host.end(S1);
    await step(sup);
    // The runner stopped without ending the chat turn: the heartbeat check starts it again.
    expect(w.redis.hget(K.orderKeys, S1)).toBe(runOrderKey(T1, 1));
    expect(await w.fs.readdir(RUNNER_STATE_DIR)).toEqual([`${S1}.json`]);

    w.redis.set(chatKeys.done(S1, T1), "completed");
    await step(sup);
    expect(w.redis.hget(K.orderKeys, S1)).toBeNull();
    expect(w.redis.hget(K.reports, S1)).toBeNull();
    expect(await w.fs.readdir(RUNNER_STATE_DIR)).toEqual([]);
  });

  it("leaves a newer order alone", async () => {
    const w = world();
    const sup = await started(w);
    w.host.end(S1);
    w.redis.set(chatKeys.done(S1, T1), "completed");
    // The next chat turn's order is in, and its runner started.
    await send(w, runOrder(w, { turnId: T2 }));
    await step(sup);
    await step(sup);
    expect(report(w, S1)).toMatchObject({ state: "started", orderKey: runOrderKey(T2, 1) });
    expect(w.redis.hget(K.orderKeys, S1)).toBe(runOrderKey(T2, 1));
  });

  it("kills a runner whose chat turn ended, then forgets its order", async () => {
    const w = world();
    const sup = await started(w);
    await step(sup);
    expect(w.host.killed).toEqual([]);
    // The chat turn ended without its runner: the heartbeat check marked it lost, say.
    w.redis.set(chatKeys.done(S1, T1), "lost");
    await step(sup);
    expect(w.host.killed).toEqual([S1]);
    expect(w.redis.hget(K.orderKeys, S1)).toBeNull();
    expect(w.redis.hget(K.reports, S1)).toBeNull();
    expect(await w.fs.readdir(RUNNER_STATE_DIR)).toEqual([]);
    await step(sup);
    expect(beat(w)?.runners).toEqual([]);
    expect(w.host.killed).toEqual([S1]);
    expect(w.logs).toContain(`session ${S1}: runner of ended chat turn ${T1} killed`);
  });

  it("kills a runner left running when its stop order was overwritten", async () => {
    const w = world();
    const sup = await started(w);
    // The person stopped chat turn T1 and it ended, but the next chat turn's order replaced the
    // stop order before a poll saw it. That order fails before it reaches the old unit.
    await send(w, stopOrder(w, S1, T1));
    w.redis.set(chatKeys.done(S1, T1), "interrupted");
    await send(w, runOrder(w, { turnId: T2, authMethod: "subscription" }));
    await step(sup);
    expect(report(w, S1)).toMatchObject({ state: "failed", orderKey: runOrderKey(T2, 1) });
    await step(sup);
    expect(w.host.killed).toEqual([S1]);
    expect(w.host.units.has(S1)).toBe(false);
    // The newer order is not the ended chat turn's: it stays.
    expect(w.redis.hget(K.orderKeys, S1)).toBe(runOrderKey(T2, 1));
    expect(await w.fs.readdir(RUNNER_STATE_DIR)).toEqual([]);
  });
});

describe("the stopping fence", () => {
  it("leaves run orders for the next boot while another holds it, and still handles stop orders", async () => {
    const w = world();
    const sup = await started(w, runOrder(w, { sessionId: S2, turnId: T2 }));
    // The backstop job took the fence; then chat turns' workflow runs wrote these orders.
    w.redis.set(K.stopping, "backstop", 900);
    await send(w, runOrder(w));
    await send(w, stopOrder(w, S2, T2));
    await step(sup);
    await step(sup);
    expect(reportsFor(w, S1)).toEqual([]);
    expect(w.redis.hget(K.orderKeys, S1)).toBe(runOrderKey(T1, 1));
    expect(report(w, S2)).toMatchObject({ state: "stopped", orderKey: stopOrderKey(T2) });
    expect(w.host.killed).toEqual([S2]);
    expect(runs(w)).toHaveLength(1);
    expect(w.logs.filter((line) => line.includes("left for the next boot"))).toHaveLength(1);

    // The machine stopped. The next boot's supervisor deletes the fence and starts the runner.
    await w.fs.rm("/run");
    w.host.units.clear();
    const next = supervisor(w);
    await next.start();
    await step(next);
    expect(report(w, S1)).toMatchObject({ state: "started", orderKey: runOrderKey(T1, 1) });
    expect(w.host.units.has(S1)).toBe(true);
    checkLogs(w);
  });

  it("leaves a run order that replaced a polled stop order unhandled", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    w.redis.set(K.stopping, "web", 900);
    // The poll reads a stop order's key; the run order that replaced it is what the HGET finds.
    w.redis.set(chatKeys.turn(S1), T1);
    w.redis.hset(K.orderKeys, S1, stopOrderKey(T1));
    w.redis.hset(K.orders, S1, signEnvelope(keys.req, runOrder(w)));
    await step(sup);
    expect(reportsFor(w, S1)).toEqual([]);
    expect(runs(w)).toHaveLength(0);
  });

  it("leaves run orders unhandled while it holds the fence itself", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    await step(sup);
    // As when its poweroff failed and the fence could not be released.
    w.redis.set(K.stopping, beat(w)?.bootId ?? "", 900);
    await send(w, runOrder(w));
    await step(sup);
    expect(reportsFor(w, S1)).toEqual([]);
    expect(runs(w)).toHaveLength(0);
    // Once the fence is gone, the order is handled.
    w.redis.del(K.stopping);
    await step(sup);
    expect(report(w, S1)?.state).toBe("started");
  });
});

describe("a supervisor restart", () => {
  it("keeps the runner of a newer chat turn when an older chat turn of its session is done", async () => {
    const w = world();
    const sup = await started(w);
    // The next chat turn's order arrives while the old runner still runs: it is killed first.
    await send(w, runOrder(w, { turnId: T2 }));
    await step(sup);
    expect(report(w, S1)?.state).toBe("started");
    const unit = w.host.units.get(S1);
    expect(unit?.turn.turnId).toBe(T2);
    expect(JSON.parse(unit?.state ?? "null")).toMatchObject({ turnId: T2 });
    const killsBefore = w.host.killed.length;

    w.redis.set(chatKeys.done(S1, T1), "1");
    const next = supervisor(w);
    await next.start();
    await step(next);
    await step(next);
    expect(w.host.killed).toHaveLength(killsBefore);
    expect(w.host.units.get(S1)?.turn.turnId).toBe(T2);
  });

  it("adopts running units, deletes the fence and old env files, and starts nothing twice", async () => {
    const w = world();
    await started(w);
    w.redis.set(K.stopping, "web");
    w.fs.put(`/run/factory/env/${S2}.env`, "ANTHROPIC_API_KEY=x\n");

    const next = supervisor(w);
    await next.start();
    expect(w.redis.get(K.stopping)).toBeNull();
    expect(await w.fs.readdir("/run/factory/env")).toEqual([]);
    await step(next);
    const first = beat(w);
    expect(first?.bootId).toMatch(/^eeeeeeee-/);
    expect(first?.runners).toEqual([
      { sessionId: S1, turnId: T1, attempt: 1, since: expect.any(Number) },
    ]);
    expect(first?.idleSince).toBeNull();

    w.redis.hdel(K.reportKeys, S1);
    await step(next);
    expect(report(w, S1)?.state).toBe("started");
    expect(runs(w)).toHaveLength(1);
  });
});

describe("installing a runner version", () => {
  it("reports installing, then started", async () => {
    const w = world({ installed: false });
    const sup = supervisor(w);
    await sup.start();
    await send(w, runOrder(w));
    await step(sup);
    expect(reportsFor(w, S1)).toEqual(["installing", "started"]);
    // While installing, the order still counts as unhandled.
    const installing = w.redis.evals(REPORT_SCRIPT)[0];
    expect(installing?.[4]).toBe(`${runOrderKey(T1, 1)}:installing`);
    expect(w.redis.hget(K.reportKeys, S1)).toBe(runOrderKey(T1, 1));
    expect((await w.fs.readFile(`${runnerDir(V)}/VERSION`)).trim()).toBe(V);
    expect(w.host.units.has(S1)).toBe(true);
  });

  it("reports failed when the install fails", async () => {
    const w = world({ installed: false });
    w.host.npmFails = true;
    const sup = supervisor(w);
    await sup.start();
    await send(w, runOrder(w));
    await step(sup);
    expect(reportsFor(w, S1)).toEqual(["installing", "failed"]);
    expect(report(w, S1)?.error).toEqual({
      code: "startup",
      message: "The runner could not be installed on the machine.",
    });
    expect(runs(w)).toHaveLength(0);
  });
});

describe("the subscription auth method", () => {
  it("reports auth without a subscription login", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    await send(w, runOrder(w, { authMethod: "subscription" }));
    await step(sup);
    expect(report(w, S1)?.state).toBe("failed");
    expect(report(w, S1)?.error?.code).toBe("auth");
    expect(runs(w)).toHaveLength(0);
  });

  it("starts the runner without an API key when signed in", async () => {
    const w = world();
    w.host.loggedIn = true;
    await started(w, runOrder(w, { authMethod: "subscription" }));
    expect(w.host.units.get(S1)?.env).not.toContain("ANTHROPIC_API_KEY");
    expect(w.host.units.get(S1)?.turn.authMethod).toBe("subscription");
  });
});

describe("the idle stop", () => {
  it("powers off 15 minutes after boot, but not at 14:59", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    w.clock.advance(15 * MINUTE - 1_000);
    await step(sup);
    expect(w.host.poweredOff).toBe(0);
    expect(beat(w)?.idleSince).toBe(w.clock.now() - (15 * MINUTE - 1_000));
    w.clock.advance(1_000);
    await step(sup);
    expect(w.host.poweredOff).toBe(1);
    expect(w.redis.get(K.beat)).toBeNull();
    expect(w.redis.get(K.stopping)).toMatch(/^eeeeeeee-/);
    // No heartbeat after the poweroff.
    await step(sup);
    expect(w.redis.get(K.beat)).toBeNull();
  });

  it("counts from when the last runner ended", async () => {
    const w = world();
    const sup = await started(w);
    w.clock.advance(30 * MINUTE);
    await step(sup);
    expect(w.host.poweredOff).toBe(0);
    w.host.end(S1);
    await step(sup);
    w.clock.advance(15 * MINUTE - 1_000);
    await step(sup);
    expect(w.host.poweredOff).toBe(0);
    w.clock.advance(1_000);
    await step(sup);
    expect(w.host.poweredOff).toBe(1);
  });

  it("is refused while an order is unhandled", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    w.clock.advance(15 * MINUTE);
    // The workflow writes an order between the poll and the stop.
    let sent = false;
    w.redis.beforeEval = (script) => {
      if (script !== POLL_SCRIPT && !sent) {
        sent = true;
        w.redis.hset(K.orderKeys, S1, runOrderKey(T1, 1));
      }
    };
    await step(sup);
    expect(w.host.poweredOff).toBe(0);
    expect(w.redis.get(K.stopping)).toBeNull();
    expect(w.redis.get(K.beat)).not.toBeNull();
  });

  it("is refused while a sign-in runs", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    w.clock.advance(14 * MINUTE);
    await askSignIn(w);
    await step(sup);
    printUrl(w);
    w.clock.advance(2 * MINUTE);
    await step(sup);
    expect(w.host.poweredOff).toBe(0);
    expect(beat(w)).toMatchObject({ signingIn: true, idleSince: null });
    // The sign-in expires 10 minutes after the URL; 15 minutes later the machine stops.
    w.clock.advance(8 * MINUTE);
    await step(sup);
    expect(signInState(w)?.state).toBe("expired");
    w.clock.advance(15 * MINUTE - 1_000);
    await step(sup);
    expect(w.host.poweredOff).toBe(0);
    w.clock.advance(1_000);
    await step(sup);
    expect(w.host.poweredOff).toBe(1);
  });

  it("releases the fence when the poweroff fails", async () => {
    const w = world();
    w.host.poweroffCode = 1;
    const sup = supervisor(w);
    await sup.start();
    w.clock.advance(15 * MINUTE);
    await step(sup);
    expect(w.host.poweredOff).toBe(1);
    expect(w.redis.get(K.stopping)).toBeNull();
    await step(sup);
    expect(beat(w)?.lastError).toBe("The machine could not power off.");
  });

  it("never stops a machine whose idle stop is off", async () => {
    const w = world();
    const sup = supervisor(w, { idleStop: false });
    await sup.start();
    w.clock.advance(60 * MINUTE);
    await step(sup);
    expect(w.host.poweredOff).toBe(0);
  });
});

async function askSignIn(w: World, loginId = LOGIN, issuedAt = w.clock.now()): Promise<void> {
  const request: SignInRequest = {
    v: 1,
    machineId: MACHINE,
    kv: 1,
    issuedAt,
    loginId,
    harness: "claude-code",
    runnerVersion: V,
  };
  w.redis.set(K.signIn, signEnvelope(keys.req, request), 900);
}

/** What the web app's server writes when the owner pastes a code: the code, signed with req. */
function putCode(w: World, change: Partial<SignInCode> = {}, key: MachineKeyset = keys): void {
  const message: SignInCode = {
    v: 1,
    machineId: MACHINE,
    kv: 1,
    issuedAt: w.clock.now(),
    loginId: LOGIN,
    code: CODE,
    ...change,
  };
  w.redis.set(K.signInCode, signInCodeValue(LOGIN, signEnvelope(key.req, message)), 120);
}

function printUrl(w: World): void {
  for (const piece of SIGN_IN_STDOUT) w.children.at(-1)?.print(piece);
}

function signInState(w: World) {
  return parseSignInState(openEnvelope(keys.rep, w.redis.get(K.signInState)));
}

describe("sign-in", () => {
  it("reaches waiting_for_code, takes the code and ends done", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    await askSignIn(w);
    await step(sup);
    expect(signInState(w)?.state).toBe("starting");
    const child = w.children[0];
    expect(child?.args).toEqual(["auth", "login", "--claudeai"]);
    expect(child?.file).toBe(
      `${runnerDir(V)}/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/claude`,
    );
    expect(child?.options.env).toEqual({
      HOME: "/home/agent",
      CLAUDE_CONFIG_DIR: "/home/agent/.claude",
      PATH: "/opt/factory/node/bin:/usr/local/bin:/usr/bin:/bin",
      BROWSER: "/bin/true",
    });

    printUrl(w);
    await step(sup);
    expect(signInState(w)).toMatchObject({
      loginId: LOGIN,
      state: "waiting_for_code",
      url: SIGN_IN_URL,
    });
    expect(beat(w)?.signingIn).toBe(true);

    // A code for another sign-in is left alone.
    w.redis.set(K.signInCode, `eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee ${CODE}`, 120);
    await step(sup);
    expect(child?.written).toEqual([]);
    putCode(w);
    await step(sup);
    expect(child?.written).toEqual([`${CODE}\n`]);
    expect(w.redis.get(K.signInCode)).toBeNull();
    expect(signInState(w)?.state).toBe("checking");

    w.host.loggedIn = true;
    child?.exit(0);
    await step(sup);
    expect(signInState(w)?.state).toBe("done");
    expect(
      parseLoginStatus(openEnvelope(keys.rep, w.redis.hget(K.logins, "claude-code"))),
    ).toMatchObject({
      harness: "claude-code",
      loggedIn: true,
      authMethod: "claude.ai",
      subscriptionType: "max",
      email: "person@example.com",
    });
    expect(beat(w)?.signingIn).toBe(false);
    // The request stays until it expires; the sign-in does not run again.
    await step(sup);
    expect(w.children).toHaveLength(1);
    checkLogs(w);
  });

  it("ends failed when the code is not accepted", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    await askSignIn(w);
    await step(sup);
    printUrl(w);
    putCode(w);
    await step(sup);
    w.children[0]?.exit(1);
    await step(sup);
    expect(signInState(w)).toMatchObject({
      state: "failed",
      message: "That code was not accepted. Start the sign-in again.",
    });
  });

  it("drops a code the web app's server did not sign for this sign-in", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    await askSignIn(w);
    await step(sup);
    printUrl(w);
    await step(sup);
    const child = w.children[0];
    const other = machineKeyset(deriveMachineSecret("other-secret", MACHINE, 1));
    const bad: [string, () => void][] = [
      ["unsigned", () => w.redis.set(K.signInCode, `${LOGIN} ${CODE}`, 120)],
      ["signed with another key", () => putCode(w, {}, other)],
      [
        "for another machine",
        () => putCode(w, { machineId: "22222222-2222-4222-8222-222222222222" }),
      ],
      ["for another kv", () => putCode(w, { kv: 2 })],
      [
        "for another sign-in",
        () => putCode(w, { loginId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee" }),
      ],
      ["older than 2 minutes", () => putCode(w, { issuedAt: w.clock.now() - 2 * MINUTE - 1 })],
    ];
    for (const [name, put] of bad) {
      put();
      await step(sup);
      expect(w.redis.get(K.signInCode), name).toBeNull();
      expect(child?.written, name).toEqual([]);
      expect(signInState(w)?.state, name).toBe("waiting_for_code");
    }
    putCode(w);
    await step(sup);
    expect(child?.written).toEqual([`${CODE}\n`]);
    checkLogs(w);
  });

  it("ignores a sign-in request older than 15 minutes", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    await askSignIn(w, LOGIN, w.clock.now() - 15 * MINUTE - 1);
    await step(sup);
    expect(w.children).toHaveLength(0);
    expect(signInState(w)).toBeNull();
    expect(beat(w)?.signingIn).toBe(false);
  });

  it("ends expired without a code in 10 minutes", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    await askSignIn(w);
    await step(sup);
    printUrl(w);
    w.clock.advance(10 * MINUTE);
    await step(sup);
    expect(signInState(w)?.state).toBe("expired");
    expect(w.children[0]?.killed).toBe(true);
  });

  it("kills the sign-in when the request is deleted", async () => {
    const w = world();
    const sup = supervisor(w);
    await sup.start();
    await askSignIn(w);
    await step(sup);
    w.redis.del(K.signIn);
    await step(sup);
    expect(w.children[0]?.killed).toBe(true);
    await step(sup);
    expect(beat(w)?.signingIn).toBe(false);
  });

  it("installs the runner version first when it is missing", async () => {
    const w = world({ installed: false });
    const sup = supervisor(w);
    await sup.start();
    await askSignIn(w);
    await step(sup);
    expect((await w.fs.readFile(`${runnerDir(V)}/VERSION`)).trim()).toBe(V);
    expect(w.children).toHaveLength(1);
  });

  it("fails a sign-in the last supervisor left half done", async () => {
    const w = world();
    const first = supervisor(w);
    await first.start();
    await askSignIn(w);
    await step(first);
    printUrl(w);
    await step(first);

    const next = supervisor(w);
    await next.start();
    expect(signInState(w)).toMatchObject({
      state: "failed",
      message: "The supervisor restarted. Start the sign-in again.",
    });
    await step(next);
    expect(w.children).toHaveLength(1);
  });
});

describe("run", () => {
  it("backs off 2, 5 and 10 s while Redis fails, and polls every 2 s again after", async () => {
    const w = world();
    const delays: number[] = [];
    let sup: Sup | undefined;
    sup = supervisor(w, {
      sleep: async (ms) => {
        delays.push(ms);
        if (delays.length >= 6) sup?.stop();
      },
    });
    w.redis.failNext = 4;
    await sup.run();
    expect(delays).toEqual([...BACKOFF_MS, BACKOFF_MS[2], 2_000, 2_000]);
    expect(beat(w)?.lastError).toBe("Redis or systemd did not answer.");
  });
});
