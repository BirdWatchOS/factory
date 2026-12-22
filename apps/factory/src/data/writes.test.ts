import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { boardQueryKey } from "~/data/board-query";
import type { OptimisticLocalStore } from "~/data/local-store";
import { holdOptimistic, runWrite, writesRunning } from "~/data/writes";
import { api, type FunctionReturnType } from "~/lib/api";

const key = boardQueryKey(api.board.me, {});

function client(name: string) {
  const queryClient = new QueryClient();
  queryClient.setQueryData(key, {
    actor: "user:ana",
    principal: "user:ana",
    handle: "ana",
    name,
    email: "ana@example.com",
    role: "member" as const,
  });
  return queryClient;
}

const rename = (name: string) => (store: OptimisticLocalStore) => {
  const me = store.getQuery(api.board.me, {});
  if (me) store.setQuery(api.board.me, {}, { ...me, name });
};

describe("runWrite", () => {
  it("sends at once, shows the change while the write is on its way, and keeps it", async () => {
    const queryClient = client("Ana");
    let answer: (value: string) => void = () => {};
    let sent = false;
    const write = runWrite(queryClient, rename("Ana B"), () => {
      sent = true;
      return new Promise<string>((resolve) => (answer = resolve));
    });
    expect(sent).toBe(true);
    expect(writesRunning(queryClient)).toBe(true);
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(queryClient.getQueryData(key)?.name).toBe("Ana B");
    answer("done");
    await expect(write).resolves.toBe("done");
    expect(writesRunning(queryClient)).toBe(false);
    expect(queryClient.getQueryData(key)?.name).toBe("Ana B");
    // The server's results replace the optimistic ones on the next fetch.
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it("puts the earlier result back when the write fails", async () => {
    const queryClient = client("Ana");
    const write = runWrite(queryClient, rename("Ana B"), async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      throw new Error("refused");
    });
    await expect(write).rejects.toThrow("refused");
    expect(queryClient.getQueryData(key)?.name).toBe("Ana");
    expect(writesRunning(queryClient)).toBe(false);
  });

  it("holds a change shown before its write can go, then keeps it or puts it back", async () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const kept = client("Ana");
    const keep = holdOptimistic(kept, rename("Ana B"));
    await tick();
    expect(kept.getQueryData(key)?.name).toBe("Ana B");
    expect(writesRunning(kept)).toBe(true);
    keep(true);
    await tick();
    expect(writesRunning(kept)).toBe(false);
    expect(kept.getQueryData(key)?.name).toBe("Ana B");

    const putBack = client("Ana");
    const end = holdOptimistic(putBack, rename("Ana B"));
    await tick();
    end(false);
    await tick();
    expect(putBack.getQueryData(key)?.name).toBe("Ana");
    expect(writesRunning(putBack)).toBe(false);
  });

  it("leaves untouched queries alone", async () => {
    const queryClient = client("Ana");
    const other = boardQueryKey(api.board.boards, {});
    const boards: FunctionReturnType<typeof api.board.boards> = [];
    queryClient.setQueryData(other, boards);
    await runWrite(queryClient, rename("Ana B"), async () => "ok");
    expect(queryClient.getQueryData(other)).toBe(boards);
  });
});
