import { describe, expect, it } from "vitest";

import {
  afterThreadChange,
  type FilesPanel,
  filesScopeKey,
  NO_FILES_PANEL,
  openedFromFiles,
} from "./files-panel";

const list: FilesPanel = { files: { channel: "eng" }, back: null };

describe("the Files list in the right panel", () => {
  it("names each scope once", () => {
    expect(filesScopeKey({ channel: "eng/db" })).toBe("channel:eng/db");
    expect(filesScopeKey({ task: 12 })).toBe("task:12");
    expect(filesScopeKey("all")).toBe("all");
  });

  it("Open in thread remembers the list for the thread it opens, and the thread replaces it", () => {
    const opened = openedFromFiles(list, 7);
    expect(opened.back).toEqual({ scope: { channel: "eng" }, thread: 7 });
    const shown = afterThreadChange(opened, null, 7);
    expect(shown).toEqual({ files: null, back: { scope: { channel: "eng" }, thread: 7 } });
  });

  it("Back (closing that thread) shows the list again", () => {
    const shown = afterThreadChange(openedFromFiles(list, 7), null, 7);
    expect(afterThreadChange(shown, 7, null)).toEqual({
      files: { channel: "eng" },
      back: { scope: { channel: "eng" }, thread: 7 },
    });
  });

  it("the browser's Back and Forward after Back move between the list and the thread", () => {
    const thread = afterThreadChange(openedFromFiles(list, 7), null, 7);
    const listAgain = afterThreadChange(thread, 7, null);
    // The browser's Back opens the thread again, with its Back to files button.
    const threadAgain = afterThreadChange(listAgain, null, 7);
    expect(threadAgain.back?.thread).toBe(7);
    expect(threadAgain.files).toBeNull();
    // And Back once more shows the list, not an empty panel.
    expect(afterThreadChange(threadAgain, 7, null).files).toEqual({ channel: "eng" });
  });

  it("another thread forgets the list, so closing it closes the panel", () => {
    const shown = afterThreadChange(openedFromFiles(list, 7), null, 7);
    const other = afterThreadChange(shown, 7, 9);
    expect(other).toEqual(NO_FILES_PANEL);
    expect(afterThreadChange(other, 9, null)).toEqual(NO_FILES_PANEL);
  });

  it("a thread opened from elsewhere replaces the list without remembering it", () => {
    expect(afterThreadChange(list, null, 3)).toEqual(NO_FILES_PANEL);
  });

  it("closing a thread the list did not open keeps the list that was opened meanwhile", () => {
    // Show all on a task: the list opens while the task closes.
    const fromTask: FilesPanel = { files: { task: 12 }, back: null };
    expect(afterThreadChange(fromTask, 12, null)).toBe(fromTask);
  });

  it("nothing to remember when the list is not showing", () => {
    expect(openedFromFiles(NO_FILES_PANEL, 7)).toBe(NO_FILES_PANEL);
  });
});
