// Mod+Shift+L opens the Linked section's add menu. The panel registers it, not the section: a
// panel opens at the latest reply or the New line (D85), so in a long thread or task the opening,
// and the section with it, is not loaded yet. Then the key loads the opening first and opens the
// menu once the section is there.
import { useEffect, useRef } from "react";
import { useHotkeys } from "react-hotkeys-hook";

import { isOverlayOpen, LINK_SHORTCUT } from "~/shell/shortcuts";

/** What the panel can ask of its Linked section (LinkedSection's menuRef). */
export interface LinkMenuHandle {
  /** Opens the add menu; false when the person may not link from this root. */
  openMenu: () => boolean;
}

/**
 * What the key does now: open the menu of the loaded section, or load the opening first and open
 * the menu once it is. With the opening loaded and no section (nothing to show, no right to
 * link), nothing.
 */
export function linkShortcutStep(
  openingLoaded: boolean,
  mounted: boolean,
): "open" | "load" | "none" {
  if (!openingLoaded) return "load";
  return mounted ? "open" : "none";
}

/**
 * Registers Mod+Shift+L for a thread or task panel. `openingLoaded` is true while the opening
 * post (and the Linked section) is loaded; `loadOpening` loads and shows it. Returns the ref to
 * pass to LinkedSection's menuRef.
 */
export function useLinkShortcut({
  enabled,
  openingLoaded,
  loadOpening,
}: {
  enabled: boolean;
  openingLoaded: boolean;
  loadOpening: () => void;
}) {
  const section = useRef<LinkMenuHandle | null>(null);
  // The key was pressed before the section was loaded: open its menu when it is.
  const waiting = useRef(false);

  useHotkeys(
    LINK_SHORTCUT.hotkey,
    (event) => {
      if (isOverlayOpen({ ignorePanels: true })) return;
      event.preventDefault();
      const step = linkShortcutStep(openingLoaded, section.current !== null);
      if (step === "open") section.current?.openMenu();
      else if (step === "load") {
        waiting.current = true;
        loadOpening();
      }
    },
    { enabled, enableOnFormTags: true, enableOnContentEditable: true },
    // Without deps the hook keeps the first render's callback, and with it a stale openingLoaded.
    [openingLoaded, loadOpening],
  );

  useEffect(() => {
    if (!openingLoaded || !waiting.current) return;
    waiting.current = false;
    section.current?.openMenu();
  }, [openingLoaded]);

  return section;
}
