import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  FIND_WAIT_MS,
  findEntry,
  findLost,
  findNavigation,
  findNow,
  findPopState,
  findQuery,
  findSeen,
  findStart,
  findTyped,
  findWrote,
  listenFindBox,
  queryOf,
  resetFindBoxes,
  seeFind,
  typeFind,
  wroteFind,
} from "./find-box";

const BOARD = "main";
const PATH = "/board/main/tasks";

/** A small seeded random, so every run of a test types the same way. */
function random(seed: number) {
  let value = seed;
  return () => {
    value = (value * 1103515245 + 12345) % 2147483648;
    return value / 2147483648;
  };
}

/**
 * Types `word` one letter every `perKey` ms into the board's find box, wired as the toolbar
 * wires it: the box writes FIND_WAIT_MS after the last key; a write changes the window's address
 * at once (history.replaceState), and the page renders it `lag` ms later. Meanwhile renders
 * started earlier show older q values the box wrote, out of order, and halfway through the page mounts
 * again from an old q. Each render's q goes through seeFind, as the toolbar's effect does, and a
 * lost write is written again (findLost). Returns every text the box showed, and the end state.
 */
function typeWord(word: string, perKey: number, lag: number, seed: number, start?: string) {
  resetFindBoxes();
  vi.useFakeTimers();
  const next = random(seed);
  findEntry(BOARD, PATH, start);
  let windowQ = start;
  const written: (string | undefined)[] = [start];
  const shown: string[] = [];
  const look = () => shown.push(findNow(BOARD)!.text);
  const render = (q: string | undefined) => {
    seeFind(BOARD, q);
    const state = findNow(BOARD)!;
    if (findLost(state, windowQ)) windowQ = findQuery(state.text);
    look();
  };
  const write = (q: string | undefined) => {
    windowQ = q;
    written.push(q);
    setTimeout(() => render(q), lag);
    // A render started earlier shows an older q, late, at some point.
    const old = written[Math.floor(next() * written.length)];
    setTimeout(() => render(old), Math.floor(next() * (lag + 900)));
  };
  const typed = (start ?? "") + word;
  for (let index = 0; index < word.length; index++) {
    const value = typed.slice(0, (start ?? "").length + index + 1);
    setTimeout(() => {
      typeFind(BOARD, PATH, value, write);
      look();
    }, index * perKey);
  }
  // The page mounts again halfway, from the oldest q it knew.
  setTimeout(
    () => {
      findEntry(BOARD, PATH, start);
      render(start);
    },
    Math.floor((word.length * perKey) / 2),
  );
  vi.advanceTimersByTime(word.length * perKey + FIND_WAIT_MS + lag + 2000);
  vi.useRealTimers();
  return { shown, state: findNow(BOARD)!, windowQ, typed };
}

/** True when the box never went back to a shorter text while typing went forward. */
function onlyGrew(shown: readonly string[]) {
  return shown.every((text, index) => index === 0 || text.length >= shown[index - 1]!.length);
}

/** A write the test makes itself, with wroteFind. */
const noWrite = () => {};

beforeEach(() => resetFindBoxes());

describe("find box", () => {
  it.each([60, 150, 250, 300, 350, 450, 600])(
    "keeps every letter typed %i ms apart, with late, out-of-order and older renders",
    (perKey) => {
      for (const lag of [0, 30, 120, 300, 700]) {
        for (const [seed, word] of [
          [1, "bulk"],
          [2, "regress"],
          [3, "e2e-p6-a bu"],
        ] as const) {
          const run = typeWord(word, perKey, lag, seed);
          expect(onlyGrew(run.shown), `${word}, ${perKey} ms a key, ${lag} ms late`).toBe(true);
          expect(run.state.text).toBe(word);
          expect(run.windowQ).toBe(word);
        }
      }
    },
  );

  it("keeps spaces and part words typed after a value already in the URL", () => {
    const run = typeWord(" bu", 300, 120, 4, "e2e-p5-a");
    expect(onlyGrew(run.shown)).toBe(true);
    expect(run.state.text).toBe("e2e-p5-a bu");
    expect(run.windowQ).toBe("e2e-p5-a bu");
  });

  it("keeps the text when a render shows an older write after newer typing", () => {
    // q=b written at 315 ms; "bu" and "bul" typed; a late render shows b at 1581 ms.
    let state = findWrote(findTyped(findStart(undefined), "b"), "b");
    state = findTyped(state, "bul");
    expect(findSeen(state, "b").text).toBe("bul");
    expect(findSeen(state, undefined).text).toBe("bul");
    state = findWrote(state, "bul");
    // The written values stay known after the URL caught up, so a later old render changes nothing.
    state = findSeen(state, "bul");
    expect(findSeen(state, "b")).toBe(state);
  });

  it("keeps the text when the page mounts again mid-typing", () => {
    findEntry(BOARD, PATH, undefined);
    typeFind(BOARD, PATH, "re", noWrite);
    wroteFind(BOARD, "re");
    typeFind(BOARD, PATH, "regres", noWrite);
    // The page mounts again and renders with the q of its own address.
    expect(findEntry(BOARD, PATH, "re").text).toBe("regres");
    seeFind(BOARD, "re");
    expect(findNow(BOARD)!.text).toBe("regres");
  });

  it("takes a q it never wrote from a render", () => {
    findEntry(BOARD, PATH, "bug");
    typeFind(BOARD, PATH, "bugs", noWrite);
    seeFind(BOARD, "design");
    expect(findNow(BOARD)).toEqual({ text: "design", own: ["design"] });
  });

  it("follows Back, also to a q it wrote", () => {
    // Typed "bug" (one entry), added a filter (a new entry), typed "design", then Back.
    findEntry(BOARD, PATH, undefined);
    typeFind(BOARD, PATH, "bug", noWrite);
    wroteFind(BOARD, "bug");
    findNavigation(`${PATH}?q=bug`, `${PATH}?q=bug&blocked=1`, true);
    typeFind(BOARD, PATH, "design", noWrite);
    wroteFind(BOARD, "design");
    findPopState(PATH, "?q=bug");
    expect(findNow(BOARD)).toEqual({ text: "bug", own: ["bug"] });
    // The render of the entry Back brought changes nothing.
    seeFind(BOARD, "bug");
    expect(findNow(BOARD)!.text).toBe("bug");
    findPopState(PATH, "");
    expect(findNow(BOARD)!.text).toBe("");
  });

  it("follows Back while a write is still waiting", () => {
    findEntry(BOARD, PATH, "bug");
    typeFind(BOARD, PATH, "bugs", noWrite);
    findPopState(PATH, "?view=all");
    expect(findNow(BOARD)!.text).toBe("");
  });

  it("keeps the text across a filter change, and writes it again if the URL lost it", () => {
    findEntry(BOARD, PATH, undefined);
    typeFind(BOARD, PATH, "bul", noWrite);
    wroteFind(BOARD, "bul");
    typeFind(BOARD, PATH, "bulk", noWrite);
    wroteFind(BOARD, "bulk");
    // A filter that was on its way when "bulk" was written lands with q=bul.
    findNavigation(`${PATH}?q=bul`, `${PATH}?q=bul&blocked=1`, true);
    seeFind(BOARD, "bul");
    const state = findNow(BOARD)!;
    expect(state.text).toBe("bulk");
    expect(findLost(state, "bul")).toBe(true);
    expect(findLost(state, "bulk")).toBe(false);
  });

  it("does not write again a text still waiting for its first write", () => {
    const state = findTyped(findWrote(findStart(undefined), "bu"), "bug");
    expect(findLost(state, "bu")).toBe(false);
  });

  it("takes the q of a link, also on the page", () => {
    findEntry(BOARD, PATH, undefined);
    typeFind(BOARD, PATH, "bu", noWrite);
    wroteFind(BOARD, "bu");
    typeFind(BOARD, PATH, "bug", noWrite);
    findNavigation(`${PATH}?q=bu`, `${PATH}?q=bu`, false);
    expect(findNow(BOARD)!.text).toBe("bu");
    // The sidebar's Tasks: a link with no q clears the box.
    findNavigation(`${PATH}?q=bu`, PATH, false);
    expect(findNow(BOARD)!.text).toBe("");
  });

  it("takes a q the box never wrote from a navigation that keeps the search", () => {
    findEntry(BOARD, PATH, "bug");
    findNavigation(`${PATH}?q=bug`, `${PATH}?q=design`, true);
    expect(findNow(BOARD)!.text).toBe("design");
  });

  it("starts again from the URL after the page was left", () => {
    findEntry(BOARD, PATH, undefined);
    typeFind(BOARD, PATH, "bug", noWrite);
    wroteFind(BOARD, "bug");
    findNavigation(`${PATH}?q=bug`, "/board/main/inbox", false);
    expect(findNow(BOARD)).toBeNull();
    expect(findEntry(BOARD, PATH, "design").text).toBe("design");
    // A link from elsewhere to the page brings its q, also one the box wrote before.
    findNavigation("/board/main/inbox", `${PATH}?q=bug`, false);
    expect(findNow(BOARD)!.text).toBe("bug");
  });

  it("keeps a key typed while a navigation away is on its way", () => {
    findEntry(BOARD, PATH, "bug");
    findNavigation(`${PATH}?q=bug`, "/board/main/inbox", false);
    expect(findNow(BOARD)).toBeNull();
    // The page still shows: the key starts the box again from the URL and stays.
    typeFind(BOARD, PATH, "bugs", noWrite);
    expect(findNow(BOARD)!.text).toBe("bugs");
    expect(findNow(BOARD)!.own).toEqual([undefined]);
  });

  it("drops a waiting write once the window shows another page", () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { location: { pathname: PATH, search: "?q=bug" } });
    const writes: (string | undefined)[] = [];
    findEntry(BOARD, PATH, "bug");
    typeFind(BOARD, PATH, "bugs", (q) => writes.push(q));
    vi.stubGlobal("window", { location: { pathname: "/board/main/inbox", search: "" } });
    vi.advanceTimersByTime(FIND_WAIT_MS);
    expect(writes).toEqual([]);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("hears Back and Forward before Next.js does, so Back to an earlier search keeps that search", () => {
    const location = { pathname: PATH, search: "?q=regress&view=all" };
    const added: { type: string; listener: () => void; options: unknown }[] = [];
    vi.stubGlobal("window", {
      location,
      addEventListener: (type: string, listener: () => void, options: unknown) =>
        added.push({ type, listener, options }),
    });
    listenFindBox();
    const popstate = added.find((entry) => entry.type === "popstate");
    expect(popstate?.options).toEqual({ capture: true });

    // Typed "bulk", picked All, then typed "regress": the box wrote both.
    findEntry(BOARD, PATH, undefined);
    wroteFind(BOARD, "bulk");
    typeFind(BOARD, PATH, "regress", noWrite);
    wroteFind(BOARD, "regress");
    // Back lands on the entry with q=bulk. The capture listener runs first...
    location.search = "?q=bulk";
    popstate!.listener();
    // ...so Next.js's render of that entry is a change from outside, not the URL catching up.
    seeFind(BOARD, "bulk");
    expect(findNow(BOARD)!.text).toBe("bulk");
    expect(findLost(findNow(BOARD)!, "bulk")).toBe(false);
    vi.unstubAllGlobals();
  });

  describe("tells Back and Forward by the history entry's key", () => {
    const entry = { key: "A" };
    const stub = () =>
      vi.stubGlobal("window", {
        location: { pathname: PATH, search: "" },
        navigation: { currentEntry: entry },
      });

    it("brings an earlier entry's q back, though the box once wrote it, and writes nothing over it", () => {
      entry.key = "A";
      stub();
      findEntry(BOARD, PATH, undefined);
      typeFind(BOARD, PATH, "bulk", noWrite);
      wroteFind(BOARD, "bulk");
      // Picking All pushes a new entry, which is the box's own.
      findNavigation(`${PATH}?q=bulk`, `${PATH}?q=bulk&view=all`, true);
      entry.key = "B";
      seeFind(BOARD, "bulk");
      typeFind(BOARD, PATH, "regress", noWrite);
      wroteFind(BOARD, "regress");
      expect(findNow(BOARD)!.text).toBe("regress");
      // Back: Next.js renders entry A (q=bulk) before any popstate listener of ours runs.
      entry.key = "A";
      seeFind(BOARD, "bulk");
      expect(findNow(BOARD)!.text).toBe("bulk");
      expect(findLost(findNow(BOARD)!, "bulk")).toBe(false);
      // Forward again.
      entry.key = "B";
      seeFind(BOARD, "regress");
      expect(findNow(BOARD)!.text).toBe("regress");
      vi.unstubAllGlobals();
    });

    it("keeps what is typed while a filter's navigation lands on its new entry with an older q", () => {
      entry.key = "A";
      stub();
      findEntry(BOARD, PATH, undefined);
      typeFind(BOARD, PATH, "b", noWrite);
      wroteFind(BOARD, "b");
      typeFind(BOARD, PATH, "bu", noWrite);
      wroteFind(BOARD, "bu");
      findNavigation(`${PATH}?q=bu`, `${PATH}?q=bu&status=todo`, true);
      typeFind(BOARD, PATH, "bul", noWrite);
      entry.key = "C";
      seeFind(BOARD, "bu");
      expect(findNow(BOARD)!.text).toBe("bul");
      vi.unstubAllGlobals();
    });

    it("works as before without the Navigation API", () => {
      vi.stubGlobal("window", { location: { pathname: PATH, search: "" } });
      findEntry(BOARD, PATH, undefined);
      typeFind(BOARD, PATH, "b", noWrite);
      wroteFind(BOARD, "b");
      typeFind(BOARD, PATH, "bulk", noWrite);
      // A late render with a q the box wrote is the URL catching up.
      seeFind(BOARD, "b");
      expect(findNow(BOARD)!.text).toBe("bulk");
      vi.unstubAllGlobals();
    });
  });

  it("ends the typing session when Back leaves the page", () => {
    findEntry(BOARD, PATH, "bug");
    findPopState("/board/main", "");
    expect(findNow(BOARD)).toBeNull();
  });

  it("leaves other pages' navigations alone", () => {
    findEntry(BOARD, PATH, "bug");
    typeFind(BOARD, PATH, "bugs", noWrite);
    findNavigation("/board/main/inbox", "/board/main/c/eng", false);
    expect(findNow(BOARD)!.text).toBe("bugs");
  });

  it("clears with Escape: the empty write is the box's own", () => {
    findEntry(BOARD, PATH, "bug");
    typeFind(BOARD, PATH, "", noWrite);
    wroteFind(BOARD, undefined);
    seeFind(BOARD, "bug");
    expect(findNow(BOARD)!.text).toBe("");
    seeFind(BOARD, undefined);
    expect(findNow(BOARD)!.text).toBe("");
  });

  it("writes nothing new when the URL already shows the text", () => {
    const state = findStart("bug");
    expect(findWrote(state, "bug")).toBe(state);
    expect(findSeen(findTyped(state, "bug "), "bug").text).toBe("bug ");
  });

  it("reads q as the Tasks page does", () => {
    expect(queryOf("?view=all&q=bug")).toBe("bug");
    // Text that reads as JSON is written as JSON (lib/router.tsx).
    expect(queryOf("?q=%2212%22")).toBe("12");
    expect(queryOf("?q=%20%20")).toBeUndefined();
    expect(queryOf("")).toBeUndefined();
  });

  it("writes after the last key, also when the page mounted again meanwhile", () => {
    vi.useFakeTimers();
    const writes: (string | undefined)[] = [];
    findEntry(BOARD, PATH, undefined);
    typeFind(BOARD, PATH, "b", (q) => writes.push(q));
    vi.advanceTimersByTime(100);
    typeFind(BOARD, PATH, "bu", (q) => writes.push(q));
    // The page mounts again: the write waiting for "bu" still comes.
    findEntry(BOARD, PATH, undefined);
    vi.advanceTimersByTime(FIND_WAIT_MS);
    expect(writes).toEqual(["bu"]);
    expect(findNow(BOARD)!.own).toEqual([undefined, "bu"]);
    vi.useRealTimers();
  });

  it("drops a waiting write when Back changed the box meanwhile", () => {
    vi.useFakeTimers();
    const writes: (string | undefined)[] = [];
    findEntry(BOARD, PATH, "bug");
    typeFind(BOARD, PATH, "bugs", (q) => writes.push(q));
    findPopState(PATH, "?q=design");
    vi.advanceTimersByTime(FIND_WAIT_MS);
    expect(writes).toEqual([]);
    expect(findNow(BOARD)!.text).toBe("design");
    vi.useRealTimers();
  });
});
