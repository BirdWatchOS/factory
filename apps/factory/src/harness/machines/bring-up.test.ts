import type { SupervisorBeat } from "@birdwatch/factory-harness-provider/machine";
import { describe, expect, it } from "vitest";

import {
  type BringUpDeps,
  type BringUpFacts,
  OPERATION_WAIT_MS,
  bringUp,
  decideBringUp,
  machineLabels,
} from "./bring-up";
import type { PendingOp, StoredOp } from "./machine-redis";
import type {
  BootMetadata,
  MachineProvider,
  MachineRecord,
  MachineStatus,
  OpResult,
  OperationState,
} from "./provider";

const HASH = "0123456789abcdef";
const NOW = 1_800_000_000_000;
const REQUEST_ID = "6f1d2c3b-4a59-4e8f-9b7a-1c2d3e4f5a6b";

function status(overrides: Partial<MachineStatus> = {}): MachineStatus {
  return {
    power: "running",
    lastStartAt: NOW - 60_000,
    bootHash: HASH,
    hasBootstrap: false,
    fingerprint: "fp==",
    ...overrides,
  };
}

function facts(overrides: Partial<BringUpFacts> = {}): BringUpFacts {
  return {
    status: status(),
    beatFresh: true,
    fence: null,
    bootHash: HASH,
    enrolled: true,
    ...overrides,
  };
}

describe("decideBringUp", () => {
  it("creates an absent machine and waits 15 s", () => {
    expect(decideBringUp(facts({ status: status({ power: "absent" }) }))).toEqual({
      action: "create",
      result: "waiting",
      reason: "creating",
      waitMs: 15_000,
    });
  });

  it("rewrites the boot metadata of a stopped machine with an old boot hash and waits 3 s", () => {
    const stopped = status({ power: "stopped", bootHash: "fedcba9876543210" });
    expect(decideBringUp(facts({ status: stopped }))).toEqual({
      action: "set_boot",
      result: "waiting",
      reason: "updating_boot",
      waitMs: 3_000,
    });
  });

  it("starts a stopped machine and waits 10 s", () => {
    expect(decideBringUp(facts({ status: status({ power: "stopped" }) }))).toEqual({
      action: "start",
      result: "waiting",
      reason: "starting",
      waitMs: 10_000,
    });
    // A held fence does not keep a stopped machine down; bringUp deletes it first.
    expect(
      decideBringUp(facts({ status: status({ power: "stopped" }), fence: "backstop" })).action,
    ).toBe("start");
  });

  it("waits 10 s while the machine starts or stops", () => {
    for (const power of ["starting", "stopping"] as const) {
      expect(decideBringUp(facts({ status: status({ power }) }))).toEqual({
        action: "none",
        result: "waiting",
        reason: power,
        waitMs: 10_000,
      });
    }
  });

  it("waits 5 s for the supervisor of a running machine with no fresh heartbeat", () => {
    expect(decideBringUp(facts({ beatFresh: false }))).toEqual({
      action: "none",
      result: "waiting",
      reason: "waiting_for_supervisor",
      waitMs: 5_000,
    });
  });

  it("waits 10 s while someone holds the stop fence of a running machine", () => {
    expect(decideBringUp(facts({ fence: "web" }))).toEqual({
      action: "none",
      result: "waiting",
      reason: "stopping",
      waitMs: 10_000,
    });
  });

  it("removes the bootstrap of a running machine that is not enrolled yet, and is ready", () => {
    const running = status({ hasBootstrap: true });
    expect(decideBringUp(facts({ status: running, enrolled: false }))).toEqual({
      action: "remove_bootstrap",
      result: "ready",
      reason: "ready",
      waitMs: 0,
    });
  });

  it("is ready when the supervisor of a running, enrolled machine beats", () => {
    expect(decideBringUp(facts())).toEqual({
      action: "none",
      result: "ready",
      reason: "ready",
      waitMs: 0,
    });
  });

  it("fails on another state", () => {
    expect(
      decideBringUp(facts({ status: status({ power: "other", detail: "SUSPENDED" }) })),
    ).toEqual({
      action: "none",
      result: "failed",
      reason: "unavailable",
      waitMs: 0,
    });
  });

  it("also rewrites the boot metadata of a stopped machine that lost its bootstrap before enrolling", () => {
    const stopped = status({ power: "stopped", hasBootstrap: false });
    expect(decideBringUp(facts({ status: stopped, enrolled: false })).action).toBe("set_boot");
    expect(
      decideBringUp(facts({ status: { ...stopped, hasBootstrap: true }, enrolled: false })).action,
    ).toBe("start");
  });

  it("also removes a bootstrap still in the metadata of an enrolled machine", () => {
    expect(decideBringUp(facts({ status: status({ hasBootstrap: true }) })).action).toBe(
      "remove_bootstrap",
    );
  });
});

const MACHINE: MachineRecord = {
  machineId: "0b6a4e8e-7f00-4c1f-9a51-2f7d5c3e8a10",
  instance: "factory-m-0b6a4e8e-7f00-4c1f-9a51-2f7d5c3e8a10",
  zone: "us-central1-a",
  secretVersion: 1,
  enrolledAt: NOW - 86_400_000,
  deletedAt: null,
};

function beat(): SupervisorBeat {
  return {
    v: 1,
    machineId: MACHINE.machineId,
    at: NOW - 2_000,
    bootId: "1f0e2d3c-4b5a-4968-8776-655443322110",
    bootedAt: NOW - 600_000,
    protocol: 1,
    supervisorVersion: "2c3d2e8cdfc077cc",
    runners: [],
    idleSince: NOW - 60_000,
    signingIn: false,
    guard: true,
  };
}

/** A pending operation as machineFacts reads it. */
function stored(op: Partial<PendingOp> = {}): StoredOp {
  const full: PendingOp = { action: "start", operation: "operation-1", at: NOW - 5_000, ...op };
  return { op: full, raw: JSON.stringify(full) };
}

/** A recording fake machine provider and the other things bringUp reaches. */
function world(options: {
  status?: MachineStatus | Error;
  answer?: OpResult;
  beat?: SupervisorBeat | null;
  fence?: string | null;
  pendingOp?: StoredOp | null;
  operation?: OperationState | Error;
  /** The record reload finds; MACHINE when not given. */
  reloaded?: MachineRecord | null;
}) {
  const changes: { call: string; args: unknown[] }[] = [];
  const log: string[] = [];
  /** What bringUp stored as the pending operation: a PendingOp, or null when it forgot it. */
  const ops: (PendingOp | null)[] = [];
  const reads: string[] = [];
  const answer = options.answer ?? { ok: true };
  const provider: MachineProvider = {
    id: "google-cloud",
    canStartStop: true,
    status: async () => {
      if (options.status instanceof Error) throw options.status;
      return options.status ?? status();
    },
    create: async (...args) => (changes.push({ call: "create", args }), answer),
    start: async (...args) => (changes.push({ call: "start", args }), answer),
    stop: async (...args) => (changes.push({ call: "stop", args }), answer),
    setBoot: async (...args) => (changes.push({ call: "setBoot", args }), answer),
    delete: async (...args) => (changes.push({ call: "delete", args }), answer),
    operation: async (_ref, name) => {
      reads.push(name);
      if (options.operation instanceof Error) throw options.operation;
      return options.operation ?? { state: "done" };
    },
  };
  const deps: BringUpDeps = {
    provider: () => provider,
    facts: async () => ({
      beat: options.beat === undefined ? beat() : options.beat,
      fence: options.fence ?? null,
      pendingOp: options.pendingOp ?? null,
    }),
    savePendingOp: async (_machine, op) => void ops.push(op),
    replacePendingOp: async (_machine, expected, op) => {
      expect(expected).toBe(options.pendingOp);
      ops.push(op);
      return true;
    },
    reload: async () => (options.reloaded === undefined ? MACHINE : options.reloaded),
    clearFence: async () => void log.push("clearFence"),
    markEnrolled: async (machineId) => void log.push(`markEnrolled ${machineId}`),
    boot: (_machine, withBootstrap): BootMetadata => ({
      startupScript: "#!/bin/bash",
      bootHash: HASH,
      bootstrap: withBootstrap ? "{}" : null,
    }),
    bootHash: () => HASH,
    now: () => NOW,
  };
  return { deps, changes, log, ops, reads };
}

describe("bringUp", () => {
  it("fails for a deleted machine without asking the machine provider", async () => {
    const { deps, changes } = world({ status: new Error("must not be read") });
    expect(await bringUp({ ...MACHINE, deletedAt: NOW }, REQUEST_ID, deps)).toEqual({
      result: "failed",
      reason: "deleted",
      waitMs: 0,
      lastError: null,
    });
    expect(changes).toHaveLength(0);
  });

  it("creates an absent machine with its bootstrap, its labels and the requestId", async () => {
    const { deps, changes } = world({ status: status({ power: "absent" }), beat: null });
    expect(await bringUp(MACHINE, REQUEST_ID, deps)).toMatchObject({
      result: "waiting",
      waitMs: 15_000,
    });
    expect(changes).toHaveLength(1);
    expect(changes[0]?.call).toBe("create");
    const [ref, boot, labels, requestId] = changes[0]?.args ?? [];
    expect(ref).toEqual({ instance: MACHINE.instance, zone: MACHINE.zone });
    expect((boot as BootMetadata).bootstrap).toBe("{}");
    expect(labels).toEqual(machineLabels(MACHINE));
    expect(requestId).toBe(REQUEST_ID);
  });

  it("rewrites the boot metadata with the bootstrap only before enrolling", async () => {
    const stopped = status({ power: "stopped", bootHash: "old", hasBootstrap: true });
    for (const enrolledAt of [NOW - 1_000, null]) {
      const { deps, changes } = world({ status: stopped, beat: null });
      await bringUp({ ...MACHINE, enrolledAt }, REQUEST_ID, deps);
      expect(changes.map((change) => change.call)).toEqual(["setBoot"]);
      const [, boot, fingerprint] = changes[0]?.args ?? [];
      expect((boot as BootMetadata).bootstrap).toBe(enrolledAt === null ? "{}" : null);
      expect(fingerprint).toBe("fp==");
    }
  });

  it("deletes the fence, then starts a stopped machine", async () => {
    const { deps, changes, log } = world({
      status: status({ power: "stopped" }),
      beat: null,
      fence: "backstop",
    });
    expect(await bringUp(MACHINE, REQUEST_ID, deps)).toMatchObject({
      result: "waiting",
      reason: "starting",
    });
    expect(log).toEqual(["clearFence"]);
    expect(changes.map((change) => change.call)).toEqual(["start"]);
  });

  it("keeps waiting with the error when the machine provider refuses", async () => {
    const answer: OpResult = {
      ok: false,
      code: "ZONE_RESOURCE_POOL_EXHAUSTED",
      message: "No capacity.",
    };
    const { deps } = world({ status: status({ power: "stopped" }), beat: null, answer });
    expect(await bringUp(MACHINE, REQUEST_ID, deps)).toEqual({
      result: "waiting",
      reason: "starting",
      waitMs: 10_000,
      lastError: "ZONE_RESOURCE_POOL_EXHAUSTED: No capacity.",
    });
  });

  it("keeps waiting when the status cannot be read", async () => {
    const { deps, changes } = world({ status: new Error("socket hang up") });
    expect(await bringUp(MACHINE, REQUEST_ID, deps)).toEqual({
      result: "waiting",
      reason: "provider_error",
      waitMs: 10_000,
      lastError: "socket hang up",
    });
    expect(changes).toHaveLength(0);
  });

  it("removes the bootstrap, then marks the machine enrolled", async () => {
    const { deps, changes, log } = world({ status: status({ hasBootstrap: true }) });
    const result = await bringUp({ ...MACHINE, enrolledAt: null }, REQUEST_ID, deps);
    expect(result).toEqual({ result: "ready", reason: "ready", waitMs: 0, lastError: null });
    expect(changes.map((change) => change.call)).toEqual(["setBoot"]);
    const boot = changes[0]?.args[1] as BootMetadata | undefined;
    expect(boot?.bootstrap).toBeNull();
    expect(log).toEqual([`markEnrolled ${MACHINE.machineId}`]);
  });

  it("does not mark the machine enrolled when the removal failed", async () => {
    const answer: OpResult = {
      ok: false,
      code: "fingerprint",
      message: "Supplied fingerprint does not match",
    };
    const { deps, log } = world({ status: status({ hasBootstrap: true }), answer });
    const result = await bringUp({ ...MACHINE, enrolledAt: null }, REQUEST_ID, deps);
    expect(result).toMatchObject({
      result: "ready",
      lastError: "fingerprint: Supplied fingerprint does not match",
    });
    expect(log).toEqual([]);
  });

  it("treats an old heartbeat as no heartbeat", async () => {
    const { deps, changes } = world({ beat: { ...beat(), at: NOW - 10 * 60_000 } });
    expect(await bringUp(MACHINE, REQUEST_ID, deps)).toMatchObject({
      result: "waiting",
      reason: "waiting_for_supervisor",
    });
    expect(changes).toHaveLength(0);
  });

  it("does not create or start a machine whose record was deleted meanwhile", async () => {
    const deleted = { ...MACHINE, deletedAt: NOW };
    for (const power of ["absent", "stopped"] as const) {
      const { deps, changes, log } = world({
        status: status({ power }),
        beat: null,
        reloaded: deleted,
      });
      expect(await bringUp(MACHINE, REQUEST_ID, deps)).toEqual({
        result: "failed",
        reason: "deleted",
        waitMs: 0,
        lastError: null,
      });
      expect(changes).toHaveLength(0);
      expect(log).toEqual([]);
    }
    const gone = world({ status: status({ power: "absent" }), beat: null, reloaded: null });
    expect(await bringUp(MACHINE, REQUEST_ID, gone.deps)).toMatchObject({ reason: "deleted" });
    expect(gone.changes).toHaveLength(0);
  });

  it("does not report a fingerprint mismatch on a boot rewrite: the next step reads it again", async () => {
    const answer: OpResult = { ok: false, code: "fingerprint", message: "Stale fingerprint" };
    const stopped = status({ power: "stopped", bootHash: "old" });
    const { deps } = world({ status: stopped, beat: null, answer });
    expect(await bringUp(MACHINE, REQUEST_ID, deps)).toEqual({
      result: "waiting",
      reason: "updating_boot",
      waitMs: 3_000,
      lastError: null,
    });
  });
});

describe("bringUp and the machine provider's operations", () => {
  it("remembers the operation of an accepted start and says it is pending", async () => {
    const answer: OpResult = { ok: true, operation: "operation-42" };
    const { deps, ops } = world({ status: status({ power: "stopped" }), beat: null, answer });
    expect(await bringUp(MACHINE, REQUEST_ID, deps)).toEqual({
      result: "waiting",
      reason: "starting",
      waitMs: 10_000,
      lastError: null,
      pending: true,
    });
    expect(ops).toEqual([{ action: "start", operation: "operation-42", at: NOW }]);
  });

  it("makes no new call while the operation still runs", async () => {
    const { deps, changes, ops, reads } = world({
      status: status({ power: "stopped" }),
      beat: null,
      pendingOp: stored(),
      operation: { state: "running" },
    });
    expect(await bringUp(MACHINE, REQUEST_ID, deps)).toEqual({
      result: "waiting",
      reason: "starting",
      waitMs: 10_000,
      lastError: null,
      pending: true,
    });
    expect(reads).toEqual(["operation-1"]);
    expect(changes).toHaveLength(0);
    expect(ops).toEqual([]);
  });

  it("calls again once a running operation is older than OPERATION_WAIT_MS", async () => {
    const { deps, changes } = world({
      status: status({ power: "stopped" }),
      beat: null,
      pendingOp: stored({ at: NOW - OPERATION_WAIT_MS - 1 }),
      operation: { state: "running" },
    });
    await bringUp(MACHINE, REQUEST_ID, deps);
    expect(changes.map((change) => change.call)).toEqual(["start"]);
  });

  it("reports an operation that failed after it was accepted, keeps its error and calls again only at the next step", async () => {
    // Google Cloud reports a full zone in the operation's error.errors[] after answering 200.
    const operation: OperationState = {
      state: "failed",
      code: "ZONE_RESOURCE_POOL_EXHAUSTED",
      message: "The zone does not have enough resources.",
    };
    const first = world({
      status: status({ power: "stopped" }),
      beat: null,
      pendingOp: stored(),
      operation,
    });
    const error = "ZONE_RESOURCE_POOL_EXHAUSTED: The zone does not have enough resources.";
    expect(await bringUp(MACHINE, REQUEST_ID, first.deps)).toEqual({
      result: "waiting",
      reason: "starting",
      waitMs: 10_000,
      lastError: error,
    });
    expect(first.changes).toHaveLength(0);
    expect(first.ops).toEqual([{ ...stored().op, error }]);

    // The next step knows the error and starts the machine again, without reading Google Cloud.
    const next = world({
      status: status({ power: "stopped" }),
      beat: null,
      pendingOp: stored({ error }),
      answer: { ok: true, operation: "operation-2" },
    });
    expect(await bringUp(MACHINE, REQUEST_ID, next.deps)).toMatchObject({
      lastError: null,
      pending: true,
    });
    expect(next.reads).toEqual([]);
    expect(next.changes.map((change) => change.call)).toEqual(["start"]);
    expect(next.ops).toEqual([{ action: "start", operation: "operation-2", at: NOW }]);
  });

  it("forgets an operation that is done, then makes the call the state needs", async () => {
    const { deps, changes, ops } = world({
      status: status({ power: "stopped" }),
      beat: null,
      pendingOp: stored({ action: "set_boot" }),
      operation: { state: "done" },
    });
    await bringUp(MACHINE, REQUEST_ID, deps);
    expect(ops).toEqual([null]);
    expect(changes.map((change) => change.call)).toEqual(["start"]);
  });

  it("does not wait for an operation it cannot read", async () => {
    const { deps, changes, ops } = world({
      status: status({ power: "absent" }),
      beat: null,
      pendingOp: stored({ action: "create" }),
      operation: new Error("Required 'compute.zoneOperations.get'"),
    });
    expect(await bringUp(MACHINE, REQUEST_ID, deps)).toMatchObject({ lastError: null });
    expect(changes.map((change) => change.call)).toEqual(["create"]);
    expect(ops).toEqual([]);
  });
});
