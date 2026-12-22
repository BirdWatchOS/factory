import { describe, expect, it } from "vitest";

import {
  findDraft,
  findFollow,
  findQuery,
  findSettled,
  findSettling,
  findTyped,
  findWrote,
  type FindDraft,
} from "./find-box";

const WAIT = 250;

/**
 * Types `word` one letter every `perKey` ms into a box wired as the toolbar wires it: each
 * render follows the URL, each key re-arms a 250 ms write, and the URL shows a write `lag` ms
 * after it. Returns every text the box showed after the first key, and the end state.
 */
function typeWord(word: string, perKey: number, lag: number, start?: string) {
  let draft = findDraft(start);
  let url: string | undefined = start;
  const shown: string[] = [];
  const events: { at: number; run: () => void }[] = [];
  let timer = null as { at: number; value: string } | null;
  const render = () => {
    draft = findFollow(draft, url);
    shown.push(draft.text);
  };
  const typed = (start ?? "") + word;
  for (let index = 0; index < word.length; index++) {
    const value = typed.slice(0, (start ?? "").length + index + 1);
    events.push({
      at: index * perKey,
      run: () => {
        draft = findTyped(draft, value);
        timer = { at: index * perKey + WAIT, value };
      },
    });
  }
  const end = word.length * perKey + WAIT + lag + 1000;
  for (let now = 0; now <= end; now++) {
    for (const event of events.filter((each) => each.at === now)) {
      event.run();
      render();
    }
    if (timer && timer.at === now) {
      const value = timer.value;
      timer = null;
      if (value === draft.text) {
        const q = findQuery(value);
        draft = findWrote(draft, q);
        events.push({ at: now + Math.max(lag, 1), run: () => (url = q) });
      }
      render();
    }
  }
  return { shown, draft, url, typed };
}

/** True when the box never went back to an older text while typing went forward. */
function onlyGrew(shown: readonly string[]) {
  return shown.every((text, index) => index === 0 || text.length >= shown[index - 1]!.length);
}

describe("find box", () => {
  it.each([60, 150, 250, 300, 350, 450, 600])(
    "keeps every letter typed %i ms apart, however late the URL catches up",
    (perKey) => {
      for (const lag of [0, 30, 120, 300, 700]) {
        const run = typeWord("bulk", perKey, lag);
        expect(onlyGrew(run.shown), `${perKey} ms a key, ${lag} ms late`).toBe(true);
        expect(run.draft.text).toBe("bulk");
        expect(run.url).toBe("bulk");
        expect(run.draft).toEqual({ text: "bulk", seen: "bulk", sent: [] });
      }
    },
  );

  it("keeps spaces and part words typed after a value already in the URL", () => {
    const run = typeWord(" bu", 300, 120, "e2e-p5-a");
    expect(onlyGrew(run.shown)).toBe(true);
    expect(run.draft.text).toBe("e2e-p5-a bu");
    expect(run.url).toBe("e2e-p5-a bu");
  });

  it("keeps the text when the URL shows an older write after newer typing", () => {
    // "b" was written; "bu" is typed before the URL shows "b".
    let draft: FindDraft = findWrote(findTyped(findDraft(undefined), "b"), "b");
    draft = findTyped(draft, "bu");
    draft = findFollow(draft, "b");
    expect(draft.text).toBe("bu");
    draft = findFollow(findWrote(draft, "bu"), "bu");
    expect(draft).toEqual({ text: "bu", seen: "bu", sent: [] });
  });

  it("keeps the text when the URL skips a write", () => {
    let draft: FindDraft = findWrote(findTyped(findDraft(undefined), "b"), "b");
    draft = findWrote(findTyped(draft, "bul"), "bul");
    draft = findFollow(draft, "bul");
    expect(draft).toEqual({ text: "bul", seen: "bul", sent: [] });
  });

  it("lets go of skipped writes, then follows Clear filters", () => {
    // b, cleared, b again; the URL jumps from none straight to the last b.
    let draft: FindDraft = findWrote(findTyped(findDraft(undefined), "b"), "b");
    draft = findWrote(findTyped(draft, ""), undefined);
    draft = findWrote(findTyped(draft, "b"), "b");
    draft = findFollow(draft, "b");
    expect(draft.text).toBe("b");
    expect(findSettling(draft)).toBe(true);
    draft = findSettled(draft);
    expect(draft).toEqual({ text: "b", seen: "b", sent: [] });
    // Clear filters: the URL's q goes away, and the box follows.
    expect(findFollow(draft, undefined)).toEqual({ text: "", seen: undefined, sent: [] });
  });

  it("lets go of a skipped write the URL already showed the value after", () => {
    // q=bug: "bugs", then back to "bug"; the URL never shows "bugs".
    let draft: FindDraft = findFollow(findDraft("bug"), "bug");
    draft = findWrote(findTyped(draft, "bugs"), "bugs");
    draft = findWrote(findTyped(draft, "bug"), "bug");
    draft = findFollow(draft, "bug");
    expect(findSettling(draft)).toBe(true);
    draft = findSettled(draft);
    expect(findFollow(draft, "bugs")).toEqual({ text: "bugs", seen: "bugs", sent: [] });
  });

  it("keeps waiting writes while the URL has not shown the latest", () => {
    let draft: FindDraft = findWrote(findTyped(findDraft(undefined), "b"), "b");
    draft = findWrote(findTyped(draft, "bu"), "bu");
    draft = findFollow(draft, "b");
    expect(findSettling(draft)).toBe(false);
    expect(findSettled(draft)).toBe(draft);
    expect(findFollow(draft, "bu")).toEqual({ text: "bu", seen: "bu", sent: [] });
  });

  it("comes back to the latest write when a let-go write still arrives", () => {
    // The URL showed the first b; none and the last b were still on their way.
    let draft: FindDraft = findWrote(findTyped(findDraft(undefined), "b"), "b");
    draft = findWrote(findTyped(draft, ""), undefined);
    draft = findWrote(findTyped(draft, "b"), "b");
    draft = findSettled(findFollow(draft, "b"));
    draft = findFollow(draft, undefined);
    expect(draft.text).toBe("");
    expect(findFollow(draft, "b")).toEqual({ text: "b", seen: "b", sent: [] });
  });

  it("follows Back to another q", () => {
    let draft = findFollow(findDraft("bug"), "bug");
    draft = findFollow(draft, "design");
    expect(draft).toEqual({ text: "design", seen: "design", sent: [] });
  });

  it("follows Back while a write is still on its way", () => {
    let draft: FindDraft = findWrote(findTyped(findDraft("bug"), "bugs"), "bugs");
    draft = findFollow(draft, undefined);
    expect(draft).toEqual({ text: "", seen: undefined, sent: [] });
  });

  it("follows Back after typing that the URL already shows", () => {
    // Typed quickly: the URL went from no q to "bug" in one write, then Back.
    let draft: FindDraft = findWrote(findTyped(findDraft(undefined), "bug"), "bug");
    draft = findFollow(draft, "bug");
    draft = findFollow(draft, undefined);
    expect(draft.text).toBe("");
  });

  it("follows a cleared filter that clears the find text", () => {
    let draft: FindDraft = findFollow(findDraft("bulk"), "bulk");
    draft = findTyped(draft, "bulk ");
    draft = findFollow(draft, undefined);
    expect(draft.text).toBe("");
  });

  it("keeps the text when the URL already holds what is typed", () => {
    const draft = findFollow(findTyped(findDraft(undefined), "bug "), "bug");
    expect(draft.text).toBe("bug ");
    expect(draft.seen).toBe("bug");
  });

  it("writes nothing new when the URL already shows the text", () => {
    const draft = findDraft("bug");
    expect(findWrote(draft, "bug")).toBe(draft);
  });

  it("clears with Escape: the empty write is the box's own", () => {
    let draft: FindDraft = findFollow(findDraft("bug"), "bug");
    draft = findWrote(findTyped(draft, ""), undefined);
    expect(findFollow(draft, undefined)).toEqual({ text: "", seen: undefined, sent: [] });
  });
});
