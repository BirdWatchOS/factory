import { describe, expect, test } from "vitest";

import {
  channelKeysAllowed,
  directMessagesShortcut,
  firefoxKeepsShiftK,
  SHORTCUTS,
} from "./shortcuts";

const FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";
const FIREFOX_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0";
const FIREFOX_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:133.0) Gecko/20100101 Firefox/133.0";
const CHROME_LINUX =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

describe("All direct messages in Firefox", () => {
  test("Firefox on Windows and Linux keeps Ctrl+Shift+K; other browsers don't", () => {
    expect(firefoxKeepsShiftK(FIREFOX_LINUX)).toBe(true);
    expect(firefoxKeepsShiftK(FIREFOX_WINDOWS)).toBe(true);
    expect(firefoxKeepsShiftK(FIREFOX_MAC)).toBe(false);
    expect(firefoxKeepsShiftK(CHROME_LINUX)).toBe(false);
  });

  test("the shortcuts dialog shows Mod+K there instead", () => {
    expect(directMessagesShortcut(false)).toBe(SHORTCUTS.directMessages);
    const firefox = directMessagesShortcut(true);
    expect(firefox.keys).toEqual(["mod", "k"]);
    expect(firefox.label).toBe("All direct messages");
    expect(firefox.detail).toContain("web console");
  });
});

describe("Alt+Up and Alt+Down", () => {
  /** A key target inside the parts named, as Element.closest finds them. */
  const target = (inside: { messageBox?: boolean; field?: boolean }) =>
    ({
      closest: (selector: string) =>
        selector === "[data-message-box]"
          ? inside.messageBox
            ? {}
            : null
          : inside.field || inside.messageBox
            ? {}
            : null,
    }) as unknown as EventTarget;

  test("move between channels from the page and from a message box", () => {
    expect(channelKeysAllowed(null)).toBe(true);
    expect(channelKeysAllowed(target({}))).toBe(true);
    expect(channelKeysAllowed(target({ messageBox: true }))).toBe(true);
  });

  test("leave every other field its own use of the keys", () => {
    // The task description, a title input, a select, a closed combobox.
    expect(channelKeysAllowed(target({ field: true }))).toBe(false);
  });
});
