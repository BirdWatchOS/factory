import { describe, expect, it } from "vitest";
import { ORDER_MAX_AGE_MS } from "../machine/protocol.ts";
import { FakeClock, FakeFs } from "./testing/fakes.ts";
import {
  USED_ORDERS_PATH,
  USED_ORDER_KEEP_MS,
  createUsedOrders,
  parseUsedOrders,
} from "./used-orders.ts";

const A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb:1:run";
const B = "b2b2b2b2-bbbb-4bbb-8bbb-bbbbbbbbbbbb:1:run";

function setup(fs = new FakeFs(), clock = new FakeClock()) {
  const logs: string[] = [];
  const used = createUsedOrders({ fs, now: () => clock.now(), log: (line) => logs.push(line) });
  return { fs, clock, logs, used };
}

describe("the record of used orders", () => {
  it("starts empty, and keeps what it records across a restart, root-only", async () => {
    const { fs, clock, used } = setup();
    await used.load();
    const issuedAt = clock.now();
    expect(await used.has(A, issuedAt)).toBe(false);
    await used.add(A, issuedAt);
    expect(await used.has(A, issuedAt)).toBe(true);
    expect(await used.has(B, issuedAt)).toBe(false);
    expect(fs.files.get(USED_ORDERS_PATH)?.mode).toBe(0o600);

    const next = setup(fs, clock).used;
    expect(await next.has(A, issuedAt)).toBe(true);
    expect(await next.has(B, issuedAt)).toBe(false);
  });

  it("loads the record before its first add, so it never writes over it", async () => {
    const { fs, clock, used } = setup();
    await used.add(A, clock.now());
    const next = setup(fs, clock).used;
    await next.add(B, clock.now());
    expect(Object.keys(parseUsedOrders(await fs.readFile(USED_ORDERS_PATH))?.orders ?? {})).toEqual(
      [A, B],
    );
  });

  it("keeps both of two adds made at once", async () => {
    const { fs, clock, used } = setup();
    await Promise.all([used.add(A, clock.now()), used.add(B, clock.now())]);
    const file = parseUsedOrders(await fs.readFile(USED_ORDERS_PATH));
    expect(Object.keys(file?.orders ?? {}).sort()).toEqual([A, B].sort());
  });

  it("forgets an entry once its order is too old to act on", async () => {
    const { fs, clock, used } = setup();
    const issuedAt = clock.now();
    await used.add(A, issuedAt);
    expect(USED_ORDER_KEEP_MS).toBeGreaterThan(ORDER_MAX_AGE_MS);
    clock.advance(USED_ORDER_KEEP_MS + 1);
    await used.add(B, clock.now());
    expect(await used.has(A, issuedAt)).toBe(false);
    expect(Object.keys(parseUsedOrders(await fs.readFile(USED_ORDERS_PATH))?.orders ?? {})).toEqual(
      [B],
    );
  });

  it("fails closed when the file cannot be read: orders issued before then count as used", async () => {
    const fs = new FakeFs();
    fs.put(USED_ORDERS_PATH, "{not json");
    const { clock, logs, used } = setup(fs);
    await used.load();
    const loadedAt = clock.now();
    expect(await used.has(A, loadedAt - 1)).toBe(true);
    expect(await used.has(A, loadedAt)).toBe(true);
    expect(await used.has(A, loadedAt + 1)).toBe(false);
    expect(logs).toEqual([
      "the record of used orders could not be read: every order issued before now counts as used",
    ]);
    // The rule is written down, so a restart keeps it, until it is too old to matter.
    const next = setup(fs, clock).used;
    expect(await next.has(B, loadedAt - 1)).toBe(true);
    clock.advance(USED_ORDER_KEEP_MS + 1);
    await next.add(B, clock.now());
    expect(await next.has(A, loadedAt - 1)).toBe(false);
  });

  it("rejects when the record cannot be written, and the order still counts as used", async () => {
    const { fs, clock, used } = setup();
    fs.writeFile = async () => {
      throw new Error("EROFS");
    };
    await expect(used.add(A, clock.now())).rejects.toThrow("EROFS");
    expect(await used.has(A, clock.now())).toBe(true);
  });

  it("reads only its own shape", () => {
    expect(parseUsedOrders('{"v":1,"orders":{},"usedBefore":null}')).toEqual({
      v: 1,
      orders: {},
      usedBefore: null,
    });
    expect(parseUsedOrders(`{"v":1,"orders":{"${A}":5}}`)?.orders).toEqual({ [A]: 5 });
    expect(parseUsedOrders('{"v":2,"orders":{}}')).toBeNull();
    expect(parseUsedOrders(`{"v":1,"orders":{"${A}":"5"}}`)).toBeNull();
    expect(parseUsedOrders('{"v":1,"orders":[]}')).toBeNull();
    expect(parseUsedOrders('{"v":1,"orders":{},"usedBefore":-1}')).toBeNull();
    expect(parseUsedOrders("")).toBeNull();
  });
});
