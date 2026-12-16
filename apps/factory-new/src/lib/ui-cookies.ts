// The cookie behind each remembered UI value (lib/session.ts). Import-free, so the theme script
// in the static root layout can name them (lib/theme-script.ts).
import type { UiState } from "~/lib/session";

export const UI_COOKIES = {
  sidebarOpen: "factory_sidebar_open",
  sidebarWidth: "factory_sidebar_width",
  threadWidth: "factory_thread_width",
  channelsOpen: "factory_channels_open",
  theme: "factory_theme",
  tz: "factory_tz",
} as const satisfies Record<keyof UiState, string>;
