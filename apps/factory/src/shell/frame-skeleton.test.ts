import { describe, expect, it } from "vitest";

import { FRAME_SCRIPT, frameMarks } from "./frame-skeleton";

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

describe("frameMarks, for the pages you move to", () => {
  const cases: Array<[string, string, number?]> = [
    ["/settings/account", ""],
    ["/board/main/c/general", ""],
    ["/board/main", "factory_sidebar_open=false"],
    ["/board/main/tasks?task=12", ""],
    ["/board/main/c/qa?thread=107", "factory_thread_width=520; factory_sidebar_width=300"],
    ["/board/main/c/qa?thread=1", "factory_thread_width=700", 1280],
    ["/board/main/c/qa?thread=1", "", 1100],
    ["/board/main/dm/new?thread=4", "factory_sidebar_open=0; factory_sidebar_width=50", 900],
  ];

  it("marks what the frame script marks on the first load", () => {
    for (const [url, cookies, innerWidth = 1440] of cases) {
      const { pathname, search } = new URL(url, "https://factory.test");
      const script = run(url, cookies, innerWidth);
      const marks = frameMarks(pathname, search, cookies, innerWidth);
      const { sidebarWidth, panelWidth, ...dataset } = marks;
      expect(dataset).toEqual(script.dataset);
      expect(sidebarWidth).toBe(script.style.get("--frame-sidebar-width"));
      expect(panelWidth).toBe(script.style.get("--frame-panel-width"));
    }
  });
});
