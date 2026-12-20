import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { FileLink } from "./file-urls";
import {
  keepLinkFresh,
  linkRefreshDelay,
  MIN_REFRESH_MS,
  REFRESH_BEFORE_MS,
  RETRY_MS,
} from "./pdf-frame";

const LINK_MS = 5 * 60_000;

describe("the PDF link's refresh", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits until 30 seconds before the link ends, and never less than a minute", () => {
    expect(REFRESH_BEFORE_MS).toBe(30_000);
    expect(linkRefreshDelay(1_000_000 + LINK_MS, 1_000_000)).toBe(LINK_MS - 30_000);
    // A link that is already old, or a clock that is far ahead, still waits a minute.
    expect(linkRefreshDelay(1_000_000 + 40_000, 1_000_000)).toBe(MIN_REFRESH_MS);
    expect(linkRefreshDelay(0, 1_000_000)).toBe(MIN_REFRESH_MS);
  });

  it("fetches a fresh link 30 seconds before each one ends, until stopped", async () => {
    let count = 0;
    const fetchLink = vi.fn(async (): Promise<FileLink> => {
      count += 1;
      return { url: `https://s3.example/doc.pdf?n=${count}`, expiresAt: Date.now() + LINK_MS };
    });
    const links: string[] = [];
    const stop = keepLinkFresh("att_x", (link) => links.push(link.url), undefined, fetchLink);
    await vi.advanceTimersByTimeAsync(0);
    expect(links).toEqual(["https://s3.example/doc.pdf?n=1"]);

    await vi.advanceTimersByTimeAsync(LINK_MS - REFRESH_BEFORE_MS - 1);
    expect(links).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(links).toEqual(["https://s3.example/doc.pdf?n=1", "https://s3.example/doc.pdf?n=2"]);

    await vi.advanceTimersByTimeAsync(LINK_MS - REFRESH_BEFORE_MS);
    expect(links).toHaveLength(3);

    stop();
    await vi.advanceTimersByTimeAsync(LINK_MS * 3);
    expect(links).toHaveLength(3);
    expect(fetchLink).toHaveBeenCalledTimes(3);
  });

  it("reports the first failure once and keeps trying", async () => {
    let fail = true;
    const fetchLink = vi.fn(async (): Promise<FileLink> => {
      if (fail) throw new Error("offline");
      return { url: "https://s3.example/doc.pdf", expiresAt: Date.now() + LINK_MS };
    });
    const errors: unknown[] = [];
    const links: string[] = [];
    const stop = keepLinkFresh(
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
    stop();
  });

  it("drops a link that arrives after it was stopped", async () => {
    let resolve: (link: FileLink) => void = () => undefined;
    const fetchLink = () =>
      new Promise<FileLink>((done) => {
        resolve = done;
      });
    const links: string[] = [];
    const stop = keepLinkFresh("att_x", (link) => links.push(link.url), undefined, fetchLink);
    stop();
    resolve({ url: "late", expiresAt: Date.now() + LINK_MS });
    await vi.advanceTimersByTimeAsync(LINK_MS);
    expect(links).toEqual([]);
  });
});
