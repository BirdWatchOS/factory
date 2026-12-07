// The three appearance choices, in the order the sidebar's theme button cycles them.
import { type LucideIcon, MoonIcon, SunIcon, SunMoonIcon } from "lucide-react";

import type { Theme } from "~/lib/session";

export const THEME_CHOICES: readonly { value: Theme; label: string; icon: LucideIcon }[] = [
  { value: "system", label: "System", icon: SunMoonIcon },
  { value: "light", label: "Light", icon: SunIcon },
  { value: "dark", label: "Dark", icon: MoonIcon },
];

export function themeLabel(theme: Theme): string {
  return THEME_CHOICES.find((choice) => choice.value === theme)?.label ?? "System";
}

/** System, then Light, then Dark, then System again. */
export function nextTheme(theme: Theme): Theme {
  if (theme === "system") return "light";
  if (theme === "light") return "dark";
  return "system";
}
