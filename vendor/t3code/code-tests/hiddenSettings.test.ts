// The rules for the Settings pages that Factory leaves out, in the overlay file hiddenSettings.ts.
// Run it from the repo root: node --test "vendor/t3code/code-tests/*.test.ts"
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  hiddenSettingsRedirect,
  isShownInFactory,
  withoutHiddenPages,
} from "../code-overlay/apps/web/src/factory/hiddenSettings.ts";

// The first group of upstream's settings menu (settingsSearch.ts), and one more after it.
const preferences = {
  heading: "Preferences",
  headingHidden: true,
  paths: [
    "/settings/general",
    "/settings/appearance",
    "/settings/chat",
    "/settings/diffs",
    "/settings/keybindings",
    "/settings/voice",
    "/settings/snap-shot",
  ],
};
const code = {
  heading: "Code",
  paths: ["/settings/projects", "/settings/source-control", "/settings/worktrees"],
};

test("the menu leaves out SnapShots and keeps every other page in order", () => {
  assert.deepEqual(withoutHiddenPages([preferences, code]), [
    {
      heading: "Preferences",
      headingHidden: true,
      paths: [
        "/settings/general",
        "/settings/appearance",
        "/settings/chat",
        "/settings/diffs",
        "/settings/keybindings",
        "/settings/voice",
      ],
    },
    code,
  ]);
});

test("the menu drops a group that has no page left", () => {
  const onlySnapShots = { heading: "Capture", paths: ["/settings/snap-shot"] };
  assert.deepEqual(withoutHiddenPages([onlySnapShots, code]), [code]);
});

test("the menu leaves the groups it was given unchanged", () => {
  withoutHiddenPages([preferences]);
  assert.equal(preferences.paths.length, 7);
});

test("search leaves out the entries that lead to SnapShots", () => {
  assert.equal(isShownInFactory({ to: "/settings/snap-shot" }), false);
  assert.equal(isShownInFactory({ to: "/settings/general" }), true);
});

test("the address of SnapShots opens General", () => {
  assert.equal(hiddenSettingsRedirect("/settings/snap-shot"), "/settings/general");
  assert.equal(hiddenSettingsRedirect("/settings/general"), null);
  assert.equal(hiddenSettingsRedirect("/settings/providers"), null);
});
