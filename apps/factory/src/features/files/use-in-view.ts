// Whether an element has come near the visible part of the list it scrolls in: true from the
// first time it does, and then for good. Text cards load their first lines, videos their first
// frame and animated images their original only when the reader gets near them.
//
// The observer's root is the nearest ancestor that scrolls (the channel timeline, the thread
// panel), because a margin only grows the root's own box: with the viewport as the root, an
// element in a scrolling panel would count as near only once it is actually visible.
import { type RefObject, useEffect, useState } from "react";

const SCROLLS = new Set(["auto", "scroll", "overlay"]);

/** The nearest ancestor that scrolls up and down, or null for the viewport. */
export function scrollParent(element: Element): Element | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent === document.body || parent === document.documentElement) return null;
    if (SCROLLS.has(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

export function useInView(ref: RefObject<Element | null>, rootMargin = "200px"): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (seen || !element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setSeen(true);
          observer.disconnect();
        }
      },
      { root: scrollParent(element), rootMargin },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, rootMargin, seen]);
  return seen;
}

/** True once `ms` have passed since `active` became true; false again when it turns false. */
export function useAfter(active: boolean, ms: number): boolean {
  const [passed, setPassed] = useState(false);
  if (!active && passed) setPassed(false);
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setPassed(true), ms);
    return () => window.clearTimeout(timer);
  }, [active, ms]);
  return active && passed;
}
