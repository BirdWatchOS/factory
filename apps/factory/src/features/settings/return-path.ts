// Where the Settings page's Back link goes: the last page outside Settings this tab showed, such
// as a channel with a thread open or a chat, else the board. The tab keeps it in sessionStorage,
// so a reload inside Settings still goes back to that page.
import { useRouter } from "@tanstack/react-router";
import { useEffect, useSyncExternalStore } from "react";

const STORAGE_KEY = "factory:settings-return";
const FALLBACK = "/board";

function pathnameOf(href: string): string {
  return href.split(/[?#]/, 1)[0] ?? "";
}

export function isSettingsPath(pathname: string): boolean {
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

/**
 * The page Back goes to from a remembered address: only a page on this site outside Settings,
 * else the board.
 */
export function settingsReturnPath(stored: string | null | undefined): string {
  if (!stored || !stored.startsWith("/") || stored.startsWith("//") || stored.startsWith("/\\")) {
    return FALLBACK;
  }
  return isSettingsPath(pathnameOf(stored)) ? FALLBACK : stored;
}

/** The Back link's words: "Back to chat" from a chat, "Back to board" from the board. */
export function settingsBackLabel(path: string): string {
  const area = pathnameOf(path).split("/")[1];
  if (area === "chat") return "Back to chat";
  if (area === "board") return "Back to board";
  return "Back";
}

function remember(href: string): void {
  if (isSettingsPath(pathnameOf(href))) return;
  try {
    sessionStorage.setItem(STORAGE_KEY, href);
  } catch {
    // Storage can be off. Back then goes to the board.
  }
}

function readReturnPath(): string {
  try {
    return settingsReturnPath(sessionStorage.getItem(STORAGE_KEY));
  } catch {
    return FALLBACK;
  }
}

const serverReturnPath = () => FALLBACK;
// Only a page outside Settings changes the value, and Settings is gone by then.
const subscribeNever = () => () => undefined;

/** Remembers each page outside Settings as it shows. The signed-in layout runs this once. */
export function useRememberSettingsReturn(): void {
  const router = useRouter();
  useEffect(() => {
    remember(router.state.location.href);
    return router.subscribe("onResolved", (event) => remember(event.toLocation.href));
  }, [router]);
}

/** Where Back goes. The server renders the board; the browser then shows the remembered page. */
export function useSettingsReturnPath(): string {
  return useSyncExternalStore(subscribeNever, readReturnPath, serverReturnPath);
}
