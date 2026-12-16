import { describe, expect, it } from "vitest";

import { SETTINGS_SECTIONS, settingsRedirects } from "./paths";
import { FIRST_SETTINGS_PATH, SETTINGS_GROUPS, settingsSectionFor } from "./sections";

describe("settingsSectionFor", () => {
  it("finds the section a Settings path shows", () => {
    expect(settingsSectionFor("/settings/tokens")?.label).toBe("Personal tokens");
    expect(settingsSectionFor("/settings/service-keys")?.label).toBe("Service keys");
    expect(settingsSectionFor("/settings/machines")?.label).toBe("Machines");
  });

  it("puts Machines in the You group, for everyone", () => {
    const you = SETTINGS_GROUPS.find((group) => group.heading === "You");
    const machines = you?.links.find((link) => link.to === "/settings/machines");
    expect(machines?.label).toBe("Machines");
    expect(machines?.ownerOnly).toBeUndefined();
  });

  it("ignores a trailing slash", () => {
    expect(settingsSectionFor("/settings/people/")?.to).toBe("/settings/people");
  });

  it("is null for /settings, unknown sections and pages outside Settings", () => {
    expect(settingsSectionFor("/settings")).toBeNull();
    expect(settingsSectionFor("/settings/nope")).toBeNull();
    expect(settingsSectionFor("/board/main/c/people")).toBeNull();
    expect(settingsSectionFor("/board/main/settings/people")).toBeNull();
  });

  it("knows every section in the nav", () => {
    for (const link of SETTINGS_GROUPS.flatMap((group) => group.links)) {
      expect(settingsSectionFor(link.to)).toBe(link);
    }
  });
});

describe("settingsRedirects", () => {
  it("names every section in the nav, and nothing else", () => {
    const linked = SETTINGS_GROUPS.flatMap((group) => group.links).map((link) => link.to);
    expect(SETTINGS_SECTIONS.map((section) => `/settings/${section}`).toSorted()).toEqual(
      linked.toSorted(),
    );
  });

  it("sends /settings and old board addresses to a section", () => {
    const redirects = settingsRedirects();
    expect(redirects[0]).toMatchObject({ source: "/settings", destination: FIRST_SETTINGS_PATH });
    expect(redirects[1]?.source).toBe(
      `/board/:board/settings/:section(${SETTINGS_SECTIONS.join("|")})/:rest*`,
    );
    expect(redirects[1]?.destination).toBe("/settings/:section");
    // Nothing, or a section that does not exist, opens the first one.
    expect(redirects[2]).toMatchObject({
      source: "/board/:board/settings/:rest*",
      destination: FIRST_SETTINGS_PATH,
    });
  });
});
