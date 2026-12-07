// Local storage helpers for the vendored sidebar. Stands in for T3 Code's
// apps/web/src/hooks/useLocalStorage.ts, which is built on Effect. Same calls, same JSON
// storage format and the same error handling, without Effect.
// Safe on the server: there is no storage there, so reads return null and writes do nothing.
// Factory never passes the sidebar a `storageKey`: it keeps sidebar state in cookies, so the
// server draws the same sidebar as the browser. These helpers keep the copied sidebar whole.
// After t3code@cba2f06 apps/web/src/hooks/useLocalStorage.ts
import type { Codec } from "./schema";

type Operation = "read" | "decode" | "encode" | "write" | "remove" | "update";

/** A storage call that failed. `cause` holds the original error. */
export class LocalStorageOperationError extends Error {
  readonly operation: Operation;
  readonly storageKey: string;

  constructor(operation: Operation, storageKey: string, cause: unknown) {
    super(`Failed to ${operation} local storage item ${storageKey}.`, { cause });
    this.name = "LocalStorageOperationError";
    this.operation = operation;
    this.storageKey = storageKey;
  }
}

function hasStorage(): boolean {
  return typeof window !== "undefined";
}

/**
 * The stored value, or null when nothing is stored (always null on the server).
 * Throws a LocalStorageOperationError when storage fails or the value does not decode.
 */
export function getLocalStorageItem<T, E>(key: string, schema: Codec<T, E>): T | null {
  if (!hasStorage()) return null;
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(key);
  } catch (cause) {
    throw new LocalStorageOperationError("read", key, cause);
  }
  if (raw === null) return null;
  try {
    return schema.decodeUnknown(JSON.parse(raw));
  } catch (cause) {
    throw new LocalStorageOperationError("decode", key, cause);
  }
}

/** Stores `value` as JSON. Throws a LocalStorageOperationError when that fails. */
export function setLocalStorageItem<T, E>(key: string, value: T, schema: Codec<T, E>): void {
  if (!hasStorage()) return;
  let text: string;
  try {
    text = JSON.stringify(schema.encode(value));
  } catch (cause) {
    throw new LocalStorageOperationError("encode", key, cause);
  }
  try {
    window.localStorage.setItem(key, text);
  } catch (cause) {
    throw new LocalStorageOperationError("write", key, cause);
  }
}

/** Removes the item. Throws a LocalStorageOperationError when that fails. */
export function removeLocalStorageItem(key: string): void {
  if (!hasStorage()) return;
  try {
    window.localStorage.removeItem(key);
  } catch (cause) {
    throw new LocalStorageOperationError("remove", key, cause);
  }
}

/**
 * Stores `value`, or what it returns when given the stored value (or `initialValue` when
 * nothing usable is stored). A null result removes the item. Never throws: a failure is
 * logged, as upstream does, so broken storage cannot break the control that saves to it.
 */
export function writeLocalStorageValue<T, E>(
  key: string,
  value: T | ((current: T) => T),
  initialValue: T,
  schema: Codec<T, E>,
): void {
  if (!hasStorage()) return;
  try {
    let next: T;
    if (typeof value === "function") {
      // Fall back to the initial value so corrupt storage cannot block later writes.
      let current = initialValue;
      try {
        current = getLocalStorageItem(key, schema) ?? initialValue;
      } catch (error) {
        console.error("[LOCALSTORAGE] Could not read stored value.", error);
      }
      try {
        next = (value as (current: T) => T)(current);
      } catch (cause) {
        throw new LocalStorageOperationError("update", key, cause);
      }
    } else {
      next = value;
    }
    if (next === null) removeLocalStorageItem(key);
    else setLocalStorageItem(key, next, schema);
  } catch (error) {
    console.error("[LOCALSTORAGE] Could not update stored value.", error);
  }
}
