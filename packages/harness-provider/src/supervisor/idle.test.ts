import { describe, expect, it } from "vitest";
import { decideIdle, idleSince } from "./idle.ts";

const BOOT = 1_700_000_000_000;
const MINUTE = 60_000;
const quiet = { idleStop: true, activeRunners: 0, signingIn: false, lastBusyAt: BOOT };

describe("decideIdle", () => {
  it("stops 15 minutes after the machine was last busy, not before", () => {
    expect(decideIdle({ ...quiet, now: BOOT + 15 * MINUTE - 1_000 })).toBe("wait");
    expect(decideIdle({ ...quiet, now: BOOT + 15 * MINUTE })).toBe("stop");
  });

  it("waits while a runner or a sign-in runs, or when the idle stop is off", () => {
    const now = BOOT + 60 * MINUTE;
    expect(decideIdle({ ...quiet, activeRunners: 1, now })).toBe("wait");
    expect(decideIdle({ ...quiet, signingIn: true, now })).toBe("wait");
    expect(decideIdle({ ...quiet, idleStop: false, now })).toBe("wait");
  });
});

describe("idleSince", () => {
  it("is the last busy time while nothing runs, else null", () => {
    expect(idleSince(quiet)).toBe(BOOT);
    expect(idleSince({ ...quiet, activeRunners: 2 })).toBeNull();
    expect(idleSince({ ...quiet, signingIn: true })).toBeNull();
  });
});
