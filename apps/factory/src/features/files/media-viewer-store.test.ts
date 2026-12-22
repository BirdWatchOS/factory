import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FileView } from "./file-urls";
import {
  closeViewer,
  openViewer,
  stepViewer,
  swipeAction,
  syncViewerFiles,
  useMediaViewer,
  viewerAnnouncement,
  viewerKeyAction,
  type ViewerItem,
} from "./media-viewer-store";

function item(id: string): ViewerItem {
  const file: FileView = {
    id,
    name: `${id}.png`,
    type: "image/png",
    size: 1000,
    width: 64,
    height: 48,
    durationMs: null,
    animated: false,
    hasAlpha: false,
    lines: null,
    placeholder: null,
    preview: "ready",
    scan: "off",
  };
  return { file, author: "user:maya", at: 0 };
}

const key = (k: string, mods: Partial<KeyboardEvent> = {}) => ({
  key: k,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  ...mods,
});

beforeEach(() => useMediaViewer.setState({ open: null }));

describe("the viewer's keys", () => {
  it("moves, zooms, fits and closes", () => {
    expect(viewerKeyAction(key("ArrowLeft"))).toBe("prev");
    expect(viewerKeyAction(key("ArrowRight"))).toBe("next");
    expect(viewerKeyAction(key("+"))).toBe("zoomIn");
    expect(viewerKeyAction(key("="))).toBe("zoomIn");
    expect(viewerKeyAction(key("-"))).toBe("zoomOut");
    expect(viewerKeyAction(key("0"))).toBe("fit");
    expect(viewerKeyAction(key("Escape"))).toBe("close");
    expect(viewerKeyAction(key("a"))).toBeNull();
    // Browser and system shortcuts (Mod+= zooms the page) are left alone.
    expect(viewerKeyAction(key("=", { metaKey: true }))).toBeNull();
  });
});

describe("swipes", () => {
  it("moves sideways and closes downwards when not zoomed", () => {
    expect(swipeAction({ dx: -80, dy: 10, zoomed: false })).toBe("next");
    expect(swipeAction({ dx: 80, dy: -10, zoomed: false })).toBe("prev");
    expect(swipeAction({ dx: 5, dy: 120, zoomed: false })).toBe("close");
    expect(swipeAction({ dx: 20, dy: 20, zoomed: false })).toBeNull();
    expect(swipeAction({ dx: -80, dy: 10, zoomed: true })).toBeNull();
    expect(swipeAction({ dx: 0, dy: 200, zoomed: true })).toBeNull();
  });
});

describe("the store", () => {
  it("opens on an image, wraps around both ends and announces where it is", () => {
    openViewer([item("a"), item("b"), item("c")], 2);
    stepViewer(1);
    expect(useMediaViewer.getState().open?.index).toBe(0);
    stepViewer(-1);
    expect(useMediaViewer.getState().open?.index).toBe(2);
    expect(viewerAnnouncement(2, 5, "chart.png")).toBe("Image 3 of 5, chart.png");
    expect(viewerAnnouncement(0, 1, "chart.png")).toBe("Image, chart.png");
  });

  it("gives focus back to the tile that opened it", () => {
    const tile = { isConnected: true, focus: vi.fn() };
    openViewer([item("a")], 0, tile);
    const order: string[] = [];
    closeViewer((change) => {
      change();
      order.push("closed");
    });
    expect(useMediaViewer.getState().open).toBeNull();
    expect(order).toEqual(["closed"]);
    expect(tile.focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it("leaves focus alone when the tile has left the page", () => {
    const tile = { isConnected: false, focus: vi.fn() };
    openViewer([item("a")], 0, tile);
    closeViewer();
    expect(tile.focus).not.toHaveBeenCalled();
  });

  it("does not open an empty gallery", () => {
    openViewer([], 0);
    expect(useMediaViewer.getState().open).toBeNull();
  });
});

describe("syncViewerFiles", () => {
  beforeEach(() => useMediaViewer.setState({ open: null }));

  it("brings a preview made while the viewer is open into the viewer", () => {
    const pending = { ...item("a"), file: { ...item("a").file, preview: "pending" as const } };
    openViewer([pending, item("b")], 0);
    const before = useMediaViewer.getState().open;
    syncViewerFiles([item("b").file]);
    // Nothing differs: the same state, so nothing renders again.
    expect(useMediaViewer.getState().open).toBe(before);
    syncViewerFiles([item("a").file, item("z").file]);
    const open = useMediaViewer.getState().open!;
    expect(open.items[0]!.file.preview).toBe("ready");
    expect(open.items).toHaveLength(2);
    expect(open.index).toBe(0);
  });

  it("does nothing while the viewer is closed", () => {
    syncViewerFiles([item("a").file]);
    expect(useMediaViewer.getState().open).toBeNull();
  });
});
