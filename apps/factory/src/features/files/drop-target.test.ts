import { afterEach, describe, expect, it, vi } from "vitest";

import { clearDrop, dropHandlers, type FileDragEvent, useActiveDrop } from "./drop-target";
import type { Picked } from "./intake";

type Handlers = ReturnType<typeof dropHandlers>;
type Kind = "onDragEnter" | "onDragOver" | "onDragLeave" | "onDrop";

/**
 * A drag event bubbling from the innermost target outward, like the DOM: each target's handler
 * runs until one stops it.
 */
function bubble(path: Handlers[], kind: Kind, types: string[], files: File[] = []) {
  let stopped = false;
  const event = {
    dataTransfer: {
      types,
      files,
      items: files.map((file) => ({
        kind: "file",
        type: file.type,
        getAsFile: () => file,
        webkitGetAsEntry: () => ({ isDirectory: false }),
      })),
      dropEffect: "none",
    },
    relatedTarget: null,
    currentTarget: { contains: () => false },
    preventDefault: vi.fn(),
    stopPropagation: () => {
      stopped = true;
    },
  } satisfies FileDragEvent;
  for (const handlers of path) {
    handlers[kind](event);
    if (stopped) break;
  }
  return event;
}

describe("dropping files", () => {
  afterEach(() => clearDrop());

  it("shows only the innermost target's overlay, and gives it the files", () => {
    const toPanel = vi.fn<(picked: Picked) => void>();
    const toEditor = vi.fn<(picked: Picked) => void>();
    const panel = dropHandlers("panel", toPanel);
    const editor = dropHandlers("editor", toEditor);

    bubble([panel], "onDragEnter", ["Files"]);
    expect(useActiveDrop.getState().active).toBe("panel");
    // The pointer moves onto the message editor, which sits inside the panel.
    bubble([editor, panel], "onDragEnter", ["Files"]);
    bubble([editor, panel], "onDragOver", ["Files"]);
    expect(useActiveDrop.getState().active).toBe("editor");

    const file = new File(["x"], "report.pdf", { type: "application/pdf" });
    const drop = bubble([editor, panel], "onDrop", ["Files"], [file]);
    expect(drop.preventDefault).toHaveBeenCalled();
    expect(toEditor).toHaveBeenCalledWith({ files: [file], folders: [] });
    expect(toPanel).not.toHaveBeenCalled();
    expect(useActiveDrop.getState().active).toBeNull();
  });

  it("shows no overlay for a drag of text or a link", () => {
    const onFiles = vi.fn<(picked: Picked) => void>();
    const panel = dropHandlers("panel", onFiles);
    const enter = bubble([panel], "onDragEnter", ["text/plain", "text/uri-list"]);
    bubble([panel], "onDragOver", ["text/plain"]);
    expect(useActiveDrop.getState().active).toBeNull();
    expect(enter.preventDefault).not.toHaveBeenCalled();
    bubble([panel], "onDrop", ["text/plain"]);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("hides the overlay when the drag leaves the target", () => {
    const panel = dropHandlers("panel", () => {});
    bubble([panel], "onDragEnter", ["Files"]);
    bubble([panel], "onDragLeave", ["Files"]);
    expect(useActiveDrop.getState().active).toBeNull();
  });
});
