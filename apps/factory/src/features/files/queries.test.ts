import { describe, expect, it, vi } from "vitest";

import type { FileView } from "./file-urls";
import { NO_FILTERS } from "./files-list-store";
import {
  type FileRow,
  filesListQuery,
  galleryIndexes,
  galleryOf,
  listFilesArgs,
  nextCursor,
  rowsOf,
  uniqueFiles,
} from "./queries";

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("~/data/call", () => ({ call }));

function file(id: string, over: Partial<FileView> = {}): FileView {
  return {
    id,
    name: `${id}.png`,
    type: "image/png",
    size: 2048,
    width: 64,
    height: 48,
    durationMs: null,
    animated: false,
    hasAlpha: false,
    lines: null,
    placeholder: null,
    preview: "ready",
    scan: "off",
    ...over,
  };
}

function row(f: FileView, n: number, channel: string | null = "eng"): FileRow {
  return {
    file: f,
    message: { id: String(n), root: "1", channel, author: { actor: "user:maya" }, createdAt: n },
  } as FileRow;
}

describe("the Files list's arguments", () => {
  it("scopes to a channel, a task or everything", () => {
    expect(listFilesArgs("main", { channel: "eng/db" }, NO_FILTERS)).toEqual({
      board: "main",
      channel: "eng/db",
    });
    expect(listFilesArgs("main", { task: 12 }, NO_FILTERS)).toEqual({ board: "main", root: "12" });
    expect(listFilesArgs("main", "all", NO_FILTERS)).toEqual({ board: "main" });
  });

  it("passes the kind, who shared it, the trimmed name and a sort other than newest", () => {
    expect(
      listFilesArgs("main", "all", {
        kind: "pdf",
        by: "user:maya",
        q: "  q3 report ",
        sort: "name",
      }),
    ).toEqual({ board: "main", kind: "pdf", by: "user:maya", q: "q3 report", sort: "name" });
    expect(listFilesArgs("main", "all", { ...NO_FILTERS, q: "   ", sort: "oldest" })).toEqual({
      board: "main",
      sort: "oldest",
    });
  });

  it("cuts the name filter at the server's 100 characters", () => {
    expect(listFilesArgs("main", "all", { ...NO_FILTERS, q: "x".repeat(150) }).q).toHaveLength(100);
  });
});

describe("paging", () => {
  it("follows the server's cursor until it says there is no more", () => {
    expect(nextCursor({ next: "abc" })).toBe("abc");
    expect(nextCursor({ next: null })).toBeUndefined();
  });

  it("asks for the first page without a cursor, then with before", async () => {
    call.mockResolvedValue({ files: [], next: null });
    const options = filesListQuery({ board: "main", channel: "eng" });
    const queryFn = options.queryFn as (context: { pageParam: string | null }) => Promise<unknown>;
    await queryFn({ pageParam: null });
    await queryFn({ pageParam: "cursor-1" });
    expect(call.mock.calls.map((each) => each[2])).toEqual([
      { board: "main", channel: "eng" },
      { board: "main", channel: "eng", before: "cursor-1" },
    ]);
    expect(options.initialPageParam).toBeNull();
  });

  it("keys its pages apart from single pages of the same function", () => {
    const key = filesListQuery({ board: "main" }).queryKey;
    expect(key[1]).toBe("files.listFiles#pages");
  });

  it("joins the loaded pages in order", () => {
    const a = row(file("a"), 3);
    const b = row(file("b"), 2);
    expect(rowsOf([{ files: [a] }, { files: [b] }])).toEqual([a, b]);
    expect(rowsOf(undefined)).toEqual([]);
  });
});

describe("rows", () => {
  it("shows each file once, at its newest row, and leaves out files shown elsewhere", () => {
    const shared = file("shared");
    const rows = [row(shared, 9), row(file("b"), 8), row(shared, 7), row(file("brief"), 6)];
    expect(uniqueFiles(rows, ["brief"]).map((r) => [r.file.id, r.message.id])).toEqual([
      ["shared", "9"],
      ["b", "8"],
    ]);
  });

  it("numbers the images of the gallery, skipping other files", () => {
    const rows = [
      row(file("a"), 4),
      row(file("doc", { name: "doc.pdf", type: "application/pdf" }), 3),
      row(file("b"), 2),
      row(file("tiff", { name: "scan.tiff", type: "image/tiff", preview: "none" }), 1),
    ];
    expect(galleryIndexes(rows)).toEqual([0, -1, 1, -1]);
    expect(galleryOf(rows)).toEqual([
      { file: rows[0]!.file, author: "user:maya", at: 4 },
      { file: rows[2]!.file, author: "user:maya", at: 2 },
    ]);
  });
});
