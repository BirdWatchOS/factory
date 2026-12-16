import { type LaunchReport, ORDER_MAX_AGE_MS } from "@birdwatch/factory-harness-provider/machine";
import { describe, expect, it } from "vitest";

import type { BringUpResult } from "../harness/machines/bring-up";
import {
  INSTALL_WAIT_MS,
  MACHINE_DELETED_MESSAGE,
  MACHINE_START_LIMIT_MS,
  type MachineStartFacts,
  REPORT_WAIT_MS,
  decideMachineStart,
  stopSettled,
} from "./machine-check";

const TURN = "0b6a3f1e-2c4d-4e5f-8a9b-1c2d3e4f5a6b";
const ORDER_KEY = `${TURN}:1:run`;

const READY: BringUpResult = { result: "ready", reason: "ready", waitMs: 0, lastError: null };
const STARTING: BringUpResult = {
  result: "waiting",
  reason: "starting",
  waitMs: 10_000,
  lastError: null,
};

function report(
  state: LaunchReport["state"],
  error?: { code: "startup" | "auth"; message: string },
): LaunchReport {
  return { v: 1, orderKey: ORDER_KEY, state, at: 1_700_000_000_000, ...(error ? { error } : {}) };
}

function facts(overrides: Partial<MachineStartFacts> = {}): MachineStartFacts {
  return {
    done: false,
    deleted: false,
    bringUp: READY,
    report: null,
    waitedMs: 30_000,
    lastReason: null,
    orderPlaced: true,
    ...overrides,
  };
}

const OVER_LIMIT = MACHINE_START_LIMIT_MS + 1;

describe("decideMachineStart", () => {
  it("ends when the chat turn is done, before anything else", () => {
    expect(
      decideMachineStart(facts({ done: true, deleted: true, report: report("failed") })),
    ).toEqual({ kind: "ended" });
  });

  it("fails when the machine was deleted", () => {
    expect(decideMachineStart(facts({ deleted: true, report: report("started") }))).toEqual({
      kind: "failed",
      code: "startup",
      message: MACHINE_DELETED_MESSAGE,
    });
  });

  it("is launched when the supervisor started the runner, even past the limit", () => {
    expect(decideMachineStart(facts({ report: report("started"), waitedMs: OVER_LIMIT }))).toEqual({
      kind: "launched",
    });
  });

  it("ends when the supervisor skipped the run order", () => {
    expect(decideMachineStart(facts({ report: report("skipped") }))).toEqual({ kind: "ended" });
  });

  it("fails with the supervisor's code and message", () => {
    const failedReport = report("failed", { code: "auth", message: "Sign in on the machine." });
    expect(decideMachineStart(facts({ report: failedReport }))).toEqual({
      kind: "failed",
      code: "auth",
      message: "Sign in on the machine.",
    });
  });

  it("fails as startup when a failed report has no error", () => {
    expect(decideMachineStart(facts({ report: report("failed") }))).toEqual({
      kind: "failed",
      code: "startup",
      message: "The machine's supervisor could not start the runner.",
    });
  });

  it("fails when the bring-up failed, with its reason", () => {
    const bringUp: BringUpResult = {
      result: "failed",
      reason: "unavailable",
      waitMs: 0,
      lastError: "The machine is SUSPENDED.",
    };
    expect(decideMachineStart(facts({ bringUp, orderPlaced: false }))).toEqual({
      kind: "failed",
      code: "startup",
      message: "The machine is SUSPENDED.",
    });
  });

  it("fails when the bring-up found the machine deleted", () => {
    const bringUp: BringUpResult = {
      result: "failed",
      reason: "deleted",
      waitMs: 0,
      lastError: null,
    };
    expect(decideMachineStart(facts({ bringUp, orderPlaced: false }))).toEqual({
      kind: "failed",
      code: "startup",
      message: MACHINE_DELETED_MESSAGE,
    });
  });

  it("waits up to the limit, and fails after it", () => {
    expect(decideMachineStart(facts({ waitedMs: MACHINE_START_LIMIT_MS })).kind).toBe("wait");
    expect(decideMachineStart(facts({ waitedMs: OVER_LIMIT })).kind).toBe("failed");
  });

  it("names Google Cloud's last error when the machine never ran", () => {
    expect(
      decideMachineStart(
        facts({
          bringUp: { ...STARTING, reason: "provider_error", lastError: "UNAVAILABLE: Try later." },
          lastReason: "QUOTA_EXCEEDED: Quota 'CPUS' exceeded.",
          orderPlaced: false,
          waitedMs: OVER_LIMIT,
        }),
      ),
    ).toEqual({
      kind: "failed",
      code: "startup",
      message: "Google Cloud did not start the machine: QUOTA_EXCEEDED: Quota 'CPUS' exceeded.",
    });
  });

  it("says what the machine was still doing when Google Cloud gave no error", () => {
    expect(
      decideMachineStart(facts({ bringUp: STARTING, orderPlaced: false, waitedMs: OVER_LIMIT })),
    ).toMatchObject({ message: "Google Cloud did not start the machine: it was still starting." });
  });

  it("says the supervisor did not answer when the machine is on without a heartbeat", () => {
    const bringUp: BringUpResult = {
      result: "waiting",
      reason: "waiting_for_supervisor",
      waitMs: 5_000,
      lastError: null,
    };
    expect(
      decideMachineStart(facts({ bringUp, orderPlaced: false, waitedMs: OVER_LIMIT })),
    ).toEqual({
      kind: "failed",
      code: "startup",
      message: "The machine is on but its supervisor did not answer.",
    });
  });

  it("says the supervisor did not start the runner when the run order was placed", () => {
    expect(
      decideMachineStart(facts({ report: report("installing"), waitedMs: OVER_LIMIT })),
    ).toEqual({
      kind: "failed",
      code: "startup",
      message: "The machine's supervisor did not start the runner.",
    });
  });

  it("waits with the install note while the supervisor installs the runner", () => {
    expect(decideMachineStart(facts({ report: report("installing") }))).toEqual({
      kind: "wait",
      ms: INSTALL_WAIT_MS,
      note: "runner_installing",
    });
  });

  it("waits the bring-up's time with the starting note while the machine starts", () => {
    expect(decideMachineStart(facts({ bringUp: STARTING, orderPlaced: false }))).toEqual({
      kind: "wait",
      ms: 10_000,
      note: "machine_starting",
    });
  });

  it("otherwise waits for the supervisor's report without a note", () => {
    expect(decideMachineStart(facts())).toEqual({ kind: "wait", ms: REPORT_WAIT_MS });
    expect(decideMachineStart(facts({ report: report("stopped") }))).toEqual({
      kind: "wait",
      ms: REPORT_WAIT_MS,
    });
  });
});

describe("MACHINE_START_LIMIT_MS", () => {
  it("is shorter than how long the supervisor acts on a run order (ORDER_MAX_AGE_MS)", () => {
    // A run order the workflow run still waits on must not be too old for the supervisor.
    expect(MACHINE_START_LIMIT_MS).toBeLessThan(ORDER_MAX_AGE_MS);
  });
});

describe("stopSettled", () => {
  const STOP_KEY = `${TURN}:stop`;
  const stopped: LaunchReport = {
    v: 1,
    orderKey: STOP_KEY,
    state: "stopped",
    at: 1_700_000_000_000,
  };

  it("is settled once the supervisor reports the stop order stopped", () => {
    expect(stopSettled({ report: stopped, orderKey: STOP_KEY, beatFresh: true }, STOP_KEY)).toBe(
      true,
    );
  });

  it("waits while the supervisor beats and has not reported on the stop order", () => {
    const started = report("started");
    expect(stopSettled({ report: started, orderKey: STOP_KEY, beatFresh: true }, STOP_KEY)).toBe(
      false,
    );
    expect(stopSettled({ report: null, orderKey: STOP_KEY, beatFresh: true }, STOP_KEY)).toBe(
      false,
    );
  });

  it("is settled when a newer order replaced the stop order, or the chat turn was forgotten", () => {
    const next = "1f0e2d3c-4b5a-4968-8776-655443322110:1:run";
    expect(stopSettled({ report: null, orderKey: next, beatFresh: true }, STOP_KEY)).toBe(true);
    expect(stopSettled({ report: null, orderKey: null, beatFresh: true }, STOP_KEY)).toBe(true);
  });

  it("is settled when no supervisor beats to act on it", () => {
    expect(stopSettled({ report: null, orderKey: STOP_KEY, beatFresh: false }, STOP_KEY)).toBe(
      true,
    );
  });
});
