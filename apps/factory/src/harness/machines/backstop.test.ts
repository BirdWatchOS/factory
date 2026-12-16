import type { SupervisorBeat } from "@birdwatch/factory-harness-provider/machine";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BOOT_GRACE_MS,
  type BackstopFacts,
  IDLE_OVERDUE_MS,
  type LeftoverProvider,
  SILENCE_MS,
  decideBackstop,
  deleteLeftoverMachines,
} from "./backstop";
import {
  type MachinePower,
  MachineProviderError,
  type MachineRecord,
  type OpResult,
} from "./provider";

const NOW = 1_800_000_000_000;

function beat(overrides: Partial<SupervisorBeat> = {}): SupervisorBeat {
  return {
    v: 1,
    machineId: "0b6a4e8e-7f00-4c1f-9a51-2f7d5c3e8a10",
    at: NOW - 2_000,
    bootId: "1f0e2d3c-4b5a-4968-8776-655443322110",
    bootedAt: NOW - 3_600_000,
    protocol: 1,
    supervisorVersion: "2c3d2e8cdfc077cc",
    runners: [],
    idleSince: NOW - 60_000,
    signingIn: false,
    guard: true,
    ...overrides,
  };
}

function facts(overrides: Partial<BackstopFacts> = {}): BackstopFacts {
  return {
    power: "running",
    lastStartAt: NOW - 60 * 60_000,
    beat: null,
    quietSince: NOW - 60 * 60_000,
    now: NOW,
    ...overrides,
  };
}

describe("decideBackstop", () => {
  it("leaves a machine that is not running alone and forgets its quiet note", () => {
    for (const power of ["absent", "starting", "stopping", "stopped", "other"] as const) {
      expect(decideBackstop(facts({ power }))).toEqual({ action: "none", clearQuiet: true });
    }
  });

  it("gives a quiet machine its boot grace from the time it started", () => {
    const quiet = { quietSince: NOW - SILENCE_MS - 1 };
    expect(decideBackstop(facts({ ...quiet, lastStartAt: NOW - BOOT_GRACE_MS }))).toEqual({
      action: "none",
      clearQuiet: false,
    });
    expect(decideBackstop(facts({ ...quiet, lastStartAt: NOW - BOOT_GRACE_MS - 1 }))).toEqual({
      action: "stop_forced",
      clearQuiet: false,
    });
  });

  it("stops a booted machine only after it has been quiet for the silence limit", () => {
    expect(decideBackstop(facts({ quietSince: NOW - SILENCE_MS }))).toEqual({
      action: "none",
      clearQuiet: false,
    });
    expect(decideBackstop(facts({ quietSince: NOW - SILENCE_MS - 1 }))).toEqual({
      action: "stop_forced",
      clearQuiet: false,
    });
    // The first minute it is seen quiet.
    expect(decideBackstop(facts({ quietSince: null })).action).toBe("none");
  });

  it("counts the boot grace from the first quiet sighting when the start time is unknown", () => {
    const unknown = { lastStartAt: null };
    expect(decideBackstop(facts({ ...unknown, quietSince: NOW - BOOT_GRACE_MS })).action).toBe(
      "none",
    );
    expect(decideBackstop(facts({ ...unknown, quietSince: NOW - BOOT_GRACE_MS - 1 })).action).toBe(
      "stop_forced",
    );
  });

  it("leaves a beating machine alone and forgets its quiet note", () => {
    expect(decideBackstop(facts({ beat: beat() }))).toEqual({ action: "none", clearQuiet: true });
    const busy = beat({
      runners: [
        {
          sessionId: "5e4d3c2b-1a09-4f8e-8d7c-6b5a49382716",
          turnId: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d",
          attempt: 1,
          since: NOW - 7_200_000,
        },
      ],
      idleSince: null,
    });
    expect(decideBackstop(facts({ beat: busy })).action).toBe("none");
  });

  it("stops a machine whose supervisor's idle stop is overdue, without forcing the fence", () => {
    expect(decideBackstop(facts({ beat: beat({ idleSince: NOW - IDLE_OVERDUE_MS }) }))).toEqual({
      action: "none",
      clearQuiet: true,
    });
    expect(decideBackstop(facts({ beat: beat({ idleSince: NOW - IDLE_OVERDUE_MS - 1 }) }))).toEqual(
      {
        action: "stop",
        clearQuiet: true,
      },
    );
  });

  it("does not stop an idle machine during a sign-in", () => {
    const signingIn = beat({ idleSince: NOW - IDLE_OVERDUE_MS - 60_000, signingIn: true });
    expect(decideBackstop(facts({ beat: signingIn })).action).toBe("none");
  });
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function deletedMachine(instance: string): MachineRecord {
  return {
    machineId: `id-${instance}`,
    instance,
    zone: "us-central1-a",
    secretVersion: 1,
    enrolledAt: NOW - 86_400_000,
    deletedAt: NOW - 60_000,
  };
}

/** A fake machine provider: each instance's power (absent when not named) and delete answer. */
function fakeProvider(
  answers: Record<string, { power?: MachinePower | Error; deleted?: OpResult | Error }>,
) {
  const deletes: { instance: string; zone: string; requestId: string }[] = [];
  const provider: LeftoverProvider = {
    status: async (ref) => {
      const power = answers[ref.instance]?.power ?? "absent";
      if (power instanceof Error) throw power;
      return { power, lastStartAt: null, bootHash: null, hasBootstrap: false, fingerprint: null };
    },
    delete: async (ref, requestId) => {
      deletes.push({ ...ref, requestId });
      const answer = answers[ref.instance]?.deleted ?? { ok: true, operation: "operation-1" };
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  return { provider, deletes };
}

describe("deleteLeftoverMachines", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function quietLogs() {
    return {
      info: vi.spyOn(console, "info").mockImplementation(() => {}),
      error: vi.spyOn(console, "error").mockImplementation(() => {}),
    };
  }

  it("leaves a deleted machine alone when the machine provider no longer has it", async () => {
    const logs = quietLogs();
    const { provider, deletes } = fakeProvider({ gone: { power: "absent" } });
    await deleteLeftoverMachines([deletedMachine("gone"), deletedMachine("never-named")], provider);
    expect(deletes).toEqual([]);
    expect(logs.info).not.toHaveBeenCalled();
    expect(logs.error).not.toHaveBeenCalled();
  });

  it("deletes again each machine the machine provider still has, with a new requestId", async () => {
    const logs = quietLogs();
    const powers = ["running", "stopped", "stopping", "starting", "other"] as const;
    const { provider, deletes } = fakeProvider(
      Object.fromEntries(powers.map((power) => [power, { power }])),
    );
    await deleteLeftoverMachines(
      powers.map((power) => deletedMachine(power)),
      provider,
    );
    expect(deletes.map(({ instance, zone }) => [instance, zone])).toEqual(
      powers.map((power) => [power, "us-central1-a"]),
    );
    for (const { requestId } of deletes) expect(requestId).toMatch(UUID);
    expect(new Set(deletes.map((d) => d.requestId)).size).toBe(powers.length);
    expect(logs.info).toHaveBeenCalledTimes(powers.length);
    expect(logs.info).toHaveBeenCalledWith(
      "The backstop job deleted machine id-running again: the machine provider still had it (running).",
    );
    expect(logs.error).not.toHaveBeenCalled();
  });

  it("logs each machine's failure and goes on to the next, without throwing", async () => {
    const logs = quietLogs();
    const { provider, deletes } = fakeProvider({
      unreadable: {
        power: new MachineProviderError("request_failed", "Google Cloud did not answer."),
      },
      refused: {
        power: "running",
        deleted: { ok: false, code: "PERMISSION_DENIED", message: "Not allowed." },
      },
      throws: { power: "stopped", deleted: new Error("socket hang up") },
      fine: { power: "running" },
    });
    await expect(
      deleteLeftoverMachines(
        ["unreadable", "refused", "throws", "fine"].map(deletedMachine),
        provider,
      ),
    ).resolves.toBeUndefined();
    expect(deletes.map((d) => d.instance)).toEqual(["refused", "throws", "fine"]);
    expect(logs.error.mock.calls).toEqual([
      [
        "The backstop job could not check deleted machine id-unreadable: Google Cloud did not answer.",
      ],
      [
        "The backstop job could not delete machine id-refused again: PERMISSION_DENIED: Not allowed.",
      ],
      ["The backstop job could not check deleted machine id-throws: socket hang up"],
    ]);
    expect(logs.info).toHaveBeenCalledTimes(1);
  });
});
