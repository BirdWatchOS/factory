import { identityFromHeaders } from "@birdwatch/factory-backend/auth";
import { access } from "@birdwatch/factory-backend/files";
import { runQuery } from "@birdwatch/factory-backend/functions";
import { type BoardErrorData, isBoardError } from "@birdwatch/factory-backend/lib/errors";
import { contentDisposition } from "@birdwatch/factory-backend/lib/fileStore";
import { FILE_LIMITS, INLINE_TYPES } from "@birdwatch/factory-backend/lib/fileRules";
import { clientIp } from "@birdwatch/factory-backend/lib/request";
import { serverTiming } from "@birdwatch/factory-backend/lib/timing";
import { chargeViewer } from "@birdwatch/factory-backend/rateLimits";
import { getRuntime } from "@birdwatch/factory-backend/runtime";

// GET /api/files/<id>, the session file route (docs/plans/board/12-completeness.md#access-and-download-links):
// one file for the signed-in person, after the read rule on the file's own board
// (packages/backend/src/files.ts access). A file that is missing, deleted or hidden answers 404.
//
// - By default, 302 to a 5-minute S3 link: inline for the safe types (lib/fileRules.ts
//   INLINE_TYPES), as a download for everything else, SVG and HTML included.
// - ?download=1: the same link, always as a download.
// - ?link=1: 200 { url, expiresAt, file } (expiresAt in milliseconds), never cached.
// - ?preview=1: the WebP preview, streamed from the app with an ETag (304 when it matches). A
//   message image may be shown from the browser's cache for up to a day while it checks again in
//   the background (Proposed); a profile photo is cached for a year (a new photo is a new file).
//   Vercel-CDN-Cache-Control: no-store keeps every preview out of Vercel's CDN cache, and makes
//   the CDN pass Cache-Control to the browser unchanged: with Cache-Control alone, it strips
//   stale-while-revalidate (vercel.com/docs/caching/cache-control-headers, read 2026-12-20).
// - A profile photo answers only ?preview=1, its 256 × 256 crop: every other form is 404.
//
// It reads the session without extending it (50 images on a page must not try 50 times), and
// charges one read before it answers 401, so calls without a session count toward the address's
// limit. HEAD gets the same answer without a body (Next.js answers HEAD with GET here). Every
// answer carries Server-Timing.

const NAME = "files.get";
const LINK_CACHE = "private, max-age=240";
const PREVIEW_CACHE = "private, max-age=300, stale-while-revalidate=86400";
const PHOTO_CACHE = "private, max-age=31536000, immutable";

function withTiming(response: Response, startedAt: number): Response {
  response.headers.set("server-timing", serverTiming(startedAt, NAME));
  return response;
}

function errorAnswer(error: BoardErrorData, startedAt: number): Response {
  const headers = new Headers({ "cache-control": "no-store" });
  if (error.retryAfter !== undefined) headers.set("retry-after", String(error.retryAfter));
  const { code, message, retryAfter } = error;
  const body = retryAfter === undefined ? { code, message } : { code, message, retryAfter };
  return withTiming(Response.json({ error: body }, { status: error.status, headers }), startedAt);
}

const notFound = (id: string): BoardErrorData => ({
  code: "file_not_found",
  message: `No file ${id}.`,
  status: 404,
});

/** Does If-None-Match name this ETag (or *)? */
function matches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//, ""))
    .some((tag) => tag === etag || tag === "*");
}

export async function handleFileGet(request: Request, id: string): Promise<Response> {
  const startedAt = performance.now();
  try {
    const identity = await identityFromHeaders(request.headers);
    const refused = await chargeViewer({
      identity,
      ip: clientIp(request.headers),
      kind: "read",
      name: NAME,
    });
    if (refused) return errorAnswer(refused.data, startedAt);
    if (!identity) {
      return errorAnswer(
        { code: "unauthorized", message: "Sign in first.", status: 401 },
        startedAt,
      );
    }
    const store = getRuntime().files;
    if (!store) {
      return errorAnswer(
        { code: "files_not_set_up", message: "File uploads aren't set up here.", status: 503 },
        startedAt,
      );
    }
    const query = new URL(request.url).searchParams;
    const preview = query.get("preview") === "1";
    // A profile photo answers only ?preview=1 (its crop), never its original.
    const found = await runQuery(access, { id, preview }, { identity });

    if (preview) {
      if (found.view.preview !== "ready") return errorAnswer(notFound(id), startedAt);
      const etag = `"${found.view.id}-p"`;
      const headers = new Headers({
        etag,
        "cache-control": found.purpose === "avatar" ? PHOTO_CACHE : PREVIEW_CACHE,
        "x-content-type-options": "nosniff",
        "vercel-cdn-cache-control": "no-store",
      });
      if (matches(request.headers.get("if-none-match"), etag)) {
        return withTiming(new Response(null, { status: 304, headers }), startedAt);
      }
      const preview = await store.stream(found.previewKey);
      if (!preview) return errorAnswer(notFound(id), startedAt);
      headers.set("content-type", "image/webp");
      headers.set("content-length", String(preview.size));
      return withTiming(new Response(preview.body, { status: 200, headers }), startedAt);
    }

    const type = found.view.type;
    const inline = query.get("download") !== "1" && INLINE_TYPES.has(type);
    const link = await store.signGet(found.key, {
      type,
      disposition: contentDisposition(inline ? "inline" : "attachment", found.view.name),
      seconds: FILE_LIMITS.linkSeconds,
    });
    if (query.get("link") === "1") {
      const body = { url: link.url, expiresAt: link.expiresAt, file: found.view };
      return withTiming(
        Response.json(body, { headers: { "cache-control": "no-store" } }),
        startedAt,
      );
    }
    // A fresh Response, never Response.redirect, whose headers cannot be changed afterwards.
    return withTiming(
      new Response(null, {
        status: 302,
        headers: { location: link.url, "cache-control": LINK_CACHE },
      }),
      startedAt,
    );
  } catch (error) {
    if (isBoardError(error)) return errorAnswer(error.data, startedAt);
    console.error(`GET /api/files/${id} failed`, error);
    return errorAnswer(
      { code: "internal", message: "Something went wrong on the board.", status: 500 },
      startedAt,
    );
  }
}
