// Factory serves this app under a path (/code/), set by Vite's `base` at build time. The router
// sees paths without it, so upstream routes, links and `router.history` calls stay unchanged.
// With base "/" (upstream's default) this returns undefined: the history is exactly upstream's.

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export function basePathHistoryOptions() {
  if (!BASE) return undefined;
  return {
    parseLocation: () => parseHref(stripBase(window.location.pathname), window.history.state),
    createHref: (href: string) => BASE + href,
  };
}

function stripBase(pathname: string): string {
  const path =
    pathname === BASE
      ? "/"
      : pathname.startsWith(BASE + "/")
        ? pathname.slice(BASE.length)
        : pathname;
  return path + window.location.search + window.location.hash;
}

// After @tanstack/history@1.162.0 parseHref (not a direct dependency of this app).
function parseHref(href: string, state: unknown) {
  const sanitized = href.replace(/^\/{2,}/, "/");
  const hashIndex = sanitized.indexOf("#");
  const searchIndex = sanitized.indexOf("?");
  const end =
    hashIndex > 0
      ? searchIndex > 0
        ? Math.min(hashIndex, searchIndex)
        : hashIndex
      : searchIndex > 0
        ? searchIndex
        : sanitized.length;
  const key = (Math.random() + 1).toString(36).substring(7);
  return {
    href: sanitized,
    pathname: sanitized.substring(0, end),
    hash: hashIndex > -1 ? sanitized.substring(hashIndex) : "",
    search:
      searchIndex > -1
        ? sanitized.slice(searchIndex, hashIndex === -1 ? undefined : hashIndex)
        : "",
    state: (state as never) || { __TSR_index: 0, key, __TSR_key: key },
  };
}
