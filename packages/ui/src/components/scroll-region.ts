// A code block whose lines are wider than the block scrolls sideways, and a keyboard must be able
// to scroll it too (WCAG 2.1.1; axe's scrollable-region-focusable). While its content overflows,
// the element that scrolls gets tabindex 0, the region role and a name ("Code, ts"), so Tab
// reaches it and the arrow keys scroll it; once everything fits, it loses them again, so a short
// block is no extra tab stop. Streamdown draws its code blocks itself, with no way to pass these
// to the element that scrolls, so markdown.tsx marks them once they are near the screen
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

/** Whether the element scrolls now: reads its overflow styles and its sizes (a layout read). */
export function measureScrolls(
  element: HTMLElement,
  style: Pick<CSSStyleDeclaration, "overflowX" | "overflowY"> = getComputedStyle(element),
): boolean {
  return scrolls({
    overflowX: style.overflowX,
    overflowY: style.overflowY,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  });
}

function setAttribute(element: Element, name: string, value: string): void {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

/**
 * Makes the element a keyboard-reachable region named `label` while `region` (it scrolls), in the
 * tab order while `tabbable`, and takes that away when it does not scroll. Writes only what
 * changed, and reads no sizes.
 */
export function applyScrollRegion(
  element: HTMLElement,
  label: string,
  region: boolean,
  tabbable = true,
): void {
  if (region) {
    setAttribute(element, MARK, "");
    setAttribute(element, "role", "region");
    setAttribute(element, "aria-label", label);
    if (tabbable) setAttribute(element, "tabindex", "0");
    else if (element.hasAttribute("tabindex")) element.removeAttribute("tabindex");
  } else if (element.hasAttribute(MARK)) {
    for (const name of [MARK, "role", "aria-label", "tabindex"]) element.removeAttribute(name);
  }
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
  applyScrollRegion(element, label, measureScrolls(element, style), tabbable);
}

/** A Streamdown code block: the wrapper its sizes are read through. */
const CODE_BLOCK = '[data-streamdown="code-block"]';
/** The elements of a Streamdown code block that can scroll: its body and the code's pre. */
const CODE_SCROLLERS = '[data-streamdown="code-block-body"], pre';

/** The language of the code block an element belongs to. */
function languageOf(element: Element): string | null {
  return element.closest("[data-language]")?.getAttribute("data-language") ?? null;
}

/** The code block an element is in (or a pre of its own outside one), under `root`. */
function blockOf(node: Node, root: Element): Element | null {
  const element = node instanceof Element ? node : node.parentElement;
  const block = element?.closest(CODE_BLOCK) ?? element?.closest("pre") ?? null;
  return block && root.contains(block) ? block : null;
}

/** The elements of a code block that can scroll: the block itself when it is a pre, and its own. */
function scrollersOf(block: Element): HTMLElement[] {
  const own = [...block.querySelectorAll<HTMLElement>(CODE_SCROLLERS)];
  return block instanceof HTMLElement && block.matches(CODE_SCROLLERS) ? [block, ...own] : own;
}

/**
 * Marks the code blocks that scroll (markScrollRegion) under the element whose
 * data-code-regions is `id`, when they come near the screen and whenever they are drawn again
 * (streamed text, the highlighter swapping in its colours) or change size there.
 *
 * Changes are gathered and checked once per animation frame, only for the blocks they touched,
 * all sizes read before any attribute is written, and only changed attributes written. A block
 * away from the screen is not measured: Streamdown draws its blocks with content-visibility:
 * auto, and reading their sizes would make the browser lay out what it skips. It is checked
 * when it comes within half a screen; a block that was marked keeps its tab stop when it leaves.
 */
export function useCodeScrollRegions(id: string, enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    const root = document.querySelector<HTMLElement>(`[data-code-regions="${CSS.escape(id)}"]`);
    if (!root) return;
    const blocks = new WeakSet<Element>();
    const sized = new WeakSet<Element>();
    const near = new WeakSet<Element>();
    const due = new Set<Element>();
    let frame = 0;

    const check = () => {
      frame = 0;
      const found: Array<{ element: HTMLElement; region: boolean }> = [];
      for (const block of due) {
        if (!block.isConnected || !near.has(block)) continue;
        for (const element of scrollersOf(block)) {
          found.push({ element, region: measureScrolls(element) });
        }
      }
      due.clear();
      for (const { element, region } of found) {
        applyScrollRegion(element, codeRegionLabel(languageOf(element)), region);
      }
    };
    const touch = (block: Element) => {
      due.add(block);
      if (frame === 0) frame = requestAnimationFrame(check);
    };

    const resize = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const block = blockOf(entry.target, root);
        if (block) touch(block);
      }
    });
    const seen = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            near.add(entry.target);
            touch(entry.target);
          } else {
            near.delete(entry.target);
          }
        }
      },
      { rootMargin: "50% 0px" },
    );

    /** Starts watching a block and its scrollers that are new, and checks the block. */
    const watch = (block: Element) => {
      if (!blocks.has(block)) {
        blocks.add(block);
        seen.observe(block);
      }
      for (const element of scrollersOf(block)) {
        if (sized.has(element)) continue;
        sized.add(element);
        resize.observe(element);
      }
      touch(block);
    };
    /** Stops watching what left the page, so nothing keeps it. */
    const forget = (node: Node) => {
      if (!(node instanceof Element)) return;
      for (const element of [node, ...node.querySelectorAll(`${CODE_BLOCK}, ${CODE_SCROLLERS}`)]) {
        if (blocks.delete(element)) {
          seen.unobserve(element);
          near.delete(element);
          due.delete(element);
        }
        if (sized.delete(element)) resize.unobserve(element);
      }
    };
    /** Watches the blocks a node is in or holds. */
    const scan = (node: Node) => {
      const around = blockOf(node, root);
      if (around) watch(around);
      if (!(node instanceof Element)) return;
      for (const element of node.querySelectorAll(CODE_SCROLLERS)) {
        const block = blockOf(element, root);
        if (block) watch(block);
      }
    };

    const mutations = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.removedNodes) forget(node);
        for (const node of record.addedNodes) scan(node);
        const block = blockOf(record.target, root);
        if (block) touch(block);
      }
    });
    mutations.observe(root, { childList: true, subtree: true, characterData: true });
    scan(root);
    return () => {
      mutations.disconnect();
      resize.disconnect();
      seen.disconnect();
      if (frame !== 0) cancelAnimationFrame(frame);
    };
  }, [id, enabled]);
}
