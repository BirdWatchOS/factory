import { describe, expect, it } from "vitest";
import { ORDER_MAX_AGE_MS, type RunOrder } from "../machine/protocol.ts";
import { planRunOrder, planStopOrder, sessionsToHandle, type RunOrderFacts } from "./orders.ts";

const S = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const T = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NOW = 1_700_000_000_000;

const order: RunOrder = {
  v: 1,
  kind: "run",
  machineId: "11111111-1111-4111-8111-111111111111",
  kv: 1,
  issuedAt: NOW - 1_000,
  orderKey: `${T}:2:run`,
  sessionId: S,
  turnId: T,
  attempt: 2,
  conversationId: S,
  text: "hi",
  model: null,
  authMethod: "api_key",
  runnerVersion: "0123456789abcdef",
};

const facts: RunOrderFacts = {
  order,
  lockTurnId: T,
  doneExists: false,
  used: false,
  unitTurn: null,
  unitActive: false,
  lastAttemptForTurn: null,
  now: NOW,
};

describe("sessionsToHandle", () => {
  it("takes sessions whose order-key differs from their report-key and no handler is busy with", () => {
    expect(
      sessionsToHandle(
        { b: "t:1:run", a: "t:2:run", c: "t:stop", d: "u:1:run" },
        { a: "t:1:run", c: "t:stop", d: "u:1:run:installing" },
        new Set(["b"]),
      ),
    ).toEqual(["a", "d"]);
  });
});

describe("planRunOrder", () => {
  it("starts a current order", () => {
    expect(planRunOrder(facts)).toBe("start");
    expect(planRunOrder({ ...facts, lastAttemptForTurn: 2 })).toBe("start");
    expect(planRunOrder({ ...facts, lastAttemptForTurn: 1 })).toBe("start");
  });

  it("says already_started when the unit runs this attempt", () => {
    expect(planRunOrder({ ...facts, unitActive: true, unitTurn: { turnId: T, attempt: 2 } })).toBe(
      "already_started",
    );
    expect(planRunOrder({ ...facts, unitActive: false, unitTurn: { turnId: T, attempt: 2 } })).toBe(
      "start",
    );
    expect(planRunOrder({ ...facts, unitActive: true, unitTurn: { turnId: T, attempt: 1 } })).toBe(
      "start",
    );
  });

  it("skips an order it used before, unless its unit runs it", () => {
    expect(planRunOrder({ ...facts, used: true })).toBe("skip");
    expect(
      planRunOrder({
        ...facts,
        used: true,
        unitActive: true,
        unitTurn: { turnId: T, attempt: 2 },
      }),
    ).toBe("already_started");
  });

  it("skips stale orders", () => {
    expect(planRunOrder({ ...facts, lockTurnId: OTHER })).toBe("skip");
    expect(planRunOrder({ ...facts, lockTurnId: null })).toBe("skip");
    expect(planRunOrder({ ...facts, doneExists: true })).toBe("skip");
    expect(planRunOrder({ ...facts, now: order.issuedAt + ORDER_MAX_AGE_MS + 1 })).toBe("skip");
    expect(planRunOrder({ ...facts, now: order.issuedAt + ORDER_MAX_AGE_MS })).toBe("start");
    expect(planRunOrder({ ...facts, lastAttemptForTurn: 3 })).toBe("skip");
  });
});

describe("planStopOrder", () => {
  it("kills only a unit that runs the order's chat turn", () => {
    expect(planStopOrder({ turnId: T, unitTurnId: T, unitActive: true })).toBe("kill");
    expect(planStopOrder({ turnId: T, unitTurnId: OTHER, unitActive: true })).toBe("nothing");
    expect(planStopOrder({ turnId: T, unitTurnId: T, unitActive: false })).toBe("nothing");
    expect(planStopOrder({ turnId: T, unitTurnId: null, unitActive: true })).toBe("nothing");
  });
});
