// A code block whose lines are wider than the block scrolls sideways, and a keyboard must be able
// to scroll it too (WCAG 2.1.1; axe's scrollable-region-focusable). While its content overflows,
// the element that scrolls gets tabindex 0, the region role and a name ("Code, ts"), so Tab
// reaches it and the arrow keys scroll it; once everything fits, it loses them again, so a short
// block is no extra tab stop. Streamdown draws its code blocks itself, with no way to pass these
// to the element that scrolls, so markdown.tsx marks them once they are on the page
// (useCodeScrollRegions): its root carries data-code-regions, as Streamdown passes data-
// attributes on to its root. The description editor's code blocks use markScrollRegion directly.
// Ours, written for Factory.
import { useEffect } from "react";

/** Marks the attributes this file set, so it only ever takes away its own. */
const MARK = "data-scroll-region";

/** What decides whether an element scrolls: its overflow styles and its sizes. */
export interface ScrollMetrics {
  overflowX: string;
  overflowY: string;
  scrollWidth: number;
  clientWidth: number;
  scrollHeight: number;
  clientHeight: number;
}

const SCROLLS = new Set(["auto", "scroll"]);

/**
 * Whether the element scrolls: it may scroll along an axis and its content is wider (or taller)
 * than its box there. A pixel of rounding is not overflow.
 */
export function scrolls(metrics: ScrollMetrics): boolean {
  return (
    (SCROLLS.has(metrics.overflowX) && metrics.scrollWidth > metrics.clientWidth + 1) ||
    (SCROLLS.has(metrics.overflowY) && metrics.scrollHeight > metrics.clientHeight + 1)
  );
}

/** A code block region's name: "Code, ts", or "Code" without a language. */
export function codeRegionLabel(language: string | null | undefined): string {
  const name = language?.trim();
  return name ? `Code, ${name}` : "Code";
}

/**
 * Makes the element a keyboard-reachable region named `label` while it scrolls (`tabbable`: in
 * the tab order; the description editor takes it out while it has focus), and takes that away
 * when it does not.
 */
export function markScrollRegion(
  element: HTMLElement,
  label: string,
  tabbable = true,
  style: Pick<CSSStyleDeclaration, "overflowX" | "overflowY"> = getComputedStyle(element),
): void {
  const region = scrolls({
    overflowX: style.overflowX,
    overflowY: style.overflowY,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  });
  if (region) {
    element.setAttribute(MARK, "");
    element.setAttribute("role", "region");
    element.setAttribute("aria-label", label);
    if (tabbable) element.setAttribute("tabindex", "0");
    else element.removeAttribute("tabindex");
  } else if (element.hasAttribute(MARK)) {
    for (const name of [MARK, "role", "aria-label", "tabindex"]) element.removeAttribute(name);
  }
}

/** The elements of a Streamdown code block that can scroll: its body and the code's pre. */
const CODE_SCROLLERS = '[data-streamdown="code-block-body"], pre';

/** The language of the code block an element belongs to. */
function languageOf(element: Element): string | null {
  return element.closest("[data-language]")?.getAttribute("data-language") ?? null;
}

/**
 * Marks the code blocks that scroll (markScrollRegion) under the element whose
 * data-code-regions is `id`, now and whenever they are drawn again (the highlighter swaps in
 * its colours) or change size.
 */
export function useCodeScrollRegions(id: string, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const root = document.querySelector<HTMLElement>(`[data-code-regions="${CSS.escape(id)}"]`);
    if (!root) return;
    const watched = new Set<Element>();
    const update = () => {
      for (const element of root.querySelectorAll<HTMLElement>(CODE_SCROLLERS)) {
        if (!watched.has(element)) {
          watched.add(element);
          resize.observe(element);
        }
        markScrollRegion(element, codeRegionLabel(languageOf(element)));
      }
    };
    const resize = new ResizeObserver(update);
    const mutations = new MutationObserver(update);
    mutations.observe(root, { childList: true, subtree: true });
    update();
    return () => {
      mutations.disconnect();
      resize.disconnect();
    };
  }, [id, enabled]);
}
