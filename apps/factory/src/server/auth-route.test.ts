import { beforeEach, expect, it, vi } from "vitest";

import { handleAuth } from "~/server/auth-route";

// The Better Auth route's wrapper, with Better Auth stubbed.

const backend = vi.hoisted(() => ({ status: 200 }));

vi.mock("@birdwatch/factory-backend/auth", () => ({
  authHandler: () => {
    const headers = new Headers({ "content-type": "application/json" });
    headers.append("set-cookie", "a=1; Path=/");
    headers.append("set-cookie", "b=2; Path=/");
    return Promise.resolve(new Response("{}", { status: backend.status, headers }));
  },
}));

const post = (path: string) =>
  handleAuth(new Request(`https://factory.test/api/auth/${path}`, { method: "POST" }));

beforeEach(() => {
  backend.status = 200;
});

it("clears the browser's cache after a sign-in or a sign-out", async () => {
  for (const path of ["sign-in/email", "sign-out"]) {
    const response = await post(path);
    expect(response.headers.get("clear-site-data")).toBe('"cache"');
    expect(response.headers.getSetCookie()).toEqual(["a=1; Path=/", "b=2; Path=/"]);
  }
});

it("leaves other routes and refused sign-ins as they are", async () => {
  expect((await post("request-password-reset")).headers.get("clear-site-data")).toBe(null);
  backend.status = 401;
  const refused = await post("sign-in/email");
  expect(refused.status).toBe(401);
  expect(refused.headers.get("clear-site-data")).toBe(null);
});
