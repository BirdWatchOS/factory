import { cloneElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { AttachmentList } from "./attachment-list";
import { attachmentsLabel, groupAttachments, showsInline } from "./attachments";
import { FileCard, fileCardLabel } from "./file-card";
import type { FileView } from "./file-urls";
import { HoverActions, hoverActionLabels } from "./hover-actions";
import { animatedBadge, imageLabel, tileSource } from "./image-attachment";
import {
  MEDIA_ERR_NETWORK,
  MEDIA_ERR_SRC_NOT_SUPPORTED,
  mediaErrorAction,
} from "./video-attachment";

vi.mock("~/features/chat/queries", () => ({
  useActorNames: () => new Map([["user:maya", "Maya Patel"]]),
}));
vi.mock("~/components/copy-button", () => ({
  CopyButton: ({ label }: { label: string }) => <button aria-label={label} type="button" />,
}));
vi.mock("~/components/message-text", () => ({ MessageText: () => null }));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: undefined, isError: false }),
}));
vi.mock("@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip", () => ({
  SharedTooltipTrigger: ({
    render,
    children,
  }: {
    render: ReactElement<{ children?: ReactNode }>;
    children?: ReactNode;
  }) => cloneElement(render, {}, children ?? render.props.children),
}));

function file(id: string, over: Partial<FileView> = {}): FileView {
  return {
    id,
    name: `${id}.png`,
    type: "image/png",
    size: 2048,
    width: 1280,
    height: 720,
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

const message = (attachments: FileView[]) => ({
  attachments,
  author: { actor: "user:maya" },
  createdAt: 0,
  deleted: false,
});

describe("grouping", () => {
  it("puts images first as a group, then video, audio, PDF, text and other, in attached order", () => {
    const files = [
      file("zip", { name: "archive.zip", type: "application/zip" }),
      file("img1"),
      file("log", { name: "app.log", type: "text/plain", lines: 12 }),
      file("pdf", { name: "doc.pdf", type: "application/pdf" }),
      file("img2"),
      file("mov", { name: "clip.mov", type: "video/quicktime" }),
      file("mp3", { name: "tone.mp3", type: "audio/mpeg" }),
    ];
    const { images, rest } = groupAttachments(files);
    expect(images.map((f) => f.id)).toEqual(["img1", "img2"]);
    expect(rest.map((entry) => `${entry.kind}:${entry.file.id}`)).toEqual([
      "video:mov",
      "audio:mp3",
      "pdf:pdf",
      "text:log",
      "other:zip",
    ]);
  });

  it("summarises the files for screen readers", () => {
    expect(attachmentsLabel([{ name: "a.png" }])).toBe("1 attachment: a.png");
    expect(attachmentsLabel([{ name: "a.png" }, { name: "b.pdf" }, { name: "c.log" }])).toBe(
      "3 attachments: a.png, b.pdf, c.log",
    );
    expect(attachmentsLabel([])).toBe("");
  });

  it("holds back files the scan is checking or blocked", () => {
    expect(showsInline({ scan: "off" })).toBe(true);
    expect(showsInline({ scan: "clean" })).toBe(true);
    expect(showsInline({ scan: "failed" })).toBe(true);
    expect(showsInline({ scan: "pending" })).toBe(false);
    expect(showsInline({ scan: "threat" })).toBe(false);
  });
});

describe("labels", () => {
  it("names image buttons with their place and who shared them", () => {
    expect(imageLabel("chart.png", 1, 8, "Maya")).toBe(
      "Open image chart.png, 2 of 8, shared by Maya",
    );
    expect(imageLabel("chart.png", 0, 1, "Maya")).toBe("Open image chart.png, shared by Maya");
  });

  it("names the hover actions after the file", () => {
    expect(hoverActionLabels("report.pdf")).toEqual({
      download: "Download report.pdf",
      open: "Open report.pdf",
      copy: "Copy link to message",
    });
    const html = renderToStaticMarkup(
      <HoverActions file={{ id: "att_x", name: "report.pdf" }} messageLink={() => "x"} />,
    );
    expect(html).toContain('aria-label="Download report.pdf"');
    expect(html).toContain('href="/api/files/att_x?download=1"');
    expect(html).toContain('aria-label="Open report.pdf"');
    expect(html).toContain('aria-label="Copy link to message"');
    // Without a stored message there is nothing to link to.
    expect(
      renderToStaticMarkup(<HoverActions file={{ id: "att_x", name: "report.pdf" }} />),
    ).not.toContain("Copy link");
  });

  it("names cards by what they do, their size and type", () => {
    const zip = file("z", { name: "archive.zip", type: "application/zip", size: 4_299_161 });
    expect(fileCardLabel(zip, "download")).toBe("Download archive.zip, 4.1 MB ZIP");
    expect(fileCardLabel({ ...zip, name: "doc.pdf", type: "application/pdf" }, "open")).toBe(
      "Open doc.pdf, 4.1 MB PDF",
    );
  });
});

describe("images", () => {
  it("draws the tab's own copy first, then the preview, then the original when the preview is slow", () => {
    const pending = file("a", { preview: "pending" });
    expect(tileSource({ file: pending, local: "blob:x", slow: false })).toBe("blob:x");
    expect(tileSource({ file: file("a"), local: undefined, slow: false })).toBe(
      "/api/files/a?preview=1",
    );
    expect(tileSource({ file: pending, local: undefined, slow: false })).toBeNull();
    expect(tileSource({ file: pending, local: undefined, slow: true })).toBe("/api/files/a");
    const big = file("b", { preview: "pending", size: 6 * 1024 * 1024 });
    expect(tileSource({ file: big, local: undefined, slow: true })).toBeNull();
  });

  it("badges animated images, with the size when they wait for a click", () => {
    expect(animatedBadge({ type: "image/gif", size: 1000 }, false)).toBe("GIF");
    expect(animatedBadge({ type: "image/webp", size: 1000 }, false)).toBe("Animated");
    expect(animatedBadge({ type: "image/gif", size: 12 * 1024 * 1024 }, false)).toBe("GIF · 12 MB");
    expect(animatedBadge({ type: "image/gif", size: 12 * 1024 * 1024 }, true)).toBe("GIF");
  });

  it("renders one image in a box of its shape and several in justified rows", () => {
    const one = renderToStaticMarkup(<AttachmentList message={message([file("a")])} />);
    expect(one).toContain('aria-label="Open image a.png, shared by Maya Patel"');
    expect(one).toContain("width:480px");
    expect(one).toContain("aspect-ratio:480 / 270");
    const many = renderToStaticMarkup(
      <AttachmentList message={message([file("a"), file("b"), file("c"), file("d"), file("e")])} />,
    );
    expect(many.match(/aria-label="Open image/g)).toHaveLength(5);
    expect(many).toContain("Open image e.png, 5 of 5, shared by Maya Patel");
    expect(many).toContain('aria-label="Attachments"');
  });

  it("shows nothing for a deleted message", () => {
    expect(
      renderToStaticMarkup(<AttachmentList message={{ ...message([file("a")]), deleted: true }} />),
    ).toBe("");
  });
});

describe("text cards", () => {
  it("reserve the body's height from the stored line count before the lines load", () => {
    const html = renderToStaticMarkup(
      <AttachmentList
        message={message([file("log", { name: "app.log", type: "text/plain", lines: 3 })])}
      />,
    );
    expect(html).toContain("height:76px");
    expect(html).toContain('aria-label="Download app.log"');
  });
});

describe("video", () => {
  it("turns a video the browser can't decode into a card, and refreshes an expired link", () => {
    expect(
      mediaErrorAction({ code: MEDIA_ERR_SRC_NOT_SUPPORTED, sinceSourceMs: 500, refreshes: 0 }),
    ).toBe("unsupported");
    expect(
      mediaErrorAction({ code: MEDIA_ERR_SRC_NOT_SUPPORTED, sinceSourceMs: 360_000, refreshes: 0 }),
    ).toBe("refresh");
    expect(mediaErrorAction({ code: MEDIA_ERR_NETWORK, sinceSourceMs: 500, refreshes: 1 })).toBe(
      "refresh",
    );
    expect(mediaErrorAction({ code: MEDIA_ERR_NETWORK, sinceSourceMs: 500, refreshes: 3 })).toBe(
      "failed",
    );
  });

  it("shows the can't-play card with the download", () => {
    const mov = file("mov", { name: "portrait.mov", type: "video/quicktime", size: 1_000_000 });
    const html = renderToStaticMarkup(
      <FileCard file={mov} note="This video can't play in this browser. Download it." />,
    );
    expect(html).toContain("This video can&#x27;t play in this browser. Download it.");
    expect(html).toContain('aria-label="Download portrait.mov, 977 KB MOV"');
  });

  it("boxes a portrait video at its shape with its length", () => {
    const mov = file("mov", {
      name: "portrait.mov",
      type: "video/quicktime",
      width: 1080,
      height: 1920,
      durationMs: 3000,
    });
    const html = renderToStaticMarkup(<AttachmentList message={message([mov])} />);
    expect(html).toContain("aspect-ratio:202.5 / 360");
    expect(html).toContain("0:03");
    expect(html).toContain('preload="none"');
  });
});
