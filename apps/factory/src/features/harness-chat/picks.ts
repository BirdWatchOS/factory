// The last host, model and auth method a person picked, kept in this browser's localStorage under
// a key of each place's own: /chat keeps factory.chat.picks, and Send to agent on a task keeps
// factory.taskRun.picks, so testing /chat never changes what a task is sent with. Each stored
// value is checked against what exists before it is used.
import type { AuthMethod } from "@birdwatch/factory-harness-provider";
import { useSyncExternalStore } from "react";

import type { HostRef } from "~/harness/hosts";

import { CHAT_HARNESS } from "./model-menu";

/** What the person last picked. */
export interface StoredPicks {
  host: HostRef;
  model: string;
  authMethod: AuthMethod;
}

/** Where /chat keeps its picks. */
export const CHAT_PICKS_KEY = "factory.chat.picks";
/** Where Send to agent keeps its picks. */
export const TASK_RUN_PICKS_KEY = "factory.taskRun.picks";

export const DEFAULT_PICKS: StoredPicks = {
  host: { kind: "sandbox" },
  model: CHAT_HARNESS.defaultModel,
  authMethod: "api_key",
};

/** The stored picks, with `fallback` for anything missing or malformed. */
export function parsePicks(raw: string | null, fallback: StoredPicks = DEFAULT_PICKS): StoredPicks {
  if (raw === null) return fallback;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return fallback;
  }
  if (value === null || typeof value !== "object") return fallback;
  const stored = value as { host?: unknown; model?: unknown; authMethod?: unknown };
  const host = stored.host as { kind?: unknown; machineId?: unknown } | null | undefined;
  return {
    host:
      host?.kind === "machine" && typeof host.machineId === "string"
        ? { kind: "machine", machineId: host.machineId }
        : fallback.host,
    model: CHAT_HARNESS.models.some((model) => model.id === stored.model)
      ? (stored.model as string)
      : fallback.model,
    authMethod:
      stored.authMethod === "subscription"
        ? "subscription"
        : stored.authMethod === "api_key"
          ? "api_key"
          : fallback.authMethod,
  };
}

const listeners = new Set<() => void>();

/** Calls `listener` when any picks change, in this tab or another. */
export function subscribePicks(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** The raw stored value under `key`, or null. */
export function readPicks(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Saves the picks under `key`. */
export function savePicks(key: string, picks: StoredPicks): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(picks));
  } catch {
    // Storage is full or blocked: the pick holds until the page closes.
  }
  for (const listener of listeners) listener();
}

/** The fallback snapshot uses the default picks. The browser reads its own saved picks. */
const readServerPicks = (): string | null => null;

/** The picks stored under `key`, kept live, and a function that changes some of them. */
export function useStoredPicks(
  key: string,
  fallback: StoredPicks = DEFAULT_PICKS,
): [StoredPicks, (change: Partial<StoredPicks>) => void] {
  const stored = parsePicks(
    useSyncExternalStore(subscribePicks, () => readPicks(key), readServerPicks),
    fallback,
  );
  return [stored, (change) => savePicks(key, { ...stored, ...change })];
}
