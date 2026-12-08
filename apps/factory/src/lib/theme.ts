// Light, dark or system appearance, kept in the factory_theme cookie.
// After t3code@cba2f06 apps/web/src/hooks/useTheme.ts (no-transitions switch, theme-color meta).
//
// The server renders class="dark" for an explicit Dark choice. THEME_SCRIPT runs in <head>
// before the first paint: it resolves System from the media query, sets color-scheme and
// <meta name="theme-color">, follows later system changes, and writes the factory_tz cookie.
// After hydration React never touches the <html> class again; applyTheme() changes it directly.
import { useSyncExternalStore } from "react";

import { setUiCookie, type Theme, UI_COOKIES, useUi } from "~/lib/session";

export type { Theme };
export type ResolvedTheme = "light" | "dark";

const DARK_QUERY = "(prefers-color-scheme: dark)";
const THEME_COLORS: Record<ResolvedTheme, string> = { light: "#fcfcfc", dark: "#000000" };

// Kept tiny and dependency free: it runs inline before anything else on the page.
export const THEME_SCRIPT = `(function(){var d=document.documentElement,m=window.matchMedia("${DARK_QUERY}");function c(){var r=document.cookie.match(/(?:^|;\\s*)${UI_COOKIES.theme}=([^;]*)/);return r?decodeURIComponent(r[1]):"system"}function a(){var t=c(),k=t==="dark"||(t!=="light"&&m.matches);d.classList.toggle("dark",k);d.style.colorScheme=k?"dark":"light";var e=document.querySelector('meta[name="theme-color"]');if(!e){e=document.createElement("meta");e.name="theme-color";document.head.appendChild(e)}e.content=k?"${THEME_COLORS.dark}":"${THEME_COLORS.light}"}a();m.addEventListener("change",a);try{var z=Intl.DateTimeFormat().resolvedOptions().timeZone;if(z)document.cookie="${UI_COOKIES.tz}="+encodeURIComponent(z)+"; path=/; max-age=31536000; samesite=lax"+(location.protocol==="https:"?"; secure":"")}catch(_){}})();`;

/** The class the server puts on <html> for a choice: only an explicit Dark is known there. */
export function serverThemeClass(theme: Theme): string | undefined {
  return theme === "dark" ? "dark" : undefined;
}

export function resolveTheme(theme: Theme, systemDark: boolean): ResolvedTheme {
  if (theme === "system") return systemDark ? "dark" : "light";
  return theme;
}

function systemPrefersDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia(DARK_QUERY).matches;
}

function subscribeSystem(listener: () => void): () => void {
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/** Applies a choice to the document now, without animating every color on the page. */
export function applyTheme(theme: Theme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const resolved = resolveTheme(theme, systemPrefersDark());
  root.classList.add("no-transitions");
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.append(meta);
  }
  // Force a style flush so the no-transitions rule applies before it is removed.
  void root.offsetHeight;
  const background = getComputedStyle(document.body).backgroundColor.trim();
  meta.content =
    background &&
    !["transparent", "rgba(0, 0, 0, 0)", "rgba(0 0 0 / 0)"].includes(background.toLowerCase())
      ? background
      : THEME_COLORS[resolved];
  window.requestAnimationFrame(() => root.classList.remove("no-transitions"));
}

/** Saves a choice and applies it at once. */
export function setTheme(theme: Theme): void {
  setUiCookie(UI_COOKIES.theme, theme);
  applyTheme(theme);
}

/**
 * The appearance choice (System, Light or Dark), the theme it resolves to now, and a setter.
 * On the server and during hydration, System resolves to light.
 */
export function useAppearance(): {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
} {
  const { theme } = useUi();
  const systemDark = useSyncExternalStore(subscribeSystem, systemPrefersDark, () => false);
  return { theme, resolvedTheme: resolveTheme(theme, systemDark), setTheme };
}
