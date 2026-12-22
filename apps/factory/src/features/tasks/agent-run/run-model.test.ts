// Send to agent's words and rules (D150, D155; design 2.3, 2.6, 2.9, 2.10, 14).
import { describe, expect, it } from "vitest";

import { parseTaskRunBody } from "~/harness/chat-request";
import type { TaskRunMachine } from "~/harness/api-types";

import {
  agentMention,
  askedOf,
  costText,
  elapsedText,
  footerLine,
  isOpenRun,
  machineNote,
  machineProblem,
  moveBackStatus,
  moveBackTitle,
  namesList,
  needsStopConfirm,
  pickMachine,
  powerLine,
  readsLine,
  replyNote,
  runChip,
  runStateLabel,
  type RunSummary,
  sendBlock,
  sendRefusalText,
  sendShown,
  startBody,
  steersLine,
} from "./run-model";

const ID = "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f";
const OTHER = "7d2a8b5f-3b8c-4d9f-8e4a-1c2f3d4e5f60";

function run(over: Partial<RunSummary> = {}): RunSummary {
  return {
    id: "r1",
    state: "working",
    outcome: null,
    sender: "user:maya",
    actor: "user:maya+task-run",
    host: "machine",
    startedAt: 1_000,
    endedAt: null,
    seenAt: null,
    ...over,
  } as RunSummary;
}

function machine(over: Partial<TaskRunMachine> = {}): TaskRunMachine {
  return {
    machineId: ID,
    name: "maya-box",
    upToDate: true,
    signedIn: true,
    ready: true,
    apiKeySession: false,
    ...over,
  };
}

const names = new Map([
  ["user:maya", "Maya Chen"],
  ["user:toan", "Toan Nguyen"],
  ["user:jonas", "Jonas Berg"],
]);
const nameOf = (actor: string) => names.get(actor) ?? actor;

describe("the run chip", () => {
  it("says working, waiting and starting while the run is open", () => {
    expect(runChip(run())).toEqual({ label: "Claude · working", tone: "working" });
    expect(runChip(run({ state: "waiting" }))?.label).toBe("Claude · waiting");
    expect(runChip(run({ state: "starting" }))?.tone).toBe("working");
  });

  it("shows a run that did not complete until it is seen, and never a completed one", () => {
    const ended = { state: "ended", endedAt: 5_000 } as const;
    expect(runChip(run({ ...ended, outcome: "failed" }))?.label).toBe("Claude · failed");
    expect(runChip(run({ ...ended, outcome: "lost" }))?.label).toBe("Claude · failed");
    expect(runChip(run({ ...ended, outcome: "stopped" }))?.label).toBe("Claude · stopped");
    expect(runChip(run({ ...ended, outcome: "failed", seenAt: 6_000 }))).toBeNull();
    expect(runChip(run({ ...ended, outcome: "completed" }))).toBeNull();
    expect(runChip(null)).toBeNull();
  });
});

describe("the run card's state line", () => {
  it("names whose machine starts and who the run waits for", () => {
    expect(runStateLabel(run({ state: "starting" }), "user:maya", nameOf)).toBe(
      "Starting your machine",
    );
    expect(runStateLabel(run({ state: "starting" }), "user:toan", nameOf)).toBe(
      "Starting Maya's machine",
    );
    expect(runStateLabel(run({ state: "waiting" }), "user:toan", nameOf, "user:toan")).toBe(
      "Waiting for you",
    );
    expect(runStateLabel(run({ state: "waiting" }), "user:toan", nameOf, "user:maya")).toBe(
      "Waiting for Maya",
    );
  });

  it("says how an ended run ended, and who stopped it", () => {
    const ended = { state: "ended", endedAt: 5_000 } as const;
    expect(runStateLabel(run({ ...ended, outcome: "completed" }), "user:maya", nameOf)).toBe(
      "Finished",
    );
    expect(
      runStateLabel(
        { ...run({ ...ended, outcome: "stopped" }), stoppedBy: "user:toan" },
        "user:maya",
        nameOf,
      ),
    ).toBe("Stopped by Toan");
    expect(runStateLabel(run({ ...ended, outcome: "limit" }), "user:maya", nameOf)).toBe(
      "Limit reached",
    );
  });

  it("knows an open run and counts time", () => {
    expect(isOpenRun(run())).toBe(true);
    expect(isOpenRun(run({ state: "ended", endedAt: 2 }))).toBe(false);
    expect(elapsedText(45_000)).toBe("45 s");
    expect(elapsedText(12 * 60_000)).toBe("12 min");
    expect(elapsedText(65 * 60_000)).toBe("1 h 5 min");
    expect(elapsedText(-5)).toBe("0 s");
  });

  it("shows Subscription instead of a cost on a subscription run", () => {
    expect(costText({ authMethod: "subscription", costUsd: 0 })).toBe("Subscription");
    expect(costText({ authMethod: "api_key", costUsd: 1.234 })).toBe("$1.23");
  });

  it("finds who the run asked in the task's history", () => {
    const events = [
      { type: "task.run_asked", payload: { run: "r1", asked: "user:toan" } },
      { type: "task.run_asked", payload: { run: "r0", asked: "user:jonas" } },
    ];
    expect(askedOf(events, "r1")).toBe("user:toan");
    expect(askedOf(events, "r9")).toBeNull();
    expect(askedOf(undefined, "r1")).toBeNull();
  });
});

describe("Stop", () => {
  it("asks first only after a minute of work", () => {
    expect(needsStopConfirm(run({ startedAt: 0 }), 30_000)).toBe(false);
    expect(needsStopConfirm(run({ startedAt: 0 }), 61_000)).toBe(true);
    expect(needsStopConfirm(run({ startedAt: null }), 61_000)).toBe(false);
  });

  it("offers to move the task back to the status the server names", () => {
    expect(moveBackTitle("12", "todo")).toBe("Stopped. Move #12 back to Todo?");
    expect(moveBackStatus("backlog")).toBe("backlog");
    expect(moveBackStatus("nope")).toBeNull();
    expect(moveBackStatus(null)).toBeNull();
  });
});

describe("why Send is disabled", () => {
  it("names what the server lacks first", () => {
    expect(sendBlock({ missing: ["SUPERVISOR_SECRET"], machines: [] })).toEqual({
      text: "Agents are not set up on this server (SUPERVISOR_SECRET).",
      short: "Not set up on this server",
      settings: false,
    });
  });

  it("sends a person with no machine to Settings → Machines", () => {
    expect(sendBlock({ missing: [], machines: [] })).toEqual({
      text: "Set up a machine in Settings → Machines to send tasks to an agent.",
      short: "Set up a machine first",
      settings: true,
    });
  });

  it("asks for the subscription sign-in when no machine has it", () => {
    expect(
      sendBlock({ missing: [], machines: [machine({ signedIn: false, ready: false })] }),
    ).toEqual({
      text: "Sign in to your Claude subscription on maya-box in Settings → Machines.",
      short: "Sign in on maya-box first",
      settings: true,
    });
    expect(sendBlock({ missing: [], machines: [machine()] })).toBeNull();
  });

  it("hides the button when the switch is off, the task is finished or you can't post", () => {
    expect(sendShown(true, { status: "todo" }, true)).toBe(true);
    expect(sendShown(false, { status: "todo" }, true)).toBe(false);
    expect(sendShown(true, { status: "done" }, true)).toBe(false);
    expect(sendShown(true, { status: "canceled" }, true)).toBe(false);
    expect(sendShown(true, { status: "todo" }, false)).toBe(false);
  });
});

describe("the Send menu", () => {
  it("starts on the remembered machine, else the last one, else the first ready one", () => {
    const a = machine({ machineId: ID, ready: false, signedIn: false });
    const b = machine({ machineId: OTHER, name: "office" });
    expect(pickMachine([a, b], OTHER)?.name).toBe("office");
    expect(pickMachine([a, b], "gone", ID)?.machineId).toBe(ID);
    expect(pickMachine([a, b], null)?.machineId).toBe(OTHER);
    expect(pickMachine([], null)).toBeNull();
  });

  it("names who steers the run and what it can read", () => {
    expect(namesList(["Maya", "Toan", "Jonas", "Ana"])).toBe("Maya, Toan and 2 others");
    expect(steersLine(["user:maya", "user:toan"], nameOf)).toBe(
      "It follows the task's text, written by Maya and Toan. Send only tasks you trust.",
    );
    expect(
      readsLine("12", [
        {
          id: "45",
          kind: "thread",
          title: "Pricing page copy",
          relation: "related",
          readable: true,
        },
        { id: "9", kind: "task", relation: "blocks", readable: true },
        { id: "51", kind: "thread", relation: "related", readable: false },
      ]),
    ).toBe(
      'It can read #12, thread #45 "Pricing page copy" and #9 (blocks this task). It cannot read #51 (private or out of reach).',
    );
  });

  it("says whose subscription runs it, and the open blockers", () => {
    expect(
      footerLine(machine(), {
        blockedBy: [
          { id: "9", status: "in_progress" },
          { id: "8", status: "done" },
        ],
      } as never),
    ).toBe("Runs on your Claude subscription on maya-box. Blocked by #9 (In Progress).");
  });
});

describe("the company's API key stays out of a task's reach (design 2.9)", () => {
  it("never sends a host kind, an auth method or a key: the server picks the subscription", () => {
    const body = startBody({
      board: "main",
      task: "12",
      machineId: ID,
      model: "sonnet",
      note: "  ",
    });
    expect(body).toEqual({ board: "main", task: "12", machineId: ID, model: "sonnet" });
    expect(Object.keys(body)).not.toContain("authMethod");
    expect(Object.keys(body)).not.toContain("host");
    expect(JSON.stringify(body)).not.toMatch(/api_?key|sk-ant/i);
    // The server reads it as a subscription run on that machine.
    expect(parseTaskRunBody(body)).toMatchObject({ machineId: ID, model: "sonnet" });
  });

  it("is refused by the server when anything asks for the API key", () => {
    const body = startBody({ board: "main", task: "12", machineId: ID, model: "sonnet", note: "" });
    expect(parseTaskRunBody({ ...body, authMethod: "api_key" })).toEqual({
      error: "Task runs use your Claude subscription.",
    });
    expect(parseTaskRunBody({ ...body, host: "sandbox" })).toEqual({
      error: "Task runs run on one of your machines.",
    });
  });

  it("says to stop the API key chat first when one runs on the machine, and never picks it", () => {
    const busy = machine({ apiKeySession: true, ready: false });
    expect(machineProblem(busy)).toEqual({
      text: "Stop your API key chat on maya-box first. A task run never runs beside a chat that uses the company's API key.",
      settings: false,
    });
    expect(machineNote(busy)).toBe("Stop its API key chat first");
    expect(machineProblem(machine())).toBeNull();
    expect(machineNote(machine())).toBeNull();
    expect(pickMachine([busy, machine({ machineId: "m2", name: "other" })], null)?.name).toBe(
      "other",
    );
  });

  it("puts signing in and restarting before the API key chat", () => {
    expect(machineProblem(machine({ signedIn: false, apiKeySession: true }))?.settings).toBe(true);
    expect(machineProblem(machine({ upToDate: false }))?.text).toBe(
      "Restart maya-box to run tasks on it.",
    );
  });

  it("keeps the note within the server's limit", () => {
    const body = startBody({
      board: "main",
      task: "12",
      machineId: ID,
      model: "sonnet",
      note: "x".repeat(3000),
    });
    expect(body.note).toHaveLength(2000);
  });
});

describe("refusals and replies", () => {
  it("turns the server's refusals into the design's words", () => {
    const task = { id: "12" };
    expect(sendRefusalText("run_active", "", task)).toBe("A run is already working on this task.");
    // The server's message names the status; the tab's own copy of the task is stale.
    expect(sendRefusalText("task_finished", "#12 is Done.", task)).toBe(
      "#12 is Done. Move it to Todo first.",
    );
    expect(sendRefusalText("task_finished", "", task)).toBe(
      "#12 is finished. Move it to Todo first.",
    );
    expect(
      sendRefusalText("supervisor_outdated", "Restart maya-box to run tasks on it.", task),
    ).toBe("Restart maya-box to run tasks on it.");
  });

  it("says when the picked machine adds a wait", () => {
    expect(powerLine("Maya's box", "stopped")).toBe(
      "Maya's box is stopped: it starts when you send, and the run waits while it boots.",
    );
    expect(powerLine("Maya's box", "absent")).toContain("is stopped");
    expect(powerLine("Maya's box", "stopping")).toContain("starts again when you send");
    expect(powerLine("Maya's box", "running")).toBeNull();
    expect(powerLine("Maya's box", "starting")).toBeNull();
  });

  it("says when a reply that mentions the agent will not reach it", () => {
    const mention = `${agentMention(run())} go on`;
    expect(mention).toBe("@[user:maya+task-run] go on");
    expect(replyNote(run(), mention, "user:toan", nameOf)).toBeNull();
    const failed = run({ state: "ended", endedAt: 5, outcome: "failed" });
    expect(replyNote(failed, mention, "user:maya", nameOf)).toBe(
      "Claude isn't running. Use Send to agent to start again.",
    );
    const done = run({ state: "ended", endedAt: 5, outcome: "completed" });
    expect(replyNote(done, mention, "user:maya", nameOf)).toBeNull();
    expect(replyNote(done, mention, "user:toan", nameOf)).toBe(
      "Only Maya can continue on their machine. Use Send to agent to run it on your own machine.",
    );
    expect(replyNote(failed, "no mention", "user:maya", nameOf)).toBeNull();
  });
});
