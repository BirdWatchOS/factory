import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { call, callNow, callOnLeave } from "~/data/call";
import { api } from "~/lib/api";
import { BUILD_ID } from "~/lib/build";

/** The tab's out-of-date state (lib/new-version.ts), which the test reads and resets. */
const version = vi.hoisted(() => ({ ready: false, notes: 0, server: null as string | null }));
vi.mock("~/lib/new-version", () => ({
  newVersion: {
    note: (server?: string | null) => {
      version.ready = true;
      version.notes += 1;
      version.server = server ?? null;
    },
    isReady: () => version.ready,
  },
}));

/** The server behind /api/rpc: it gets each call's JSON body and returns the answer's JSON. */
const server = vi.fn();
const fetchStub = vi.fn(async (url: string, init: RequestInit) => {
  expect(url).toBe("/api/rpc");
  expect(init.method).toBe("POST");
  expect(new Headers(init.headers).get("x-factory-build")).toBe(BUILD_ID);
  const answer: unknown = await server(JSON.parse(String(init.body)));
  return answer instanceof Response ? answer : Response.json(answer);
});
vi.stubGlobal("fetch", fetchStub);
afterAll(() => {
  vi.unstubAllGlobals();
});

/** A server answer the test hands out by hand. */
function deferred() {
  let resolve: (value: unknown) => void = () => {};
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("call", () => {
  beforeEach(() => {
    server.mockReset();
    fetchStub.mockClear();
    version.ready = false;
    version.notes = 0;
    version.server = null;
  });

  it("returns the value and throws a board error with its code", async () => {
    server.mockResolvedValueOnce({ ok: true, value: null });
    await expect(call("query", api.board.me, {})).resolves.toBeNull();
    server.mockResolvedValueOnce({
      ok: false,
      error: { code: "not_found", message: "No such thread.", status: 404 },
    });
    const error: unknown = await call("query", api.board.thread, { board: "main", id: "9" }).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(BoardError);
    expect((error as BoardError).data.code).toBe("not_found");
    expect(server).toHaveBeenLastCalledWith({
      kind: "query",
      name: "board.thread",
      args: { board: "main", id: "9" },
      origin: null,
    });
  });

  it("throws a board error when the answer is not the API's JSON", async () => {
    server.mockResolvedValueOnce(new Response("<html>Bad gateway</html>", { status: 504 }));
    const error: unknown = await call("query", api.board.me, {}).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(BoardError);
    expect((error as BoardError).data).toMatchObject({ code: "internal", status: 504 });
  });

  it("throws a network board error when the request never reached the server", async () => {
    server.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const error: unknown = await call("mutation", api.board.labels, {
      board: "main",
      id: "12",
    }).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(BoardError);
    expect((error as BoardError).data).toMatchObject({
      code: "network",
      message: "Couldn't reach the server. Try again.",
    });
    vi.stubGlobal("navigator", { onLine: false });
    server.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const offline: unknown = await call("query", api.board.me, {}).catch(
      (thrown: unknown) => thrown,
    );
    vi.stubGlobal("navigator", globalThis.navigator);
    expect((offline as BoardError).data.message).toBe(
      "You're offline. Try again when you're back online.",
    );
  });

  it("sends writes one at a time, in order, even after a failure", async () => {
    const first = deferred();
    server.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ ok: true, value: "second" });
    const a = call("mutation", api.board.markInboxRead, { board: "main" });
    const b = call("mutation", api.board.markInboxRead, { board: "other" });
    await tick();
    expect(server).toHaveBeenCalledTimes(1);
    first.resolve({ ok: false, error: { code: "forbidden", message: "No.", status: 403 } });
    await expect(a).rejects.toThrow("No.");
    await expect(b).resolves.toBe("second");
    expect(server).toHaveBeenCalledTimes(2);
  });

  it("does not hold queries behind writes", async () => {
    const write = deferred();
    server.mockImplementation((body: { kind: string }) =>
      body.kind === "mutation" ? write.promise : Promise.resolve({ ok: true, value: [] }),
    );
    const sent = call("mutation", api.board.markInboxRead, { board: "main" });
    await expect(call("query", api.board.boards, {})).resolves.toEqual([]);
    write.resolve({ ok: true, value: null });
    await expect(sent).resolves.toBeNull();
  });

  it("sends upload calls at once, neither waiting for nor holding up the line of writes", async () => {
    const write = deferred();
    const start = deferred();
    let writes = 0;
    server.mockImplementation((body: { name: string }) =>
      body.name === "files.startUpload"
        ? start.promise
        : (writes += 1) === 1
          ? write.promise
          : Promise.resolve({ ok: true, value: "later" }),
    );
    const sent = call("mutation", api.board.markInboxRead, { board: "main" });
    const started = callNow("action", api.files.startUpload, {
      board: "main",
      name: "a.txt",
      type: "text/plain",
      size: 3,
    });
    await tick();
    expect(server).toHaveBeenCalledTimes(2);
    write.resolve({ ok: true, value: null });
    await expect(sent).resolves.toBeNull();
    // The next write goes out while the upload start is still waiting.
    await expect(call("mutation", api.board.markInboxRead, { board: "x" })).resolves.toBe("later");
    start.resolve({ ok: true, value: { id: "att_x", status: "pending" } });
    await expect(started).resolves.toMatchObject({ id: "att_x" });
  });

  it("marks the tab out of date on 409 stale_client and on a 404 that says stale", async () => {
    server.mockResolvedValueOnce(
      Response.json(
        {
          ok: false,
          error: { code: "stale_client", message: "A new version is ready.", status: 409 },
          build: "dpl_new",
        },
        { status: 409 },
      ),
    );
    const first: unknown = await call("query", api.board.me, {}).catch((thrown: unknown) => thrown);
    expect((first as BoardError).data).toMatchObject({ code: "stale_client", status: 409 });
    expect(version.notes).toBe(1);
    // The reload guard keys on the pair of the tab's build and the server's.
    expect(version.server).toBe("dpl_new");

    version.ready = false;
    server.mockResolvedValueOnce(
      Response.json(
        {
          ok: false,
          error: { code: "not_found", message: "No function named board.claim.", status: 404 },
          stale: true,
        },
        { status: 404 },
      ),
    );
    const second: unknown = await call("query", api.board.me, {}).catch(
      (thrown: unknown) => thrown,
    );
    // Not a "not found" page: the function is gone because the tab is out of date.
    expect((second as BoardError).data.code).toBe("stale_client");
    expect(version.notes).toBe(2);
  });

  it("refuses writes at once in an out-of-date tab, but still reads and uploads", async () => {
    version.ready = true;
    server.mockResolvedValue({ ok: true, value: null });
    const write: unknown = await call("mutation", api.board.markInboxRead, { board: "main" }).catch(
      (thrown: unknown) => thrown,
    );
    expect((write as BoardError).data.code).toBe("stale_client");
    expect(server).not.toHaveBeenCalled();
    await expect(call("query", api.board.me, {})).resolves.toBeNull();
    await expect(callNow("action", api.files.finishUpload, { id: "att_x" })).resolves.toBeNull();
    expect(server).toHaveBeenCalledTimes(2);
  });

  it("sends the build with a call made as the page goes away", () => {
    callOnLeave("mutation", api.files.discardUploads, { ids: ["att_x"] });
    expect(fetchStub).toHaveBeenCalledTimes(1);
  });
});
