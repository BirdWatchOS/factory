"use client";
// Marks the html element for the page you are on as you move between pages, by FRAME_SCRIPT's
// rules (frame-skeleton.tsx frameMarks). The script marks only the page the tab loaded, but the
// loading frame is also the signed-in layout's fallback, which can show again on another page.
import { usePathname, useSearchParams } from "next/navigation";
import { use, useLayoutEffect } from "react";
import { browser } from "react-dom";

import { type FrameMarks, frameMarks } from "./frame-skeleton";

/** Puts `marks` on the html element, and takes away the ones it does not have. */
function applyFrameMarks(marks: FrameMarks) {
  const root = document.documentElement;
  for (const key of ["frame", "framePage", "framePanel"] as const) {
    const value = marks[key];
    if (value === undefined) delete root.dataset[key];
    else root.dataset[key] = value;
  }
  for (const [name, value] of [
    ["--frame-sidebar-width", marks.sidebarWidth],
    ["--frame-panel-width", marks.panelWidth],
  ] as const) {
    if (value === undefined) root.style.removeProperty(name);
    else root.style.setProperty(name, value);
  }
}

/**
 * Marks the html element for the page you are on, each time you move, so the loading frame that
 * shows while a page loads draws that page's shapes (a channel's, or generic rows) and panel.
 */
export function FrameMarksSync(): null {
  use(browser("The frame's marks follow the address in the browser."));
  const pathname = usePathname();
  const search = useSearchParams().toString();
  // Before the paint, so a fallback shown by the same move never draws the last page's shapes.
  useLayoutEffect(() => {
    applyFrameMarks(frameMarks(pathname, search, document.cookie, window.innerWidth));
  }, [pathname, search]);
  return null;
}
