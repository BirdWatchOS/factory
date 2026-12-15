import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { call } from "~/data/call";
import { api } from "~/lib/api";

const { callFunction } = vi.hoisted(() => ({ callFunction: vi.fn() }));
vi.mock("~/server/rpc", () => ({ callFunction }));

/** A server answer the test hands out by hand. */
function deferred() {
  let resolve: (value: unknown) => void = () => {};
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("call", () => {
  beforeEach(() => {
    callFunction.mockReset();
  });

  it("returns the value and throws a board error with its code", async () => {
    callFunction.mockResolvedValueOnce({ ok: true, value: null });
    await expect(call("query", api.board.me, {})).resolves.toBeNull();
    callFunction.mockResolvedValueOnce({
      ok: false,
      error: { code: "not_found", message: "No such thread.", status: 404 },
    });
    const error: unknown = await call("query", api.board.thread, { board: "main", id: "9" }).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(BoardError);
    expect((error as BoardError).data.code).toBe("not_found");
    expect(callFunction).toHaveBeenLastCalledWith({
      data: {
        kind: "query",
        name: "board.thread",
        args: { board: "main", id: "9" },
        origin: null,
      },
    });
  });

  it("sends writes one at a time, in order, even after a failure", async () => {
    const first = deferred();
    callFunction
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce({ ok: true, value: "second" });
    const a = call("mutation", api.board.markInboxRead, { board: "main" });
    const b = call("mutation", api.board.markInboxRead, { board: "other" });
    await tick();
    expect(callFunction).toHaveBeenCalledTimes(1);
    first.resolve({ ok: false, error: { code: "forbidden", message: "No.", status: 403 } });
    await expect(a).rejects.toThrow("No.");
    await expect(b).resolves.toBe("second");
    expect(callFunction).toHaveBeenCalledTimes(2);
  });

  it("does not hold queries behind writes", async () => {
    const write = deferred();
    callFunction.mockImplementation(({ data }: { data: { kind: string } }) =>
      data.kind === "mutation" ? write.promise : Promise.resolve({ ok: true, value: [] }),
    );
    const sent = call("mutation", api.board.markInboxRead, { board: "main" });
    await expect(call("query", api.board.boards, {})).resolves.toEqual([]);
    write.resolve({ ok: true, value: null });
    await expect(sent).resolves.toBeNull();
  });
});
