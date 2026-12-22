import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  Link,
  navigationLanded,
  navigationStep,
  onNavigation,
  PENDING_STALE_MS,
  replaceSearch,
  useNavigate,
} from "./router";

/** What the faked Next.js router was asked to do. */
const routerCalls = vi.hoisted(() => [] as [string, string][]);
vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: (href: string) => routerCalls.push(["push", href]),
    replace: (href: string) => routerCalls.push(["replace", href]),
  }),
  useParams: () => ({}),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(),
}));

/** What the last Link rendered handed to Next.js's Link. */
const linkProps = vi.hoisted(() => ({ last: null as { onNavigate?: () => void } | null }));
vi.mock("next/link", () => ({
  default: (props: { onNavigate?: () => void }) => {
    linkProps.last = props;
    return null;
  },
}));

describe("navigationStep", () => {
  it("skips a navigation to where the window already is, with nothing on its way", () => {
    expect(navigationStep("/t?q=bug", "/t?q=bug", null)).toEqual({
      navigate: false,
      pending: null,
    });
  });

  it("navigates to a new address and marks it pending", () => {
    expect(navigationStep("/t?q=bugs", "/t?q=bug", null)).toEqual({
      navigate: true,
      pending: "/t?q=bugs",
    });
  });

  it("skips a navigation to where one already on its way goes", () => {
    expect(navigationStep("/t?q=bugs", "/t?q=bug", "/t?q=bugs")).toEqual({
      navigate: false,
      pending: "/t?q=bugs",
    });
  });

  it("goes back to the window's address while another navigation is on its way, leaving none pending", () => {
    // Typing "bugs" then deleting back to "bug" before the address caught up.
    expect(navigationStep("/t?q=bug", "/t?q=bug", "/t?q=bugs")).toEqual({
      navigate: true,
      pending: null,
    });
  });

  it("replaces a navigation on its way with a newer one", () => {
    expect(navigationStep("/t?q=bugx", "/t?q=bug", "/t?q=bugs")).toEqual({
      navigate: true,
      pending: "/t?q=bugx",
    });
  });
});

/** A window at `href` whose replaceState moves it, as the browser's does. */
function stubWindow(href: string) {
  let url = new URL(href, "https://factory.test");
  const replaced: string[] = [];
  vi.stubGlobal("window", {
    location: {
      get pathname() {
        return url.pathname;
      },
      get search() {
        return url.search;
      },
      get hash() {
        return url.hash;
      },
    },
    history: {
      replaceState: (_data: unknown, _unused: string, next: string) => {
        replaced.push(next);
        url = new URL(next, url);
      },
    },
  });
  return {
    replaced,
    go: (next: string) => {
      url = new URL(next, url);
    },
  };
}

/** The app's navigate(), from a render with Next.js's router faked. */
function captureNavigate() {
  let navigate: ReturnType<typeof useNavigate> | null = null;
  function Capture() {
    navigate = useNavigate();
    return null;
  }
  renderToStaticMarkup(createElement(Capture));
  return navigate!;
}

/** A click on a Link to `to`, as Next.js's Link calls onNavigate. */
function clickLink(to: string) {
  renderToStaticMarkup(createElement(Link, { to }));
  linkProps.last?.onNavigate?.();
}

describe("replaceSearch", () => {
  afterEach(() => {
    // Nothing stays pending for the next test.
    navigationLanded("/after");
    vi.unstubAllGlobals();
    vi.useRealTimers();
    routerCalls.length = 0;
  });

  it("changes the entry's search with replaceState, keeping the path and hash", () => {
    const win = stubWindow("/board/main/tasks?view=all#top");
    replaceSearch((prev) => ({ ...prev, q: "bug" }));
    expect(win.replaced).toEqual(["/board/main/tasks?view=all&q=bug#top"]);
    // Nothing to change: no write.
    replaceSearch((prev) => ({ ...prev, q: "bug" }));
    expect(win.replaced).toHaveLength(1);
    replaceSearch((prev) => ({ ...prev, q: undefined }));
    expect(win.replaced.at(-1)).toBe("/board/main/tasks?view=all#top");
  });

  it("waits for a navigation on its way, then applies to the address it landed on", () => {
    const win = stubWindow("/t?q=bug");
    const navigate = captureNavigate();
    void navigate({ search: (prev) => ({ ...prev, blocked: 1 }) });
    expect(routerCalls).toEqual([["push", "/t?q=bug&blocked=1"]]);
    replaceSearch((prev) => ({ ...prev, q: "bugs" }));
    replaceSearch((prev) => ({ ...prev, q: "bugsy" }));
    expect(win.replaced).toEqual([]);
    // The filter lands.
    win.go("/t?q=bug&blocked=1");
    navigationLanded("/t?q=bug&blocked=1");
    expect(win.replaced).toEqual(["/t?q=bugsy&blocked=1"]);
  });

  it("keeps waiting when Next.js shows an earlier search write after a newer navigation started", () => {
    const win = stubWindow("/t");
    const navigate = captureNavigate();
    replaceSearch((prev) => ({ ...prev, q: "bug" }));
    void navigate({ search: (prev) => ({ ...prev, blocked: 1 }) });
    // Next.js shows the write of q=bug only now: the filter is still on its way.
    navigationLanded("/t?q=bug");
    replaceSearch((prev) => ({ ...prev, q: "bugs" }));
    expect(win.replaced).toEqual(["/t?q=bug"]);
    win.go("/t?q=bug&blocked=1");
    navigationLanded("/t?q=bug&blocked=1");
    expect(win.replaced).toEqual(["/t?q=bug", "/t?q=bugs&blocked=1"]);
  });

  it("leaves nothing pending after a link to the window's address while another navigation is on its way", () => {
    const win = stubWindow("/board/main/tasks");
    const navigate = captureNavigate();
    void navigate({ search: (prev) => ({ ...prev, view: "all" }) });
    // The sidebar's Tasks: Next.js drops the view's navigation, and the address stays.
    clickLink("/board/main/tasks");
    replaceSearch((prev) => ({ ...prev, q: "bug" }));
    expect(win.replaced).toEqual(["/board/main/tasks?q=bug"]);
  });

  it("drops a waiting search change when a navigation with a search of its own starts", () => {
    const win = stubWindow("/board/main/tasks");
    const navigate = captureNavigate();
    void navigate({ search: (prev) => ({ ...prev, view: "all" }) });
    replaceSearch((prev) => ({ ...prev, q: "bug" }));
    clickLink("/board/main/tasks");
    expect(win.replaced).toEqual([]);
  });

  it("writes at once when the pending navigation already shows in the address", () => {
    const win = stubWindow("/t");
    const navigate = captureNavigate();
    void navigate({ search: (prev) => ({ ...prev, blocked: 1 }) });
    win.go("/t?blocked=1");
    replaceSearch((prev) => ({ ...prev, q: "bug" }));
    expect(win.replaced).toEqual(["/t?blocked=1&q=bug"]);
  });

  it("stops waiting for a navigation that never landed", () => {
    vi.useFakeTimers();
    const win = stubWindow("/t");
    const navigate = captureNavigate();
    void navigate({ search: (prev) => ({ ...prev, blocked: 1 }) });
    replaceSearch((prev) => ({ ...prev, q: "bu" }));
    expect(win.replaced).toEqual([]);
    vi.advanceTimersByTime(PENDING_STALE_MS + 1);
    replaceSearch((prev) => ({ ...prev, q: "bug" }));
    expect(win.replaced).toEqual(["/t?q=bu", "/t?q=bug"]);
  });
});

describe("onNavigation", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("tells where each navigation goes, and whether it kept the search", () => {
    stubWindow("/board/main/tasks?q=bug");
    const heard: [string, string, boolean][] = [];
    const stop = onNavigation((from, to, keeps) => heard.push([from, to, keeps]));
    const navigate = captureNavigate();
    void navigate({ search: (prev) => ({ ...prev, view: "all" }) });
    void navigate({ to: "/board/$board/inbox", params: { board: "main" } });
    stop();
    void navigate({ to: "/board/$board", params: { board: "main" } });
    expect(heard).toEqual([
      ["/board/main/tasks?q=bug", "/board/main/tasks?q=bug&view=all", true],
      ["/board/main/tasks?q=bug", "/board/main/inbox", false],
    ]);
  });
});
