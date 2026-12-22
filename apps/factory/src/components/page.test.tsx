import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { UploadState } from "~/features/files/upload-store";

import { UploadStatus } from "~/shell/upload-status";

import { Page, PageChromeProvider } from "./page";

/** One file on its way, so the top bar shows "Uploading 1 file…". */
const uploading: UploadState = {
  lists: {
    "main/t/7": [
      {
        localId: "u1",
        composer: "main/t/7",
        board: "main",
        name: "notes.txt",
        type: "text/plain",
        size: 100,
        status: "uploading",
        loaded: 40,
        startedAt: 0,
        samples: [],
        error: null,
        fileId: "f1",
        view: null,
        localUrl: null,
        width: null,
        height: null,
        durationMs: null,
        readyAt: null,
        carried: false,
        retryable: true,
      },
    ],
  },
  notices: {},
};

vi.mock("~/features/files/upload-store", async (original) => {
  const actual = await original<typeof import("~/features/files/upload-store")>();
  return {
    ...actual,
    uploads: {
      ...actual.uploads,
      // The store as rendered, with its own subscribe and getState for the modules that use them.
      useUploadStore: Object.assign(
        (select: (state: UploadState) => unknown) => select(uploading),
        actual.uploads.useUploadStore,
      ),
    },
  };
});
vi.mock("~/features/files/waiting-sends", async (original) => {
  const actual = await original<typeof import("~/features/files/waiting-sends")>();
  return {
    ...actual,
    waitingSends: {
      ...actual.waitingSends,
      useWaitingStore: Object.assign(
        (select: (state: { lists: object }) => unknown) => select({ lists: {} }),
        actual.waitingSends.useWaitingStore,
      ),
    },
  };
});
vi.mock("~/features/chat/composer/waiting-sender", () => ({ WaitingSendsHost: () => null }));
vi.mock("~/lib/router", () => ({ useNavigate: () => vi.fn(), useSearch: () => ({}) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/board/main" }));

describe("the uploads' status in the header", () => {
  const html = renderToStaticMarkup(
    <PageChromeProvider status={<UploadStatus />}>
      <Page crumbs={[{ key: "general", label: "# general" }]}>Body</Page>
    </PageChromeProvider>,
  );
  const slot = /<div class="([^"]*)" data-page-status="">/.exec(html)?.[1]?.split(" ") ?? [];
  const label = /<span class="([^"]*)">Uploading 1 file…<\/span>/.exec(html)?.[1]?.split(" ") ?? [];
  const count =
    /<span aria-hidden="true" class="([^"]*)" data-upload-count="">1<\/span>/
      .exec(html)?.[1]
      ?.split(" ") ?? [];

  it("shows the button with its words and count", () => {
    expect(html).toContain('aria-label="Uploading 1 file… Show uploads"');
    expect(label.length).toBeGreaterThan(0);
  });

  it("shows the count beside the ring wherever the words are hidden", () => {
    expect(count).toContain("hidden");
    const iconOnly = label.filter((name) => name.endsWith(":sr-only"));
    expect(iconOnly.length).toBeGreaterThan(0);
    for (const name of iconOnly) expect(count).toContain(name.replace(/sr-only$/, "inline"));
  });

  it("gives way whole in a wide header", () => {
    expect(slot).toContain("shrink-[1000]");
    expect(slot).toContain("flex-wrap");
  });

  it("never gives way where the button is its icon and count, so a phone can see and press it", () => {
    // Every header width where the label is hidden is one where the slot keeps its size.
    const iconOnly = label.filter((name) => name.endsWith(":sr-only"));
    expect(iconOnly.length).toBeGreaterThan(0);
    for (const name of iconOnly) expect(slot).toContain(name.replace(/sr-only$/, "shrink-0"));
  });
});
