import { describe, expect, it } from "vitest";
import {
  FORGET_SCRIPT,
  MACHINE_BEAT_TTL_SECONDS,
  MACHINE_IDLE_STOP_MS,
  ORDER_SCRIPT,
  POLL_SCRIPT,
  RELEASE_FENCE_SCRIPT,
  REPORT_SCRIPT,
  STOP_SCRIPT,
  hashFromFlat,
  isStopOrderKey,
  machineKeys,
  pollResultFrom,
  runOrderKey,
  runnerFilesKey,
  signInCodeValue,
  stopOrderKey,
} from "./keys.ts";

const MID = "3b2d6f0e-8c1a-4e5b-9f7d-2a4c6e8f0b1d";
const TID = "0f0e0d0c-0b0a-4908-8706-050403020100";

describe("machineKeys", () => {
  it("puts every key of a machine under one hash tag", () => {
    const keys = Object.values(machineKeys).map((key) => key(MID));
    expect(keys).toHaveLength(11);
    for (const key of keys) expect(key).toMatch(new RegExp(`^machine:\\{${MID}\\}:[a-z-]+$`));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("names each key as the protocol says", () => {
    expect(machineKeys.orders(MID)).toBe(`machine:{${MID}}:orders`);
    expect(machineKeys.orderKeys(MID)).toBe(`machine:{${MID}}:order-keys`);
    expect(machineKeys.reports(MID)).toBe(`machine:{${MID}}:reports`);
    expect(machineKeys.reportKeys(MID)).toBe(`machine:{${MID}}:report-keys`);
    expect(machineKeys.beat(MID)).toBe(`machine:{${MID}}:beat`);
    expect(machineKeys.stopping(MID)).toBe(`machine:{${MID}}:stopping`);
    expect(machineKeys.quietSince(MID)).toBe(`machine:{${MID}}:quiet-since`);
    expect(machineKeys.logins(MID)).toBe(`machine:{${MID}}:logins`);
    expect(machineKeys.signIn(MID)).toBe(`machine:{${MID}}:signin`);
    expect(machineKeys.signInState(MID)).toBe(`machine:{${MID}}:signin-state`);
    expect(machineKeys.signInCode(MID)).toBe(`machine:{${MID}}:signin-code`);
  });
});

describe("key helpers", () => {
  it("puts the loginId before the signed code, as POLL_SCRIPT expects", () => {
    expect(signInCodeValue(MID, '{"p":"x","s":"y"}')).toBe(`${MID} {"p":"x","s":"y"}`);
  });

  it("shapes the runner files key and the order keys", () => {
    expect(runnerFilesKey("0123456789abcdef")).toBe("runner:files:0123456789abcdef");
    expect(runOrderKey(TID, 2)).toBe(`${TID}:2:run`);
    expect(stopOrderKey(TID)).toBe(`${TID}:stop`);
    expect(isStopOrderKey(stopOrderKey(TID))).toBe(true);
    expect(isStopOrderKey(runOrderKey(TID, 1))).toBe(false);
  });

  it("stops a machine 15 minutes after its last runner ended", () => {
    expect(MACHINE_IDLE_STOP_MS).toBe(15 * 60_000);
  });
});

describe("scripts", () => {
  const highestKey = (script: string) =>
    Math.max(0, ...Array.from(script.matchAll(/KEYS\[(\d+)\]/g), (match) => Number(match[1])));

  it("use only the keys their EVAL shape names", () => {
    expect(highestKey(ORDER_SCRIPT)).toBe(3);
    expect(highestKey(REPORT_SCRIPT)).toBe(2);
    // FORGET_SCRIPT loops over KEYS[1..4].
    expect(FORGET_SCRIPT).toContain("for i = 1, 4 do redis.call('HDEL', KEYS[i], ARGV[1]) end");
    expect(highestKey(STOP_SCRIPT)).toBe(4);
    expect(highestKey(RELEASE_FENCE_SCRIPT)).toBe(1);
    expect(highestKey(POLL_SCRIPT)).toBe(6);
  });

  it("set the heartbeat with its time to live", () => {
    expect(POLL_SCRIPT).toContain(`'EX', ${MACHINE_BEAT_TTL_SECONDS})`);
  });

  it("never return nil inside a table", () => {
    expect(POLL_SCRIPT).toContain("if not signin then signin = '' end");
    expect(POLL_SCRIPT).toContain("if not fence then fence = '' end");
    expect(ORDER_SCRIPT).toMatch(/return ''\s*$/);
  });
});

describe("pollResultFrom", () => {
  it("reads the poll's answer", () => {
    const reply = [
      ["s1", `${TID}:1:run`, "s2", `${TID}:stop`],
      ["s1", `${TID}:1:run`],
      '{"p":"{}","s":"x"}',
      "code#state",
      "web",
    ];
    expect(pollResultFrom(reply)).toEqual({
      orderKeys: { s1: `${TID}:1:run`, s2: `${TID}:stop` },
      reportKeys: { s1: `${TID}:1:run` },
      signIn: '{"p":"{}","s":"x"}',
      code: "code#state",
      fence: "web",
    });
    expect(pollResultFrom([[], [], "", "", ""])).toEqual({
      orderKeys: {},
      reportKeys: {},
      signIn: "",
      code: "",
      fence: null,
    });
  });

  it("keeps the older elements in place and adds the fence last", () => {
    expect(POLL_SCRIPT).toContain("local fence = redis.call('GET', KEYS[6])");
    expect(POLL_SCRIPT).toContain(
      "return { redis.call('HGETALL', KEYS[1]), redis.call('HGETALL', KEYS[2]), signin, code, fence }",
    );
  });

  it.each([
    null,
    "x",
    [[], [], ""],
    // The shape before the fence was added.
    [[], [], "", ""],
    [[], [], null, "", ""],
    [[], [], "", "", null],
    [["a"], [], "", "", ""],
    [[1, "b"], [], "", "", ""],
    [{}, [], "", "", ""],
  ])("refuses %j", (reply) => {
    expect(pollResultFrom(reply)).toBeNull();
  });

  it("reads a flat hash", () => {
    expect(hashFromFlat(["a", "1", "b", "2"])).toEqual({ a: "1", b: "2" });
    expect(hashFromFlat(["a"])).toBeNull();
  });
});
