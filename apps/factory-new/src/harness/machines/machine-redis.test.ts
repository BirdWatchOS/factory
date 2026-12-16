// The signed sign-in code the server hands a machine's supervisor (putSignInCode), against a fake
// Redis: the value the supervisor's poll reads, and what the server refuses to write.
import { RUNNER_VERSION } from "@birdwatch/factory-harness-provider";
import {
  SIGN_IN_CODE_TTL_SECONDS,
  type SignInRequest,
  machineKeys,
  openEnvelope,
  parseSignInCode,
  signEnvelope,
  signInCodeValue,
} from "@birdwatch/factory-harness-provider/machine";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { putSignInCode } from "./machine-redis";
import { keysFor } from "./secrets";

/** The fake Redis: key -> value and the EX it was set with. */
const store = vi.hoisted(() => new Map<string, { value: string; ex: number | undefined }>());

vi.mock("../redis", () => ({
  redisClient: () => ({
    get: async (key: string) => store.get(key)?.value ?? null,
    set: async (key: string, value: string, options?: { ex?: number }) => {
      store.set(key, { value, ex: options?.ex });
      return "OK";
    },
  }),
}));

const NOW = 1_800_000_000_000;
const MACHINE = { machineId: "0b6a4e8e-7f00-4c1f-9a51-2f7d5c3e8a10", secretVersion: 2 };
const LOGIN = "1f0e2d3c-4b5a-4968-8776-655443322110";
const OTHER_LOGIN = "5e4d3c2b-1a09-4f8e-8d7c-6b5a49382716";
const CODE = "abc123#state-xyz";
const CODE_KEY = machineKeys.signInCode(MACHINE.machineId);

beforeEach(() => {
  store.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  // A test value only: each machine's keys are derived from it.
  vi.stubEnv("MACHINE_ROOT_SECRET", "machine-redis-test-root");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** The current sign-in request, as startSignIn writes it. */
function askSignIn(loginId: string): void {
  const request: SignInRequest = {
    v: 1,
    machineId: MACHINE.machineId,
    kv: MACHINE.secretVersion,
    issuedAt: NOW,
    loginId,
    harness: "claude-code",
    runnerVersion: RUNNER_VERSION,
  };
  store.set(machineKeys.signIn(MACHINE.machineId), {
    value: signEnvelope(keysFor(MACHINE).req, request),
    ex: 900,
  });
}

describe("putSignInCode", () => {
  it("writes the code signed with the machine's req key, after its loginId, for 120 seconds", async () => {
    askSignIn(LOGIN);
    expect(await putSignInCode(MACHINE, LOGIN, CODE)).toBe(true);
    const entry = store.get(CODE_KEY);
    expect(entry?.ex).toBe(SIGN_IN_CODE_TTL_SECONDS);
    // POLL_SCRIPT matches "<loginId> " and hands the supervisor the rest.
    const value = entry?.value ?? "";
    expect(value.startsWith(`${LOGIN} `)).toBe(true);
    const signed = value.slice(LOGIN.length + 1);
    expect(value).toBe(signInCodeValue(LOGIN, signed));
    expect(parseSignInCode(openEnvelope(keysFor(MACHINE).req, signed))).toEqual({
      v: 1,
      machineId: MACHINE.machineId,
      kv: MACHINE.secretVersion,
      issuedAt: NOW,
      loginId: LOGIN,
      code: CODE,
    });
    // Another secret version's key, or the rep key, does not open it.
    expect(openEnvelope(keysFor({ ...MACHINE, secretVersion: 1 }).req, signed)).toBeNull();
    expect(openEnvelope(keysFor(MACHINE).rep, signed)).toBeNull();
  });

  it("writes nothing when the loginId is not the current sign-in request's", async () => {
    expect(await putSignInCode(MACHINE, LOGIN, CODE)).toBe(false);
    askSignIn(LOGIN);
    expect(await putSignInCode(MACHINE, OTHER_LOGIN, CODE)).toBe(false);
    expect(store.has(CODE_KEY)).toBe(false);
  });

  it("refuses a code the supervisor would drop, and leaves the code out of the error", async () => {
    askSignIn(LOGIN);
    const error = await putSignInCode(MACHINE, LOGIN, "no-hash-here").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("The sign-in code is not valid.");
    expect(store.has(CODE_KEY)).toBe(false);
  });
});
