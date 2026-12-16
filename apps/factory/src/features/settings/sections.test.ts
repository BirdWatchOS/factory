import { describe, expect, it } from "vitest";

import {
  FIRST_SETTINGS_PATH,
  movedSettingsPath,
  SETTINGS_GROUPS,
  settingsSectionFor,
} from "./sections";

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

describe("movedSettingsPath", () => {
  it("sends an old board section to the same section", () => {
    expect(movedSettingsPath("account")).toBe("/settings/account");
    expect(movedSettingsPath("connect")).toBe("/settings/connect");
    expect(movedSettingsPath("service-keys/")).toBe("/settings/service-keys");
    expect(movedSettingsPath("tokens/extra")).toBe("/settings/tokens");
    expect(movedSettingsPath("machines")).toBe("/settings/machines");
  });

  it("opens the first section for nothing or an unknown section", () => {
    expect(movedSettingsPath(undefined)).toBe(FIRST_SETTINGS_PATH);
    expect(movedSettingsPath("")).toBe(FIRST_SETTINGS_PATH);
    expect(movedSettingsPath("nope")).toBe(FIRST_SETTINGS_PATH);
  });
});
