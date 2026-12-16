import { describe, expect, it } from "vitest";

import type { MachinesResponse, MachineView } from "~/harness/machine-api-types";

import {
  canStart,
  canStop,
  defaultOwner,
  isSignInUrl,
  LOGIN_WARNING_MS,
  loginSummary,
  machinePlaceText,
  machineState,
  machineStateText,
  MACHINES_FAST_MS,
  MACHINES_SLOW_MS,
  machinesRefetchMs,
  ownerChoices,
  signInEnded,
  signInStep,
  startError,
  terminalSignInCommand,
} from "./machine-state";

const ID = "0f4c2a1e-1b2c-4d3e-8f90-123456789abc";
const NOW = Date.UTC(2026, 11, 15, 12, 0);

function view(overrides: Partial<MachineView> = {}): MachineView {
  return {
    machineId: ID,
    name: "Work",
    owner: "user:ana",
    ownerName: "Ana",
    instance: `factory-${ID}`,
    zone: "us-central1-a",
    deletedAt: null,
    power: "running",
    lastStartAt: NOW - 60_000,
    supervisor: {
      version: "v1",
      upToDate: true,
      runners: 0,
      idleStopAt: NOW + 15 * 60_000,
      signingIn: false,
    },
    stopping: false,
    updateWaiting: false,
    login: null,
    ...overrides,
  };
}

const supervisor = (fields: Partial<NonNullable<MachineView["supervisor"]>>) => ({
  version: "v1",
  upToDate: true,
  runners: 0,
  idleStopAt: null,
  signingIn: false,
  ...fields,
});

const clock = (at: number) => new Date(at).toISOString().slice(11, 16);

describe("machineState", () => {
  it("reads the machine provider's power state", () => {
    expect(machineState(view({ power: "absent", supervisor: null }))).toEqual({
      kind: "not_created",
    });
    expect(machineState(view({ power: "starting" }))).toEqual({ kind: "starting" });
    expect(machineState(view({ power: "stopping" }))).toEqual({ kind: "stopping" });
    expect(machineState(view({ power: "stopped", supervisor: null }))).toEqual({
      kind: "stopped",
    });
  });

  it("says why the machine provider did not create it", () => {
    const detail = "QUOTA_EXCEEDED: Quota 'CPUS' exceeded.";
    expect(machineState(view({ power: "absent", supervisor: null, detail }))).toEqual({
      kind: "problem",
      message: detail,
    });
  });

  it("says why for a state that could not be read", () => {
    expect(machineState(view({ power: "other", detail: "SUSPENDED" }))).toEqual({
      kind: "problem",
      message: "SUSPENDED",
    });
    expect(machineState(view({ power: "other" }))).toEqual({
      kind: "problem",
      message: "The machine's state could not be read.",
    });
  });

  it("is still starting until the supervisor's heartbeat comes", () => {
    expect(machineState(view({ supervisor: null }))).toEqual({ kind: "starting" });
  });

  it("is stopping while someone holds the stop fence", () => {
    expect(machineState(view({ stopping: true }))).toEqual({ kind: "stopping" });
    expect(machineState(view({ power: "stopped", stopping: true }))).toEqual({ kind: "stopped" });
  });

  it("counts the chat turns that run, and shows the idle stop otherwise", () => {
    expect(machineState(view({ supervisor: supervisor({ runners: 2 }) }))).toEqual({
      kind: "running",
      chatTurns: 2,
    });
    expect(machineState(view({ supervisor: supervisor({ idleStopAt: NOW }) }))).toEqual({
      kind: "idle",
      stopsAt: NOW,
    });
  });

  it("shows the supervisor's last error unless chat turns run", () => {
    const lastError = "The metadata guard is not in place.";
    expect(machineState(view({ supervisor: supervisor({ lastError }) }))).toEqual({
      kind: "problem",
      message: lastError,
    });
    expect(machineState(view({ supervisor: supervisor({ lastError, runners: 1 }) })).kind).toBe(
      "running",
    );
  });
});

describe("machineStateText", () => {
  it("writes each state", () => {
    expect(machineStateText({ kind: "not_created" }, clock)).toBe("Not created");
    expect(machineStateText({ kind: "starting" }, clock)).toBe("Starting");
    expect(machineStateText({ kind: "running", chatTurns: 1 }, clock)).toBe(
      "Running · 1 chat turn",
    );
    expect(machineStateText({ kind: "running", chatTurns: 3 }, clock)).toBe(
      "Running · 3 chat turns",
    );
    expect(machineStateText({ kind: "idle", stopsAt: NOW }, clock)).toBe("Idle · stops at 12:00");
    expect(machineStateText({ kind: "idle", stopsAt: null }, clock)).toBe("Idle");
    expect(machineStateText({ kind: "stopping" }, clock)).toBe("Stopping");
    expect(machineStateText({ kind: "stopped" }, clock)).toBe("Stopped");
    expect(machineStateText({ kind: "problem", message: "Boom." }, clock)).toBe("Problem: Boom.");
  });
});

describe("machinesRefetchMs", () => {
  const response = (machines: MachineView[]): MachinesResponse => ({
    setUp: true,
    canAdd: false,
    machines,
  });

  it("polls fast while a machine changes state or signs in", () => {
    expect(machinesRefetchMs(response([view({ power: "starting" })]))).toBe(MACHINES_FAST_MS);
    expect(machinesRefetchMs(response([view({ stopping: true })]))).toBe(MACHINES_FAST_MS);
    expect(
      machinesRefetchMs(response([view({ supervisor: supervisor({ signingIn: true }) })])),
    ).toBe(MACHINES_FAST_MS);
  });

  it("polls slowly otherwise", () => {
    expect(machinesRefetchMs(undefined)).toBe(MACHINES_SLOW_MS);
    expect(machinesRefetchMs(response([]))).toBe(MACHINES_SLOW_MS);
    expect(machinesRefetchMs(response([view(), view({ power: "stopped" })]))).toBe(
      MACHINES_SLOW_MS,
    );
  });

  it("polls slowly for a machine the machine provider did not create, which waits for Start", () => {
    expect(machinesRefetchMs(response([view({ power: "absent", supervisor: null })]))).toBe(
      MACHINES_SLOW_MS,
    );
    expect(
      machinesRefetchMs(
        response([view({ power: "absent", supervisor: null, detail: "Refused." })]),
      ),
    ).toBe(MACHINES_SLOW_MS);
  });
});

describe("Start and Stop", () => {
  it("starts a stopped machine, or one not made yet", () => {
    expect(canStart(view({ power: "stopped" }))).toBe(true);
    expect(canStart(view({ power: "absent" }))).toBe(true);
    expect(canStart(view())).toBe(false);
  });

  it("reports a refused start, also when the bring-up still waits", () => {
    expect(startError({ result: "waiting", lastError: null })).toBeNull();
    expect(
      startError({ result: "waiting", lastError: "ZONE_RESOURCE_POOL_EXHAUSTED: No room." }),
    ).toBe("ZONE_RESOURCE_POOL_EXHAUSTED: No room.");
    expect(startError({ result: "failed", lastError: "The machine is SUSPENDED." })).toBe(
      "The machine is SUSPENDED.",
    );
    expect(startError({ result: "failed", lastError: null })).toBe(
      "The machine provider did not start it. Try again.",
    );
    expect(startError({ result: "ready", lastError: "fingerprint: Stale." })).toBeNull();
  });

  it("stops a machine that starts or runs, unless it is already stopping", () => {
    expect(canStop(view())).toBe(true);
    expect(canStop(view({ power: "starting" }))).toBe(true);
    expect(canStop(view({ stopping: true }))).toBe(false);
    expect(canStop(view({ power: "stopped" }))).toBe(false);
  });
});

describe("texts", () => {
  it("names where the machine runs and the terminal sign-in", () => {
    expect(machinePlaceText(view())).toBe("Google Cloud · us-central1-a · e2-standard-4");
    expect(terminalSignInCommand(view())).toBe(
      `gcloud compute ssh factory-${ID} --zone us-central1-a -- sudo factory-sign-in`,
    );
  });
});

describe("loginSummary", () => {
  const day = (at: number) => new Date(at).toISOString().slice(0, 10);
  const login = (fields: Partial<NonNullable<MachineView["login"]>>) => ({
    loggedIn: true,
    subscriptionType: "max",
    email: "ana@example.com",
    loginExpiresAt: null,
    checkedAt: NOW,
    ...fields,
  });

  it("says not signed in without a login", () => {
    expect(loginSummary(null, NOW, day)).toEqual({
      signedIn: false,
      text: "Not signed in",
      warning: null,
    });
    expect(loginSummary(login({ loggedIn: false }), NOW, day).signedIn).toBe(false);
  });

  it("names the plan, the email and when the login ends", () => {
    const ends = new Date(NOW + 20 * 24 * 60 * 60 * 1000).toISOString();
    expect(loginSummary(login({ loginExpiresAt: ends }), NOW, day)).toEqual({
      signedIn: true,
      text: "Signed in · max plan · ana@example.com · ends by 2027-01-04",
      warning: null,
    });
    expect(loginSummary(login({ subscriptionType: null, email: null }), NOW, day).text).toBe(
      "Signed in",
    );
  });

  it("warns within 7 days of the end, and after it", () => {
    const soon = new Date(NOW + LOGIN_WARNING_MS - 1).toISOString();
    expect(loginSummary(login({ loginExpiresAt: soon }), NOW, day).warning).toMatch(/7 days/);
    const past = new Date(NOW - 1000).toISOString();
    const ended = loginSummary(login({ loginExpiresAt: past }), NOW, day);
    expect(ended.text).toContain("ended 2026-12-15");
    expect(ended.warning).toMatch(/has ended/);
  });
});

describe("sign-in", () => {
  const url = "https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz";

  it("shows only Anthropic's claude.ai sign-in page", () => {
    expect(isSignInUrl(url)).toBe(true);
    expect(isSignInUrl("https://claude.ai.example.com/oauth/authorize?x=1")).toBe(false);
    expect(isSignInUrl("http://claude.ai/oauth/authorize?x=1")).toBe(false);
    expect(isSignInUrl("https://claude.ai/oauth/authorize?x=1 y")).toBe(false);
    expect(isSignInUrl(undefined)).toBe(false);
  });

  it("follows the steps", () => {
    expect(signInStep(undefined, false)).toEqual({ kind: "starting_machine" });
    expect(signInStep({ state: "starting_machine" }, false)).toEqual({ kind: "starting_machine" });
    expect(signInStep({ state: "starting" }, false)).toEqual({ kind: "getting_link" });
    expect(signInStep({ state: "waiting_for_code" }, false)).toEqual({ kind: "getting_link" });
    expect(signInStep({ state: "waiting_for_code", url }, false)).toEqual({ kind: "code", url });
    expect(signInStep({ state: "waiting_for_code", url }, true)).toEqual({ kind: "checking" });
    expect(signInStep({ state: "checking" }, true)).toEqual({ kind: "checking" });
    expect(signInStep({ state: "done" }, true)).toEqual({ kind: "done" });
  });

  it("fails on another link, a refused code or a sign-in that waited too long", () => {
    expect(
      signInStep({ state: "waiting_for_code", url: "https://evil.example/" }, false).kind,
    ).toBe("failed");
    expect(signInStep({ state: "failed", message: "Not accepted." }, true)).toEqual({
      kind: "failed",
      message: "Not accepted.",
    });
    expect(signInStep({ state: "expired" }, false).kind).toBe("failed");
  });

  it("stops reading once the sign-in ends", () => {
    expect(signInEnded({ state: "done" })).toBe(true);
    expect(signInEnded({ state: "failed" })).toBe(true);
    expect(signInEnded({ state: "expired" })).toBe(true);
    expect(signInEnded({ state: "waiting_for_code" })).toBe(false);
    expect(signInEnded(undefined)).toBe(false);
  });
});

describe("owners for a new machine", () => {
  const people = [
    { handle: "zoe", name: "Zoe" },
    { handle: "ana", name: "Ana" },
    { handle: "bo", name: "Bo", disabledAt: NOW },
    { handle: "cy", name: "Cy" },
  ];

  it("offers active people without a live machine, by name", () => {
    const machines = [
      { owner: "user:cy", deletedAt: null },
      { owner: "user:zoe", deletedAt: NOW },
    ];
    expect(ownerChoices(people, machines)).toEqual([
      { principal: "user:ana", name: "Ana" },
      { principal: "user:zoe", name: "Zoe" },
    ]);
  });

  it("starts with yourself when you may own one, else the first", () => {
    const choices = ownerChoices(people, []);
    expect(defaultOwner(choices, "user:cy")).toBe("user:cy");
    expect(defaultOwner(choices, "user:bo")).toBe("user:ana");
    expect(defaultOwner([], "user:cy")).toBeNull();
  });
});
