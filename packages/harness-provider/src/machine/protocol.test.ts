import { describe, expect, it } from "vitest";
import {
  parseLaunchReport,
  parseLoginStatus,
  parseMachineOrder,
  parseSignInCode,
  parseSignInRequest,
  parseSignInState,
  parseSupervisorBeat,
  type LaunchReport,
  type LoginStatus,
  type RunOrder,
  type SignInCode,
  type SignInRequest,
  type SignInState,
  type StopOrder,
  type SupervisorBeat,
} from "./protocol.ts";

const MID = "3b2d6f0e-8c1a-4e5b-9f7d-2a4c6e8f0b1d";
const SID = "6c1f7a4e-2a7b-4c8e-9d3f-0b1e2c3d4e5f";
const TID = "0f0e0d0c-0b0a-4908-8706-050403020100";
const LID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const BID = "1d2c3b4a-5f6e-4d7c-8b9a-0f1e2d3c4b5a";
const NOW = 1_797_000_000_000;

const run: RunOrder = {
  v: 1,
  kind: "run",
  machineId: MID,
  kv: 1,
  issuedAt: NOW,
  orderKey: `${TID}:2:run`,
  sessionId: SID,
  turnId: TID,
  attempt: 2,
  conversationId: SID,
  text: "Rename X to Y.",
  model: "opus",
  authMethod: "api_key",
  runnerVersion: "0123456789abcdef",
  sealedApiKey: "AbC-_123",
};

const stop: StopOrder = {
  v: 1,
  kind: "stop",
  machineId: MID,
  kv: 1,
  issuedAt: NOW,
  orderKey: `${TID}:stop`,
  sessionId: SID,
  turnId: TID,
};

describe("parseMachineOrder", () => {
  it("accepts run and stop orders", () => {
    expect(parseMachineOrder(run)).toEqual(run);
    expect(parseMachineOrder(stop)).toEqual(stop);
    const { sealedApiKey: _key, ...subscription } = run;
    const order = { ...subscription, authMethod: "subscription", model: null };
    expect(parseMachineOrder(order)).toEqual(order);
    expect(parseMachineOrder({ ...run, model: "claude-opus-4-1[1m]" })).not.toBeNull();
    expect(parseMachineOrder({ ...run, text: "x".repeat(20_000) })).not.toBeNull();
  });

  it("drops fields it does not know, so later optional fields do no harm", () => {
    expect(parseMachineOrder({ ...run, extra: "later" })).toEqual(run);
  });

  it.each<[string, Record<string, unknown>]>([
    ["an unknown kind", { kind: "reboot" }],
    ["another version", { v: 2 }],
    ["an uppercase machineId", { machineId: MID.toUpperCase() }],
    ["a sessionId that is a path", { sessionId: "../etc" }],
    ["a bad turnId", { turnId: "x" }],
    ["a bad conversationId", { conversationId: "" }],
    ["attempt 0", { attempt: 0, orderKey: `${TID}:0:run` }],
    ["attempt 4", { attempt: 4, orderKey: `${TID}:4:run` }],
    ["attempt as text", { attempt: "2" }],
    ["an orderKey for another attempt", { orderKey: `${TID}:1:run` }],
    ["an orderKey for another chat turn", { orderKey: `${SID}:2:run` }],
    ["empty text", { text: "" }],
    ["blank text", { text: "   " }],
    ["text over 20,000 characters", { text: "x".repeat(20_001) }],
    ["a runner version that is not 16 hex", { runnerVersion: "0123456789ABCDEF" }],
    ["a short runner version", { runnerVersion: "abc" }],
    ["a model with a space", { model: "opus; rm" }],
    ["a model over 64 characters", { model: "a".repeat(65) }],
    ["an absent model", { model: undefined }],
    ["an unknown auth method", { authMethod: "oauth" }],
    ["a sealed key that is not base64url", { sealedApiKey: "a+b/c=" }],
    ["a sealed key over 2048 characters", { sealedApiKey: "a".repeat(2049) }],
    ["a sealed key on a subscription order", { authMethod: "subscription" }],
    ["kv 0", { kv: 0 }],
    ["a negative issuedAt", { issuedAt: -1 }],
  ])("refuses %s", (_name, change) => {
    expect(parseMachineOrder({ ...run, ...change })).toBeNull();
  });

  it("refuses a stop order whose orderKey is not the turnId's", () => {
    expect(parseMachineOrder({ ...stop, orderKey: `${TID}:1:run` })).toBeNull();
    expect(parseMachineOrder({ ...stop, turnId: "x", orderKey: "x:stop" })).toBeNull();
  });

  it.each([null, "x", 1, [], [run]])("refuses %j", (value) => {
    expect(parseMachineOrder(value)).toBeNull();
  });
});

describe("parseLaunchReport", () => {
  const report: LaunchReport = { v: 1, orderKey: `${TID}:1:run`, state: "started", at: NOW };

  it("accepts each state, for run and stop orders", () => {
    for (const state of ["installing", "started", "skipped", "failed", "stopped"] as const) {
      expect(parseLaunchReport({ ...report, state })).toEqual({ ...report, state });
    }
    expect(parseLaunchReport({ ...report, orderKey: `${TID}:stop` })).not.toBeNull();
    const failed = {
      ...report,
      state: "failed",
      error: { code: "auth", message: "Not signed in." },
    };
    expect(parseLaunchReport(failed)).toEqual(failed);
  });

  it.each<[string, Record<string, unknown>]>([
    ["an unknown state", { state: "running" }],
    ["a bad orderKey", { orderKey: "x:1:run" }],
    ["attempt 4 in the orderKey", { orderKey: `${TID}:4:run` }],
    ["an orderKey with more parts", { orderKey: `${TID}:1:run:x` }],
    ["no time", { at: undefined }],
    ["an unknown error code", { error: { code: "api", message: "x" } }],
    [
      "an error message over 300 characters",
      { error: { code: "startup", message: "x".repeat(301) } },
    ],
    ["an error without a message", { error: { code: "startup" } }],
  ])("refuses %s", (_name, change) => {
    expect(parseLaunchReport({ ...report, ...change })).toBeNull();
  });
});

describe("parseSupervisorBeat", () => {
  const beat: SupervisorBeat = {
    v: 1,
    machineId: MID,
    at: NOW,
    bootId: BID,
    bootedAt: NOW - 60_000,
    protocol: 1,
    supervisorVersion: "fedcba9876543210",
    runners: [{ sessionId: SID, turnId: TID, attempt: 1, since: NOW - 5_000 }],
    idleSince: null,
    signingIn: false,
    guard: true,
  };

  it("accepts a beat, with or without runners and lastError", () => {
    expect(parseSupervisorBeat(beat)).toEqual(beat);
    const idle = { ...beat, runners: [], idleSince: NOW - 1_000, lastError: "Redis failed." };
    expect(parseSupervisorBeat(idle)).toEqual(idle);
  });

  it.each<[string, Record<string, unknown>]>([
    ["another protocol", { protocol: 2 }],
    ["a bad bootId", { bootId: "boot" }],
    ["runners that are not a list", { runners: {} }],
    ["a runner with a bad sessionId", { runners: [{ ...beat.runners[0], sessionId: "x" }] }],
    ["a runner with attempt 0", { runners: [{ ...beat.runners[0], attempt: 0 }] }],
    ["idleSince as text", { idleSince: "now" }],
    ["guard missing", { guard: undefined }],
    ["signingIn as text", { signingIn: "no" }],
    ["lastError over 300 characters", { lastError: "x".repeat(301) }],
    ["a supervisorVersion with a space", { supervisorVersion: "1 2" }],
  ])("refuses %s", (_name, change) => {
    expect(parseSupervisorBeat({ ...beat, ...change })).toBeNull();
  });
});

describe("parseSignInRequest", () => {
  const request: SignInRequest = {
    v: 1,
    machineId: MID,
    kv: 1,
    issuedAt: NOW,
    loginId: LID,
    harness: "claude-code",
    runnerVersion: "0123456789abcdef",
  };

  it("accepts a request", () => {
    expect(parseSignInRequest(request)).toEqual(request);
  });

  it.each<[string, Record<string, unknown>]>([
    ["another harness", { harness: "codex" }],
    ["a bad loginId", { loginId: LID.toUpperCase() }],
    ["a bad runner version", { runnerVersion: "x" }],
    ["kv as text", { kv: "1" }],
  ])("refuses %s", (_name, change) => {
    expect(parseSignInRequest({ ...request, ...change })).toBeNull();
  });
});

describe("parseSignInCode", () => {
  const code: SignInCode = {
    v: 1,
    machineId: MID,
    kv: 1,
    issuedAt: NOW,
    loginId: LID,
    code: "abc123#state-xyz",
  };

  it("accepts a code", () => {
    expect(parseSignInCode(code)).toEqual(code);
  });

  it.each<[string, Record<string, unknown>]>([
    ["a code without the #", { code: "abc123" }],
    ["a code with a space", { code: "abc 123#state" }],
    ["a code with a new line", { code: "abc#state\nmore" }],
    ["a code over 512 characters before the #", { code: `${"a".repeat(513)}#b` }],
    ["a bad loginId", { loginId: "x" }],
    ["a bad machineId", { machineId: MID.toUpperCase() }],
    ["no issuedAt", { issuedAt: undefined }],
  ])("refuses %s", (_name, change) => {
    expect(parseSignInCode({ ...code, ...change })).toBeNull();
  });
});

describe("parseSignInState", () => {
  const url = "https://claude.ai/oauth/authorize?code=true&client_id=abc&state=xyz";
  const state: SignInState = { v: 1, loginId: LID, state: "waiting_for_code", url, at: NOW };

  it("accepts each state, with or without a link and a message", () => {
    expect(parseSignInState(state)).toEqual(state);
    for (const name of ["starting", "checking", "done", "failed", "expired"] as const) {
      expect(parseSignInState({ v: 1, loginId: LID, state: name, at: NOW })).toEqual({
        v: 1,
        loginId: LID,
        state: name,
        at: NOW,
      });
    }
    const failed = {
      v: 1,
      loginId: LID,
      state: "failed",
      message: "That code was not accepted.",
      at: NOW,
    };
    expect(parseSignInState(failed)).toEqual(failed);
  });

  it.each([
    ["http", "http://claude.ai/oauth/authorize?x=1"],
    ["another host", "https://evil.example/oauth/authorize?x=1"],
    ["a look-alike host", "https://claude.ai.evil.example/oauth/authorize?x=1"],
    ["another path", "https://claude.ai/login?x=1"],
    ["no query", "https://claude.ai/oauth/authorize?"],
    ["a space", "https://claude.ai/oauth/authorize?x=1 y"],
    ["a new line", "https://claude.ai/oauth/authorize?x=1\nhttps://evil.example"],
  ])("refuses a link with %s", (_name, link) => {
    expect(parseSignInState({ ...state, url: link })).toBeNull();
  });

  it.each<[string, Record<string, unknown>]>([
    ["an unknown state", { state: "open" }],
    ["a message over 300 characters", { message: "x".repeat(301) }],
    ["a bad loginId", { loginId: "x" }],
  ])("refuses %s", (_name, change) => {
    expect(parseSignInState({ ...state, ...change })).toBeNull();
  });
});

describe("parseLoginStatus", () => {
  const status: LoginStatus = {
    v: 1,
    harness: "claude-code",
    loggedIn: true,
    authMethod: "claude.ai",
    subscriptionType: "max",
    email: "ann@example.com",
    loginExpiresAt: "2027-01-15T00:00:00.000Z",
    checkedAt: NOW,
  };

  it("accepts signed in and signed out", () => {
    expect(parseLoginStatus(status)).toEqual(status);
    const out = {
      ...status,
      loggedIn: false,
      authMethod: "none",
      subscriptionType: null,
      email: null,
      loginExpiresAt: null,
    };
    expect(parseLoginStatus(out)).toEqual(out);
  });

  it.each<[string, Record<string, unknown>]>([
    ["another harness", { harness: "codex" }],
    ["loggedIn as text", { loggedIn: "yes" }],
    ["no authMethod", { authMethod: undefined }],
    ["an absent email", { email: undefined }],
    ["no checkedAt", { checkedAt: undefined }],
  ])("refuses %s", (_name, change) => {
    expect(parseLoginStatus({ ...status, ...change })).toBeNull();
  });
});
