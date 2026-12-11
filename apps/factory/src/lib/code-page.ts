// The page of T3 Code's web app at /code (docs/code/README.md), for Factory's route /code/$. Its
// files are static, built into public/code by scripts/code/build-web.ts. Every page load comes here
// first: a signed-out person goes to Factory's sign-in, everyone else gets the app's page. The app
// itself then talks only to the code servers the person paired with (Settings, Servers). The page
// names the signed-in person in a cookie, so the app can forget another person's data in this
// browser.
import { codePersonCookie } from "~/features/settings/code-servers";
import { getToken } from "~/lib/auth-server";

const SHELL_PATH = "/code/_shell.html";

export async function servePage(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const token = await getToken();
  if (!token) {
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
  const headers = new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  const person = codePersonCookie(token);
  if (person) headers.set("set-cookie", person);
  return new Response(shell.body, { status: 200, headers });
}
