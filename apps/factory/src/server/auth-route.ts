import { authHandler } from "@birdwatch/factory-backend/auth";

// Better Auth's routes (/api/auth/*), with one addition: a successful sign-in or sign-out answers
// Clear-Site-Data: "cache", so the next person on a shared browser never sees the previews and
// photos the browser kept for the last one. Chromium honours it on a fetch answer; whether Firefox
// and Safari do is unverified.

const CLEARS_CACHE = new Set(["/api/auth/sign-in/email", "/api/auth/sign-out"]);

export async function handleAuth(request: Request): Promise<Response> {
  const response = await authHandler(request);
  const path = new URL(request.url).pathname;
  if (!CLEARS_CACHE.has(path) || response.status < 200 || response.status >= 300) return response;
  // A copy with headers of its own, so the header can be added whatever Better Auth returned.
  const headers = new Headers(response.headers);
  headers.set("clear-site-data", '"cache"');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
