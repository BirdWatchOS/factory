// Keyboard moves for a list of rows: j and k move between rows, o opens the row you are on
// (Enter works too, since every row is a link). Keys are ignored while you type, and while a
// dialog or menu is open.
import { type RefObject } from "react";
import { useHotkeys } from "react-hotkeys-hook";

/**
 * Something else has the keyboard: a dialog, a menu or a list box. Page shortcuts pass this as
 * react-hotkeys-hook's ignoreEventWhen.
 */
export function keyboardBusy(): boolean {
  const active = document.activeElement;
  if (active?.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) {
    return true;
  }
  return (
    document.querySelector('[role="dialog"][data-open], [role="alertdialog"][data-open]') !== null
  );
}

function rowsIn(container: HTMLElement | null, selector: string): HTMLElement[] {
  return container ? [...container.querySelectorAll<HTMLElement>(selector)] : [];
}

/**
 * j/k/o for the rows matching `selector` inside `containerRef`. Moving starts from the focused
 * row, else from the row marked aria-current (the open one), else from the top or bottom.
 */
export function useListKeys(
  containerRef: RefObject<HTMLElement | null>,
  selector: string,
  options: { enabled?: boolean } = {},
) {
  const enabled = options.enabled ?? true;
  const move = (step: number) => {
    if (keyboardBusy()) return;
    const rows = rowsIn(containerRef.current, selector);
    if (rows.length === 0) return;
    const active = document.activeElement;
    let index = rows.findIndex((row) => row === active || row.contains(active));
    if (index < 0) index = rows.findIndex((row) => row.getAttribute("aria-current") === "true");
    const next =
      index < 0
        ? step > 0
          ? 0
          : rows.length - 1
        : Math.min(rows.length - 1, Math.max(0, index + step));
    const row = rows[next];
    row?.focus();
    row?.scrollIntoView({ block: "nearest" });
  };
  const open = () => {
    if (keyboardBusy()) return;
    const rows = rowsIn(containerRef.current, selector);
    const active = document.activeElement;
    const row = rows.find((candidate) => candidate === active);
    row?.click();
  };
  useHotkeys("j", () => move(1), { enabled, preventDefault: true });
  useHotkeys("k", () => move(-1), { enabled, preventDefault: true });
  useHotkeys("o", open, { enabled, preventDefault: true });
}
