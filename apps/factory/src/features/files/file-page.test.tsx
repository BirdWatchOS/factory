import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { hrefOf } from "~/lib/router";

import {
  FILE_NOT_FOUND,
  FilePage,
  filePageAddress,
  isFileNotFound,
  messageTarget,
  placeText,
} from "./file-page";

const state: { id: string; describe: { data?: unknown; isError: boolean; error?: unknown } } = {
  id: "att_aaaaaaaaaaaaaaaa",
  describe: { isError: false },
};

vi.mock("~/lib/router", async (original) => ({
  ...(await original<typeof import("~/lib/router")>()),
  useParams: () => ({ id: state.id }),
  Link: ({ children }: { children?: ReactNode }) => <a href="/x">{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({
  useSuspenseQuery: () => ({ data: { actor: "user:maya" } }),
  useQuery: () => state.describe,
}));
vi.mock("~/shell/navigation-progress", () => ({ NavigationProgress: () => null }));
vi.mock("~/data/live-updates", () => ({ LiveUpdates: () => null }));

const notFound = new BoardError({
  code: "file_not_found",
  message: "File not found.",
  status: 404,
});

describe("the file page", () => {
  it("says a hidden or missing file can't be seen", () => {
    state.id = "att_aaaaaaaaaaaaaaaa";
    state.describe = { isError: true, error: notFound };
    const html = renderToStaticMarkup(<FilePage />);
    expect(html).toContain(FILE_NOT_FOUND.replaceAll("'", "&#x27;"));
    expect(html).toContain("File not found");
  });

  it("says the same for an address that is not a file ID, without asking", () => {
    state.id = "not-a-file";
    state.describe = { isError: false };
    const html = renderToStaticMarkup(<FilePage />);
    expect(html).toContain(FILE_NOT_FOUND.replaceAll("'", "&#x27;"));
  });

  it("tells file_not_found apart from other errors", () => {
    expect(isFileNotFound(notFound)).toBe(true);
    expect(
      isFileNotFound(new BoardError({ code: "rate_limited", message: "Slow down.", status: 429 })),
    ).toBe(false);
    expect(isFileNotFound(new Error("network"))).toBe(false);
  });

  it("opens the thread or task at the message that carries the file", () => {
    const from = { pathname: "/files/att_x", search: {} };
    const reply = { id: "14", root: "12", channel: "eng/db", author: AUTHOR, createdAt: 1 };
    expect(hrefOf(messageTarget("main", reply), from)).toBe(
      "/board/main/c/eng/db?thread=12&message=14",
    );
    const brief = { id: "21", root: "21", channel: null, author: AUTHOR, createdAt: 1 };
    expect(hrefOf(messageTarget("main", brief), from)).toBe("/board/main/tasks?task=21&message=21");
    expect(placeText("general")).toBe("in #general");
    expect(placeText(null)).toBe("in Tasks");
    // A direct message's file opens its conversation, on the board you were last on.
    const direct = { id: "4", root: "1", channel: "dm", author: AUTHOR, createdAt: 1 };
    expect(hrefOf(messageTarget("dm-abcdefghij", direct, "main"), from)).toBe(
      "/board/main/dm/dm-abcdefghij?m=4",
    );
    expect(placeText("dm", true)).toBe("in a direct message");
    expect(filePageAddress("https://factory.example", "att_x")).toBe(
      "https://factory.example/files/att_x",
    );
  });
});

const AUTHOR = { actor: "user:maya", principal: "user:maya", profile: null };
