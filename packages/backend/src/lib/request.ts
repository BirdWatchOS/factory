// What a request says about who sent it: the client's IP address and browser. Better Auth's
// sign-in limits (auth.ts) and the board's rate limits (rateLimits.ts) read the address the same
// way, with Better Auth's own helper.
import { getIP } from "@better-auth/core/utils/ip";

/**
 * The headers that carry the caller's IP, in order. Vercel serves the web app and sets both to
 * the address that called it, replacing whatever the caller sent.
 */
export const IP_HEADERS = ["x-real-ip", "x-forwarded-for"];

/**
 * The client's IP address, as Better Auth reads it: the first of IP_HEADERS that holds one valid
 * address, with an IPv6 address cut to its /64 network. Null when no header holds one.
 */
export function clientIp(headers: Headers): string | null {
  return getIP(headers, { advanced: { ipAddress: { ipAddressHeaders: IP_HEADERS } } });
}

/** What a request says about its sender. Audit log rows keep it (lib/audit.ts). */
export interface RequestInfo {
  ip: string | null;
  userAgent: string | null;
}

/** The client's IP address and browser (User-Agent, at most 512 characters), when sent. */
export function requestInfo(headers: Headers): RequestInfo {
  return { ip: clientIp(headers), userAgent: headers.get("user-agent")?.slice(0, 512) ?? null };
}
