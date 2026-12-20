// What a request says about who sent it: the client's IP address and browser. Better Auth's
// sign-in limits (auth.ts) and the board's rate limits (rateLimits.ts) read the address the same
// way, with Better Auth's own helper, which cuts an IPv6 address to its /64 network. The audit
// log keeps the address as sent.
import { isIP } from "node:net";

import { getIP } from "@better-auth/core/utils/ip";

/**
 * The headers that carry the caller's IP, in order. Vercel serves the web app and sets both to
 * the address that called it, replacing whatever the caller sent.
 */
export const IP_HEADERS = ["x-real-ip", "x-forwarded-for"];

/**
 * The client's IP address for counting requests, as Better Auth reads it: the first of IP_HEADERS
 * that holds one valid address, with an IPv6 address cut to its /64 network. When no header holds
 * one: null in production, 127.0.0.1 when NODE_ENV is test or development.
 */
export function clientIp(headers: Headers): string | null {
  return getIP(headers, { advanced: { ipAddress: { ipAddressHeaders: IP_HEADERS } } });
}

/** What a request says about its sender. Audit log rows keep it (lib/audit.ts). */
export interface RequestInfo {
  ip: string | null;
  userAgent: string | null;
}

/**
 * The client's IP address and browser (User-Agent, at most 512 characters), when sent. The
 * address is the first of IP_HEADERS that holds one valid address, kept whole as sent (IPv6
 * too), or null.
 */
export function requestInfo(headers: Headers): RequestInfo {
  return { ip: exactIp(headers), userAgent: headers.get("user-agent")?.slice(0, 512) ?? null };
}

function exactIp(headers: Headers): string | null {
  for (const name of IP_HEADERS) {
    const values = (headers.get(name) ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    if (values.length === 1 && isIP(values[0]!) !== 0) return values[0]!;
  }
  return null;
}
