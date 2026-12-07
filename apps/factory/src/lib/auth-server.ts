import { convexBetterAuthReactStart } from "@convex-dev/better-auth/react-start";

const auth = convexBetterAuthReactStart({
  convexUrl: process.env.VITE_CONVEX_URL!,
  convexSiteUrl: process.env.VITE_CONVEX_SITE_URL!,
});

export const { getToken } = auth;

/**
 * The header Better Auth reads the caller's IP from (packages/backend/convex/auth.ts). Convex
 * replaces x-forwarded-for with the address that called it, which for this proxy is a Vercel
 * server, so the caller's own IP travels in this header instead.
 */
const CLIENT_IP_HEADER = "x-factory-client-ip";

/** The caller's IP as Vercel saw it: x-real-ip, else the first x-forwarded-for address. */
function clientIp(headers: Headers): string | null {
  const real = headers.get("x-real-ip")?.trim();
  if (real) return real;
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}

/**
 * Better Auth's routes, proxied to the Convex site with the caller's IP, so sign-in and
 * password reset limits count each caller on their own. A client-sent copy of the header is
 * dropped first: only Vercel's own headers decide it.
 */
export function handler(request: Request): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.delete(CLIENT_IP_HEADER);
  const ip = clientIp(request.headers);
  if (ip) headers.set(CLIENT_IP_HEADER, ip);
  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const init: RequestInit & { duplex?: "half" } = {
    method: request.method,
    headers,
    redirect: "manual",
    ...(hasBody ? { body: request.body, duplex: "half" as const } : {}),
  };
  return auth.handler(new Request(request.url, init));
}
