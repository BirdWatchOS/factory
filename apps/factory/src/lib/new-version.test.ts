import { describe, expect, it } from "vitest";

import {
  createNewVersion,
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
    expect(reloadedBefore(() => storage, "build-a")).toBe(false);
    expect(reloadOnce(() => storage, reload, "build-a")).toBe(true);
    expect(reloadedBefore(() => storage, "build-a")).toBe(true);
    expect(reloadOnce(() => storage, reload, "build-a")).toBe(false);
    expect(reloadOnce(() => storage, reload, "build-b")).toBe(true);
    expect(reloads).toBe(2);
  });

  it("does not reload without storage", () => {
    let reloads = 0;
    expect(reloadOnce(broken, () => reloads++, "b")).toBe(false);
    expect(reloadedBefore(broken, "b")).toBe(true);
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

/** A browser the test drives: visibility, the guard's storage and the watch callback. */
function fakeBrowser() {
  const storage = memoryStorage();
  const state = { hidden: false, reloads: 0, manual: 0, watching: 0, stopped: 0 };
  let check: () => void = () => {};
  const env: NewVersionEnv = {
    hidden: () => state.hidden,
    reloadedBefore: () => reloadedBefore(() => storage, "old"),
    reloadOnce: () =>
      reloadOnce(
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
  };
  return { env, state, storage, tick: () => check() };
}

describe("an out-of-date tab", () => {
  it("reloads at once when hidden, and only once for its build", () => {
    const browser = fakeBrowser();
    browser.state.hidden = true;
    const tab = createNewVersion(browser.env);
    expect(tab.isReady()).toBe(false);
    tab.note();
    expect(tab.isReady()).toBe(true);
    expect(browser.state.reloads).toBe(1);
    // The reload brought the same old build back: the next stale answer cannot reload again.
    const again = createNewVersion(browser.env);
    again.note();
    again.note();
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
    expect(browser.state.reloads).toBe(0);
  });

  it("stops checking once it may never reload, and Reload still works by hand", () => {
    const browser = fakeBrowser();
    browser.storage.setItem("factory:chunk-reload", "old");
    const tab = createNewVersion(browser.env);
    tab.note();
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
    expect(browser.state.reloads).toBe(0);
    clear();
    browser.tick();
    expect(browser.state.reloads).toBe(1);
  });
});
