// The addresses of the Settings sections, with no other imports, so next.config.ts can read them
// for the redirects from the old board Settings addresses. sections.ts gives each its label and icon.

/** Each Settings section's last path segment: /settings/<section>. */
export const SETTINGS_SECTIONS = [
  "account",
  "tokens",
  "machines",
  "people",
  "service-keys",
  "agent-runs",
  "connect",
] as const;

export type SettingsPath = `/settings/${(typeof SETTINGS_SECTIONS)[number]}`;

/** The section /settings opens. */
export const FIRST_SETTINGS_PATH: SettingsPath = "/settings/account";

/**
 * The redirects for Settings' old addresses: /settings opens the first section, and
 * /board/<board>/settings/<section>/... opens that section, or the first one when the section
 * does not exist. Settings is one page for the whole app.
 */
export function settingsRedirects(): { source: string; destination: string; permanent: false }[] {
  const sections = SETTINGS_SECTIONS.join("|");
  return [
    { source: "/settings", destination: FIRST_SETTINGS_PATH, permanent: false },
    {
      source: `/board/:board/settings/:section(${sections})/:rest*`,
      destination: "/settings/:section",
      permanent: false,
    },
    { source: "/board/:board/settings/:rest*", destination: FIRST_SETTINGS_PATH, permanent: false },
  ];
}
