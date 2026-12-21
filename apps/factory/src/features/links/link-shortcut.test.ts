// Mod+Shift+L opens the Linked section's menu even when the panel opened at its latest reply.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type LinkMenuHandle, linkShortcutStep, useLinkShortcut } from "./link-shortcut";

const hooks = vi.hoisted(() => ({
  refs: [] as { current: unknown }[],
  effects: [] as { run: () => void; deps: readonly unknown[] | undefined }[],
  hotkey: null as null | ((event: { preventDefault: () => void }) => void),
  hotkeyDeps: undefined as readonly unknown[] | undefined,
  enabled: undefined as boolean | undefined,
  refIndex: 0,
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    // Refs keep their value across "renders", as React's do.
    useRef: (initial: unknown) => {
      const at = hooks.refIndex++;
      hooks.refs[at] ??= { current: initial };
      return hooks.refs[at];
    },
    useEffect: (run: () => void, deps: readonly unknown[] | undefined) => {
      hooks.effects.push({ run, deps });
    },
  };
});
vi.mock("react-hotkeys-hook", () => ({
  useHotkeys: (
    _keys: string,
    callback: (event: { preventDefault: () => void }) => void,
    options: { enabled: boolean },
    deps: readonly unknown[],
  ) => {
    hooks.hotkey = callback;
    hooks.enabled = options.enabled;
    hooks.hotkeyDeps = deps;
  },
}));
vi.mock("~/shell/shortcuts", () => ({
  isOverlayOpen: () => false,
  LINK_SHORTCUT: { hotkey: "mod+shift+l" },
}));

/** One render of the hook: its effects run after it, as React runs them after a commit. */
function render(props: Parameters<typeof useLinkShortcut>[0]) {
  hooks.refIndex = 0;
  hooks.effects = [];
  const section = useLinkShortcut(props);
  for (const effect of hooks.effects) effect.run();
  return section;
}

const press = () => hooks.hotkey?.({ preventDefault: () => {} });

beforeEach(() => {
  hooks.refs = [];
  hooks.hotkey = null;
});

describe("the link shortcut", () => {
  it("opens the menu, loads the opening first, or does nothing", () => {
    expect(linkShortcutStep(true, true)).toBe("open");
    expect(linkShortcutStep(false, false)).toBe("load");
    expect(linkShortcutStep(false, true)).toBe("load");
    expect(linkShortcutStep(true, false)).toBe("none");
  });

  it("opens the menu at once when the opening is loaded", () => {
    const openMenu = vi.fn(() => true);
    const loadOpening = vi.fn();
    const section = render({ enabled: true, openingLoaded: true, loadOpening });
    section.current = { openMenu } satisfies LinkMenuHandle;
    press();
    expect(openMenu).toHaveBeenCalledOnce();
    expect(loadOpening).not.toHaveBeenCalled();
  });

  it("in a long thread opened at its latest reply, loads the opening and then opens the menu", () => {
    const openMenu = vi.fn(() => true);
    const loadOpening = vi.fn();
    // The panel opened at the newest of many replies: no opening, no Linked section.
    render({ enabled: true, openingLoaded: false, loadOpening });
    expect(hooks.hotkeyDeps).toEqual([false, loadOpening]);
    press();
    expect(loadOpening).toHaveBeenCalledOnce();
    expect(openMenu).not.toHaveBeenCalled();
    // The first page loads; the section mounts with the opening and the menu opens once.
    const section = render({ enabled: true, openingLoaded: false, loadOpening });
    section.current = { openMenu } satisfies LinkMenuHandle;
    render({ enabled: true, openingLoaded: true, loadOpening });
    expect(openMenu).toHaveBeenCalledOnce();
    render({ enabled: true, openingLoaded: true, loadOpening });
    expect(openMenu).toHaveBeenCalledOnce();
  });

  it("is off for someone who may not link", () => {
    render({ enabled: false, openingLoaded: true, loadOpening: () => {} });
    expect(hooks.enabled).toBe(false);
  });
});
