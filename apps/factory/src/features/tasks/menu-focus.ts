// Where focus goes when a task menu closes: Status, Priority, Assignee and Labels (task-menus.tsx),
// the bar for changing many tasks (selection-bar.tsx) and Send to agent (send-to-agent.tsx).
// Base UI's own rule gives focus back to the element that had it before a key opened the menu,
// and leaves focus alone once the person has moved it to another control. But it falls back to
// whatever had focus last on the page (the top bar's Back) when the menu's button was drawn again
// or a sheet has no button, so each menu passes its own rule (finalFocus), which keeps both of
// Base UI's choices and fixes only the fallback. Base UI also hands focus given to an element
// that Tab cannot reach but that holds a control Tab can reach (the page's main region, which a
// click on the page's blank space focuses) to that first control, the top bar's Back: such an
// element is never where focus goes back to. One with no such control inside (the task panel's
// title, focused after a rename) takes focus back itself, as Base UI gives it.
import { useLayoutEffect, useRef } from "react";

/** The parts of an element the rule reads, so tests can pass plain objects. */
type Focusable = {
  isConnected: boolean;
  nodeName: string;
  /** 0 or more when Tab reaches it (a link, a button, a checkbox); -1 for a region or a title. */
  tabIndex: number;
  isContentEditable?: boolean;
  querySelector: (selectors: string) => unknown;
};

/** The controls Tab reaches, near enough to the ones Base UI's focus manager finds. */
const TABBABLE = [
  "a[href]",
  "button:not(:disabled)",
  'input:not(:disabled):not([type="hidden"])',
  "select:not(:disabled)",
  "textarea:not(:disabled)",
  '[contenteditable]:not([contenteditable="false"])',
  "[tabindex]",
]
  .map((selector) => `${selector}:not([tabindex^="-"])`)
  .join(",");

/**
 * Whether Base UI would move focus meant for `element` to a control inside it: Tab cannot reach
 * it (and it is no editable text, such as the description editor) and a control inside it can,
 * as the page's main region holds the top bar's Back.
 */
function handsFocusOn(element: Focusable): boolean {
  if (element.tabIndex >= 0 || element.isContentEditable === true) return false;
  return element.querySelector(TABBABLE) !== null;
}

/**
 * Where focus goes when a menu closes:
 * 1. Nowhere (false) when focus is already on another control on the page, such as the reply
 *    box the person clicked while the menu was open.
 * 2. The element that had focus before a key opened the menu (a task row, a row's checkbox, the
 *    task panel's title, or the description editor for Mod+Shift+Enter), while it is on the
 *    page and Base UI would not move that focus to a control inside it (handsFocusOn), as it
 *    would for the page's main region.
 * 3. The menu's own target (its button, or a row's link) while it is on the page.
 * 4. Otherwise `fallback`: true for Base UI's choice, false for nowhere.
 */
export function menuReturnFocus<T extends Focusable>({
  active,
  inPopup,
  before,
  target,
  fallback,
}: {
  /** What has focus now. */
  active: T | null;
  /** Whether an element is inside the closing menu. */
  inPopup: (element: T) => boolean;
  /** What had focus when a key opened the menu; null when a press on its button opened it. */
  before: T | null;
  target: T | null;
  fallback: boolean;
}): T | boolean {
  const elsewhere = (element: T | null): element is T =>
    element !== null && element.isConnected && element.nodeName !== "BODY" && !inPopup(element);
  if (elsewhere(active)) return false;
  if (elsewhere(before) && !handsFocusOn(before)) return before;
  if (target?.isConnected) return target;
  return fallback;
}

/**
 * The refs and the finalFocus rule for one menu. Pass `triggerRef` to its button and `popupRef`
 * to its popup, call `pressed` when Base UI opens it (a press or a key on its button), and pass
 * `finalFocus` to the popup. `target` is where the menu wants focus (its button by default, see
 * MenuFinalFocus in task-menus.tsx); `fallback` is used once neither it nor the earlier focus is
 * on the page.
 */
export function useMenuFocus(
  open: boolean,
  { fallback, target }: { fallback: boolean; target?: (() => HTMLElement | boolean) | undefined },
) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const pressedRef = useRef(false);
  const beforeRef = useRef<HTMLElement | null>(null);
  // Runs before Base UI moves focus into the menu (it waits for the commit to end), so it sees
  // what had focus.
  useLayoutEffect(() => {
    if (!open) return;
    const active = document.activeElement;
    beforeRef.current = !pressedRef.current && active instanceof HTMLElement ? active : null;
    pressedRef.current = false;
  }, [open]);
  const pressed = () => {
    pressedRef.current = true;
  };
  const finalFocus = (): HTMLElement | boolean => {
    const wanted = target ? target() : true;
    if (wanted === false) return false;
    const active = document.activeElement;
    return menuReturnFocus<HTMLElement>({
      active: active instanceof HTMLElement ? active : null,
      inPopup: (element) => popupRef.current?.contains(element) ?? false,
      before: beforeRef.current,
      target: wanted === true ? triggerRef.current : wanted,
      fallback,
    });
  };
  return { triggerRef, popupRef, pressed, finalFocus };
}
