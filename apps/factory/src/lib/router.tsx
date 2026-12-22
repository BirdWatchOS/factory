"use client";
// Links and navigation for the app's code, on Next.js's App Router (next/link, next/navigation).
// A target names a route pattern and its params, such as { to: "/board/$board/c/$", params:
// { board, _splat: "eng/db" } } ($name is one path segment, a bare $ is the rest of the path,
// "." is the current path), and the URL's search as an object. Search values that are not plain
// text are written as JSON (?thread=12, ?reset=true) and read back the same way, so every
// address the app wrote before still opens the same page.
//
// The pending navigation: a link or navigate() call remembers where it is going until the
// address changes, so the sidebar can mark the clicked row at once and the progress bar can show
// while the next page loads (NavigationEvents, mounted once in app/providers.tsx).
//
// replaceSearch changes only the search of the current entry, with the browser's own
// history.replaceState: no navigation, so no new copy of the page. Next.js 16 takes such a change
// into its router, and usePathname and useSearchParams follow it in a transition
// (node_modules/next/dist/docs/app/getting-started/linking-and-navigating.md, "Native History
// API"). The page loads its data in the browser (D141), so the server needs no such search.
import NextLink from "next/link";
import {
  useParams as useNextParams,
  usePathname,
  useRouter as useNextRouter,
  useSearchParams,
} from "next/navigation";
import {
  type ComponentProps,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";

export type Search = Record<string, unknown>;

/** The next search: an object, a function of the current one, or true to keep it. */
export type SearchUpdate = Search | ((prev: Search) => Search) | true;

export interface Target {
  /** A path or route pattern, or "." (the default) for the current path. */
  to?: string;
  /** The values of the pattern's $name segments; _splat fills a bare $. */
  params?: Record<string, string | undefined>;
  search?: SearchUpdate;
  hash?: string;
}

export interface NavigateOptions extends Target {
  /** Replaces the current history entry instead of adding one. */
  replace?: boolean;
}

/** One search value as text: plain text as it is, anything else (or text that reads as JSON) as JSON. */
function encodeValue(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") {
    try {
      JSON.parse(value);
    } catch {
      return value;
    }
    return JSON.stringify(value);
  }
  return JSON.stringify(value);
}

/** "?thread=12&q=db" from { thread: 12, q: "db" }; "" when nothing is left. Undefined values are dropped. */
export function stringifySearch(search: Search): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    const text = encodeValue(value);
    if (text !== undefined) params.set(key, text);
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** The search object of a query string: each value read as JSON when it parses, else as text. */
export function parseSearch(query: string | URLSearchParams): Search {
  const params = typeof query === "string" ? new URLSearchParams(query) : query;
  const out: Search = {};
  for (const [key, raw] of params) {
    try {
      out[key] = JSON.parse(raw);
    } catch {
      out[key] = raw;
    }
  }
  return out;
}

/** "/board/$board/c/$" with { board: "main", _splat: "eng/db" } is "/board/main/c/eng/db". */
export function fillPath(pattern: string, params: Record<string, string | undefined> = {}): string {
  return pattern
    .split("/")
    .map((segment) => {
      if (segment === "$") {
        return (params._splat ?? "").split("/").filter(Boolean).map(encodeURIComponent).join("/");
      }
      if (segment.startsWith("$")) return encodeURIComponent(params[segment.slice(1)] ?? "");
      return segment;
    })
    .join("/");
}

export interface Place {
  pathname: string;
  search: Search;
}

/** The address a target points at, from the place it is followed from. */
export function hrefOf(target: Target, from: Place): string {
  const pathname =
    target.to === undefined || target.to === "."
      ? from.pathname
      : fillPath(target.to, target.params);
  const search =
    target.search === true
      ? from.search
      : typeof target.search === "function"
        ? target.search(from.search)
        : (target.search ?? {});
  return pathname + stringifySearch(search) + (target.hash ? `#${target.hash}` : "");
}

function pathOf(href: string): string {
  return href.split(/[?#]/, 1)[0] ?? "";
}

function windowPlace(): Place & { href: string } {
  const { pathname, search, hash } = window.location;
  return { pathname, search: parseSearch(search), href: pathname + search + hash };
}

// The pending navigation, browser only.
let pendingHref: string | null = null;
const pendingListeners = new Set<() => void>();

function setPending(href: string | null): void {
  if (pendingHref === href) return;
  pendingHref = href;
  if (href === null) writeWaitingSearch();
  for (const listener of pendingListeners) listener();
}

/** A search change replaceSearch keeps until the navigation on its way lands, and its page. */
let waitingSearch: { pathname: string; update: (prev: Search) => Search } | null = null;

function writeSearch(update: (prev: Search) => Search): void {
  const from = windowPlace();
  const hash = window.location.hash.slice(1);
  const href = hrefOf({ search: update, ...(hash ? { hash } : {}) }, from);
  if (href !== from.href) window.history.replaceState(null, "", href);
}

/** Writes the search change that waited for a navigation, if it is still on the same page. */
function writeWaitingSearch(): void {
  const waiting = waitingSearch;
  waitingSearch = null;
  if (waiting && waiting.pathname === window.location.pathname) writeSearch(waiting.update);
}

/**
 * Changes the current entry's search without a navigation (see the top of this file). While a
 * navigation is on its way, the change waits until it lands and then applies to its address, so
 * it never cuts that navigation short or is lost under it; Back or Forward drops it.
 */
export function replaceSearch(update: (prev: Search) => Search): void {
  if (typeof window === "undefined") return;
  if (pendingHref === null) {
    writeSearch(update);
    return;
  }
  const pathname = window.location.pathname;
  const earlier = waitingSearch?.pathname === pathname ? waitingSearch.update : null;
  waitingSearch = { pathname, update: earlier ? (prev) => update(earlier(prev)) : update };
}

/** Hears every navigation the app starts: where from, where to, and whether its search was made from the current one. */
export type NavigationListener = (from: string, to: string, keepsSearch: boolean) => void;

const navigationListeners = new Set<NavigationListener>();

/** Calls `listener` at the start of each navigation through Link or navigate(). Answers how to stop. */
export function onNavigation(listener: NavigationListener): () => void {
  navigationListeners.add(listener);
  return () => {
    navigationListeners.delete(listener);
  };
}

function announceNavigation(to: string, search: SearchUpdate | undefined): void {
  const from = windowPlace().href;
  const keepsSearch = search === true || typeof search === "function";
  for (const listener of navigationListeners) listener(from, to, keepsSearch);
}

function subscribePending(listener: () => void): () => void {
  pendingListeners.add(listener);
  return () => {
    pendingListeners.delete(listener);
  };
}

const getPending = () => pendingHref;
const getNoPending = () => null;

/** Where a navigation that has not shown yet is going, or null. */
export function usePendingHref(): string | null {
  return useSyncExternalStore(subscribePending, getPending, getNoPending);
}

/** The path a navigation that has not shown yet is going to, or null. */
export function usePendingPath(): string | null {
  const href = usePendingHref();
  return href === null ? null : pathOf(href);
}

/** Whether a navigation is on its way. */
export function useNavigationPending(): boolean {
  return usePendingHref() !== null;
}

/**
 * The pending navigation landed (the address changed): nothing is on its way any more, and a
 * search change that waited for it is written now.
 */
export function navigationLanded(): void {
  setPending(null);
}

/** Ends the pending navigation once the address changes, or the person goes Back or Forward. */
export function NavigationEvents(): null {
  useAddressEffect(navigationLanded);
  useEffect(() => {
    // Back or Forward: a search change still waiting belonged to the entry that was left.
    const clear = () => {
      waitingSearch = null;
      setPending(null);
    };
    window.addEventListener("popstate", clear);
    return () => window.removeEventListener("popstate", clear);
  }, []);
  return null;
}

/** Runs `effect` after each change of address (path or search) has rendered, and once at first. */
export function useAddressEffect(effect: (href: string) => void): void {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const href = query ? `${pathname}?${query}` : pathname;
  const onAddress = useEffectEvent(effect);
  useEffect(() => {
    onAddress(href);
  }, [href]);
}

/** Runs `effect` after each change of path has rendered (not of search alone), and once at first. */
export function usePathEffect(effect: (pathname: string) => void): void {
  const pathname = usePathname();
  const onPath = useEffectEvent(effect);
  useEffect(() => {
    onPath(pathname);
  }, [pathname]);
}

/** Goes to a target, keeping the scroll position when only the search changes. */
/**
 * What a navigation to `href` does, given the window's address and the navigation still on its way
 * (if any). It is skipped only when it would land where things are already going. Going back to the
 * window's own address while another navigation is on its way still navigates, so the newer one
 * wins (typing "bugs" then deleting back to "bug" must not leave the address at "bugs"), and then
 * nothing is left pending, because the address will not change.
 */
export function navigationStep(
  href: string,
  windowHref: string,
  pending: string | null,
): { navigate: boolean; pending: string | null } {
  if (href === (pending ?? windowHref)) return { navigate: false, pending };
  return { navigate: true, pending: href === windowHref ? null : href };
}

export function useNavigate(): (options: NavigateOptions) => Promise<void> {
  const router = useNextRouter();
  return (options) => {
    const from = windowPlace();
    const href = hrefOf(options, from);
    const step = navigationStep(href, from.href, pendingHref);
    if (!step.navigate) return Promise.resolve();
    announceNavigation(href, options.search);
    setPending(step.pending);
    const scroll = pathOf(href) !== from.pathname;
    if (options.replace) router.replace(href, { scroll });
    else router.push(href, { scroll });
    return Promise.resolve();
  };
}

/**
 * The route's params. A catch-all folder named [...splat] comes back as _splat, the rest of the
 * path joined with "/", as route patterns write it.
 */
export function useParams(): Record<string, string | undefined> {
  const params = useNextParams();
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(params ?? {})) {
    if (key === "splat") out._splat = Array.isArray(value) ? value.join("/") : value;
    else out[key] = Array.isArray(value) ? value.join("/") : value;
  }
  return out;
}

/**
 * A board page's params. Next.js keeps a page it left mounted and hidden, and renders it again
 * with the next route's params: after a move from the board into Settings, it has no board. Such
 * a page keeps the params it last had with a board, so it never asks the server about an empty
 * board.
 */
export function useBoardParams(): Record<string, string | undefined> {
  const params = useParams();
  const [kept, setKept] = useState(params);
  const onBoard = params.board !== undefined && params.board !== "";
  if (onBoard && !sameParams(params, kept)) setKept(params);
  return onBoard ? params : kept;
}

function sameParams(
  a: Record<string, string | undefined>,
  b: Record<string, string | undefined>,
): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

/** The URL's search, checked by `validate` when given (each route's own validateSearch). */
export function useSearch(): Search;
export function useSearch<T>(validate: (search: Search) => T): T;
export function useSearch<T>(validate?: (search: Search) => T): T | Search {
  const query = useSearchParams().toString();
  return useMemo(() => {
    const search = parseSearch(query);
    return validate ? validate(search) : search;
  }, [query, validate]);
}

export type LinkProps = Omit<ComponentProps<"a">, "href"> &
  Target & {
    /** A ready address on this site, used as it is instead of to, params and search. */
    href?: string;
    replace?: boolean;
    /** false: never load the page ahead of a click. */
    preload?: false;
  };

/** Whether a link's address depends on the current one: a relative path or a search update. */
function followsCurrent(target: Target & { href?: string }): boolean {
  if (target.href !== undefined) return false;
  return (
    target.to === undefined ||
    target.to === "." ||
    target.search === true ||
    typeof target.search === "function"
  );
}

/**
 * A link to a target. Links that keep the current path or search read the current address, so
 * only those render inside the page's own search; the rest never read it.
 */
export function Link(props: LinkProps) {
  return followsCurrent(props) ? <RelativeLink {...props} /> : <AbsoluteLink {...props} />;
}

function RelativeLink(props: LinkProps) {
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const href = hrefOf(props, { pathname, search: parseSearch(query) });
  return <AnchorLink {...props} href={href} pathname={pathname} />;
}

function AbsoluteLink(props: LinkProps) {
  const pathname = usePathname();
  const href = props.href ?? hrefOf(props, { pathname, search: {} });
  return <AnchorLink {...props} href={href} pathname={pathname} />;
}

function AnchorLink({
  href,
  pathname,
  to: _to,
  params: _params,
  search,
  hash: _hash,
  replace,
  preload,
  ...rest
}: Omit<LinkProps, "href"> & { href: string; pathname: string }) {
  return (
    <NextLink
      {...rest}
      href={href}
      // A search change keeps the scroll position; only a new path starts at the top.
      scroll={pathOf(href) !== pathname}
      replace={replace}
      {...(preload === false ? { prefetch: false } : {})}
      onNavigate={() => {
        announceNavigation(href, search);
        if (href !== windowPlace().href) setPending(href);
      }}
    />
  );
}
