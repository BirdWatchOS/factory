// A code block in the description editor, drawn in Streamdown's frame (the language row, Download
// and Copy, line numbers) like the read-only view's, so the editor swaps in without the block
// changing height (packages/ui/src/components/code-block-frame.tsx). Only the code is editable.
// A block whose lines are wider than it scrolls sideways, and only its code moves: the pre is the
// scroller, beside the line numbers, so the numbers stay put, as in the read-only view and a file's
// card. The `.composer-tiptap pre` rule in chat.css already makes the pre scroll (the editor's root
// has that class); the classes below (the body clips, the pre may shrink and scrolls) say the same
// here, so the layout does not rest on that rule alone. In the editor the keyboard scrolls
// the code with the caret: Tab reaches the editor itself first (its root is the tab stop), and the arrow
// keys move the caret along a long line. The block is also a named region, as in the read-only
// view (scroll-region.ts), with a tab stop only while the editor does not have focus. That stop is
// there for axe's scrollable-region-focusable check, and for Shift+Tab from after the editor,
// which lands on it and then moves the caret to the start of its code: a region inside the editor
// cannot keep focus. While the editor has focus the block has no tab stop, since a stop inside the
// editor would hand focus back to the editor on each Tab and trap it there; axe may then flag a
// wide block, which is accepted (the caret scrolls it). A click always puts the caret where it
// lands.
import {
  CODE_BLOCK_BODY_CLASS,
  CODE_BLOCK_CLASS,
  CodeBlockTop,
  CodeLineNumbers,
} from "@birdwatch/factory-ui/src/components/code-block-frame";
import {
  applyScrollRegion,
  codeRegionLabel,
  markScrollRegion,
  measureScrolls,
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

/** Marks the block's scrollers: every size read first, then only the attributes that change. */
function markRegions(
  elements: ReadonlyArray<HTMLElement | null>,
  label: string,
  tabbable: boolean,
): void {
  const found = elements
    .filter((element) => element !== null)
    .map((element) => ({ element, region: measureScrolls(element) }));
  for (const { element, region } of found) applyScrollRegion(element, label, region, tabbable);
}

export function CodeBlockView({ node, editor, getPos }: ReactNodeViewProps) {
  const language = typeof node.attrs.language === "string" ? node.attrs.language : "";
  const code = node.textContent;
  const focused = useEditorFocused(editor);
  const body = useRef<HTMLDivElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  const label = codeRegionLabel(language);
  const tabbable = !focused;
  // On every draw, as the code may have grown wider or narrower.
  useLayoutEffect(() => {
    markRegions([body.current, pre.current], label, tabbable);
  });
  // And whenever the block changes size.
  useLayoutEffect(() => {
    const scrollers = [body.current, pre.current].filter((element) => element !== null);
    const observer = new ResizeObserver(() => markRegions(scrollers, label, tabbable));
    for (const element of scrollers) observer.observe(element);
    return () => observer.disconnect();
  }, [label, tabbable]);
  // A click lands in the code with the editor's caret, not on the region: until the editor has
  // focus the region is no focus target. A click that does not give the editor focus (on the
  // scroll bar) gives the region back to the keyboard.
  const pointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!editor.isFocused) event.currentTarget.removeAttribute("tabindex");
  };
  const clicked = (event: MouseEvent<HTMLElement>) => {
    if (!editor.isFocused) markScrollRegion(event.currentTarget, label);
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
