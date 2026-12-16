/**
 * The command key's label: ⌘ on Apple devices, Ctrl elsewhere. Only for UI that renders in the
 * browser after an interaction (dialogs, menus), since the server cannot know the platform.
 */
export function modKeyLabel(): string {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)
    ? "⌘"
    : "Ctrl";
}
