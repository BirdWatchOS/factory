// A task's panel shows its loading rows a moment longer while the code highlighter loads the
// grammars of its description's code blocks, so the code paints in its colours on its first frame
// instead of plain and then in colour. A description with no code block loads no highlighter and
// waits for nothing. The wait is short: past it, the panel shows and the code takes its colours
// when they come, as anywhere else. Only the text the panel opened with counts, so an edit that
// adds a code block never brings the loading rows back.
// Ours, written for Factory.
import {
  codeHighlighterReady,
  fencedLanguages,
  warmCodeHighlighter,
} from "@birdwatch/factory-ui/src/components/markdown-code";
import { type ReactNode, useEffect, useState } from "react";

/** The longest the panel waits for the code's colours before it shows anyway. */
export const CODE_WAIT_MS = 600;

/** Whether the panel may show: the description's code can paint in its colours, or it waited. */
export function useDescriptionCodeReady(text: string): boolean {
  const [languages] = useState(() => fencedLanguages(text));
  const [waited, setWaited] = useState(false);
  const ready = waited || languages.length === 0 || codeHighlighterReady(languages);
  useEffect(() => {
    if (ready) return;
    let live = true;
    const done = () => {
      if (live) setWaited(true);
    };
    const timer = setTimeout(done, CODE_WAIT_MS);
    void warmCodeHighlighter(languages).then(done);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [languages, ready]);
  return ready;
}

/** `children` once the description's code can paint in its colours (or after the wait). */
export function WaitForDescriptionCode({
  text,
  fallback,
  children,
}: {
  /** The task's description as the panel opened with it; "" for a thread. */
  text: string;
  fallback: ReactNode;
  children: ReactNode;
}) {
  return useDescriptionCodeReady(text) ? children : fallback;
}
