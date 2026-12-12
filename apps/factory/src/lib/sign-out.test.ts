import { readdir, readFile } from "node:fs/promises";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CODE_SIGNED_OUT_KEY } from "~/features/settings/code-servers";

const h = vi.hoisted(() => ({ events: [] as string[], fails: false }));

vi.mock("~/lib/auth-client", () => ({
  authClient: {
    signOut: async () => {
      h.events.push("sign out");
      if (h.fails) throw new Error("offline");
    },
  },
}));

import { signOutOfFactory } from "./sign-out";

beforeEach(() => {
  h.events = [];
  h.fails = false;
  vi.stubGlobal("window", {
    localStorage: { setItem: (key: string) => void h.events.push(`note ${key}`) },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("signing out of Factory", () => {
  it("signs out, then tells T3 Code's open tabs", async () => {
    await signOutOfFactory();
    expect(h.events).toEqual(["sign out", `note ${CODE_SIGNED_OUT_KEY}`]);
  });

  it("tells them even when the sign-out fails, and throws what it threw", async () => {
    h.fails = true;
    await expect(signOutOfFactory()).rejects.toThrow("offline");
    expect(h.events).toEqual(["sign out", `note ${CODE_SIGNED_OUT_KEY}`]);
  });

  it("goes on when storage is blocked", async () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("SecurityError");
      },
    });
    await expect(signOutOfFactory()).resolves.toBeUndefined();
  });

  it("is the only way Factory signs out", async () => {
    const src = new URL("../", import.meta.url);
    const callers: string[] = [];
    for (const path of await readdir(src, { recursive: true })) {
      if (!/\.tsx?$/.test(path) || path.endsWith(".test.ts") || path.endsWith(".test.tsx"))
        continue;
      if ((await readFile(new URL(path, src), "utf8")).includes("authClient.signOut(")) {
        callers.push(path);
      }
    }
    expect(callers).toEqual(["lib/sign-out.ts"]);
  });
});
