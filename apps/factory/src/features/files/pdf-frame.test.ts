import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FileLink } from "./file-urls";
import { fetchLinkOnce, PdfFrame, RETRY_MS } from "./pdf-frame";

const LINK_MS = 5 * 60_000;

describe("the PDF frame's link", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("fetches one link and never swaps it, even after the link ends", async () => {
    let count = 0;
    const fetchLink = vi.fn(async (): Promise<FileLink> => {
      count += 1;
      return { url: `https://s3.example/doc.pdf?n=${count}`, expiresAt: Date.now() + LINK_MS };
    });
    const links: string[] = [];
    const stop = fetchLinkOnce("att_x", (link) => links.push(link.url), undefined, fetchLink);
    await vi.advanceTimersByTimeAsync(0);
    expect(links).toEqual(["https://s3.example/doc.pdf?n=1"]);

    // A browser that downloads PDFs never fires the frame's load event: nothing new arrives.
    await vi.advanceTimersByTimeAsync(LINK_MS * 4);
    expect(links).toEqual(["https://s3.example/doc.pdf?n=1"]);
    expect(fetchLink).toHaveBeenCalledTimes(1);
    stop();
  });

  it("reports the first failure once and keeps trying until a link arrives", async () => {
    let fail = true;
    const fetchLink = vi.fn(async (): Promise<FileLink> => {
      if (fail) throw new Error("offline");
      return { url: "https://s3.example/doc.pdf", expiresAt: Date.now() + LINK_MS };
    });
    const errors: unknown[] = [];
    const links: string[] = [];
    const stop = fetchLinkOnce(
      "att_x",
      (link) => links.push(link.url),
      (error) => errors.push(error),
      fetchLink,
    );
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(errors).toHaveLength(1);
    expect(fetchLink).toHaveBeenCalledTimes(2);
    fail = false;
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(links).toEqual(["https://s3.example/doc.pdf"]);
    await vi.advanceTimersByTimeAsync(LINK_MS * 2);
    expect(fetchLink).toHaveBeenCalledTimes(3);
    stop();
  });

  it("stops trying once stopped", async () => {
    const fetchLink = vi.fn(async (): Promise<FileLink> => {
      throw new Error("offline");
    });
    const stop = fetchLinkOnce("att_x", () => undefined, undefined, fetchLink);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(RETRY_MS * 5);
    expect(fetchLink).toHaveBeenCalledTimes(1);
  });

  it("drops a link that arrives after it was stopped", async () => {
    let resolve: (link: FileLink) => void = () => undefined;
    const fetchLink = () =>
      new Promise<FileLink>((done) => {
        resolve = done;
      });
    const links: string[] = [];
    const stop = fetchLinkOnce("att_x", (link) => links.push(link.url), undefined, fetchLink);
    stop();
    resolve({ url: "late", expiresAt: Date.now() + LINK_MS });
    await vi.advanceTimersByTimeAsync(LINK_MS);
    expect(links).toEqual([]);
  });
});

describe("the PDF frame", () => {
  it("offers Reload, a new tab and Download over the frame while the link loads", () => {
    const html = renderToStaticMarkup(
      createElement(PdfFrame, { file: { id: "att_aaaaaaaaaaaaaaaa", name: "doc.pdf" } }),
    );
    expect(html).toContain("data-pdf-reload");
    expect(html).toContain("Reload it");
    expect(html).toContain('href="/api/files/att_aaaaaaaaaaaaaaaa?download=1"');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("data-pdf-frame");
  });
});
