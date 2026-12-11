import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { codePersonCookie } from "~/features/settings/code-servers";

const h = vi.hoisted(() => ({ token: undefined as string | undefined, shellOk: true }));

vi.mock("~/lib/auth-server", () => ({ getToken: async () => h.token }));

import { servePage } from "./code-page";

// A token as getToken returns it: header, payload and signature, each base64url.
const base64url = (text: string) =>
  btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const token = (payload: unknown) =>
  [base64url('{"alg":"RS256"}'), base64url(JSON.stringify(payload)), "signature"].join(".");

const page = () => servePage(new Request("https://factory.example/code/pair?host=x"));

beforeEach(() => {
  h.token = undefined;
  h.shellOk = true;
  vi.stubGlobal("fetch", async (url: URL) =>
    h.shellOk && url.pathname === "/code/_shell.html"
      ? new Response("<html>T3 Code</html>")
      : new Response("missing", { status: 404 }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the page of /code", () => {
  it("sends a signed-out person to the sign-in page, and back here after", async () => {
    const response = await page();
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://factory.example/sign-in?redirect=%2Fcode%2Fpair%3Fhost%3Dx",
    );
  });

  it("serves the app's page, and names the signed-in person in a cookie", async () => {
    h.token = token({ sub: "k57abc" });
    const response = await page();
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("<html>T3 Code</html>");
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("set-cookie")).toBe(codePersonCookie(h.token));
    expect(response.headers.get("set-cookie")).toContain("factory_code_person=k57abc");
  });

  it("sets no cookie for a token without a person", async () => {
    h.token = token({ iat: 1 });
    const response = await page();
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("says so when the app was not built", async () => {
    h.token = token({ sub: "k57abc" });
    h.shellOk = false;
    expect((await page()).status).toBe(503);
  });
});
