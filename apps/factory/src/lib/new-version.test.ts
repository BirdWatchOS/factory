import { describe, expect, it } from "vitest";

import {
  createNewVersion,
  guardValue,
  type NewVersionEnv,
  reloadChoice,
  reloadedBefore,
  reloadOnce,
} from "~/lib/new-version";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, value),
  };
}

const broken = (): Storage => {
  throw new Error("blocked");
};

describe("reloadOnce", () => {
  it("reloads once per build", () => {
    const storage = memoryStorage();
    let reloads = 0;
    const reload = () => {
      reloads++;
    };
    expect(reloadedBefore("server", () => storage, "build-a")).toBe(false);
    expect(reloadOnce("server", () => storage, reload, "build-a")).toBe(true);
    expect(reloadedBefore("server", () => storage, "build-a")).toBe(true);
    expect(reloadOnce("server", () => storage, reload, "build-a")).toBe(false);
    expect(reloadOnce("server", () => storage, reload, "build-b")).toBe(true);
    expect(reloads).toBe(2);
  });

  it("reloads once per pair of the tab's build and the server's", () => {
    const storage = memoryStorage();
    let reloads = 0;
    const reload = () => {
      reloads++;
    };
    // A release switching over (or rolled back) refuses tab B from build A: one reload.
    expect(reloadOnce("build-a", () => storage, reload, "build-b")).toBe(true);
    expect(reloadOnce("build-a", () => storage, reload, "build-b")).toBe(false);
    // The next release, C, still gets its own reload for tab B.
    expect(reloadedBefore("build-c", () => storage, "build-b")).toBe(false);
    expect(reloadOnce("build-c", () => storage, reload, "build-b")).toBe(true);
    expect(reloads).toBe(2);
    expect(guardValue(null, "build-b")).toBe("build-b -> unknown");
  });

  it("does not reload without storage", () => {
    let reloads = 0;
    expect(reloadOnce(null, broken, () => reloads++, "b")).toBe(false);
    expect(reloadedBefore(null, broken, "b")).toBe(true);
    expect(reloads).toBe(0);
  });
});

describe("reloadChoice", () => {
  it("reloads only a hidden tab with nothing to lose", () => {
    expect(reloadChoice({ hidden: true, busy: false, reloadedBefore: false })).toBe("reload");
    expect(reloadChoice({ hidden: false, busy: false, reloadedBefore: false })).toBe("wait");
    expect(reloadChoice({ hidden: true, busy: true, reloadedBefore: false })).toBe("wait");
  });

  it("never reloads twice for one build", () => {
    expect(reloadChoice({ hidden: true, busy: false, reloadedBefore: true })).toBe("never");
  });
});

/**
 * A browser the test drives: visibility, the guard's storage, the watch callback and the later
 * tasks (`settle` runs them, as the browser does once the refused call has failed).
 */
function fakeBrowser() {
  const storage = memoryStorage();
  const state = { hidden: false, reloads: 0, manual: 0, watching: 0, stopped: 0 };
  let check: () => void = () => {};
  let queued: (() => void)[] = [];
  const env: NewVersionEnv = {
    hidden: () => state.hidden,
    reloadedBefore: (server) => reloadedBefore(server, () => storage, "old"),
    reloadOnce: (server) =>
      reloadOnce(
        server,
        () => storage,
        () => state.reloads++,
        "old",
      ),
    reloadNow: () => state.manual++,
    watch: (next) => {
      check = next;
      state.watching++;
      return () => state.stopped++;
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
  return { env, state, storage, settle, tick: () => check() };
}

describe("an out-of-date tab", () => {
  it("reloads at once when hidden, and only once for its build", () => {
    const browser = fakeBrowser();
    browser.state.hidden = true;
    const tab = createNewVersion(browser.env);
    expect(tab.isReady()).toBe(false);
    tab.note("new");
    expect(tab.isReady()).toBe(true);
    browser.settle();
    expect(browser.state.reloads).toBe(1);
    // The reload brought the same old build back: the next stale answer cannot reload again.
    const again = createNewVersion(browser.env);
    again.note("new");
    again.note("new");
    browser.settle();
    expect(browser.state.reloads).toBe(1);
    expect(again.isReady()).toBe(true);
  });

  it("waits while visible and reloads once the tab is hidden", () => {
    const browser = fakeBrowser();
    const tab = createNewVersion(browser.env);
    let heard = 0;
    tab.subscribe(() => heard++);
    tab.note();
    tab.note();
    browser.settle();
    expect(heard).toBe(1);
    expect(browser.state.watching).toBe(1);
    expect(browser.state.reloads).toBe(0);
    browser.state.hidden = true;
    browser.tick();
    expect(browser.state.reloads).toBe(1);
  });

  it("never reloads on its own while something would be lost, and saves drafts first", () => {
    const browser = fakeBrowser();
    browser.state.hidden = true;
    const tab = createNewVersion(browser.env);
    let busy = true;
    const order: string[] = [];
    tab.setGuards({ busy: () => busy, beforeReload: () => order.push("saved") });
    tab.note();
    browser.settle();
    browser.tick();
    expect(browser.state.reloads).toBe(0);
    // The upload finished and its file is in the saved draft.
    busy = false;
    browser.tick();
    expect(browser.state.reloads).toBe(1);
    expect(order).toEqual(["saved"]);
  });

  it("counts a guard that throws as busy", () => {
    const browser = fakeBrowser();
    browser.state.hidden = true;
    const tab = createNewVersion(browser.env);
    tab.setGuards({
      busy: () => {
        throw new Error("no store");
      },
      beforeReload: () => {},
    });
    tab.note();
    browser.settle();
    expect(browser.state.reloads).toBe(0);
  });

  it("stops checking once it may never reload, and Reload still works by hand", () => {
    const browser = fakeBrowser();
    browser.storage.setItem("factory:chunk-reload", guardValue("new", "old"));
    const tab = createNewVersion(browser.env);
    tab.note("new");
    browser.settle();
    expect(browser.state.stopped).toBe(1);
    expect(browser.state.reloads).toBe(0);
    tab.reloadNow();
    expect(browser.state.manual).toBe(1);
  });

  it("goes back to no guards when the guards are cleared", () => {
    const browser = fakeBrowser();
    browser.state.hidden = true;
    const tab = createNewVersion(browser.env);
    const clear = tab.setGuards({ busy: () => true, beforeReload: () => {} });
    tab.note();
    browser.settle();
    expect(browser.state.reloads).toBe(0);
    clear();
    browser.tick();
    expect(browser.state.reloads).toBe(1);
  });

  it("checks only after the refused call's own error handling has run", () => {
    const browser = fakeBrowser();
    browser.state.hidden = true;
    const tab = createNewVersion(browser.env);
    // The send's text is in memory only while its call fails; its error handling puts it back.
    let textBack = false;
    tab.setGuards({ busy: () => textBack, beforeReload: () => {} });
    tab.note("new");
    expect(browser.state.reloads).toBe(0);
    textBack = true;
    browser.settle();
    expect(browser.state.reloads).toBe(0);
  });

  it("waits while a hold is on, such as a chat send on its way", () => {
    const browser = fakeBrowser();
    browser.state.hidden = true;
    const tab = createNewVersion(browser.env);
    const release = tab.hold();
    tab.note("new");
    browser.settle();
    browser.tick();
    expect(browser.state.reloads).toBe(0);
    release();
    release();
    browser.tick();
    expect(browser.state.reloads).toBe(1);
  });

  it("reloads again for a later server build after it stopped for one", () => {
    const browser = fakeBrowser();
    browser.state.hidden = true;
    browser.storage.setItem("factory:chunk-reload", guardValue("rolled-back", "old"));
    const tab = createNewVersion(browser.env);
    tab.note("rolled-back");
    browser.settle();
    expect(browser.state.stopped).toBe(1);
    expect(browser.state.reloads).toBe(0);
    tab.note("next");
    expect(browser.state.watching).toBe(2);
    browser.settle();
    expect(browser.state.reloads).toBe(1);
  });
});
