// Short opening posts stay whole; bodies taller than 320px can be expanded in place.
// Toggling keeps the parent where it is, instead of letting the thread follow its end.
import { InlineButton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";

import { useHoldScrollPosition } from "./hold-scroll-position";

export function CollapsibleBody({ children }: { children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null);
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [hasHiddenContent, setHasHiddenContent] = useState(false);
  const holdPosition = useHoldScrollPosition(content);
  // Measured before the first paint, so a tall opening post opens clipped instead of shrinking
  // into place a frame later and moving the replies under it.
  useLayoutEffect(() => {
    const node = content.current;
    if (!node) return;
    const measure = () => {
      setHasHiddenContent(node.scrollHeight > 320);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    // Images and tables can grow inside the clipped viewport without resizing the viewport.
    const body = node.firstElementChild;
    if (body) observer.observe(body);
    const mutations = new MutationObserver(measure);
    mutations.observe(node, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      mutations.disconnect();
    };
  }, []);
  const collapsed = hasHiddenContent && !expanded;
  return (
    <>
      <div
        className={cn(
          collapsed &&
            "max-h-80 overflow-hidden [mask-image:linear-gradient(to_bottom,var(--color-black)_calc(100%-24px),transparent)]",
        )}
        id={id}
        ref={content}
        onFocusCapture={(event) => {
          // Programmatic focus must never leave a link concealed by the excerpt.
          if (collapsed && event.target !== event.currentTarget) {
            holdPosition(false);
            setExpanded(true);
          }
        }}
      >
        {children}
      </div>
      {hasHiddenContent ? (
        <InlineButton
          tone="muted"
          aria-controls={id}
          aria-expanded={expanded}
          className="mt-1 block w-fit"
          onClick={() => {
            holdPosition(expanded);
            setExpanded(!expanded);
          }}
          type="button"
        >
          {expanded ? "Show less" : "Show more"}
        </InlineButton>
      ) : null}
    </>
  );
}
