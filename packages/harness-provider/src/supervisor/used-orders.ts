/**
 * The supervisor's record of the run orders it has used: each run order it started a runner for,
 * or answered skipped or failed. A used run order is never acted on again. The signature alone does
 * not stop a replay: anyone with the main Redis token can copy a signed order and write it back
 * later, together with the turn lock and the done key the supervisor checks it against. This
 * record is the one fact such a person cannot change.
 *
 * It lives on the machine's disk in /var/lib/factory/used-orders.json (root, 0600), so it survives
 * a supervisor restart and a reboot, which /run does not. An entry is kept for USED_ORDER_KEEP_MS
 * after its order was issued; by then the order is too old to act on anyway (ORDER_MAX_AGE_MS).
 *
 * When the file is there but cannot be read, every order issued before that moment counts as used:
 * the record fails closed.
 */
import { ORDER_MAX_AGE_MS } from "../machine/protocol.ts";
import type { SupervisorFs } from "./state.ts";

export const USED_ORDERS_DIR = "/var/lib/factory";
export const USED_ORDERS_PATH = `${USED_ORDERS_DIR}/used-orders.json`;
/** Twice ORDER_MAX_AGE_MS, so a clock that steps back does not make a forgotten order new again. */
export const USED_ORDER_KEEP_MS = 2 * ORDER_MAX_AGE_MS;

export interface UsedOrders {
  /** Reads the record from the disk, once. has and add wait for it. */
  load(): Promise<void>;
  /** Whether the run order with this orderKey and issuedAt was used before. */
  has(orderKey: string, issuedAt: number): Promise<boolean>;
  /**
   * Records a run order as used and writes the record to the disk. Rejects when the write fails;
   * the order still counts as used until the supervisor restarts.
   */
  add(orderKey: string, issuedAt: number): Promise<void>;
}

export interface UsedOrdersDeps {
  fs: SupervisorFs;
  now(): number;
  log(line: string): void;
}

/** The file: each used orderKey with its issuedAt, and the time before which every order counts as used. */
interface UsedOrdersFile {
  v: 1;
  orders: Record<string, number>;
  usedBefore: number | null;
}

export function createUsedOrders(deps: UsedOrdersDeps): UsedOrders {
  const orders = new Map<string, number>();
  /** Orders issued at or before this time count as used: set when the file could not be read. */
  let usedBefore: number | null = null;
  let loading: Promise<void> | null = null;
  let writing: Promise<unknown> = Promise.resolve();

  async function read(): Promise<void> {
    let text = "";
    try {
      text = await deps.fs.readFile(USED_ORDERS_PATH);
    } catch {
      // No record yet: this machine's supervisor has used no order.
      if ((await deps.fs.mtimeMs(USED_ORDERS_PATH)) === null) return;
    }
    const file = parseUsedOrders(text);
    if (!file) {
      usedBefore = deps.now();
      deps.log(
        "the record of used orders could not be read: every order issued before now counts as used",
      );
      await save().catch(() => deps.log("the record of used orders could not be written"));
      return;
    }
    for (const [orderKey, issuedAt] of Object.entries(file.orders)) orders.set(orderKey, issuedAt);
    usedBefore = file.usedBefore;
  }

  function ready(): Promise<void> {
    loading ??= read().catch(() => {
      usedBefore = deps.now();
    });
    return loading;
  }

  function prune(now: number): void {
    for (const [orderKey, issuedAt] of orders) {
      if (now - issuedAt > USED_ORDER_KEEP_MS) orders.delete(orderKey);
    }
    if (usedBefore !== null && now - usedBefore > USED_ORDER_KEEP_MS) usedBefore = null;
  }

  /** Writes the whole record, one write at a time, so a later write never lands first. */
  function save(): Promise<void> {
    const run = writing.then(async () => {
      const file: UsedOrdersFile = { v: 1, orders: Object.fromEntries(orders), usedBefore };
      await deps.fs.mkdir(USED_ORDERS_DIR, 0o755);
      await deps.fs.writeFile(USED_ORDERS_PATH, JSON.stringify(file), 0o600);
    });
    writing = run.catch(() => undefined);
    return run;
  }

  return {
    load: ready,
    async has(orderKey, issuedAt) {
      await ready();
      return orders.has(orderKey) || (usedBefore !== null && issuedAt <= usedBefore);
    },
    async add(orderKey, issuedAt) {
      await ready();
      if (orders.get(orderKey) === issuedAt) return;
      prune(deps.now());
      orders.set(orderKey, issuedAt);
      await save();
    },
  };
}

/** The record file, or null when it is not one. */
export function parseUsedOrders(text: string): UsedOrdersFile | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { v, orders, usedBefore = null } = value as Record<string, unknown>;
  if (v !== 1 || typeof orders !== "object" || orders === null || Array.isArray(orders))
    return null;
  if (usedBefore !== null && !isTime(usedBefore)) return null;
  const entries: Record<string, number> = {};
  for (const [orderKey, issuedAt] of Object.entries(orders as Record<string, unknown>)) {
    if (!isTime(issuedAt)) return null;
    entries[orderKey] = issuedAt;
  }
  return { v: 1, orders: entries, usedBefore };
}

function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
