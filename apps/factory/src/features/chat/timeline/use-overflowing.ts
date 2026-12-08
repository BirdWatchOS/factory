import { useEffect, useRef, useState } from "react";

/** Observe the clamp and its content: wrapping and late Markdown layout can change either. */
export function useOverflowing(content: string) {
  const ref = useRef<HTMLDivElement>(null);
  const [measurement, setMeasurement] = useState({ content: "", overflowing: false });
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      const overflowing = Boolean(content) && box.scrollHeight > box.clientHeight + 1;
      setMeasurement((previous) =>
        previous.content === content && previous.overflowing === overflowing
          ? previous
          : { content, overflowing },
      );
    };
    const frame = requestAnimationFrame(measure);
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(box);
    if (box.firstElementChild) observer?.observe(box.firstElementChild);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [content]);
  return { ref, overflowing: measurement.content === content && measurement.overflowing };
}
