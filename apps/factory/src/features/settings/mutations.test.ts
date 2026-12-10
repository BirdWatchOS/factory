import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "~/lib/api";

const h = vi.hoisted(() => ({
  /** Stands in for every Convex action: what the server answers. */
  action: vi.fn(),
}));

vi.mock("@convex-dev/react-query", async (original) => ({
  ...(await original<typeof import("@convex-dev/react-query")>()),
  useConvexAction: () => h.action,
}));

import { withAccount } from "./code-servers";
import { updateServerState, useCancelSignIn, useSignOut } from "./mutations";
import { type ServerAccount, type ServerRead, serverStateOptions, settingsQ } from "./queries";

const id = "server-1" as Id<"codeServers">;
const otherId = "server-2" as Id<"codeServers">;
const READY_AT = Date.UTC(2026, 11, 10, 9, 0);

const signedOut: ServerAccount = { status: "signed_out", login: null, signIn: null, problem: null };
const signedIn: ServerAccount = { status: "signed_in", login: "toan", signIn: null, problem: null };
const pending: ServerAccount = {
  status: "pending",
  login: null,
  signIn: {
    id: "sign-in-1",
    url: "https://github.com/login/device",
    code: "ABCD-1234",
    needsCode: false,
    expiresAt: READY_AT + 75 * 60_000,
  },
  problem: null,
};

function ok(github: ServerAccount): ServerRead {
  return {
    reach: "ok",
    state: {
      environmentId: "env-1",
      accounts: { github, claude: signedOut, codex: signedOut },
      projects: [],
      projectsError: null,
    },
  };
}

/** An answer that the test gives when it chooses. */
function deferred<Value>() {
  let resolve: (value: Value) => void = () => {};
  const promise = new Promise<Value>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** A card's read of server-1, with a stand-in for the Convex call: one answer per read. */
function card() {
  const reads: ReturnType<typeof deferred<ServerRead>>[] = [];
  const read = vi.fn(() => {
    const next = deferred<ServerRead>();
    reads.push(next);
    return next.promise;
  });
  const client = new QueryClient({ defaultOptions: { queries: { queryFn: read } } });
  const observer = new QueryObserver(
    client,
    serverStateOptions(
      { id, mine: true, status: "ready", readyAt: READY_AT },
      READY_AT + 60 * 60_000,
    ),
  );
  const stop = observer.subscribe(() => {});
  const cached = () => client.getQueryData<ServerRead>(settingsQ.serverState(id).queryKey);
  const answer = async (index: number, value: ServerRead) => {
    reads[index]?.resolve(value);
    await vi.advanceTimersByTimeAsync(0);
  };
  return { read, client, observer, stop, cached, answer };
}

/** What a hook returns in a component under this client. */
function hookIn<Result>(client: QueryClient, useHook: () => Result): Result {
  const results: Result[] = [];
  const Probe = () => {
    results.push(useHook());
    return null;
  };
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(Probe)));
  return results[0] as Result;
}

beforeEach(() => {
  h.action.mockReset();
  vi.useFakeTimers({ now: READY_AT + 60 * 60_000 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("updateServerState", () => {
  it("puts the action's answer into the cached state at once, then reads the state again", async () => {
    const { read, client, stop, cached, answer } = card();
    await answer(0, ok(signedOut));
    expect(cached()).toEqual(ok(signedOut));

    updateServerState(client, id, (current) => withAccount(current, "github", signedIn));
    expect(cached()).toEqual(ok(signedIn));
    expect(read).toHaveBeenCalledTimes(2);

    await answer(1, ok(signedIn));
    expect(cached()).toEqual(ok(signedIn));
    stop();
  });

  it("drops a read that was on its way with older news", async () => {
    const { read, client, observer, stop, cached, answer } = card();
    await answer(0, ok(signedOut));
    // A timer's read leaves just before the action answers.
    void observer.refetch();
    expect(read).toHaveBeenCalledTimes(2);

    updateServerState(client, id, (current) => withAccount(current, "github", signedIn));
    expect(read).toHaveBeenCalledTimes(3);

    // The older read comes back from before the sign-in: it must not win.
    await answer(1, ok(signedOut));
    expect(cached()).toEqual(ok(signedIn));

    await answer(2, ok(signedIn));
    expect(cached()).toEqual(ok(signedIn));
    stop();
  });

  it("only reads again when the action failed", async () => {
    const { read, client, stop, cached, answer } = card();
    await answer(0, ok(signedOut));

    updateServerState(client, id);
    expect(cached()).toEqual(ok(signedOut));
    expect(read).toHaveBeenCalledTimes(2);
    stop();
  });

  it("changes nothing for a server that has no state in the cache", async () => {
    const { read, client, stop, answer } = card();
    await answer(0, ok(signedOut));
    const change = vi.fn((current: ServerRead) => current);

    updateServerState(client, otherId, change);
    expect(change).not.toHaveBeenCalled();
    expect(client.getQueryData(settingsQ.serverState(otherId).queryKey)).toBeUndefined();
    // The other server's card is left alone.
    expect(read).toHaveBeenCalledTimes(1);
    stop();
  });

  it("leaves a read without a state as it is", async () => {
    const { client, stop, cached, answer } = card();
    const old: ServerRead = { reach: "old", state: null };
    await answer(0, old);

    updateServerState(client, id, (current) => withAccount(current, "github", signedIn));
    expect(cached()).toEqual(old);
    stop();
  });
});

describe("useCancelSignIn", () => {
  it("shows the account as signed out at once, whatever an older read says", async () => {
    const { read, client, observer, stop, cached, answer } = card();
    await answer(0, ok(pending));
    // The timer's read leaves just before Cancel is pressed.
    void observer.refetch();
    expect(read).toHaveBeenCalledTimes(2);

    const stopped = deferred<ServerAccount>();
    h.action.mockReturnValue(stopped.promise);
    hookIn(client, useCancelSignIn).mutate({ id, kind: "github" });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.action).toHaveBeenCalledWith({ id, kind: "github" });
    expect(cached()).toEqual(ok(signedOut));

    // That read comes back from before the cancel: it must not win.
    await answer(1, ok(pending));
    expect(cached()).toEqual(ok(signedOut));
    expect(read).toHaveBeenCalledTimes(2);

    stopped.resolve(signedOut);
    await vi.advanceTimersByTimeAsync(0);
    expect(cached()).toEqual(ok(signedOut));
    expect(read).toHaveBeenCalledTimes(3);
    stop();
  });

  it("reads the state again when the sign-in could not be stopped", async () => {
    const { read, client, stop, cached, answer } = card();
    await answer(0, ok(pending));
    h.action.mockRejectedValue(new Error("The server did not answer."));
    hookIn(client, useCancelSignIn).mutate({ id, kind: "github" });
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    await answer(1, ok(pending));
    expect(cached()).toEqual(ok(pending));
    stop();
  });
});

describe("useSignOut", () => {
  const { queryKey } = settingsQ.serverRepos(id);
  const repos = {
    repos: [{ repo: "toan/private", private: true, description: null, pushedAt: null }],
    more: false,
  };

  it("forgets the account's repos, also when the answer was lost", async () => {
    for (const answer of [
      () => Promise.resolve(signedOut),
      () => Promise.reject(new Error("The server did not answer.")),
    ]) {
      const { client, stop } = card();
      client.setQueryData(queryKey, repos);
      h.action.mockImplementation(answer);
      hookIn(client, useSignOut).mutate({ id, kind: "github" });
      await vi.advanceTimersByTimeAsync(0);
      expect(client.getQueryData(queryKey)).toBeUndefined();
      stop();
    }
  });

  it("keeps the repos when a coding agent is signed out", async () => {
    const { client, stop } = card();
    client.setQueryData(queryKey, repos);
    h.action.mockResolvedValue(signedOut);
    hookIn(client, useSignOut).mutate({ id, kind: "codex" });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.action).toHaveBeenCalledWith({ id, kind: "codex" });
    expect(client.getQueryData(queryKey)).toEqual(repos);
    stop();
  });
});
