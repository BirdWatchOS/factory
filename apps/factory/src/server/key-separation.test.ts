import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleChatApi } from "~/server/chat-api";
import { startTaskTurn } from "~/server/task-run-turns";

// The company's API key never runs beside a task run on one machine (design 2.9): a task run
// never starts or continues while one of the owner's API key chats runs there, and an API key
// chat never starts while a task run is open there. The backend, Redis and Vercel Workflow are
// stubbed: no database, no Redis, no machine.

const MACHINE = "6f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c11";
const CHAT = "9f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c13";
const RUN_SESSION = "9f1b8d3e-58a1-4a8e-9a63-0a0b8e8f1c14";

const state = vi.hoisted(() => ({
  keyUse: { apiKeyChats: [] as string[], taskSessions: [] as string[], openRun: false },
  locked: new Set<string>(),
  runners: [] as string[],
  queries: [] as string[],
  mutations: [] as Array<{ name: string; args: unknown }>,
  started: 0,
  released: [] as string[],
  authMethod: "api_key" as "api_key" | "subscription",
}));

vi.mock("@birdwatch/factory-backend/api", () => {
  const named = (group: string, names: string[]) =>
    Object.fromEntries(names.map((name) => [name, { name: `${group}.${name}` }]));
  return {
    api: {
      harnessSessions: named("harnessSessions", ["get", "touch", "create"]),
      machines: named("machines", ["forHost"]),
      taskRuns: named("taskRuns", ["keyUse", "options", "start", "availability", "forRoute"]),
    },
  };
});

vi.mock("@birdwatch/factory-backend/taskRuns", () => ({
  finish: { name: "taskRuns.finish" },
  replyRestart: { name: "taskRuns.replyRestart" },
  afterReply: { name: "taskRuns.afterReply" },
  backstop: { name: "taskRuns.backstop" },
  turnEnded: { name: "taskRuns.turnEnded" },
}));

vi.mock("@birdwatch/factory-backend/harnessSessions", () => ({
  touchFromWorkflow: { name: "harnessSessions.touchFromWorkflow" },
}));

vi.mock("@birdwatch/factory-backend/lib/taskRuns", () => ({
  runsEnabled: () => true,
  setTaskRunHooks: () => {},
}));

vi.mock("@birdwatch/factory-backend/auth", () => ({
  identityFromHeaders: () => Promise.resolve({ subject: "auth_maya" }),
}));

vi.mock("@birdwatch/factory-backend/functions", () => ({
  runQuery: (fn: { name: string }) => {
    state.queries.push(fn.name);
    switch (fn.name) {
      case "harnessSessions.get":
        return Promise.resolve({
          sessionId: CHAT,
          owner: "user:maya",
          conversationId: CHAT,
          host: "machine",
          machineId: MACHINE,
          harness: "claude-code",
          model: null,
          authMethod: state.authMethod,
        });
      case "machines.forHost":
        return Promise.resolve({
          machineId: MACHINE,
          owner: "user:maya",
          name: "maya-box",
          secretVersion: 1,
          deletedAt: null,
        });
      case "taskRuns.keyUse":
        return Promise.resolve(state.keyUse);
      case "taskRuns.options":
        return Promise.resolve({
          machines: [{ machineId: MACHINE, name: "maya-box" }],
          reuse: null,
        });
      default:
        return Promise.resolve(null);
    }
  },
  runMutation: (fn: { name: string }, args: unknown) => {
    state.mutations.push({ name: fn.name, args });
    return Promise.resolve(null);
  },
}));

vi.mock("@birdwatch/factory-harness-provider/supervisor-files", () => ({
  SUPERVISOR_VERSION: "v1",
}));

vi.mock("~/harness/machines/machine-redis", () => ({
  readLogins: () => Promise.resolve({ "claude-code": { loggedIn: true } }),
  machineFacts: () =>
    Promise.resolve({
      beat: {
        supervisorVersion: "v1",
        runners: state.runners.map((sessionId) => ({ sessionId })),
      },
    }),
  isFreshBeat: (beat: unknown) => beat !== null,
}));

vi.mock("~/harness/redis", () => ({
  lockTurn: () => Promise.resolve(true),
  releaseTurn: (sessionId: string) => {
    state.released.push(sessionId);
    return Promise.resolve();
  },
  lockedSessions: (ids: string[]) =>
    Promise.resolve(new Set(ids.filter((id) => state.locked.has(id)))),
  runningTurn: () => Promise.resolve(null),
  appendEvents: () => Promise.resolve(1),
  finishTurn: () => Promise.resolve(1),
}));

vi.mock("workflow/api", () => ({
  start: () => {
    state.started += 1;
    return Promise.resolve();
  },
}));
vi.mock("~/workflows/chat-turn", () => ({ chatTurn: {} }));
vi.mock("~/workflows/machine-check", () => ({ MACHINE_DELETED_MESSAGE: "Deleted." }));
vi.mock("~/harness/machines/config", () => ({ missingMachineConfig: () => [] }));

beforeEach(() => {
  state.keyUse = { apiKeyChats: [], taskSessions: [], openRun: false };
  state.locked = new Set();
  state.runners = [];
  state.queries = [];
  state.mutations = [];
  state.started = 0;
  state.released = [];
  state.authMethod = "api_key";
});

function post(path: string, body: unknown) {
  return handleChatApi(
    new Request(`https://factory.test${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify(body),
    }),
  );
}

describe("a task run never starts beside an API key chat", () => {
  it("refuses Send while an API key chat runs on the machine, and starts nothing", async () => {
    state.keyUse.apiKeyChats = [CHAT];
    state.locked.add(CHAT);
    const response = await post("/api/chat/task-runs", { board: "main", task: "12" });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: {
        code: "api_key_chat",
        message:
          "Stop your API key chat on maya-box first. A task run never runs beside a chat that uses the company's API key.",
      },
    });
    expect(state.mutations.map((m) => m.name)).not.toContain("taskRuns.start");
    expect(state.started).toBe(0);
  });

  it("also sees an API key chat whose runner beats but whose lock is gone", async () => {
    state.keyUse.apiKeyChats = [CHAT];
    state.runners = [CHAT];
    const response = await post("/api/chat/task-runs", { board: "main", task: "12" });
    expect(response.status).toBe(409);
    expect(state.mutations.map((m) => m.name)).not.toContain("taskRuns.start");
  });

  it("lets Send through when the machine's API key chats are idle", async () => {
    state.keyUse.apiKeyChats = [CHAT];
    await post("/api/chat/task-runs", { board: "main", task: "12" });
    expect(state.mutations.map((m) => m.name)).toContain("taskRuns.start");
  });

  it("never continues a run beside one: the turn does not start and the run ends with why", async () => {
    state.keyUse = { apiKeyChats: [CHAT], taskSessions: [RUN_SESSION], openRun: true };
    state.locked.add(CHAT);
    const result = await startTaskTurn({
      run: "run-1",
      sessionId: RUN_SESSION,
      turnId: "turn-2",
      text: "Maya replied.",
      conversationId: RUN_SESSION,
      machineId: MACHINE,
      model: "sonnet",
      authMethod: "subscription",
      owner: "user:maya",
    } as Parameters<typeof startTaskTurn>[0]);
    const reason =
      "Stop your API key chat on maya-box first. A task run never runs beside a chat that uses the company's API key.";
    expect(result).toEqual({ error: reason });
    expect(state.started).toBe(0);
    expect(state.released).toEqual([RUN_SESSION]);
    expect(state.mutations).toContainEqual({
      name: "taskRuns.finish",
      args: { run: "run-1", outcome: "failed", error: reason },
    });
  });
});

describe("an API key chat never starts beside a task run", () => {
  it("refuses a message while a task run is open on the machine, and frees the lock", async () => {
    state.keyUse.openRun = true;
    const response = await post(`/api/chat/sessions/${CHAT}/messages`, { text: "Hi" });
    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("task_run_open");
    expect(body.error.message).toContain("A task run is working on maya-box.");
    expect(state.started).toBe(0);
    expect(state.released).toEqual([CHAT]);
  });

  it("refuses while an ended run's chat turn is still stopping there", async () => {
    state.keyUse.taskSessions = [RUN_SESSION];
    state.locked.add(RUN_SESSION);
    const response = await post(`/api/chat/sessions/${CHAT}/messages`, { text: "Hi" });
    expect(response.status).toBe(409);
    expect(state.started).toBe(0);
  });

  it("lets a subscription chat run beside a task run", async () => {
    state.authMethod = "subscription";
    state.keyUse.openRun = true;
    const response = await post(`/api/chat/sessions/${CHAT}/messages`, { text: "Hi" });
    expect(response.status).toBe(200);
    expect(state.started).toBe(1);
    expect(state.queries).not.toContain("taskRuns.keyUse");
  });

  it("lets an API key chat start once no task run is open there", async () => {
    state.keyUse.taskSessions = [RUN_SESSION];
    const response = await post(`/api/chat/sessions/${CHAT}/messages`, { text: "Hi" });
    expect(response.status).toBe(200);
    expect(state.started).toBe(1);
  });
});
