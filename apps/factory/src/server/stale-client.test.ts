import { beforeEach, describe, expect, it, vi } from "vitest";

import { BUILD_ID, isStaleBuild } from "~/lib/build";
import { handleChatApi } from "~/server/chat-api";
import { handleRpc } from "~/server/rpc";

// A browser tab left open across a release (lib/build.ts): /api/rpc and /api/chat/* answer a
// call from another build with 409 stale_client and run nothing. The backend, Redis and Vercel
// Workflow are stubbed: no database, no session store.

const backend = vi.hoisted(() => ({ ran: [] as string[], signedIn: 0 }));

vi.mock("@birdwatch/factory-backend/api", () => ({
  api: { harnessSessions: {}, machines: {} },
  publicFunction: (name: string) =>
    ["board.me", "board.post", "files.finishUpload"].includes(name)
      ? {
          kind: name === "board.me" ? "query" : name === "board.post" ? "mutation" : "action",
          name,
        }
      : null,
}));

vi.mock("@birdwatch/factory-backend/auth", () => ({
  sessionFromHeaders: () => {
    backend.signedIn += 1;
    return Promise.resolve({ identity: { subject: "auth_ada" }, setCookies: [] });
  },
  identityFromHeaders: () => {
    backend.signedIn += 1;
    return Promise.resolve(null);
  },
}));

vi.mock("@birdwatch/factory-backend/rateLimits", () => ({
  chargeViewer: () => Promise.resolve(null),
}));

vi.mock("@birdwatch/factory-backend/functions", () => ({
  runFunction: (fn: { name: string }) => {
    backend.ran.push(fn.name);
    return Promise.resolve(null);
  },
  runMutation: () => Promise.resolve(null),
  runQuery: () => Promise.resolve(null),
}));

vi.mock("workflow/api", () => ({ start: () => Promise.resolve() }));
vi.mock("~/workflows/chat-turn", () => ({ chatTurn: () => {} }));
vi.mock("~/workflows/machine-check", () => ({ MACHINE_DELETED_MESSAGE: "Deleted." }));
vi.mock("~/harness/machines/config", () => ({ missingMachineConfig: () => [] }));
vi.mock("~/harness/machines/machine-redis", () => ({ readLogins: () => Promise.resolve({}) }));
vi.mock("~/harness/redis", () => ({}));

const OLD_BUILD = "dpl_old";
const SID = "0b6c5a52-2f7e-4a43-9a51-6c1f4f0f3e2d";

function rpc(name: string, kind: string, headers: Record<string, string> = {}) {
  return handleRpc(
    new Request("https://factory.test/api/rpc", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ kind, name, args: {}, origin: null }),
    }),
  );
}

beforeEach(() => {
  backend.ran = [];
  backend.signedIn = 0;
});

describe("isStaleBuild", () => {
  it("is stale only for another build, never for a missing one", () => {
    expect(isStaleBuild(OLD_BUILD, "dpl_new")).toBe(true);
    expect(isStaleBuild("dpl_new", "dpl_new")).toBe(false);
    expect(isStaleBuild(null, "dpl_new")).toBe(false);
    expect(isStaleBuild("", "dpl_new")).toBe(false);
  });
});

describe("a stale tab on /api/rpc", () => {
  it("answers 409 stale_client to a call from another build and runs nothing", async () => {
    const response = await rpc("board.post", "mutation", { "x-factory-build": OLD_BUILD });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      ok: false,
      error: {
        code: "stale_client",
        message: "A new version of Factory is ready. Reload the page.",
        status: 409,
      },
      build: BUILD_ID,
    });
    expect(backend.ran).toEqual([]);
    expect(backend.signedIn).toBe(0);
  });

  it("answers 409 to another build even for a function this build does not have", async () => {
    const response = await rpc("board.claim", "mutation", { "x-factory-build": OLD_BUILD });
    expect(response.status).toBe(409);
  });

  it("runs a call from this build, and a call with no build (older tabs)", async () => {
    expect((await rpc("board.me", "query", { "x-factory-build": BUILD_ID })).status).toBe(200);
    expect((await rpc("board.me", "query")).status).toBe(200);
    expect(backend.ran).toEqual(["board.me", "board.me"]);
  });

  it("lets an upload already on its way finish from another build", async () => {
    const response = await rpc("files.finishUpload", "action", { "x-factory-build": OLD_BUILD });
    expect(response.status).toBe(200);
    expect(backend.ran).toEqual(["files.finishUpload"]);
  });

  it("answers 404 with stale: true for an unknown function when the call names no build", async () => {
    const response = await rpc("board.claim", "mutation");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      ok: false,
      error: { code: "not_found", message: "No function named board.claim.", status: 404 },
      stale: true,
    });
    const current = await rpc("board.claim", "mutation", { "x-factory-build": BUILD_ID });
    expect(current.status).toBe(404);
    expect(await current.json()).not.toHaveProperty("stale");
  });
});

describe("a stale tab on /api/chat", () => {
  it("answers 409 stale_client before anything runs", async () => {
    const response = await handleChatApi(
      new Request(`https://factory.test/api/chat/sessions/${SID}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-factory-build": OLD_BUILD },
        body: JSON.stringify({ text: "hi" }),
      }),
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: {
        code: "stale_client",
        message: "A new version of Factory is ready. Reload the page.",
      },
      build: BUILD_ID,
    });
    expect(backend.signedIn).toBe(0);
  });

  it("serves a request from this build or with no build", async () => {
    const builds: Record<string, string>[] = [{ "x-factory-build": BUILD_ID }, {}];
    for (const headers of builds) {
      const response = await handleChatApi(
        new Request(`https://factory.test/api/chat/sessions/${SID}/events?after=0`, { headers }),
      );
      // Signed out in this test: the request got past the build check to the session check.
      expect(response.status).toBe(401);
    }
    expect(backend.signedIn).toBe(2);
  });
});
