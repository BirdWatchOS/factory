// A code block in the description editor, drawn in Streamdown's frame (the language row, Download
// and Copy, line numbers) like the read-only view's, so the editor swaps in without the block
// changing height (packages/ui/src/components/code-block-frame.tsx). Only the code is editable.
// A block whose lines are wider than it scrolls sideways, and is a keyboard region then, as in
// the read-only view (scroll-region.ts): while the editor does not have focus, Tab (or Shift+Tab)
// stops on it, and moves the caret to the start of its code; while the editor has focus it is no
// tab stop, since the caret already scrolls it, and focus inside the editor would take it away
// from the editor. A click in the block always puts the caret where it lands.
import {
  CODE_BLOCK_BODY_CLASS,
  CODE_BLOCK_CLASS,
  CodeBlockTop,
  CodeLineNumbers,
} from "@birdwatch/factory-ui/src/components/code-block-frame";
import {
  codeRegionLabel,
  markScrollRegion,
} from "@birdwatch/factory-ui/src/components/scroll-region";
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
    for (const element of [body.current, pre.current]) {
      if (element) markScrollRegion(element, label, tabbable);
    }
  });
  // And whenever the block changes size.
  useLayoutEffect(() => {
    const scrollers = [body.current, pre.current].filter((element) => element !== null);
    const observer = new ResizeObserver(() => {
      for (const element of scrollers) markScrollRegion(element, label, tabbable);
    });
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
        className={CODE_BLOCK_BODY_CLASS}
        data-language={language}
        data-streamdown="code-block-body"
        ref={body}
        {...regionProps}
      >
        {/* The lines never wrap, as in the read-only view: a long line scrolls the body. */}
        <div className="flex">
          <span className="contents" contentEditable={false} suppressContentEditableWarning>
            <CodeLineNumbers count={codeLineCount(code)} />
          </span>
          <pre className="flex-1" ref={pre} style={{ whiteSpace: "pre" }} {...regionProps}>
            <NodeViewContent<"code"> as="code" style={{ whiteSpace: "pre" }} />
          </pre>
        </div>
      </div>
    </NodeViewWrapper>
  );
}
