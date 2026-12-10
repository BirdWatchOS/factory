import {
  environmentManager,
  focusManager,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Id } from "~/lib/api";

import { type ServerAccount, type ServerRead, serverStateOptions, settingsQ } from "./queries";

const MINUTE = 60_000;
/** When the server in these tests turned Ready. */
const READY_AT = Date.UTC(2026, 11, 10, 9, 0);
const id = "server-1" as Id<"codeServers">;
const mine = { id, mine: true, status: "ready", readyAt: READY_AT } as const;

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
    expiresAt: READY_AT + 30 * MINUTE,
  },
  problem: null,
};

function ok(github: ServerAccount = signedOut): ServerRead {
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

const unreachable: ServerRead = { reach: "unreachable", state: null };

describe("settingsQ.serverState", () => {
  it("is the state action, keyed by the server", () => {
    const { queryKey } = settingsQ.serverState(id);
    expect(queryKey[0]).toBe("convexAction");
    expect(queryKey[2]).toEqual({ id });
  });
});

const soon = READY_AT + 5 * MINUTE;
const later = READY_AT + 11 * MINUTE;

describe("serverStateOptions", () => {
  it("is on only for your own server while it is Ready", () => {
    expect(serverStateOptions(mine, later).enabled).toBe(true);
    expect(serverStateOptions({ ...mine, mine: false }, later).enabled).toBe(false);
    for (const status of [
      "creating",
      "setting_up",
      "starting",
      "stopping",
      "stopped",
      "deleting",
      "error",
    ] as const) {
      expect(serverStateOptions({ ...mine, status }, later).enabled).toBe(false);
    }
  });

  it("is always stale, tries once, and reads again when the window gets focus", () => {
    expect(serverStateOptions(mine, later)).toMatchObject({
      staleTime: 0,
      retry: false,
      refetchOnWindowFocus: true,
    });
  });

  it("keeps the action's cache key", () => {
    expect(serverStateOptions(mine, later).queryKey).toEqual(settingsQ.serverState(id).queryKey);
  });

  it("reads again on a timer by the card's clock", () => {
    const interval = (data: ServerRead | undefined, now: number) =>
      serverStateOptions(mine, now).refetchInterval({ state: { data } });
    expect(interval(ok(pending), later)).toBe(3000);
    expect(interval(ok(), soon)).toBe(false);
    expect(interval(unreachable, soon)).toBe(10_000);
    expect(interval(unreachable, later)).toBe(false);
    expect(interval(undefined, soon)).toBe(10_000);
    expect(interval(undefined, later)).toBe(false);
  });
});

// The options with the real TanStack Query, told that it runs in a browser: on a server it
// sets no timers and never retries, so nothing here would be tested.
describe("a server's state, read with these options", () => {
  /** Each read takes the next answer; the last one repeats. An Error is a read that fails. */
  function watch(
    server: Parameters<typeof serverStateOptions>[0],
    now: number,
    answers: (ServerRead | Error)[],
  ) {
    let next = 0;
    const read = vi.fn(async () => {
      const answer = answers[Math.min(next, answers.length - 1)];
      next += 1;
      if (answer instanceof Error) throw answer;
      return answer;
    });
    // The app's client has a default queryFn that calls Convex; this one stands in for it.
    const client = new QueryClient({ defaultOptions: { queries: { queryFn: read } } });
    // QueryClientProvider mounts the client, which is what makes it listen for window focus.
    client.mount();
    const observer = new QueryObserver(client, serverStateOptions(server, now));
    const unsubscribe = observer.subscribe(() => {});
    const stop = () => {
      unsubscribe();
      client.unmount();
    };
    return { read, client, observer, stop };
  }

  beforeEach(() => {
    vi.useFakeTimers({ now: later });
    environmentManager.setIsServer(() => false);
    focusManager.setFocused(true);
  });

  afterEach(() => {
    focusManager.setFocused(undefined);
    environmentManager.setIsServer(() => typeof window === "undefined");
    vi.useRealTimers();
  });

  it("is read once when the card appears, and not again on a timer when nothing is under way", async () => {
    const { read, observer, stop } = watch(mine, later, [ok()]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(observer.getCurrentResult().data).toEqual(ok());
    stop();
  });

  it("is never read for a server that is not yours, or not Ready", async () => {
    const other = watch({ ...mine, mine: false }, soon, [ok()]);
    const stopped = watch({ ...mine, status: "stopped" }, soon, [ok()]);
    await vi.advanceTimersByTimeAsync(60_000);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(other.read).not.toHaveBeenCalled();
    expect(stopped.read).not.toHaveBeenCalled();
    other.stop();
    stopped.stop();
  });

  it("is read when a stopped server turns Ready", async () => {
    const { read, observer, stop } = watch({ ...mine, status: "starting" }, soon, [ok()]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).not.toHaveBeenCalled();
    // The card renders again with the server's new status.
    observer.setOptions(serverStateOptions(mine, soon));
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledTimes(1);
    stop();
  });

  it("does not try a failed read again", async () => {
    const { read, observer, stop } = watch(mine, later, [new Error("The server did not answer.")]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(observer.getCurrentResult()).toMatchObject({ isError: true, data: undefined });
    stop();
  });

  it("is read again when the window gets focus", async () => {
    const { read, stop } = watch(mine, later, [ok()]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledTimes(1);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(read).toHaveBeenCalledTimes(2);
    stop();
  });

  it("is read every 3 seconds while a sign-in waits, and stops once it is done", async () => {
    const { read, observer, stop } = watch(mine, later, [ok(pending), ok(pending), ok(signedIn)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2999);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(observer.getCurrentResult().data).toEqual(ok(signedIn));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(3);
    stop();
  });

  it("keeps the waiting sign-in, and its timer, when one read gets no answer", async () => {
    const { read, observer, stop } = watch(mine, later, [
      ok(pending),
      unreachable,
      ok(pending),
      ok(signedIn),
    ]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(3000);
    expect(read).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().data).toMatchObject(ok(pending));
    await vi.advanceTimersByTimeAsync(3000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(observer.getCurrentResult().data).toEqual(ok(pending));
    await vi.advanceTimersByTimeAsync(3000);
    expect(observer.getCurrentResult().data).toEqual(ok(signedIn));
    stop();
  });

  it("reads again soon when a read gets no answer, also when nothing was under way", async () => {
    const { read, client, observer, stop } = watch(mine, later, [ok(), unreachable, ok()]);
    await vi.advanceTimersByTimeAsync(0);
    void client.invalidateQueries();
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().data).toMatchObject(ok());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(observer.getCurrentResult().data).toEqual(ok());
    stop();
  });

  it("says the server is gone after four reads in a row without an answer, and stops", async () => {
    const { read, observer, stop } = watch(mine, later, [ok(pending), unreachable]);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(9000);
    expect(read).toHaveBeenCalledTimes(4);
    expect(observer.getCurrentResult().data).toMatchObject(ok(pending));
    await vi.advanceTimersByTimeAsync(3000);
    expect(read).toHaveBeenCalledTimes(5);
    expect(observer.getCurrentResult().data).toEqual(unreachable);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(5);
    stop();
  });

  it("is read every 10 seconds until T3 Code gives its project list", async () => {
    const starting = ok();
    if (starting.state) starting.state.projectsError = "starting";
    const { read, observer, stop } = watch(mine, later, [starting, starting, ok()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(read).toHaveBeenCalledTimes(3);
    expect(observer.getCurrentResult().data).toEqual(ok());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(3);
    stop();
  });

  it("keeps its 3 second timer when the card renders again in between", async () => {
    const { read, observer, stop } = watch(mine, later, [ok(pending)]);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    // A render every second hands over new options each time; the timer must not start over.
    for (let second = 1; second <= 3; second += 1) {
      await vi.advanceTimersByTimeAsync(1000);
      observer.setOptions(serverStateOptions(mine, later));
    }
    expect(read).toHaveBeenCalledTimes(2);
    stop();
  });

  it("is read every 10 seconds while a server that just turned Ready does not answer", async () => {
    const { read, observer, stop } = watch(mine, soon, [unreachable]);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(3);
    // The card's clock passes 10 minutes after Ready: the card renders again, and the timer stops.
    observer.setOptions(serverStateOptions(mine, READY_AT + 10 * MINUTE));
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(read).toHaveBeenCalledTimes(3);
    stop();
  });

  it("keeps reading every 10 seconds when the reads of a server that just turned Ready fail", async () => {
    const { read, stop } = watch(mine, soon, [new Error("The server did not answer."), ok()]);
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(2);
    // It answered: nothing is under way, so the timer stops.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).toHaveBeenCalledTimes(2);
    stop();
  });

  it("is not read on a timer while the window is in the background", async () => {
    const { read, stop } = watch(mine, later, [ok(pending)]);
    await vi.advanceTimersByTimeAsync(0);
    focusManager.setFocused(false);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(read).toHaveBeenCalledTimes(1);
    stop();
  });
});
