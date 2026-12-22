// A code block in the description editor, drawn in Streamdown's frame (the language row, Download
// and Copy, line numbers) like the read-only view's, so the editor swaps in without the block
// changing height (packages/ui/src/components/code-block-frame.tsx). Only the code is editable.
// A block whose lines are wider than it scrolls sideways, and only its code moves: the pre is the
// scroller, beside the line numbers, so the numbers stay put, as in the read-only view and a file's
// card. The `.composer-tiptap pre` rule in chat.css already makes the pre scroll (the editor's root
// has that class); the classes below (the body clips, the pre may shrink and scrolls) say the same
// here, so the layout does not rest on that rule alone. In the editor the keyboard scrolls
// the code with the caret: Tab reaches the editor itself first (its root is the tab stop), and the arrow
// keys move the caret along a long line. The block is also a named region with a tab stop, as in
// the read-only view (scroll-region.ts), with a name of its own on the page. The stop is there
// for axe's scrollable-region-focusable check, and for Shift+Tab from after the editor, which
// lands on it and then moves the caret to the start of its code: a region inside the editor
// cannot keep focus. Tab from inside the editor skips the stops (they leave the tab order for
// that key press), so it moves on past the editor instead of landing on a block and coming back.
// A press takes the stop away until the click is done, so a click always puts the caret where it
// lands. The code is never spell-checked.
import {
  CODE_BLOCK_BODY_CLASS,
  CODE_BLOCK_CLASS,
  CodeBlockTop,
  CodeLineNumbers,
} from "@birdwatch/factory-ui/src/components/code-block-frame";
import {
  applyScrollRegion,
  markScrollRegion,
  measureScrolls,
  regionLabelOf,
} from "@birdwatch/factory-ui/src/components/scroll-region";
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import type { Editor } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import {
  type FocusEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

/** The lines the editor shows for the code: a trailing newline shows an empty last line. */
export function codeLineCount(code: string): number {
  return code.split("\n").length;
}

/** Whether the editor has focus, kept up to date. */
function useEditorFocused(editor: Editor): boolean {
  const [focused, setFocused] = useState(() => editor.isFocused);
  useEffect(() => {
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    editor.on("focus", on);
    editor.on("blur", off);
    return () => {
      editor.off("focus", on);
      editor.off("blur", off);
    };
  }, [editor]);
  return focused;
}

/**
 * Marks the block's scrollers as regions with a tab stop while they scroll: every size read
 * first, then only the attributes that change.
 */
function markRegions(elements: ReadonlyArray<HTMLElement | null>): void {
  const found = elements
    .filter((element) => element !== null)
    .map((element) => ({
      element,
      region: measureScrolls(element),
      label: regionLabelOf(element),
    }));
  for (const { element, region, label } of found) applyScrollRegion(element, label, region);
}

/**
 * Tab pressed in the editor: the code blocks' tab stops leave the tab order for this press, so
 * focus moves on past the editor (`regions` are the block's scrollers that have one). Answers
 * how to put them back once focus has moved.
 */
export function skipRegionsOnTab(regions: readonly HTMLElement[]): () => void {
  const skipped = regions.filter((element) => element.getAttribute("tabindex") === "0");
  for (const element of skipped) element.setAttribute("tabindex", "-1");
  return () => {
    for (const element of skipped) {
      if (element.getAttribute("tabindex") === "-1") element.setAttribute("tabindex", "0");
    }
  };
}

export function CodeBlockView({ node, editor, getPos }: ReactNodeViewProps) {
  const language = typeof node.attrs.language === "string" ? node.attrs.language : "";
  const code = node.textContent;
  // Drawn again when the editor gains or loses focus, which also gives back a tab stop a press
  // took away (pointerDown).
  useEditorFocused(editor);
  const body = useRef<HTMLDivElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  // On every draw, as the code may have grown wider or narrower.
  useLayoutEffect(() => {
    markRegions([body.current, pre.current]);
  });
  // And whenever the block changes size.
  useLayoutEffect(() => {
    const scrollers = [body.current, pre.current].filter((element) => element !== null);
    const observer = new ResizeObserver(() => markRegions(scrollers));
    for (const element of scrollers) observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // Tab in the editor moves on past it: the tab stops step aside for that press.
  useEffect(() => {
    const root = editor.view.dom;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.defaultPrevented) return;
      const scrollers = [body.current, pre.current].filter((element) => element !== null);
      const restore = skipRegionsOnTab(scrollers);
      setTimeout(restore, 0);
    };
    root.addEventListener("keydown", onKeyDown);
    return () => root.removeEventListener("keydown", onKeyDown);
  }, [editor]);
  // A press lands in the code with the editor's caret, not on the region: the region is no focus
  // target until the click is done (or, for a drag, the pointer is up), and then gets its tab
  // stop back.
  const pointerDown = (event: PointerEvent<HTMLElement>) => {
    const element = event.currentTarget;
    element.removeAttribute("tabindex");
    if (event.pointerType === "touch") return;
    window.addEventListener("pointerup", () => setTimeout(() => markRegions([element]), 0), {
      once: true,
    });
  };
  const clicked = (event: MouseEvent<HTMLElement>) => {
    markScrollRegion(event.currentTarget, regionLabelOf(event.currentTarget));
  };
  const focusRegion = (event: FocusEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) return;
    const at = getPos();
    if (at === undefined) return;
    editor
      .chain()
      .focus(at + 1, { scrollIntoView: false })
      .run();
  };
  const regionProps = { onClick: clicked, onFocus: focusRegion, onPointerDown: pointerDown };
  return (
    <NodeViewWrapper
      className={CODE_BLOCK_CLASS}
      data-language={language}
      data-streamdown="code-block"
      dir="ltr"
    >
      <div className="contents" contentEditable={false} suppressContentEditableWarning>
        <CodeBlockTop code={code} language={language} />
      </div>
      <div
        className={cn(CODE_BLOCK_BODY_CLASS, "overflow-x-clip")}
        data-language={language}
        data-streamdown="code-block-body"
        ref={body}
        {...regionProps}
      >
        {/* The lines never wrap, as in the read-only view: a long line scrolls the pre. */}
        <div className="flex">
          <span className="contents" contentEditable={false} suppressContentEditableWarning>
            <CodeLineNumbers count={codeLineCount(code)} />
          </span>
          <pre
            className="min-w-0 flex-1 overflow-x-auto"
            ref={pre}
            spellCheck={false}
            style={{ whiteSpace: "pre" }}
            {...regionProps}
          >
            <NodeViewContent<"code"> as="code" style={{ whiteSpace: "pre" }} />
          </pre>
        </div>
      </div>
    </NodeViewWrapper>
  );
}
