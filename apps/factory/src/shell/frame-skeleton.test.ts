import { describe, expect, it } from "vitest";

import { FRAME_SCRIPT } from "./frame-skeleton";

/** Runs the frame script on a page at `url`, with these cookies and window width. */
function run(url: string, cookies: string, innerWidth = 1440) {
  const { pathname, search } = new URL(url, "https://factory.test");
  const dataset: Record<string, string> = {};
  const style = new Map<string, string>();
  const documentElement = {
    dataset,
    style: { setProperty: (name: string, value: string) => style.set(name, value) },
  };
  new Function("document", "location", "innerWidth", FRAME_SCRIPT)(
    { cookie: cookies, documentElement },
    { pathname, search },
    innerWidth,
  );
  return { dataset, style };
}

describe("the frame script", () => {
  it("marks board pages only", () => {
    expect(run("/settings/account", "").dataset).toEqual({});
    expect(run("/board/main/c/general", "").dataset).toEqual({
      frame: "open",
      framePage: "channel",
    });
    expect(run("/board/main", "factory_sidebar_open=false").dataset).toEqual({ frame: "closed" });
  });

  it("marks channel pages, so the frame draws the channel's own shapes", () => {
    expect(run("/board/main/c/qa/sub?thread=3", "").dataset.framePage).toBe("channel");
    expect(run("/board/main/tasks", "").dataset.framePage).toBeUndefined();
    expect(run("/board/main/dm/new", "").dataset.framePage).toBeUndefined();
  });

  it("sizes the sidebar from its cookie, within its limits", () => {
    const { style } = run("/board/main", "factory_sidebar_width=300");
    expect(style.get("--frame-sidebar-width")).toBe("300px");
    expect(run("/board/main", "factory_sidebar_width=50").style.get("--frame-sidebar-width")).toBe(
      "208px",
    );
  });

  it("draws the panel on a thread or task link, at the remembered width", () => {
    const thread = run("/board/main/c/qa?thread=107", "factory_thread_width=520");
    expect(thread.dataset.framePanel).toBe("");
    expect(thread.style.get("--frame-panel-width")).toBe("520px");
    const task = run("/board/main/tasks?task=12", "");
    expect(task.style.get("--frame-panel-width")).toBe("480px");
    expect(run("/board/main/c/qa", "").dataset.framePanel).toBeUndefined();
  });

  it("keeps the panel within what the row leaves beside the page", () => {
    // 1280 - 256 (sidebar) - 640 (page) leaves 384.
    const narrow = run("/board/main/c/qa?thread=1", "factory_thread_width=700", 1280);
    expect(narrow.style.get("--frame-panel-width")).toBe("384px");
    // Too narrow for an inline panel: the real one is a sheet, so no panel shape.
    expect(run("/board/main/c/qa?thread=1", "", 1100).dataset.framePanel).toBeUndefined();
  });
});
