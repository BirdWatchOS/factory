// Light, dark or system appearance, kept in the factory_theme cookie.
// After t3code@cba2f06 apps/web/src/hooks/useTheme.ts (no-transitions switch, theme-color meta).
//
// THEME_SCRIPT (lib/theme-script.ts) sets the <html> class before the first paint. React never
// touches that class; applyTheme() changes it directly.
import { useSyncExternalStore } from "react";

import { setUiCookie, type Theme, UI_COOKIES, useUi } from "~/lib/session";
import { DARK_QUERY, THEME_COLORS } from "~/lib/theme-script";

export type { Theme };
export type ResolvedTheme = "light" | "dark";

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
