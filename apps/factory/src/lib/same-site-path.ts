// Where a "redirect" or "return to" address may send the browser: only a page on this site.
// The check reads the address the way the browser does, so "/\evil.example" and "/<tab>/evil.example",
// which a browser opens as https://evil.example/, are refused like "//evil.example".

/** A stand-in origin: any address that leaves it names another site. */
const HERE = "https://here.invalid";

/**
 * The path, search and hash of `target` when it is a page on this site ("/board?x=1#m"), else
 * undefined. Only addresses that start with "/" count; full addresses are refused.
 */
export function sameSitePath(target: string | null | undefined): string | undefined {
  if (!target?.startsWith("/")) return undefined;
  let url: URL;
  try {
    url = new URL(target, HERE);
  } catch {
    return undefined;
  }
  if (url.origin !== HERE) return undefined;
  return `${url.pathname}${url.search}${url.hash}`;
}
