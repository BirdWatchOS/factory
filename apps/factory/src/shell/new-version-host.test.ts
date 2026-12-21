import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";

import { createNewVersion, type NewVersionEnv } from "~/lib/new-version";
import { reloadWouldLose } from "~/shell/new-version-host";

/** A hidden tab whose guard has never reloaded it. Later tasks run when the test says so. */
function hiddenTab() {
  const state = { reloads: 0 };
  let check: () => void = () => {};
  let queued: (() => void)[] = [];
  const env: NewVersionEnv = {
    hidden: () => true,
    reloadedBefore: () => false,
    reloadOnce: () => {
      state.reloads++;
      return true;
    },
    reloadNow: () => {},
    watch: (next) => {
      check = next;
      return () => {};
    },
    later: (run) => {
      queued.push(run);
    },
  };
  const settle = () => {
    const runs = queued;
    queued = [];
    for (const run of runs) run();
  };
  return { tab: createNewVersion(env), state, settle, tick: () => check() };
}

describe("reloadWouldLose", () => {
  it("keeps a hidden out-of-date tab from reloading while a write is on its way", async () => {
    const queryClient = new QueryClient();
    let answer: (value: unknown) => void = () => {};
    const answered = new Promise<unknown>((resolve) => {
      answer = resolve;
    });
    // A post on its way: the message box already cleared its draft, so its text is only here.
    const post = queryClient.getMutationCache().build(queryClient, {
      mutationKey: ["post", "main"],
      mutationFn: () => answered,
    });
    const sent = post.execute({ text: "Hello" });
    expect(queryClient.isMutating()).toBe(1);

    const { tab, state, settle, tick } = hiddenTab();
    tab.setGuards({
      busy: () => reloadWouldLose(queryClient, () => false),
      beforeReload: () => {},
    });
    tab.note("new");
    settle();
    tick();
    expect(state.reloads).toBe(0);

    answer(null);
    await sent;
    expect(reloadWouldLose(queryClient, () => false)).toBe(false);
    tick();
    expect(state.reloads).toBe(1);
  });

  it("counts a refused send and typed text", async () => {
    const queryClient = new QueryClient();
    const post = queryClient.getMutationCache().build(queryClient, {
      mutationKey: ["post", "main"],
      mutationFn: () => Promise.reject(new Error("refused")),
    });
    await post.execute({ text: "Hello" }).catch(() => {});
    expect(reloadWouldLose(queryClient, () => false)).toBe(true);
    expect(reloadWouldLose(new QueryClient(), () => true)).toBe(true);
    expect(reloadWouldLose(new QueryClient(), () => false)).toBe(false);
  });
});
