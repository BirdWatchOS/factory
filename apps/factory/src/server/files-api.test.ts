import { BoardError } from "@birdwatch/factory-backend/lib/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleFileGet } from "~/server/files-api";

// Runs the session file route with the backend stubbed: no database, no session store and no S3.

type View = { id: string; name: string; type: string; preview: string };
type Found = { view: View; purpose: string; key: string; previewKey: string };

const backend = vi.hoisted(() => ({
  identity: null as { subject: string } | null,
  charges: [] as unknown[],
  refuse: null as unknown,
  found: null as unknown,
  asked: [] as unknown[],
  hasStore: true,
  signed: [] as Array<{ key: string; type: string; disposition: string; seconds: number }>,
}));

vi.mock("@birdwatch/factory-backend/auth", () => ({
  identityFromHeaders: () => Promise.resolve(backend.identity),
}));

vi.mock("@birdwatch/factory-backend/rateLimits", () => ({
  chargeViewer: (input: unknown) => {
    backend.charges.push(input);
    return Promise.resolve(backend.refuse);
  },
}));

vi.mock("@birdwatch/factory-backend/files", () => ({ access: { name: "files.access" } }));

vi.mock("@birdwatch/factory-backend/functions", () => ({
  runQuery: (_fn: unknown, args: unknown) => {
    backend.asked.push(args);
    return backend.found instanceof Error
      ? Promise.reject(backend.found)
      : Promise.resolve(backend.found);
  },
}));

vi.mock("@birdwatch/factory-backend/runtime", () => ({
  getRuntime: () => ({
    files: backend.hasStore
      ? {
          signGet: (
            key: string,
            i: { type: string; disposition: string; seconds: number },
          ): Promise<{ url: string; expiresAt: number }> => {
            backend.signed.push({ key, ...i });
            return Promise.resolve({ url: `https://s3.test/${key}?sig=1`, expiresAt: 1234 });
          },
          stream: (key: string) =>
            Promise.resolve({
              body: new Blob([`webp:${key}`]).stream(),
              size: `webp:${key}`.length,
            }),
        }
      : null,
  }),
}));

const ID = "att_aaaaaaaaaaaaaaaa";

function found(type: string, extra: Partial<Found> = {}, preview = "ready"): Found {
  return {
    view: { id: ID, name: "Ärger.png", type, preview },
    purpose: "attachment",
    key: `attachment/b/${ID}`,
    previewKey: `preview/${ID}.webp`,
    ...extra,
  };
}

const get = (query = "", headers: Record<string, string> = {}) =>
  handleFileGet(new Request(`https://factory.test/api/files/${ID}${query}`, { headers }), ID);

beforeEach(() => {
  backend.identity = { subject: "auth_ada" };
  backend.charges = [];
  backend.refuse = null;
  backend.found = found("image/png");
  backend.asked = [];
  backend.hasStore = true;
  backend.signed = [];
});

describe("the session file route", () => {
  it("charges one read before answering 401 without a session", async () => {
    backend.identity = null;
    const response = await get();
    expect(response.status).toBe(401);
    expect(backend.charges).toEqual([
      { identity: null, ip: "127.0.0.1", kind: "read", name: "files.get" },
    ]);
    expect(response.headers.get("server-timing")).toMatch(/desc="files.get"$/);
  });

  it("answers 429 with Retry-After over the limit", async () => {
    backend.refuse = new BoardError({
      code: "rate_limited",
      message: "Too many requests.",
      status: 429,
      retryAfter: 7,
    });
    const response = await get();
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("7");
  });

  it("answers 503 when uploads are not set up, and 404 for a file it may not read", async () => {
    backend.hasStore = false;
    expect((await get()).status).toBe(503);
    backend.hasStore = true;
    backend.found = new BoardError({ code: "file_not_found", message: "No file.", status: 404 });
    const response = await get();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: "file_not_found", message: "No file." },
    });
  });

  it("redirects to a 5-minute link, inline only for safe types", async () => {
    const response = await get();
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`https://s3.test/attachment/b/${ID}?sig=1`);
    expect(response.headers.get("cache-control")).toBe("private, max-age=240");
    expect(response.headers.get("server-timing")).toMatch(/^app;dur=/);
    expect(backend.signed[0]).toEqual({
      key: `attachment/b/${ID}`,
      type: "image/png",
      disposition: `inline; filename="_rger.png"; filename*=UTF-8''%C3%84rger.png`,
      seconds: 300,
    });
    for (const type of ["image/svg+xml", "text/html", "application/octet-stream"]) {
      backend.found = found(type);
      await get();
      expect(backend.signed.at(-1)?.disposition).toMatch(/^attachment;/);
    }
    backend.found = found("image/png");
    await get("?download=1");
    expect(backend.signed.at(-1)?.disposition).toMatch(/^attachment;/);
  });

  it("answers the link as JSON with ?link=1", async () => {
    const response = await get("?link=1");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      url: `https://s3.test/attachment/b/${ID}?sig=1`,
      expiresAt: 1234,
      file: found("image/png").view,
    });
  });

  it("streams the preview with an ETag, and answers 304 when it matches", async () => {
    const response = await get("?preview=1");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(response.headers.get("etag")).toBe(`"${ID}-p"`);
    expect(response.headers.get("cache-control")).toBe(
      "private, max-age=300, stale-while-revalidate=86400",
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("vercel-cdn-cache-control")).toBe("no-store");
    expect(await response.text()).toBe(`webp:preview/${ID}.webp`);
    const again = await get("?preview=1", { "if-none-match": `W/"${ID}-p"` });
    expect(again.status).toBe(304);
    expect(again.headers.get("etag")).toBe(`"${ID}-p"`);
    backend.found = found("image/png", { purpose: "avatar" });
    expect((await get("?preview=1")).headers.get("cache-control")).toBe(
      "private, max-age=31536000, immutable",
    );
    // The check knows which form is asked for: a profile photo is read only as its preview.
    backend.asked = [];
    await get("?preview=1");
    await get("?link=1");
    expect(backend.asked).toEqual([
      { id: ID, preview: true },
      { id: ID, preview: false },
    ]);
    backend.found = found("image/png", {}, "pending");
    expect((await get("?preview=1")).status).toBe(404);
  });
});
