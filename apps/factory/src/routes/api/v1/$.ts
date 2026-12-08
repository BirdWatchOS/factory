import { createFileRoute } from "@tanstack/react-router";

// The board's HTTP API lives on the Convex deployment (packages/backend/convex/http.ts).
// This route forwards /api/v1/* there, so agents use https://factory.birdwatch.com/api/v1/...
async function forward(request: Request): Promise<Response> {
  const site = process.env.VITE_CONVEX_SITE_URL;
  if (!site)
    return Response.json(
      { error: { code: "internal", message: "The API is not configured." } },
      { status: 500 },
    );
  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, site);
  const headers = new Headers();
  for (const name of ["authorization", "content-type", "x-board-profile", "accept"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const init: RequestInit = { method: request.method, headers };
  if (request.method !== "GET" && request.method !== "HEAD") init.body = await request.text();
  const response = await fetch(target, init);
  return new Response(response.body, {
    status: response.status,
    headers: {
      "content-type": response.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
    },
  });
}

export const Route = createFileRoute("/api/v1/$")({
  server: {
    handlers: {
      GET: ({ request }) => forward(request),
      POST: ({ request }) => forward(request),
      DELETE: ({ request }) => forward(request),
    },
  },
});
