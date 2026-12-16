import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { call } from "~/data/call";
import { api } from "~/lib/api";

/** The server behind /api/rpc: it gets each call's JSON body and returns the answer's JSON. */
const server = vi.fn();
const fetchStub = vi.fn(async (url: string, init: RequestInit) => {
  expect(url).toBe("/api/rpc");
  expect(init.method).toBe("POST");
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
});
