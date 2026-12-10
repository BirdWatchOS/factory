import { createFileRoute } from "@tanstack/react-router";

import { getToken } from "~/lib/auth-server";

// T3 Code's web app at /code (docs/code/README.md). Its files are static, built into
// public/code by scripts/code/build-web.ts. Every page load comes here first: a signed-out
// person goes to Factory's sign-in, everyone else gets the app's page. The app itself then
// talks only to the code servers the person paired with (Settings, Servers).
const SHELL_PATH = "/code/_shell.html";

async function servePage(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (!(await getToken())) {
    const target = new URL("/sign-in", url);
    target.searchParams.set("redirect", url.pathname + url.search);
    return Response.redirect(target, 302);
  }
  const shell = await fetch(new URL(SHELL_PATH, url));
  if (!shell.ok) {
    return new Response("The code app was not built into this deployment.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }
  return new Response(shell.body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

export const Route = createFileRoute("/code/$")({
  server: {
    handlers: {
      GET: ({ request }) => servePage(request),
    },
  },
});
