// The person's own servers in Factory, as Factory's Servers page lists them in this browser.
//
// This app cannot tell by itself that Factory made a server: a server that runs a copy of T3's
// code reports itself the same way as one that runs from a git checkout. So each time Factory's
// Servers page lists the person's own servers, it writes their addresses to localStorage
// (apps/factory/src/features/settings/code-servers.ts in Factory). A server at one of them is
// Factory's. This file has no React and no app imports, so its rules can be tested alone.

// Written by Factory's Servers page.
export const OWN_SERVERS_KEY = "factory:code:servers";

// The origin of an http or https address, or null for anything else.
function originOf(address: string): string | null {
  try {
    const url = new URL(address);
    return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
  } catch {
    return null;
  }
}

// The origins on Factory's list. An entry of the wrong shape is left out, and anything that is
// not a list counts as an empty one.
export function parseOwnServers(text: string | null): string[] {
  if (text === null) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const { v, url } = item as Record<string, unknown>;
    if (v !== 1 || typeof url !== "string") return [];
    return originOf(url) ?? [];
  });
}

// Whether a saved server, reached at `addresses`, is one of the person's servers in Factory.
export function isOwnServer(text: string | null, addresses: ReadonlyArray<string>): boolean {
  const listed = parseOwnServers(text);
  return addresses.some((address) => {
    const origin = originOf(address);
    return origin !== null && listed.includes(origin);
  });
}
